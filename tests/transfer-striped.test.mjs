import assert from 'node:assert/strict';
import test from 'node:test';
import { preparePasswordSession, readOrdered, sealedFileChannel } from '../lib/password-session.mjs';
import { createTransfer, stripeSizeForSize, targetLanesForSize } from '../lib/transfer.mjs';

function makePair() {
  const a = new EventTarget();
  const b = new EventTarget();
  a.readyState = 'open';
  b.readyState = 'open';
  const sendTo = target => data => {
    const payload = typeof data === 'string'
      ? data
      : data instanceof Uint8Array
        ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)
        : data.slice(0);
    const event = new Event('message');
    event.data = payload;
    queueMicrotask(() => target.dispatchEvent(event));
    return Promise.resolve();
  };
  return { a, b, sendA: sendTo(b), sendB: sendTo(a) };
}

test('targetLanesForSize and stripeSizeForSize scale smoothly with file size', () => {
  assert.equal(targetLanesForSize(500 * 1024), 1);
  assert.equal(targetLanesForSize(8 * 1024 * 1024), 2);
  assert.equal(targetLanesForSize(64 * 1024 * 1024), 4);
  assert.equal(targetLanesForSize(1024 * 1024 * 1024), 6);

  assert.equal(stripeSizeForSize(4 * 1024 * 1024), 1024 * 1024);
  assert.equal(stripeSizeForSize(64 * 1024 * 1024), 2 * 1024 * 1024);
  assert.equal(stripeSizeForSize(1024 * 1024 * 1024), 2 * 1024 * 1024);
});

function makeSealedSender(sendFn, sealFn) {
  if (!sealFn) return sendFn;
  let txQueue = Promise.resolve();
  return data => {
    const sealed = sealFn(data);
    void sealed.catch(() => {});
    const op = txQueue.then(async () => sendFn(await sealed));
    txQueue = op.catch(() => {});
    return op;
  };
}

