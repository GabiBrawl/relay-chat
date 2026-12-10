import { createSha256 } from './sha256.mjs?v=sw-1';

const chunkSize = 16 * 1024;
const previousChunkLimit = 64 * 1024;
const maxChunkSize = 256 * 1024;
const maxStripedChunkSize = 128 * 1024;
const chunkSizes = [maxChunkSize, maxChunkSize / 2, previousChunkLimit, previousChunkLimit / 2, chunkSize];
const readBatchSize = 2 * 1024 * 1024;
const fastDigestLimit = 64 * 1024 * 1024;
export const memoryLimit = 256 * 1024 * 1024;
const ackInterval = chunkSize * 16;
const transferWindow = ackInterval * 8;
const previousDirectWindow = 16 * 1024 * 1024;
const directTransferWindow = 32 * 1024 * 1024;
const stallTimeoutMs = 60000;
const digestSampleSize = 64 * 1024;
const idPattern = /^[a-f0-9]{16,64}$/;
const stripeHeaderBytes = 8;
const maxLanesLimit = 6;
const minStripeSize = 1024 * 1024;
const maxStripeSize = 2 * 1024 * 1024;
const maxPerLaneInFlight = 3;
const auxStallTimeoutMs = 10000;
const encode = new TextEncoder();

export function targetLanesForSize(size) {
  if (!Number.isFinite(size) || size < 8 * 1024 * 1024) return 1;
  if (size < 32 * 1024 * 1024) return 2;
  if (size < 128 * 1024 * 1024) return 4;
  return maxLanesLimit;
}

export function stripeSizeForSize(size) {
  if (!Number.isFinite(size) || size < 64 * 1024 * 1024) return minStripeSize;
  return maxStripeSize;
}

function fileName(value) {
  return value.replace(/[\\/\x00-\x1f\x7f]/g, '_').trim().slice(0, 255) || 'download';
}