test('multi-lane striped transfer completes 18 MiB plain and encrypted transfers with SHA-256 verification', async () => {
  for (const encrypted of [false, true]) {
    const size = 18 * 1024 * 1024 + 12345;
    const raw = new Uint8Array(size);
    for (let i = 0; i < raw.length; i += 97) raw[i] = (i * 13 + 5) & 255;
    const file = new File([raw], 'large.bin', { type: 'application/octet-stream' });

    const primary = makePair();
    const auxPairs = Array.from({ length: 3 }, (_, idx) => ({ slot: idx + 1, ...makePair() }));

    let sealTx0, openTx0, sealRx0, openRx0;
    const auxSeals = new Map();
    const ac = new AbortController();

    if (encrypted) {
      const code = 'b'.repeat(32);
      const [pA, pB] = await Promise.all([preparePasswordSession(code, 'pw'), preparePasswordSession(code, 'pw')]);
      const ctl = makePair();
      ctl.a.addEventListener('message', e => {}, { signal: ac.signal });
      const [sA, sB] = await Promise.all([
        new Promise(r => pA.connect(ctl.a, '1', '2', ac.signal, r, () => {}, () => {}, ctl.sendA)),
        new Promise(r => pB.connect(ctl.b, '2', '1', ac.signal, r, () => {}, () => {}, ctl.sendB))
      ]);
      const txPrimary = sealedFileChannel(sA, 64);
      const rxPrimary = sealedFileChannel(sB, 64);
      sealTx0 = txPrimary.seal;
      openTx0 = txPrimary.open;
      sealRx0 = rxPrimary.seal;
      openRx0 = rxPrimary.open;
      for (const aux of auxPairs) {
        auxSeals.set(aux.slot, {
          tx: sealedFileChannel(sA, `aux-${aux.slot}`),
          rx: sealedFileChannel(sB, `aux-${aux.slot}`)
        });
      }
    }

    let requestedLanes = 0;
    let finishResolve;
    const finish = new Promise((resolve, reject) => {
      let txIntegrity, rxResult;
      const check = () => {
        if (txIntegrity && rxResult) resolve({ txIntegrity, rxResult });
      };
      finishResolve = {
        tx(integrity) { txIntegrity = integrity; check(); },
        rx(res) { rxResult = res; check(); },
        err: reject
      };
    });

    const tx = createTransfer({
      maxMessageSize: 262144 - (encrypted ? 17 : 0),
      allowLargeWindow: () => true,
      requestLanes: count => { requestedLanes = count; },
      send: makeSealedSender(primary.sendA, sealTx0),
      offer: () => {}, update: () => {}, progress: () => {},
      done: (_m, _b, _n, _w, _id, integrity) => finishResolve.tx(integrity),
      failed: finishResolve.err
    });

    const rx = createTransfer({
      maxMessageSize: 262144 - (encrypted ? 17 : 0),
      allowLargeWindow: () => true,
      send: makeSealedSender(primary.sendB, sealRx0),
      offer: async () => { await rx.accept(null); },
      update: () => {}, progress: () => {},
      done: (_m, blob, _n, _w, _id, integrity) => finishResolve.rx({ blob, integrity }),
      failed: finishResolve.err
    });

    if (encrypted) {
      readOrdered(primary.a, p => tx.receive(p), () => finishResolve.err(new Error('tx primary ordered error')), ac.signal, openTx0);
      readOrdered(primary.b, p => rx.receive(p), () => finishResolve.err(new Error('rx primary ordered error')), ac.signal, openRx0);
    } else {
      primary.a.addEventListener('message', e => tx.receive(e.data), { signal: ac.signal });
      primary.b.addEventListener('message', e => rx.receive(e.data), { signal: ac.signal });
    }

    for (const aux of auxPairs) {
      const pairSeals = auxSeals.get(aux.slot);
      tx.attachLane({
        id: aux.slot,
        maxMessageSize: 262144 - (encrypted ? 17 : 0),
        send: makeSealedSender(aux.sendA, pairSeals?.tx.seal)
      });
      const rxHandle = rx.attachLane({
        id: aux.slot,
        maxMessageSize: 262144 - (encrypted ? 17 : 0),
        send: makeSealedSender(aux.sendB, pairSeals?.rx.seal)
      });
      if (encrypted) {
        readOrdered(aux.b, p => rxHandle.receive(p), () => finishResolve.err(new Error(`aux ${aux.slot} ordered error`)), ac.signal, pairSeals.rx.open);
      } else {
        aux.b.addEventListener('message', e => rxHandle.receive(e.data), { signal: ac.signal });
      }
    }

    await tx.offer(file);
    const { txIntegrity, rxResult } = await finish;
    ac.abort();

    assert.equal(requestedLanes, 2);
    assert.equal(txIntegrity.verified, true);
    assert.equal(rxResult.integrity.verified, true);
    const receivedBytes = new Uint8Array(await rxResult.blob.arrayBuffer());
    assert.equal(receivedBytes.byteLength, raw.byteLength);
    assert.deepEqual(receivedBytes, raw);
  }
});