function fnvHex(bytes) {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < bytes.length; i += 1) {
    h1 ^= bytes[i];
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= bytes[i] ^ (i & 255);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return ((h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0')).repeat(2);
}

function bytesToHex(bytes) {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

function stripeLength(index, size, stripeSize) {
  const start = index * stripeSize;
  return Math.min(stripeSize, Math.max(0, size - start));
}

function encodeStripeBitset(completedStripes, totalStripes) {
  const bytes = new Uint8Array(Math.ceil(totalStripes / 8));
  for (const index of completedStripes) {
    if (index >= 0 && index < totalStripes) {
      bytes[index >> 3] |= 1 << (index & 7);
    }
  }
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function decodeStripeBitset(encoded, totalStripes) {
  const set = new Set();
  if (typeof encoded !== 'string' || !encoded) return set;
  let bin;
  try {
    bin = atob(encoded);
  } catch {
    return set;
  }
  const maxBytes = Math.ceil(totalStripes / 8);
  if (bin.length > maxBytes) return set;
  for (let byteIdx = 0; byteIdx < bin.length; byteIdx += 1) {
    const val = bin.charCodeAt(byteIdx);
    if (!val) continue;
    for (let bit = 0; bit < 8; bit += 1) {
      if (val & (1 << bit)) {
        const idx = (byteIdx << 3) + bit;
        if (idx < totalStripes) set.add(idx);
      }
    }
  }
  return set;
}

async function shaHex(bytes) {
  if (globalThis.crypto?.subtle) {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).slice(0, 16).join('');
  }
  return fnvHex(bytes);
}

async function sha256Bytes(bytes) {
  if (globalThis.crypto?.subtle) {
    return new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes));
  }
  const hasher = createSha256();
  hasher.update(bytes);
  const hex = hasher.digestHex();
  return Uint8Array.from(hex.match(/../g), byte => parseInt(byte, 16));
}

async function stripedRootDigest(fileSize, stripeSize, digests) {
  const prefix = encode.encode('relay-chat-striped-v1\0');
  const totalBytes = prefix.byteLength + 12 + digests.length * 32;
  const payload = new Uint8Array(totalBytes);
  payload.set(prefix, 0);
  const view = new DataView(payload.buffer);
  view.setBigUint64(prefix.byteLength, BigInt(fileSize));
  view.setUint32(prefix.byteLength + 8, stripeSize);
  let pos = prefix.byteLength + 12;
  for (const digest of digests) {
    if (!(digest instanceof Uint8Array) || digest.byteLength !== 32) {
      throw new Error('Missing stripe verification digest.');
    }
    payload.set(digest, pos);
    pos += 32;
  }
  return bytesToHex(await sha256Bytes(payload));
}

function negotiateChunkBytes(maxMessageSize, peerLimit, cap = maxChunkSize) {
  const limit = Math.max(1024, Math.min(maxMessageSize || chunkSize, peerLimit));
  if (limit >= chunkSize) return Math.min(cap, limit);
  return chunkSizes.find(value => value <= limit) ?? limit;
}

export async function fileFingerprint(file) {
  const headEnd = Math.min(file.size, digestSampleSize);
  const tailStart = Math.max(headEnd, file.size - digestSampleSize);
  const [head, tail] = await Promise.all([
    headEnd > 0 ? file.slice(0, headEnd).arrayBuffer() : Promise.resolve(new ArrayBuffer(0)),
    tailStart < file.size ? file.slice(tailStart, file.size).arrayBuffer() : Promise.resolve(new ArrayBuffer(0))
  ]);
  const meta = encode.encode(`${fileName(file.name)}\0${file.size}\0${file.lastModified ?? 0}\0`);
  const combined = new Uint8Array(meta.byteLength + head.byteLength + tail.byteLength);
  combined.set(meta, 0);
  combined.set(new Uint8Array(head), meta.byteLength);
  combined.set(new Uint8Array(tail), meta.byteLength + head.byteLength);
  return shaHex(combined);
}

export async function sliceDigest(blob, offset) {
  if (!blob || offset <= 0) return '';
  const start = Math.max(0, offset - digestSampleSize);
  const bytes = new Uint8Array(await blob.slice(start, offset).arrayBuffer());
  return shaHex(bytes);
}

async function hashBlobPrefix(hasher, blob, limit) {
  for (let pos = 0; pos < limit;) {
    const end = Math.min(limit, pos + digestSampleSize);
    hasher.update(new Uint8Array(await blob.slice(pos, end).arrayBuffer()));
    pos = end;
  }
}

function parseBatch(batch) {
  if (!batch || typeof batch !== 'object') return null;
  if (!Number.isSafeInteger(batch.index) || !Number.isSafeInteger(batch.total) ||
      !Number.isSafeInteger(batch.totalSize) || batch.index < 1 || batch.total < 1 ||
      batch.index > batch.total || batch.totalSize < 0) return null;
  return { index: batch.index, total: batch.total, totalSize: batch.totalSize };
}

export function createTransfer({
  send, update, offer, progress, done, failed, paused, maxMessageSize = chunkSize,
  allowLargeWindow = () => false, requestLanes, auxStallMs = auxStallTimeoutMs
}) {
  let active;
  let closed = false;
  let queue = Promise.resolve();
  let wireQueue = Promise.resolve();
  let cancelling = false;
  let cancelTimer;
  let pausing = false;
  let pauseTimer;
  let queuedBytes = 0;

  const lanes = new Map();
  lanes.set(0, { id: 0, maxMessageSize, send, closed: false, lastActivityAt: 0 });

  function activeLaneCount() {
    let count = 0;
    for (const lane of lanes.values()) {
      if (!lane.closed) count += 1;
    }
    return Math.max(1, count);
  }

  function write(data) {
    const operation = wireQueue.then(() => {
      if (closed) throw new Error('The transfer ended.');
      return send(data);
    });
    wireQueue = operation.catch(() => {});
    return operation;
  }

  function control(kind, fields = {}) {
    return write(JSON.stringify({ kind, ...fields }));
  }

  function canCancel() {
    return !closed && (active?.type === 'receiving' && !active.committing ||
      active?.type === 'sending' && active.started && !active.finished);
  }

  function canPause() {
    return !closed && active?.type === 'receiving' && !active.committing && !cancelling;
  }

  function notify(transfer) {
    if (!transfer?.waiters?.length) return;
    const waiters = transfer.waiters.splice(0);
    for (const wake of waiters) wake();
  }

  function release(transfer, error, { preserve = false, manual = false } = {}) {
    if (!transfer) return;
    clearTimeout(transfer.timer);
    clearInterval(transfer.watchdogTimer);
    if (active === transfer) active = undefined;
    if (preserve && transfer.type === 'receiving' && !transfer.committing && transfer.striped &&
        (transfer.writer?.supportsRandomAccess || transfer.stripeSlots)) {
      const verifiedCompleted = new Set();
      let verifiedBytes = 0;
      for (const index of transfer.completedStripes) {
        const digest = transfer.stripeDigests[index];
        if (digest instanceof Uint8Array && digest.byteLength === 32) {
          verifiedCompleted.add(index);
          verifiedBytes += stripeLength(index, transfer.size, transfer.stripeSize);
        }
      }
      if (verifiedCompleted.size > 0 && verifiedBytes > 0) {
        transfer.preserving = true;
        const writer = transfer.writer;
        transfer.writer = undefined;
        paused?.({
          striped: true,
          manual,
          id: transfer.id || '',
          fp: transfer.fingerprint || '',
          name: transfer.name,
          size: transfer.size,
          stripeSize: transfer.stripeSize,
          totalStripes: transfer.totalStripes,
          completedStripes: verifiedCompleted,
          stripeDigests: transfer.stripeDigests,
          stripeSlots: transfer.stripeSlots || null,
          received: verifiedBytes,
          writer: writer || null
        });
        transfer.stripeSlots = undefined;
      } else if (transfer.writer) {
        const writer = transfer.writer;
        transfer.writer = undefined;
        void writer.abort().catch(() => {});
      }
    } else if (preserve && transfer.type === 'receiving' && !transfer.committing &&
        transfer.received > 0 && !transfer.striped && (transfer.writer?.pause || transfer.chunks)) {
      const writer = transfer.writer;
      transfer.writer = undefined;
      if (writer?.pause) void writer.pause().catch(() => {});
      paused?.({
        striped: false,
        manual,
        id: transfer.id || '',
        fp: transfer.fingerprint || '',
        name: transfer.name,
        size: transfer.size,
        received: transfer.received,
        chunks: transfer.chunks || null
      });
      transfer.chunks = undefined;
    } else if (transfer.writer) {
      const writer = transfer.writer;
      transfer.writer = undefined;
      void writer.abort().catch(() => {});
    }
    transfer.error = error;
    notify(transfer);
  }

  function fail(error) {
    if (closed) return;
    clearTimeout(cancelTimer);
    cancelling = false;
    release(active, error, { preserve: true });
    failed(error);
  }

  function arm(transfer) {
    clearTimeout(transfer.timer);
    if (closed || active !== transfer) return;
    transfer.timer = setTimeout(() => {
      if (active === transfer) fail(new Error('The transfer stalled. Check the connection and try again.'));
    }, stallTimeoutMs);
  }

  function waitFor(transfer, ready) {
    if (ready()) return Promise.resolve();
    return new Promise((resolve, reject) => {
      transfer.waiters ??= [];
      const check = () => {
        if (closed || active !== transfer) {
          reject(transfer.error ?? new Error('The transfer ended.'));
          return;
        }
        if (ready()) resolve();
        else transfer.waiters.push(check);
      };
      transfer.waiters.push(check);
    });
  }

  function requireActive(type) {
    if (active?.type !== type) throw new Error('Unexpected transfer message.');
    return active;
  }

  async function sendSlices(transfer, baseOffset, batch) {
    const pipeline = [];
    const maxPipeline = 6;
    for (let start = 0; start < batch.byteLength;) {
      if (closed || active !== transfer) return;
      const bytes = batch.subarray(start, start + transfer.chunkBytes);
      const end = baseOffset + start + bytes.byteLength;
      if (end - transfer.ack > transfer.window) {
        if (pipeline.length) {
          await Promise.all(pipeline.splice(0));
          if (closed || active !== transfer) return;
        }
        await waitFor(transfer, () => end - transfer.ack <= transfer.window);
        transfer.window = Math.min(transfer.window * 2, transfer.windowLimit);
        continue;
      }
      transfer.sent = end;
      const op = write(bytes);
      void op.catch(() => {});
      pipeline.push(op);
      if (pipeline.length >= maxPipeline) await pipeline.shift();
      start += bytes.byteLength;
    }
    if (pipeline.length) await Promise.all(pipeline);
  }

  async function pumpLinear(transfer) {
    try {
      const { file } = transfer;
      let sha256;
      if (transfer.sent === 0 && file.size <= fastDigestLimit && globalThis.crypto?.subtle) {
        const full = new Uint8Array(await file.arrayBuffer());
        if (closed || active !== transfer) return;
        if (full.byteLength !== file.size) throw new Error('Could not read the file.');
        const digestPromise = globalThis.crypto.subtle.digest('SHA-256', full);
        await sendSlices(transfer, 0, full);
        if (closed || active !== transfer) return;
        if (transfer.ack < file.size) await waitFor(transfer, () => transfer.ack === file.size);
        if (closed || active !== transfer) return;
        sha256 = Array.from(new Uint8Array(await digestPromise), b => b.toString(16).padStart(2, '0')).join('');
      } else {
        const hasher = createSha256();
        if (transfer.sent > 0) {
          await hashBlobPrefix(hasher, file, transfer.sent);
          if (closed || active !== transfer) return;
        }
        let offset = transfer.sent;
        let nextRead = offset < file.size
          ? file.slice(offset, Math.min(file.size, offset + readBatchSize)).arrayBuffer()
          : null;
        while (offset < file.size && !closed && active === transfer) {
          const batchEnd = Math.min(file.size, offset + readBatchSize);
          const batch = new Uint8Array(await nextRead);
          if (closed || active !== transfer) return;
          if (batch.byteLength !== batchEnd - offset) throw new Error('Could not read the file.');
          nextRead = batchEnd < file.size
            ? file.slice(batchEnd, Math.min(file.size, batchEnd + readBatchSize)).arrayBuffer()
            : null;
          hasher.update(batch);
          await sendSlices(transfer, offset, batch);
          offset = batchEnd;
        }
        if (closed || active !== transfer) return;
        if (transfer.ack < file.size) await waitFor(transfer, () => transfer.ack === file.size);
        if (closed || active !== transfer) return;
        sha256 = hasher.digestHex();
      }
      transfer.sha256 = sha256;
      transfer.finished = true;
      update('Verifying SHA-256 and saving…');
      await control('end', { sha256 });
      await waitFor(transfer, () => transfer.confirmed);
      if (closed || active !== transfer) return;
      const verified = transfer.verified !== false;
      const transferId = transfer.id;
      release(transfer);
      progress(file.size, file.size);
      done(`Sent ${file.name}.`, null, file.name, null, transferId, { sha256, verified });
    } catch (error) {
      if (active === transfer) fail(error);
    }
  }

  function startStripedLane(transfer, lane) {
    if (lane.activeTransfer === transfer || lane.closed || closed || active !== transfer) return;
    lane.activeTransfer = transfer;
    lane.lastActivityAt = Date.now();

    const { file, stripeSize, totalStripes } = transfer;
    const maxPayload = Math.max(
      1024,
      negotiateChunkBytes(lane.maxMessageSize, transfer.peerLimit, maxStripedChunkSize) - stripeHeaderBytes
    );

    function readStripe(index) {
      if (transfer.readCache.has(index)) return transfer.readCache.get(index);
      const start = index * stripeSize;
      const end = Math.min(file.size, start + stripeSize);
      const promise = file.slice(start, end).arrayBuffer().then(buf => {
        const bytes = new Uint8Array(buf);
        if (bytes.byteLength !== end - start) throw new Error('Could not read the file.');
        return bytes;
      });
      transfer.readCache.set(index, promise);
      return promise;
    }

    function prefetchAround() {
      const lookahead = Math.min(totalStripes, transfer.nextStripe + Math.max(3, lanes.size + 2));
      for (let i = transfer.nextStripe; i < lookahead; i += 1) {
        if (!transfer.readCache.has(i) && !transfer.ackedStripes.has(i)) void readStripe(i).catch(() => {});
      }
    }

    function laneInFlightCount() {
      let count = 0;
      for (const item of transfer.inFlightStripes.values()) {
        if (item.laneId === lane.id) count += 1;
      }
      return count;
    }

    (async () => {
      while (!closed && active === transfer && !lane.closed) {
        await waitFor(transfer, () => lane.closed ||
          transfer.ackedStripes.size === totalStripes || (
            (transfer.retryStripes.length > 0 || transfer.nextStripe < totalStripes) &&
            laneInFlightCount() < maxPerLaneInFlight
          ));

        if (closed || active !== transfer || lane.closed || transfer.ackedStripes.size === totalStripes) break;

        let index;
        if (transfer.retryStripes.length) {
          index = transfer.retryStripes.shift();
        } else {
          while (transfer.nextStripe < totalStripes && transfer.ackedStripes.has(transfer.nextStripe)) {
            transfer.nextStripe += 1;
          }
          if (transfer.nextStripe < totalStripes) index = transfer.nextStripe++;
          else continue;
        }

        if (transfer.ackedStripes.has(index)) continue;
        transfer.inFlightStripes.set(index, { laneId: lane.id, assignedAt: Date.now() });
        lane.lastActivityAt = Date.now();
        prefetchAround();

        let bytes;
        try {
          bytes = await readStripe(index);
        } catch (error) {
          transfer.inFlightStripes.delete(index);
          throw error;
        } finally {
          transfer.readCache.delete(index);
        }

        if (closed || active !== transfer || lane.closed) {
          if (!transfer.ackedStripes.has(index)) {
            transfer.inFlightStripes.delete(index);
            transfer.retryStripes.push(index);
            notify(transfer);
          }
          break;
        }

        if (!transfer.stripeDigests[index]) {
          transfer.stripeDigests[index] = sha256Bytes(bytes);
          void transfer.stripeDigests[index].catch(() => {});
        }

        try {
          const pipeline = [];
          const maxPipeline = 6;
          for (let pos = 0; pos < bytes.byteLength;) {
            if (closed || active !== transfer || lane.closed) throw new Error('Lane closed');
            const len = Math.min(maxPayload, bytes.byteLength - pos);
            const packet = new Uint8Array(stripeHeaderBytes + len);
            const view = new DataView(packet.buffer);
            view.setUint32(0, index);
            view.setUint32(4, pos);
            packet.set(bytes.subarray(pos, pos + len), stripeHeaderBytes);
            pos += len;
            const op = lane.send(packet);
            void op.catch(() => {});
            pipeline.push(op);
            if (pipeline.length >= maxPipeline) {
              await pipeline.shift();
              lane.lastActivityAt = Date.now();
            }
          }
          if (pipeline.length) await Promise.all(pipeline);
          lane.lastActivityAt = Date.now();
          arm(transfer);
        } catch (err) {
          if (active === transfer && !closed) {
            if (lane.id === 0) throw err;
            retireAuxLane(transfer, lane);
          }
          break;
        }
      }
    })().catch(error => {
      if (active === transfer) fail(error);
    }).finally(() => {
      if (lane.activeTransfer === transfer) lane.activeTransfer = undefined;
    });
  }

  function retireAuxLane(transfer, lane) {
    if (!lane || lane.id <= 0 || lane.closed) return;
    lane.closed = true;
    lanes.delete(lane.id);
    if (transfer && active === transfer && transfer.striped) {
      for (const [stripeIndex, item] of [...transfer.inFlightStripes.entries()]) {
        if (item.laneId === lane.id && !transfer.ackedStripes.has(stripeIndex)) {
          transfer.inFlightStripes.delete(stripeIndex);
          transfer.retryStripes.push(stripeIndex);
        }
      }
      notify(transfer);
    }
    try { lane.drop?.(); } catch {}
  }

  async function pumpStriped(transfer, initialAcked = null, needsRestart = false) {
    try {
      if (needsRestart) {
        transfer.restarted = false;
        await control('restart');
        await waitFor(transfer, () => transfer.restarted);
        if (closed || active !== transfer) return;
      }
      if (transfer.requestedLanes > 1 && (!initialAcked || initialAcked.size < transfer.totalStripes)) {
        void requestLanes?.(transfer.requestedLanes);
      }
      const { file, stripeSize, totalStripes } = transfer;
      transfer.readCache = new Map();
      transfer.nextStripe = 0;
      transfer.retryStripes = [];
      transfer.inFlightStripes = new Map();
      transfer.ackedStripes = initialAcked ? new Set(initialAcked) : new Set();
      let initialAckedBytes = 0;
      for (const idx of transfer.ackedStripes) initialAckedBytes += stripeLength(idx, file.size, stripeSize);
      transfer.ackedBytes = initialAckedBytes;
      transfer.peerReceived = initialAckedBytes;
      transfer.stripeDigests = new Array(totalStripes);

      const preAcked = [...transfer.ackedStripes];
      if (preAcked.length) {
        progress(initialAckedBytes, file.size, { lanes: activeLaneCount() });
        let cursor = 0;
        const workers = Array.from({ length: Math.min(4, preAcked.length) }, async () => {
          while (cursor < preAcked.length && !closed && active === transfer) {
            const idx = preAcked[cursor++];
            const start = idx * stripeSize;
            const end = Math.min(file.size, start + stripeSize);
            const buf = new Uint8Array(await file.slice(start, end).arrayBuffer());
            if (closed || active !== transfer) return;
            transfer.stripeDigests[idx] = await sha256Bytes(buf);
          }
        });
        transfer.preAckedDigestWork = Promise.all(workers);
      }

      const rampStartedAt = Date.now();
      let lastRampCheckAt = rampStartedAt;
      const watchdogStepMs = Math.min(1000, Math.max(20, Math.floor(auxStallMs / 4)));
      transfer.watchdogTimer = setInterval(() => {
        if (closed || active !== transfer) return;
        const now = Date.now();
        for (const lane of [...lanes.values()]) {
          if (lane.id <= 0 || lane.closed) continue;
          const hasStuck = [...transfer.inFlightStripes.values()].some(
            item => item.laneId === lane.id && now - item.assignedAt > auxStallMs
          );
          if (hasStuck && now - lane.lastActivityAt > auxStallMs) {
            retireAuxLane(transfer, lane);
          }
        }
        if (transfer.requestedLanes < transfer.maxNegotiatedLanes && now - lastRampCheckAt >= 1000) {
          lastRampCheckAt = now;
          const rampElapsed = now - rampStartedAt;
          const progressedBytes = Math.max(transfer.ackedBytes, transfer.peerReceived || 0) - initialAckedBytes;
          if (rampElapsed >= 1000 && progressedBytes > 0) {
            const rate = progressedBytes * 1000 / rampElapsed;
            const remaining = file.size - Math.max(transfer.ackedBytes, transfer.peerReceived || 0);
            let nextDesired = transfer.requestedLanes;
            if (nextDesired < 4 && rate >= 4 * 1024 * 1024 && remaining >= 16 * 1024 * 1024) {
              nextDesired = Math.min(transfer.maxNegotiatedLanes, 4);
            } else if (nextDesired >= 4 && nextDesired < 6 && rate >= 15 * 1024 * 1024 && remaining >= 64 * 1024 * 1024) {
              nextDesired = Math.min(transfer.maxNegotiatedLanes, 6);
            }
            if (nextDesired > transfer.requestedLanes) {
              transfer.requestedLanes = nextDesired;
              void requestLanes?.(nextDesired);
            }
          }
        }
      }, watchdogStepMs);

      for (const lane of lanes.values()) startStripedLane(transfer, lane);

      await waitFor(transfer, () => transfer.ackedStripes.size === totalStripes);
      clearInterval(transfer.watchdogTimer);
      if (closed || active !== transfer) return;

      if (transfer.preAckedDigestWork) await transfer.preAckedDigestWork;
      const digests = await Promise.all(transfer.stripeDigests);
      if (closed || active !== transfer) return;
      const sha256 = await stripedRootDigest(file.size, stripeSize, digests);
      if (closed || active !== transfer) return;

      transfer.sha256 = sha256;
      transfer.finished = true;
      update('Verifying SHA-256 and saving…');
      await control('end', { sha256 });
      await waitFor(transfer, () => transfer.confirmed);
      if (closed || active !== transfer) return;

      const verified = transfer.verified !== false;
      const transferId = transfer.id;
      release(transfer);
      progress(file.size, file.size, { lanes: activeLaneCount() });
      done(`Sent ${file.name}.`, null, file.name, null, transferId, { sha256, verified });
    } catch (error) {
      if (active === transfer) fail(error);
    }
  }

  function handleStripedChunk(transfer, data, laneId) {
    if (cancelling) return;
    const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : data;
    if (!ArrayBuffer.isView(bytes) || bytes.byteLength <= stripeHeaderBytes || bytes.byteLength > maxChunkSize) {
      throw new Error('Invalid file chunk.');
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const stripeIndex = view.getUint32(0);
    const offsetInStripe = view.getUint32(4);
    if (stripeIndex >= transfer.totalStripes) throw new Error('Invalid file stripe.');

    const stripeOffset = stripeIndex * transfer.stripeSize;
    const expectedLen = Math.min(transfer.stripeSize, transfer.size - stripeOffset);
    const payload = bytes.subarray(stripeHeaderBytes);
    if (offsetInStripe + payload.byteLength > expectedLen) throw new Error('Invalid file chunk.');

    if (transfer.receivedStripes.has(stripeIndex)) return;

    let entry = transfer.activeStripes.get(stripeIndex);
    if (entry && offsetInStripe === 0 && entry.ownerLane !== laneId) {
      transfer.bufferedStripeBytes -= entry.received;
      entry.received = 0;
      entry.ownerLane = laneId;
    }
    if (!entry) {
      if (offsetInStripe !== 0) return;
      entry = { buf: new Uint8Array(expectedLen), length: expectedLen, received: 0, ownerLane: laneId };
      transfer.activeStripes.set(stripeIndex, entry);
    }
    if (entry.ownerLane !== laneId || offsetInStripe !== entry.received) {
      if (entry.ownerLane !== laneId) return;
      throw new Error('Out-of-order file chunk.');
    }

    entry.buf.set(payload, offsetInStripe);
    entry.received += payload.byteLength;
    transfer.bufferedStripeBytes += payload.byteLength;
    transfer.reportedReceived = Math.max(
      transfer.reportedReceived,
      Math.min(transfer.size, transfer.received + transfer.bufferedStripeBytes)
    );
    arm(transfer);
    const lanesNow = activeLaneCount();
    const now = performance.now();
    if (now - (transfer.lastRxProgressAt || 0) >= 80 || entry.received === entry.length) {
      transfer.lastRxProgressAt = now;
      progress(transfer.reportedReceived, transfer.size, { lanes: lanesNow });
    }
    if (transfer.reportedReceived < transfer.size && now - transfer.lastRxTickAt >= 400) {
      transfer.lastRxTickAt = now;
      void control('rx-tick', { bytes: transfer.reportedReceived, lanes: lanesNow }).catch(() => {});
    }

    if (entry.received < entry.length) return;

    transfer.activeStripes.delete(stripeIndex);
    transfer.receivedStripes.add(stripeIndex);
    transfer.bufferedStripeBytes -= entry.length;
    transfer.received += entry.length;
    transfer.reportedReceived = Math.max(transfer.reportedReceived, transfer.received);
    progress(transfer.reportedReceived, transfer.size, { lanes: lanesNow });

    const task = (async () => {
      let digest;
      if (transfer.writer?.writeStripe) {
        digest = await transfer.writer.writeStripe(stripeOffset, entry.buf);
        if (!transfer.preserving && (closed || active !== transfer)) return;
        transfer.stripeDigests[stripeIndex] = digest;
        transfer.completedStripes.add(stripeIndex);
        if (closed || active !== transfer) return;
        await transfer.writer.drain?.();
      } else if (transfer.writer) {
        await transfer.writer.write(entry.buf);
        digest = await sha256Bytes(entry.buf);
        if (!transfer.preserving && (closed || active !== transfer)) return;
        transfer.stripeDigests[stripeIndex] = digest;
        transfer.completedStripes.add(stripeIndex);
      } else {
        transfer.stripeSlots[stripeIndex] = entry.buf;
        digest = await sha256Bytes(entry.buf);
        if (!transfer.preserving && (closed || active !== transfer)) return;
        transfer.stripeDigests[stripeIndex] = digest;
        transfer.completedStripes.add(stripeIndex);
      }
      if (closed || active !== transfer) return;
      await control('stripe-ack', { index: stripeIndex, bytes: entry.length });
    })();
    transfer.pendingWrites.add(task);
    void task.catch(fail).finally(() => transfer.pendingWrites.delete(task));
  }

  async function onMessage(data) {
    if (closed) return;
    if (typeof data !== 'string') {
      if (cancelling || pausing) return;
      const transfer = requireActive('receiving');
      if (transfer.striped) {
        handleStripedChunk(transfer, data, 0);
        return;
      }
      const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : data;
      if (!ArrayBuffer.isView(bytes) || !bytes.byteLength || bytes.byteLength > maxChunkSize ||
          transfer.received + bytes.byteLength > transfer.size) throw new Error('Invalid file chunk.');
      arm(transfer);
      if (transfer.writer) {
        try {
          await transfer.writer.write(bytes);
        } catch (error) {
          if (active === transfer) throw error;
          return;
        }
      } else transfer.chunks.push(bytes);
      if (closed || active !== transfer) return;
      transfer.hasher?.update(bytes);
      transfer.received += bytes.byteLength;
      transfer.sinceAck = (transfer.sinceAck ?? 0) + bytes.byteLength;
      progress(transfer.received, transfer.size);
      if (transfer.sinceAck >= ackInterval || transfer.received === transfer.size) {
        await transfer.writer?.flush?.();
        if (closed || active !== transfer) return;
        transfer.sinceAck = 0;
        await control('ack', { bytes: transfer.received });
      }
      return;
    }

    if (data.length > 16384) throw new Error('Invalid transfer message.');
    const packet = JSON.parse(data);
    if (packet?.kind === 'cancel') {
      if (!active && !cancelling) return;
      release(active, new Error('The other device cancelled the transfer.'));
      await control('cancelled');
      if (!cancelling) done('The other device cancelled the transfer.');
      return;
    }
    if (packet?.kind === 'pause') {
      if (active?.type === 'sending') {
        release(active, new Error('The receiver paused the download.'));
        await control('paused').catch(() => {});
        done('The receiver paused the download.');
      } else if (!cancelling) {
        await control('paused').catch(() => {});
      }
      return;
    }
    if (pausing) {
      clearTimeout(pauseTimer);
      pausing = false;
      if (packet?.kind === 'paused' || packet?.kind !== 'offer') return;
    }
    if (cancelling) {
      if (packet?.kind === 'cancelled') {
        clearTimeout(cancelTimer);
        cancelling = false;
        done('Transfer cancelled.');
      }
      return;
    }
    switch (packet?.kind) {
      case 'offer': {
        if (typeof packet.name !== 'string' || !Number.isSafeInteger(packet.size) || packet.size < 0) {
          throw new Error('Invalid file offer.');
        }
        if (active) {
          await control('reject');
          return;
        }
        const id = typeof packet.id === 'string' && idPattern.test(packet.id) ? packet.id : '';
        const fp = typeof packet.fp === 'string' && idPattern.test(packet.fp) ? packet.fp : id;
        const batch = parseBatch(packet.batch);
        const requestedLanes = Number.isSafeInteger(packet.targetLanes) && packet.targetLanes > 1
          ? Math.min(maxLanesLimit, packet.targetLanes) : 1;
        active = {
          type: 'offered',
          name: fileName(packet.name),
          size: packet.size,
          id,
          fingerprint: fp,
          batch,
          autoResume: Boolean(packet.autoResume),
          peerStriped: Boolean(packet.striped) && packet.size > 0,
          targetLanes: requestedLanes
        };
        offer(active.name, active.size, { id: active.id, fp: active.fingerprint, batch: active.batch, autoResume: active.autoResume });
        return;
      }
      case 'accept': {
        const transfer = requireActive('sending');
        if (transfer.started) throw new Error('Unexpected file acceptance.');
        transfer.started = true;
        const peerLimit = packet.maxChunkBytes === maxChunkSize ? maxChunkSize
          : packet.chunkBytes === previousChunkLimit ? previousChunkLimit : chunkSize;
        transfer.peerLimit = peerLimit;
        transfer.chunkBytes = negotiateChunkBytes(maxMessageSize, peerLimit, maxStripedChunkSize);

        if (packet.striped && transfer.file.size > 0 && Number.isSafeInteger(packet.stripeSize) &&
            packet.stripeSize >= minStripeSize && packet.stripeSize <= maxStripeSize) {
          transfer.striped = true;
          transfer.stripeSize = packet.stripeSize;
          transfer.totalStripes = Math.ceil(transfer.file.size / packet.stripeSize);
          const expectedStripeSize = stripeSizeForSize(transfer.file.size);
          let initialAcked = null;
          let needsRestart = false;
          if (typeof packet.haveStripes === 'string' && Number.isSafeInteger(packet.sampleStripe) &&
              typeof packet.sampleHash === 'string') {
            let validResume = false;
            if (packet.stripeSize === expectedStripeSize && packet.sampleStripe >= 0 &&
                packet.sampleStripe < transfer.totalStripes) {
              const start = packet.sampleStripe * expectedStripeSize;
              const end = Math.min(transfer.file.size, start + expectedStripeSize);
              const sampleBytes = new Uint8Array(await transfer.file.slice(start, end).arrayBuffer());
              if (closed || active !== transfer) return;
              const expectedSampleHash = bytesToHex(await sha256Bytes(sampleBytes));
              if (closed || active !== transfer) return;
              if (expectedSampleHash === packet.sampleHash) {
                initialAcked = decodeStripeBitset(packet.haveStripes, transfer.totalStripes);
                validResume = initialAcked.size > 0;
              }
            }
            if (!validResume) {
              needsRestart = true;
              initialAcked = null;
            }
          }
          const negotiatedLanes = Number.isSafeInteger(packet.targetLanes)
            ? Math.max(1, Math.min(maxLanesLimit, packet.targetLanes, targetLanesForSize(transfer.file.size)))
            : targetLanesForSize(transfer.file.size);
          const initialLanes = Math.min(negotiatedLanes, 2);
          transfer.maxNegotiatedLanes = negotiatedLanes;
          transfer.requestedLanes = initialLanes;
          arm(transfer);
          update(initialAcked?.size ? `Resuming ${transfer.file.name}…` : `Sending ${transfer.file.name}…`);
          void pumpStriped(transfer, initialAcked, needsRestart);
          return;
        }

        transfer.chunkBytes = negotiateChunkBytes(maxMessageSize, peerLimit);

        let offset = 0;
        if (Number.isSafeInteger(packet.offset) && packet.offset > 0 && packet.offset < transfer.file.size) {
          const tailHash = typeof packet.tailHash === 'string' ? packet.tailHash : '';
          let valid = true;
          if (tailHash) {
            const expected = await sliceDigest(transfer.file, packet.offset);
            if (closed || active !== transfer) return;
            valid = tailHash === expected;
          }
          if (valid) {
            offset = packet.offset;
          } else {
            await control('restart');
            if (closed || active !== transfer) return;
          }
        }
        transfer.sent = offset;
        transfer.ack = offset;
        transfer.window = packet.receiveWindow >= transferWindow ? ackInterval * 2 : ackInterval;
        transfer.windowLimit = packet.maxReceiveWindow >= previousDirectWindow && allowLargeWindow()
          ? Math.min(directTransferWindow, packet.maxReceiveWindow)
          : (packet.receiveWindow >= transferWindow ? transferWindow : ackInterval);
        arm(transfer);
        if (offset > 0) {
          progress(offset, transfer.file.size);
          update(`Resuming ${transfer.file.name}…`);
        } else {
          update(`Sending ${transfer.file.name}…`);
        }
        void pumpLinear(transfer);
        return;
      }
      case 'restart': {
        const transfer = requireActive('receiving');
        if (transfer.striped) {
          if (transfer.pendingWrites?.size) {
            await Promise.all([...transfer.pendingWrites].map(p => p.catch(() => {})));
          }
          if (transfer.writer?.reset) await transfer.writer.reset();
          transfer.activeStripes?.clear?.();
          transfer.receivedStripes?.clear?.();
          transfer.completedStripes?.clear?.();
          transfer.stripeDigests = new Array(transfer.totalStripes);
          if (transfer.stripeSlots) transfer.stripeSlots = new Array(transfer.totalStripes);
          transfer.received = 0;
          transfer.bufferedStripeBytes = 0;
          transfer.reportedReceived = 0;
          arm(transfer);
          progress(0, transfer.size, { lanes: activeLaneCount() });
          update(`Restarting ${transfer.name}…`);
          await control('restarted');
          return;
        }
        if (transfer.writer?.reset) await transfer.writer.reset();
        else if (transfer.chunks) transfer.chunks = [];
        if (transfer.hasher) transfer.hasher = createSha256();
        transfer.received = 0;
        transfer.sinceAck = 0;
        arm(transfer);
        progress(0, transfer.size);
        update(`Restarting ${transfer.name}…`);
        return;
      }
      case 'restarted': {
        const transfer = requireActive('sending');
        transfer.restarted = true;
        notify(transfer);
        return;
      }
      case 'reject': {
        const transfer = requireActive('sending');
        if (transfer.started) throw new Error('Unexpected file rejection.');
        release(transfer);
        done('The receiver declined the file.');
        return;
      }
      case 'ack': {
        const transfer = requireActive('sending');
        if (!transfer.started || !Number.isSafeInteger(packet.bytes) ||
            packet.bytes <= transfer.ack || packet.bytes > transfer.sent) throw new Error('Invalid transfer confirmation.');
        transfer.ack = packet.bytes;
        if (transfer.window < transfer.windowLimit) {
          transfer.window = Math.min(transfer.window * 2, transfer.windowLimit);
        }
        arm(transfer);
        progress(transfer.ack, transfer.file.size);
        notify(transfer);
        return;
      }
      case 'stripe-ack': {
        const transfer = requireActive('sending');
        if (!transfer.striped || !transfer.started || !Number.isSafeInteger(packet.index) ||
            packet.index < 0 || packet.index >= transfer.totalStripes ||
            !Number.isSafeInteger(packet.bytes) || packet.bytes <= 0) {
          throw new Error('Invalid stripe confirmation.');
        }
        if (!transfer.ackedStripes.has(packet.index)) {
          const item = transfer.inFlightStripes.get(packet.index);
          const ownerLane = item ? lanes.get(item.laneId) : undefined;
          if (ownerLane) ownerLane.lastActivityAt = Date.now();
          transfer.ackedStripes.add(packet.index);
          transfer.inFlightStripes.delete(packet.index);
          transfer.ackedBytes += packet.bytes;
          arm(transfer);
          const reported = Math.max(transfer.ackedBytes, transfer.peerReceived || 0);
          progress(reported, transfer.file.size, { lanes: activeLaneCount() });
          notify(transfer);
        }
        return;
      }
      case 'rx-tick': {
        const transfer = requireActive('sending');
        if (!transfer.striped || !transfer.started || !Number.isSafeInteger(packet.bytes) ||
            packet.bytes < 0 || packet.bytes > transfer.file.size) return;
        transfer.peerReceived = Math.max(transfer.peerReceived || 0, packet.bytes);
        arm(transfer);
        const reported = Math.max(transfer.ackedBytes, transfer.peerReceived);
        progress(reported, transfer.file.size, { lanes: activeLaneCount() });
        return;
      }
      case 'end': {
        const transfer = requireActive('receiving');
        if (transfer.striped) {
          transfer.committing = true;
          update('Verifying SHA-256 and finishing…');
          arm(transfer);
          await Promise.all([...transfer.pendingWrites]);
          if (closed || active !== transfer) return;
          if (transfer.completedStripes.size !== transfer.totalStripes || transfer.received !== transfer.size) {
            throw new Error('The file is incomplete.');
          }
          const writer = transfer.writer;
          if (writer) await writer.close({ skipDigest: true });
          if (closed) return;
          const blob = writer?.getFile ? await writer.getFile() : new Blob(transfer.stripeSlots);
          if (closed) return;
          const receivedSha256 = await stripedRootDigest(transfer.size, transfer.stripeSize, transfer.stripeDigests);
          const expectedSha256 = typeof packet.sha256 === 'string' ? packet.sha256 : '';
          const verified = Boolean(expectedSha256 && receivedSha256 && expectedSha256 === receivedSha256);
          await control('complete', { verified, sha256: receivedSha256 });
          if (closed) return;
          transfer.writer = undefined;
          const completedId = transfer.id;
          release(transfer);
          progress(transfer.size, transfer.size);
          done(`Received ${transfer.name}.`, blob, transfer.name, writer, completedId, {
            sha256: receivedSha256,
            expectedSha256,
            verified
          });
          return;
        }
        if (transfer.received !== transfer.size) throw new Error('The file is incomplete.');
        transfer.committing = true;
        update('Verifying SHA-256 and finishing…');
        arm(transfer);
        const writer = transfer.writer;
        const writerDigest = writer ? await writer.close() : '';
        if (closed) return;
        const blob = writer?.getFile ? await writer.getFile() : transfer.chunks ? new Blob(transfer.chunks) : null;
        if (closed) return;
        const receivedSha256 = typeof writerDigest === 'string' && writerDigest
          ? writerDigest
          : (transfer.hasher ? transfer.hasher.digestHex() : '');
        const expectedSha256 = typeof packet.sha256 === 'string' ? packet.sha256 : '';
        const verified = Boolean(expectedSha256 && receivedSha256 && expectedSha256 === receivedSha256);
        await control('complete', { verified, sha256: receivedSha256 });
        if (closed) return;
        transfer.writer = undefined;
        const completedId = transfer.id;
        release(transfer);
        progress(transfer.size, transfer.size);
        done(`Received ${transfer.name}.`, blob, transfer.name, writer, completedId, {
          sha256: receivedSha256,
          expectedSha256,
          verified
        });
        return;
      }
      case 'complete': {
        const transfer = requireActive('sending');
        if (!transfer.finished) throw new Error('Unexpected transfer confirmation.');
        transfer.verified = typeof packet.verified === 'boolean' ? packet.verified : true;
        transfer.confirmed = true;
        notify(transfer);
        return;
      }
      default: throw new Error('Unrecognized transfer message.');
    }
  }

  function receiveOnLane(data, laneId = 0) {
    if (closed) return;
    if (laneId > 0) {
      if (typeof data === 'string') {
        fail(new Error('Unexpected control message on auxiliary lane.'));
        return;
      }
      if (active?.type === 'receiving' && active.striped) {
        try {
          handleStripedChunk(active, data, laneId);
        } catch (error) {
          fail(error);
        }
      }
      return;
    }

    if (pausing && typeof data !== 'string') return;
    if (active?.type === 'receiving' && active.striped && typeof data !== 'string') {
      try {
        handleStripedChunk(active, data, 0);
      } catch (error) {
        fail(error);
      }
      return;
    }

    const size = Math.max(256, typeof data === 'string' ? data.length * 2 : data?.byteLength ?? 0);
    queuedBytes += size;
    const receiveBufferLimit = (active?.receiveWindow ?? transferWindow) + ackInterval;
    if (queuedBytes > receiveBufferLimit) {
      queuedBytes -= size;
      fail(new Error('The peer exceeded the receive buffer.'));
      return;
    }
    queue = queue.then(() => onMessage(data)).catch(fail).finally(() => { queuedBytes -= size; });
  }

  return {
    get busy() { return Boolean(active) || cancelling; },
    get canCancel() { return canCancel(); },
    get canPause() { return canPause(); },
    get chunkBytes() { return active?.chunkBytes; },
    attachLane(lane) {
      if (closed || !lane || !Number.isSafeInteger(lane.id) || lane.id <= 0) {
        return { receive() {}, close() {} };
      }
      const entry = {
        id: lane.id,
        maxMessageSize: lane.maxMessageSize || maxMessageSize,
        send: lane.send,
        drop: lane.drop,
        closed: false,
        lastActivityAt: Date.now(),
        activeTransfer: undefined
      };
      lanes.set(lane.id, entry);
      if (active?.type === 'sending' && active.striped && active.started && !active.finished) {
        startStripedLane(active, entry);
      }
      return {
        receive(data) {
          if (!entry.closed) receiveOnLane(data, entry.id);
        },
        close() {
          if (entry.closed) return;
          entry.closed = true;
          lanes.delete(entry.id);
          if (active?.type === 'sending' && active.striped) {
            for (const [stripeIndex, item] of [...active.inFlightStripes.entries()]) {
              if (item.laneId === entry.id && !active.ackedStripes.has(stripeIndex)) {
                active.inFlightStripes.delete(stripeIndex);
                active.retryStripes.push(stripeIndex);
              }
            }
            notify(active);
          }
        }
      };
    },
    receive(data) {
      receiveOnLane(data, 0);
    },
    async offer(file, options = {}) {
      if (closed || active || cancelling) return;
      const targetLanes = targetLanesForSize(file.size);
      const transfer = {
        type: 'sending',
        file,
        id: typeof options.id === 'string' && idPattern.test(options.id) ? options.id : '',
        fingerprint: typeof options.fp === 'string' && idPattern.test(options.fp) ? options.fp : '',
        sent: 0,
        ack: 0,
        batch: parseBatch(options.batch)
      };
      active = transfer;
      if (options.expireOffer) arm(transfer);
      try {
        if (!transfer.fingerprint) {
          transfer.fingerprint = await fileFingerprint(file);
          if (closed || active !== transfer) return;
        }
        if (!transfer.id) transfer.id = transfer.fingerprint;
        await control('offer', {
          size: file.size,
          name: fileName(file.name),
          ...(transfer.id && { id: transfer.id }),
          ...(transfer.fingerprint && { fp: transfer.fingerprint }),
          ...(transfer.batch && { batch: transfer.batch }),
          ...(options.autoResume && { autoResume: true }),
          ...(file.size > 0 && { striped: true, targetLanes })
        });
      } catch (error) {
        if (active === transfer) fail(error);
      }
    },
    async accept(writer, options = {}) {
      if (closed || active?.type !== 'offered') {
        if (writer) await writer.abort().catch(() => {});
        return;
      }
      const transfer = active;
      const offset = Number.isSafeInteger(options.offset) && options.offset > 0 && options.offset < transfer.size
        ? options.offset
        : 0;
      const tailHash = offset > 0 && typeof options.tailHash === 'string' ? options.tailHash : '';
      const stripeSize = stripeSizeForSize(transfer.size);
      const resume = options.resume?.striped ? options.resume : null;
      const resumeCompatible = Boolean(
        resume &&
        transfer.peerStriped &&
        resume.size === transfer.size &&
        resume.stripeSize === stripeSize &&
        resume.completedStripes?.size > 0 &&
        (!resume.writer || resume.writer.supportsRandomAccess)
      );
      if (!resumeCompatible && resume?.writer && resume.writer !== writer) {
        await resume.writer.abort?.().catch(() => {});
      }
      if (!writer && !resumeCompatible && transfer.size > memoryLimit) {
        throw new Error('This file needs disk-backed browser storage.');
      }

      const useStriped = Boolean(
        transfer.peerStriped &&
        offset === 0 &&
        (!writer || writer.supportsRandomAccess)
      );

      if (useStriped) {
        const totalStripes = Math.ceil(transfer.size / stripeSize);
        const targetLanes = Math.min(transfer.targetLanes || 1, targetLanesForSize(transfer.size));
        const activeWriter = resumeCompatible ? (resume.writer || writer) : writer;
        if (resumeCompatible && writer && writer !== activeWriter) {
          await writer.abort?.().catch(() => {});
        }
        transfer.type = 'receiving';
        transfer.striped = true;
        transfer.writer = activeWriter;
        transfer.stripeSize = stripeSize;
        transfer.totalStripes = totalStripes;
        transfer.activeStripes = new Map();
        const completed = new Set();
        const digests = new Array(totalStripes);
        let resumedBytes = 0;
        let sampleStripe = -1;
        let sampleHash = '';
        if (resumeCompatible) {
          for (const index of resume.completedStripes) {
            const digest = resume.stripeDigests?.[index];
            if (index >= 0 && index < totalStripes && digest instanceof Uint8Array && digest.byteLength === 32) {
              completed.add(index);
              digests[index] = digest;
              resumedBytes += stripeLength(index, transfer.size, stripeSize);
              if (index > sampleStripe) {
                sampleStripe = index;
                sampleHash = bytesToHex(digest);
              }
            }
          }
        }
        transfer.completedStripes = completed;
        transfer.receivedStripes = new Set(completed);
        transfer.stripeDigests = digests;
        transfer.stripeSlots = activeWriter
          ? null
          : (resumeCompatible && resume.stripeSlots ? [...resume.stripeSlots] : new Array(totalStripes));
        transfer.pendingWrites = new Set();
        transfer.received = resumedBytes;
        transfer.bufferedStripeBytes = 0;
        transfer.reportedReceived = resumedBytes;
        transfer.lastRxTickAt = 0;
        transfer.receiveWindow = directTransferWindow;
        const initialLanes = Math.min(targetLanes, 2);
        if (initialLanes > 1 && completed.size < totalStripes) void requestLanes?.(initialLanes);
        arm(transfer);
        if (completed.size > 0 && sampleHash) {
          update(`Resuming ${transfer.name}…`);
          progress(resumedBytes, transfer.size, { lanes: activeLaneCount() });
        } else {
          update(`Receiving ${transfer.name}…`);
          progress(0, transfer.size, { lanes: activeLaneCount() });
        }
        try {
          await control('accept', {
            receiveWindow: transferWindow,
            maxReceiveWindow: transfer.receiveWindow,
            chunkBytes: previousChunkLimit,
            maxChunkBytes: Math.min(maxChunkSize, maxMessageSize || maxChunkSize),
            striped: true,
            stripeSize,
            targetLanes,
            ...(completed.size > 0 && sampleHash && {
              haveStripes: encodeStripeBitset(completed, totalStripes),
              sampleStripe,
              sampleHash
            })
          });
        } catch (error) {
          fail(error);
        }
        return;
      }

      const hasher = writer?.hasDigest ? null : createSha256();
      if (hasher && offset > 0) {
        if (Array.isArray(options.chunks)) {
          for (const chunk of options.chunks) hasher.update(chunk);
        } else if (options.prefixFile) {
          await hashBlobPrefix(hasher, options.prefixFile, offset);
          if (closed || active !== transfer) {
            if (writer) await writer.abort().catch(() => {});
            return;
          }
        } else if (typeof writer?.getFile === 'function') {
          const existing = await writer.getFile();
          await hashBlobPrefix(hasher, existing, offset);
          if (closed || active !== transfer) {
            if (writer) await writer.abort().catch(() => {});
            return;
          }
        }
      }
      transfer.type = 'receiving';
      transfer.writer = writer;
      transfer.hasher = hasher;
      transfer.chunks = writer ? null : (Array.isArray(options.chunks) ? [...options.chunks] : []);
      transfer.received = offset;
      transfer.sinceAck = 0;
      transfer.receiveWindow = allowLargeWindow() ? directTransferWindow : transferWindow;
      arm(transfer);
      if (offset > 0) {
        progress(offset, transfer.size);
        update(`Resuming ${transfer.name}…`);
      } else {
        update(`Receiving ${transfer.name}…`);
      }
      try {
        await control('accept', {
          receiveWindow: transferWindow,
          maxReceiveWindow: transfer.receiveWindow,
          chunkBytes: previousChunkLimit,
          maxChunkBytes: maxChunkSize,
          ...(offset > 0 && { offset, ...(tailHash && { tailHash }) })
        });
      } catch (error) {
        fail(error);
      }
    },
    async reject() {
      if (closed || active?.type !== 'offered') return;
      release(active);
      await control('reject').catch(fail);
    },
    async cancel() {
      if (!canCancel()) return;
      cancelling = true;
      release(active, new Error('Transfer cancelled.'));
      update('Cancelling transfer…');
      cancelTimer = setTimeout(() => fail(new Error('The peer did not confirm the cancellation. Reconnect and try again.')), stallTimeoutMs);
      await control('cancel').catch(fail);
    },
    async pause() {
      if (!canPause()) return;
      const transfer = active;
      if (transfer.striped && transfer.pendingWrites?.size) {
        await Promise.all([...transfer.pendingWrites].map(p => p.catch(() => {})));
      }
      if (closed || active !== transfer || transfer.committing || cancelling) return;
      const hasProgress = transfer.striped
        ? [...transfer.completedStripes].some(
          index => transfer.stripeDigests[index] instanceof Uint8Array && transfer.stripeDigests[index].byteLength === 32
        )
        : transfer.received > 0;
      pausing = true;
      clearTimeout(pauseTimer);
      pauseTimer = setTimeout(() => { pausing = false; }, 2000);
      release(transfer, new Error('Download paused.'), { preserve: hasProgress, manual: true });
      update('Download paused.');
      void control('pause').catch(() => {});
      done('Download paused.');
    },
    close(options = {}) {
      closed = true;
      pausing = false;
      clearTimeout(pauseTimer);
      clearTimeout(cancelTimer);
      for (const lane of lanes.values()) lane.closed = true;
      lanes.clear();
      release(active, new Error('The transfer ended.'), { preserve: Boolean(options?.preserve) });
    }
  };
}