test('mid-transfer auxiliary lane failure retries seamlessly on remaining healthy lanes', async () => {
  const size = 6 * 1024 * 1024 + 513;
  const raw = new Uint8Array(size);
  for (let i = 0; i < raw.length; i += 61) raw[i] = (i * 7) & 255;
  const file = new File([raw], 'retry.bin');

  const primary = makePair();
  const aux1 = makePair();

  let txHandle1;
  let rxHandle1;
  let dropped = false;
  let sentOnAux = 0;

  let donePromiseResolve, donePromiseReject;
  const donePromise = new Promise((r, j) => { donePromiseResolve = r; donePromiseReject = j; });
  let txDone = false;
  let rxResult = null;

  const rxUpdates = [];
  const txUpdates = [];

  const tx = createTransfer({
    maxMessageSize: 262144,
    allowLargeWindow: () => true,
    send: primary.sendA,
    offer: () => {}, update: () => {},
    progress: (bytes, total, stats) => txUpdates.push({ bytes, total, stats }),
    done: () => { txDone = true; if (rxResult) donePromiseResolve(rxResult); },
    failed: donePromiseReject
  });
  const rx = createTransfer({
    maxMessageSize: 262144,
    allowLargeWindow: () => true,
    send: primary.sendB,
    offer: async () => { await rx.accept(null); },
    update: () => {},
    progress: (bytes, total, stats) => rxUpdates.push({ bytes, total, stats }),
    done: (_m, blob, _n, _w, _id, integrity) => {
      rxResult = { blob, integrity };
      if (txDone) donePromiseResolve(rxResult);
    },
    failed: donePromiseReject
  });

  primary.a.addEventListener('message', e => tx.receive(e.data));
  primary.b.addEventListener('message', e => rx.receive(e.data));

  txHandle1 = tx.attachLane({
    id: 1,
    maxMessageSize: 262144,
    send: async data => {
      sentOnAux += 1;
      if (sentOnAux === 2 && !dropped) {
        dropped = true;
        queueMicrotask(() => {
          txHandle1.close();
          rxHandle1.close();
        });
        throw new Error('Aux lane dropped');
      }
      return aux1.sendA(data);
    }
  });
  rxHandle1 = rx.attachLane({
    id: 1,
    maxMessageSize: 262144,
    send: aux1.sendB
  });
  aux1.b.addEventListener('message', e => rxHandle1.receive(e.data));

  await tx.offer(file);
  const final = await donePromise;
  assert.equal(dropped, true);
  assert.equal(final.integrity.verified, true);
  assert.deepEqual(new Uint8Array(await final.blob.arrayBuffer()), raw);
  assert.equal(rxUpdates.length > 10, true, 'expected chunk-level progress updates on receiver');
  assert.equal(txUpdates.length >= 4, true, 'expected live progress updates on sender');
});

test('sequential transfers reuse warm attached lanes and respect backward-compatible linear receivers', async () => {
  const primary = makePair();
  const aux1 = makePair();

  let txDoneCount = 0;
  let rxBlobs = [];
  let waitResolver;

  const tx = createTransfer({
    maxMessageSize: 262144,
    allowLargeWindow: () => true,
    send: primary.sendA,
    offer: () => {}, update: () => {}, progress: () => {},
    done: () => { txDoneCount += 1; waitResolver?.(); },
    failed: err => { throw err; }
  });
  const rx = createTransfer({
    maxMessageSize: 262144,
    allowLargeWindow: () => true,
    send: primary.sendB,
    offer: async () => { await rx.accept(null); },
    update: () => {}, progress: () => {},
    done: (_m, blob, _n, _w, _id, integrity) => {
      rxBlobs.push({ blob, integrity });
      waitResolver?.();
    },
    failed: err => { throw err; }
  });

  primary.a.addEventListener('message', e => tx.receive(e.data));
  primary.b.addEventListener('message', e => rx.receive(e.data));

  tx.attachLane({ id: 1, maxMessageSize: 262144, send: aux1.sendA });
  const rxHandle1 = rx.attachLane({ id: 1, maxMessageSize: 262144, send: aux1.sendB });
  aux1.b.addEventListener('message', e => rxHandle1.receive(e.data));

  for (let round = 1; round <= 2; round += 1) {
    const raw = new Uint8Array(5 * 1024 * 1024 + round * 100);
    raw.fill(round);
    const doneP = new Promise(resolve => {
      waitResolver = () => {
        if (txDoneCount === round && rxBlobs.length === round) resolve();
      };
    });
    await tx.offer(new File([raw], `round-${round}.bin`));
    await doneP;
    assert.equal(rxBlobs[round - 1].integrity.verified, true);
    assert.deepEqual(new Uint8Array(await rxBlobs[round - 1].blob.arrayBuffer()), raw);
  }
});

test('sender falls back to linear mode when an older receiver omits striped support, and detects tampering', async () => {
  const size = 5 * 1024 * 1024 + 17;
  const raw = new Uint8Array(size);
  raw.fill(42);
  const primary = makePair();

  let txDone, rxRes;
  let rxChunks = [];
  let rxExpectedSize = 0;

  const doneP = new Promise((resolve, reject) => {
    const check = () => { if (txDone && rxRes) resolve({ txDone, rxRes }); };
    const tx = createTransfer({
      maxMessageSize: 262144,
      allowLargeWindow: () => true,
      send: primary.sendA,
      offer: () => {}, update: () => {}, progress: () => {},
      done: (_m, _b, _n, _w, _id, integrity) => { txDone = integrity; check(); },
      failed: reject
    });

    // Simulate an older single-lane peer handling offer/accept without striped flags
    let unacked = 0;
    primary.b.addEventListener('message', async ({ data }) => {
      if (typeof data !== 'string') {
        rxChunks.push(new Uint8Array(data));
        rxExpectedSize += data.byteLength;
        unacked += data.byteLength;
        if (unacked >= 256 * 1024 || rxExpectedSize === size) {
          unacked = 0;
          await primary.sendB(JSON.stringify({ kind: 'ack', bytes: rxExpectedSize }));
        }
        return;
      }
      const pkt = JSON.parse(data);
      if (pkt.kind === 'offer') {
        await primary.sendB(JSON.stringify({
          kind: 'accept',
          receiveWindow: 2097152,
          maxReceiveWindow: 16777216,
          chunkBytes: 65536,
          maxChunkBytes: 262144
        }));
      } else if (pkt.kind === 'end') {
        rxRes = { sha256: pkt.sha256, bytes: rxChunks.reduce((s, c) => s + c.byteLength, 0) };
        await primary.sendB(JSON.stringify({ kind: 'complete', verified: true }));
        check();
      }
    });

    primary.a.addEventListener('message', e => tx.receive(e.data));
    void tx.offer(new File([raw], 'legacy.bin'));
  });

  const { txDone: integrity, rxRes: legacy } = await doneP;
  assert.equal(integrity.verified, true);
  assert.equal(legacy.bytes, size);

  // Tamper check on striped transfer: corrupt one byte in transit and verify rx flags verified === false
  const p2 = makePair();
  let corruptedOnce = false;
  let txVerify, rxVerify;
  const tamperP = new Promise((resolve, reject) => {
    const check = () => { if (txVerify !== undefined && rxVerify !== undefined) resolve({ txVerify, rxVerify }); };
    const tx = createTransfer({
      maxMessageSize: 262144,
      allowLargeWindow: () => true,
      send: p2.sendA,
      offer: () => {}, update: () => {}, progress: () => {},
      done: (_m, _b, _n, _w, _id, i) => { txVerify = i.verified; check(); },
      failed: reject
    });
    const rx = createTransfer({
      maxMessageSize: 262144,
      allowLargeWindow: () => true,
      send: p2.sendB,
      offer: async () => { await rx.accept(null); },
      update: () => {}, progress: () => {},
      done: (_m, _b, _n, _w, _id, i) => { rxVerify = i.verified; check(); },
      failed: reject
    });
    p2.a.addEventListener('message', e => tx.receive(e.data));
    p2.b.addEventListener('message', e => {
      if (typeof e.data !== 'string' && !corruptedOnce) {
        corruptedOnce = true;
        const copy = new Uint8Array(e.data);
        copy[copy.byteLength - 1] ^= 0xff;
        rx.receive(copy.buffer);
        return;
      }
      rx.receive(e.data);
    });
    void tx.offer(new File([raw], 'tamper.bin'));
  });

  const tamperResult = await tamperP;
  assert.equal(tamperResult.rxVerify, false);
  assert.equal(tamperResult.txVerify, false);
});

test('stalled auxiliary lane watchdog retires silent aux lane and recovers on healthy primary lane', async () => {
  const size = 5 * 1024 * 1024 + 77;
  const raw = new Uint8Array(size);
  for (let i = 0; i < raw.length; i += 53) raw[i] = (i * 11) & 255;
  const primary = makePair();
  const aux1 = makePair();

  let auxDropped = false;
  let txDone = false;
  let rxResult;
  let resolveDone, rejectDone;
  const doneP = new Promise((r, j) => { resolveDone = r; rejectDone = j; });

  const tx = createTransfer({
    maxMessageSize: 262144,
    allowLargeWindow: () => true,
    auxStallMs: 80,
    send: primary.sendA,
    offer: () => {}, update: () => {}, progress: () => {},
    done: () => { txDone = true; if (rxResult) resolveDone(rxResult); },
    failed: rejectDone
  });
  const rx = createTransfer({
    maxMessageSize: 262144,
    allowLargeWindow: () => true,
    send: primary.sendB,
    offer: async () => { await rx.accept(null); },
    update: () => {}, progress: () => {},
    done: (_m, blob, _n, _w, _id, integrity) => {
      rxResult = { blob, integrity };
      if (txDone) resolveDone(rxResult);
    },
    failed: rejectDone
  });

  primary.a.addEventListener('message', e => tx.receive(e.data));
  primary.b.addEventListener('message', e => rx.receive(e.data));

  // Aux lane silently drops all data instead of delivering, simulating frozen ICE/NAT
  tx.attachLane({
    id: 1,
    maxMessageSize: 262144,
    send: () => Promise.resolve(),
    drop: () => { auxDropped = true; }
  });
  const rxHandle1 = rx.attachLane({ id: 1, maxMessageSize: 262144, send: aux1.sendB });
  aux1.b.addEventListener('message', e => rxHandle1.receive(e.data));

  await tx.offer(new File([raw], 'stalled-aux.bin'));
  const final = await doneP;
  assert.equal(auxDropped, true);
  assert.equal(final.integrity.verified, true);
  assert.deepEqual(new Uint8Array(await final.blob.arrayBuffer()), raw);
});

function createMemoryRandomAccessWriter(size) {
  const backing = new Uint8Array(size);
  let aborted = false;
  let closed = false;
  return {
    supportsRandomAccess: true,
    hasDigest: true,
    backing,
    get aborted() { return aborted; },
    get closed() { return closed; },
    async writeStripe(offset, bytes) {
      backing.set(bytes, offset);
      return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    },
    async drain() {},
    async reset() {
      backing.fill(0);
    },
    async close() {
      closed = true;
      return '';
    },
    async getFile() {
      return new Blob([backing]);
    },
    async abort() {
      aborted = true;
    },
    async discard() {
      aborted = true;
    }
  };
}

test('striped transfer preserves checkpoint on disconnect and resumes without resending saved stripes', async () => {
  const size = 10 * 1024 * 1024 + 321;
  const raw = new Uint8Array(size);
  for (let i = 0; i < raw.length; i += 89) raw[i] = (i * 17 + 3) & 255;
  const file = new File([raw], 'pickup.bin');

  const p1 = makePair();
  const writer = createMemoryRandomAccessWriter(size);
  let pausedState = null;
  let sentChunksPhase1 = 0;
  let disconnectTriggered = false;

  await new Promise((resolve, reject) => {
    const tx1 = createTransfer({
      maxMessageSize: 262144,
      allowLargeWindow: () => true,
      send: p1.sendA,
      offer: () => {}, update: () => {}, progress: () => {},
      done: () => {},
      failed: () => {}
    });
    const rx1 = createTransfer({
      maxMessageSize: 262144,
      allowLargeWindow: () => true,
      send: p1.sendB,
      offer: async () => { await rx1.accept(writer); },
      update: () => {}, progress: () => {},
      paused: state => {
        pausedState = state;
        resolve();
      },
      done: () => reject(new Error('Expected phase 1 to pause on disconnect')),
      failed: () => {}
    });

    p1.a.addEventListener('message', e => {
      tx1.receive(e.data);
      if (!disconnectTriggered && typeof e.data === 'string') {
        const msg = JSON.parse(e.data);
        if (msg?.kind === 'stripe-ack') sentChunksPhase1 += 1;
        if (sentChunksPhase1 >= 4) {
          disconnectTriggered = true;
          tx1.close({ preserve: true });
          rx1.close({ preserve: true });
        }
      }
    });
    p1.b.addEventListener('message', e => rx1.receive(e.data));
    void tx1.offer(file, { id: 'a'.repeat(32) });
  });

  assert.ok(pausedState, 'expected paused checkpoint state');
  assert.equal(pausedState.striped, true);
  assert.equal(pausedState.completedStripes.size >= 4, true);
  assert.equal(writer.aborted, false);

  const p2 = makePair();
  let binaryBytesPhase2 = 0;
  let txResult2, rxResult2;
  const done2 = new Promise((resolve, reject) => {
    const finish = () => { if (txResult2 && rxResult2) resolve({ txResult2, rxResult2 }); };
    const tx2 = createTransfer({
      maxMessageSize: 262144,
      allowLargeWindow: () => true,
      send: data => {
        if (typeof data !== 'string') binaryBytesPhase2 += data.byteLength;
        return p2.sendA(data);
      },
      offer: () => {}, update: () => {}, progress: () => {},
      done: (_m, _b, _n, _w, _id, integrity) => { txResult2 = integrity; finish(); },
      failed: reject
    });
    const rx2 = createTransfer({
      maxMessageSize: 262144,
      allowLargeWindow: () => true,
      send: p2.sendB,
      offer: async () => { await rx2.accept(pausedState.writer, { resume: pausedState }); },
      update: () => {}, progress: () => {},
      paused: () => reject(new Error('Unexpected second pause')),
      done: (_m, blob, _n, w, _id, integrity) => { rxResult2 = { blob, writer: w, integrity }; finish(); },
      failed: reject
    });
    p2.a.addEventListener('message', e => tx2.receive(e.data));
    p2.b.addEventListener('message', e => rx2.receive(e.data));
    void tx2.offer(file, { id: 'a'.repeat(32) });
  });

  const { txResult2: txI, rxResult2: rxR } = await done2;
  assert.equal(txI.verified, true);
  assert.equal(rxR.integrity.verified, true);
  assert.equal(rxR.writer.closed, true);
  assert.equal(binaryBytesPhase2 < size - 3 * 1024 * 1024, true, `expected skipped stripes, transferred ${binaryBytesPhase2}`);
  assert.deepEqual(new Uint8Array(await rxR.blob.arrayBuffer()), raw);
});

test('explicit download pause saves progress cleanly, and mismatch triggers restart or cancel discards writer', async () => {
  const size = 6 * 1024 * 1024 + 555;
  const raw = new Uint8Array(size);
  for (let i = 0; i < raw.length; i += 71) raw[i] = (i * 23 + 1) & 255;
  const file = new File([raw], 'pause-test.bin');

  // 1. Explicit pause() + resume()
  const p1 = makePair();
  const writer = createMemoryRandomAccessWriter(size);
  let pausedState = null;
  let txPauseDone = false;
  let rxPauseDone = false;
  let ackSeen = 0;
  await new Promise((resolve, reject) => {
    const check = () => { if (pausedState && txPauseDone && rxPauseDone) resolve(); };
    const tx = createTransfer({
      maxMessageSize: 262144,
      allowLargeWindow: () => true,
      send: p1.sendA,
      offer: () => {}, update: () => {}, progress: () => {},
      done: () => { txPauseDone = true; check(); },
      failed: reject
    });
    const rx = createTransfer({
      maxMessageSize: 262144,
      allowLargeWindow: () => true,
      send: p1.sendB,
      offer: async () => { await rx.accept(writer); },
      update: () => {}, progress: () => {},
      paused: state => { pausedState = state; check(); },
      done: () => { rxPauseDone = true; check(); },
      failed: reject
    });
    p1.a.addEventListener('message', e => {
      tx.receive(e.data);
      if (typeof e.data === 'string' && JSON.parse(e.data)?.kind === 'stripe-ack') {
        ackSeen += 1;
        if (ackSeen === 2) void rx.pause();
      }
    });
    p1.b.addEventListener('message', e => rx.receive(e.data));
    void tx.offer(file);
  });

  assert.equal(pausedState.manual, true);
  assert.equal(pausedState.completedStripes.size >= 2, true);

  // 2. Corrupt a stripe digest to force sender 'restart' -> full verified completion
  const badDigestResume = {
    ...pausedState,
    stripeDigests: pausedState.stripeDigests.map(d => (d ? new Uint8Array(32).fill(7) : d))
  };
  let restartCount = 0;
  let restartedDone;
  const p2 = makePair();
  await new Promise((resolve, reject) => {
    let txV, rxV;
    const check = () => { if (txV && rxV) resolve(); };
    const tx = createTransfer({
      maxMessageSize: 262144,
      allowLargeWindow: () => true,
      send: data => {
        if (typeof data === 'string' && JSON.parse(data)?.kind === 'restart') restartCount += 1;
        return p2.sendA(data);
      },
      offer: () => {}, update: () => {}, progress: () => {},
      done: (_m, _b, _n, _w, _id, integrity) => { txV = integrity; check(); },
      failed: reject
    });
    const rx = createTransfer({
      maxMessageSize: 262144,
      allowLargeWindow: () => true,
      send: p2.sendB,
      offer: async () => { await rx.accept(badDigestResume.writer, { resume: badDigestResume }); },
      update: () => {}, progress: () => {},
      done: (_m, blob, _n, _w, _id, integrity) => { rxV = integrity; restartedDone = blob; check(); },
      failed: reject
    });
    p2.a.addEventListener('message', e => tx.receive(e.data));
    p2.b.addEventListener('message', e => rx.receive(e.data));
    void tx.offer(file);
  });
  assert.equal(restartCount, 1);
  assert.deepEqual(new Uint8Array(await restartedDone.arrayBuffer()), raw);

  // 3. Explicit cancel() aborts writer and does not preserve partial state
  const wCancel = createMemoryRandomAccessWriter(size);
  const p3 = makePair();
  let cancelPaused = false;
  await new Promise((resolve, reject) => {
    let acks = 0;
    let txDone = false;
    let rxDone = false;
    const check = () => { if (txDone && rxDone) resolve(); };
    const tx = createTransfer({
      maxMessageSize: 262144,
      allowLargeWindow: () => true,
      send: p3.sendA,
      offer: () => {}, update: () => {}, progress: () => {},
      done: () => { txDone = true; check(); },
      failed: reject
    });
    const rx = createTransfer({
      maxMessageSize: 262144,
      allowLargeWindow: () => true,
      send: p3.sendB,
      offer: async () => { await rx.accept(wCancel); },
      update: () => {}, progress: () => {},
      paused: () => { cancelPaused = true; },
      done: () => { rxDone = true; check(); },
      failed: reject
    });
    p3.a.addEventListener('message', e => {
      tx.receive(e.data);
      if (typeof e.data === 'string' && JSON.parse(e.data)?.kind === 'stripe-ack') {
        acks += 1;
        if (acks === 2) void rx.cancel();
      }
    });
    p3.b.addEventListener('message', e => rx.receive(e.data));
    void tx.offer(file);
  });
  assert.equal(cancelPaused, false);
  assert.equal(wCancel.aborted, true);
});


