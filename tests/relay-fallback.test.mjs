import assert from 'node:assert/strict';
import test from 'node:test';
import { preparePasswordSession } from '../lib/password-session.mjs';
import { createRelayFallback } from '../lib/relay-fallback.mjs';
import { authenticateChannel } from '../src/crypto/auth.mjs';

function toHex(bytes) {
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

async function createTestIdentity() {
  const signing = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const agreement = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const signRaw = new Uint8Array(await crypto.subtle.exportKey('raw', signing.publicKey));
  const agrRaw = new Uint8Array(await crypto.subtle.exportKey('raw', agreement.publicKey));
  const idDigest = new Uint8Array(await crypto.subtle.digest('SHA-256', signRaw));
  return {
    publicKey: toHex(signRaw),
    encryptionKey: toHex(agrRaw),
    deviceId: toHex(idDigest),
    signingKey: signing.privateKey,
    agreementKey: agreement.privateKey
  };
}

function createMockRelayHub() {
  const relays = new Map();

  function getRelay(url) {
    let relay = relays.get(url);
    if (!relay) {
      relay = { url, sockets: new Set(), storedEvents: [], interceptor: null };
      relays.set(url, relay);
    }
    return relay;
  }

  function deliver(socket, msg) {
    if (socket.readyState !== 1) return;
    queueMicrotask(() => {
      if (socket.readyState === 1) socket.dispatchEvent(Object.assign(new Event('message'), { data: JSON.stringify(msg) }));
    });
  }

  function matchesFilter(event, filter) {
    if (!filter || typeof filter !== 'object') return false;
    if (Array.isArray(filter.kinds) && !filter.kinds.includes(event.kind)) return false;
    if (Number.isInteger(filter.since) && event.created_at < filter.since) return false;
    if (Array.isArray(filter['#x'])) {
      const topics = (event.tags || []).filter(t => t[0] === 'x').map(t => t[1]);
      if (!topics.some(t => filter['#x'].includes(t))) return false;
    }
    return true;
  }

  function connect(url) {
    const relay = getRelay(url);
    const socket = new EventTarget();
    socket.readyState = 0;
    const subs = new Map();
    socket.send = raw => {
      if (socket.readyState !== 1) return;
      const msg = JSON.parse(raw);
      if (msg[0] === 'REQ') {
        const [, subId, filter] = msg;
        subs.set(subId, filter);
        for (const event of relay.storedEvents) {
          if (matchesFilter(event, filter)) deliver(socket, ['EVENT', subId, event]);
        }
        deliver(socket, ['EOSE', subId]);
      } else if (msg[0] === 'CLOSE') {
        subs.delete(msg[1]);
      } else if (msg[0] === 'EVENT') {
        const event = msg[1];
        relay.storedEvents.push(event);
        deliver(socket, ['OK', event.id, true, '']);
        const broadcast = targetEvent => {
          for (const peerSock of relay.sockets) {
            for (const [subId, filter] of peerSock._subs.entries()) {
              if (matchesFilter(targetEvent, filter)) deliver(peerSock, ['EVENT', subId, targetEvent]);
            }
          }
        };
        if (relay.interceptor) {
          relay.interceptor({ event, senderSocket: socket, relay, broadcast, deliver });
        } else {
          broadcast(event);
        }
      }
    };
    socket._subs = subs;
    socket.close = () => {
      if (socket.readyState === 3) return;
      socket.readyState = 3;
      relay.sockets.delete(socket);
      socket.dispatchEvent(new Event('close'));
    };
    relay.sockets.add(socket);
    queueMicrotask(() => {
      if (socket.readyState !== 0) return;
      socket.readyState = 1;
      socket.dispatchEvent(new Event('open'));
    });
    return socket;
  }

  return {
    connect,
    getRelay,
    publishedCount(url) {
      return getRelay(url).storedEvents.length;
    },
    setInterceptor(url, fn) {
      getRelay(url).interceptor = fn;
    }
  };
}

function connectRelayPeerPair(hub, {
  url = 'wss://relay-a.test',
  appId = 'test-app',
  roomId = 'room-1',
  passwordA = '',
  passwordB = passwordA,
  activateA = true,
  activateB = false,
  controller = new AbortController()
} = {}) {
  let resolveA;
  let resolveB;
  const readyA = new Promise(r => { resolveA = r; });
  const readyB = new Promise(r => { resolveB = r; });
  const fallbackA = createRelayFallback({
    appId, roomId, selfId: 'peer-a', password: passwordA,
    urls: [url], connectSocket: hub.connect, signal: controller.signal,
    onPeer: resolveA
  });
  const fallbackB = createRelayFallback({
    appId, roomId, selfId: 'peer-b', password: passwordB,
    urls: [url], connectSocket: hub.connect, signal: controller.signal,
    onPeer: resolveB
  });
  if (activateA) fallbackA.activate();
  if (activateB) fallbackB.activate();
  return { fallbackA, fallbackB, readyA, readyB, controller };
}

test('passive peer stays silent until activated and ignores stale closed-tab events', async () => {
  const hub = createMockRelayHub();
  const url = 'wss://relay-stale.test';
  const ac = new AbortController();
  try {
    // Simulate a prior closed tab that left an ephemeral hello cached on the relay.
    const stale = createRelayFallback({
      appId: 'test-app', roomId: 'room-stale', selfId: 'old-tab',
      urls: [url], connectSocket: hub.connect, signal: ac.signal
    });
    stale.activate();
    await new Promise(r => setTimeout(r, 40));
    stale.close();
    const beforeCount = hub.publishedCount(url);
    assert.ok(beforeCount >= 1);

    const peerEvents = [];
    const passive = createRelayFallback({
      appId: 'test-app', roomId: 'room-stale', selfId: 'fresh-tab',
      urls: [url], connectSocket: hub.connect, signal: ac.signal,
      onPeer: info => peerEvents.push(info)
    });

    await new Promise(r => setTimeout(r, 60));
    assert.equal(passive.active, false);
    assert.equal(hub.publishedCount(url), beforeCount, 'passive peer must not publish while idle');
    assert.equal(peerEvents.length, 0, 'stale cached hello without echo must not trigger onPeer');

    // Even if this tab later activates, stale closed-tab replay still cannot trigger onPeer.
    passive.activate();
    await new Promise(r => setTimeout(r, 60));
    assert.equal(peerEvents.length, 0, 'stale cached hello without eph echo must not trigger onPeer after activate');
  } finally {
    ac.abort();
  }
});

test('relay handshake connects both peers when only initiator activates and exchanges text/binary data', async () => {
  const hub = createMockRelayHub();
  const pair = connectRelayPeerPair(hub, { roomId: 'room-connect', activateA: true, activateB: false });
  try {
    const [peerForA, peerForB] = await Promise.all([pair.readyA, pair.readyB]);
    assert.equal(peerForA.peerId, 'peer-b');
    assert.equal(peerForB.peerId, 'peer-a');
    assert.ok(peerForA.bindings.local.startsWith('relay-fallback-ecdh-v1:'));
    assert.equal(peerForA.bindings.local, peerForB.bindings.remote);
    assert.equal(peerForB.bindings.local, peerForA.bindings.remote);

    const chA = peerForA.openChannel('data');
    const chB = peerForB.openChannel('data');
    const receivedAtB = [];
    const receivedAtA = [];
    chB.addEventListener('message', e => receivedAtB.push(e.data));
    chA.addEventListener('message', e => receivedAtA.push(e.data));

    chA.send('hello text');
    chA.send(new Uint8Array([1, 2, 3, 4]));
    chB.send('reply text');

    await new Promise(r => setTimeout(r, 60));
    assert.equal(receivedAtB.length, 2);
    assert.equal(receivedAtB[0], 'hello text');
    assert.deepEqual([...new Uint8Array(receivedAtB[1])], [1, 2, 3, 4]);
    assert.deepEqual(receivedAtA, ['reply text']);
  } finally {
    pair.controller.abort();
  }
});

test('deduplicates rapid repeated initial auth packets and delivers out-of-order frames in sequence', async () => {
  const hub = createMockRelayHub();
  const url = 'wss://relay-order.test';
  const pair = connectRelayPeerPair(hub, { url, roomId: 'room-order' });
  try {
    const [peerForA, peerForB] = await Promise.all([pair.readyA, pair.readyB]);
    const authA = peerForA.openChannel('auth');
    const authB = peerForB.openChannel('auth');
    const authReceived = [];
    authB.addEventListener('message', e => authReceived.push(e.data));

    // Synchronously repeat identical auth packets while seq 0 is queued/unacked.
    authA.send('same-hello');
    authA.send('same-hello');
    authA.send('same-hello');
    await new Promise(r => setTimeout(r, 60));
    assert.deepEqual(authReceived, ['same-hello']);

    // Now reorder and duplicate data frames at the relay: hold seq 0 until seq 1 arrives, then deliver 1, 0, 1.
    const dataA = peerForA.openChannel('data');
    const dataB = peerForB.openChannel('data');
    const got = [];
    dataB.addEventListener('message', e => got.push(e.data));

    let heldEvent = null;
    hub.setInterceptor(url, ({ event, broadcast }) => {
      if (!heldEvent) {
        heldEvent = event;
        return;
      }
      broadcast(event); // second frame first (out of order)
      setTimeout(() => {
        broadcast(heldEvent); // delayed first frame
        broadcast(event); // duplicate second frame
      }, 15);
      hub.setInterceptor(url, null);
    });

    dataA.send('msg-0');
    dataA.send('msg-1');
    await new Promise(r => setTimeout(r, 120));
    assert.deepEqual(got, ['msg-0', 'msg-1']);
  } finally {
    pair.controller.abort();
  }
});

test('retransmits dropped frames cleanly until acknowledged', async () => {
  const hub = createMockRelayHub();
  const url = 'wss://relay-retransmit.test';
  const pair = connectRelayPeerPair(hub, { url, roomId: 'room-retry' });
  try {
    const [peerForA, peerForB] = await Promise.all([pair.readyA, pair.readyB]);
    const chA = peerForA.openChannel('data');
    const chB = peerForB.openChannel('data');
    const received = [];
    chB.addEventListener('message', e => received.push(e.data));

    let droppedFirst = false;
    hub.setInterceptor(url, () => {
      if (!droppedFirst) {
        droppedFirst = true;
        hub.setInterceptor(url, null); // drop the first transmission, allow subsequent retransmits
      }
    });

    chA.send('recover-me');
    // First retransmit fires after 2500ms backoff.
    await new Promise(r => setTimeout(r, 2700));
    assert.deepEqual(received, ['recover-me']);
  } finally {
    pair.controller.abort();
  }
});

test('authenticateChannel verifies identities over relay bindings and detects tampered bindings', async () => {
  const alice = await createTestIdentity();
  const bob = await createTestIdentity();
  const hub = createMockRelayHub();

  const okPair = connectRelayPeerPair(hub, { url: 'wss://relay-auth.test', roomId: 'room-auth' });
  try {
    const [peerForA, peerForB] = await Promise.all([okPair.readyA, okPair.readyB]);
    const [resA, resB] = await Promise.all([
      authenticateChannel({
        channel: peerForA.openChannel('auth'),
        readBindings: () => peerForA.bindings,
        roomId: 'room-auth',
        getIdentity: () => alice,
        signal: peerForA.signal
      }),
      authenticateChannel({
        channel: peerForB.openChannel('auth'),
        readBindings: () => peerForB.bindings,
        roomId: 'room-auth',
        getIdentity: () => bob,
        signal: peerForB.signal
      })
    ]);
    assert.equal(resA.deviceId, bob.deviceId);
    assert.equal(resB.deviceId, alice.deviceId);
    assert.equal(Boolean(resA.tampered), false);
    assert.equal(Boolean(resB.tampered), false);
    assert.equal(resA.digest, resB.digest);
  } finally {
    okPair.controller.abort();
  }

  const badPair = connectRelayPeerPair(hub, { url: 'wss://relay-auth-bad.test', roomId: 'room-auth-bad' });
  try {
    const [peerForA, peerForB] = await Promise.all([badPair.readyA, badPair.readyB]);
    const [resA, resB] = await Promise.allSettled([
      authenticateChannel({
        channel: peerForA.openChannel('auth'),
        readBindings: () => ({ local: peerForA.bindings.local, remote: 'relay-fallback-ecdh-v1:tampered' }),
        roomId: 'room-auth-bad',
        getIdentity: () => alice,
        signal: peerForA.signal
      }),
      authenticateChannel({
        channel: peerForB.openChannel('auth'),
        readBindings: () => peerForB.bindings,
        roomId: 'room-auth-bad',
        getIdentity: () => bob,
        signal: peerForB.signal
      })
    ]);
    assert.ok(
      (resA.status === 'fulfilled' && resA.value.tampered) || resA.status === 'rejected',
      'mismatched remote binding must flag tampered or reject'
    );
    assert.ok(
      (resB.status === 'fulfilled' && resB.value.tampered) || resB.status === 'rejected',
      'peer must also detect mismatched SAS/bindings'
    );
  } finally {
    badPair.controller.abort();
  }
});

test('preparePasswordSession runs CPace encrypted messaging over relay ctrl channel and fails on wrong password', async () => {
  const hub = createMockRelayHub();
  const roomId = 'room-cpace-ok';
  const pair = connectRelayPeerPair(hub, {
    url: 'wss://relay-cpace.test',
    roomId,
    passwordA: 'correct-horse'
  });
  try {
    const [peerForA, peerForB] = await Promise.all([pair.readyA, pair.readyB]);
    const [protA, protB] = await Promise.all([
      preparePasswordSession(roomId, 'correct-horse'),
      preparePasswordSession(roomId, 'correct-horse')
    ]);
    const messagesAtB = [];
    const [sessionA, sessionB] = await Promise.all([
      new Promise((resolve, reject) => {
        const ch = peerForA.openChannel('ctrl');
        protA.connect(ch, 'peer-a', 'peer-b', peerForA.signal, resolve, () => {}, (_ok, reason) => reject(new Error(reason)), async data => ch.send(data));
      }),
      new Promise((resolve, reject) => {
        const ch = peerForB.openChannel('ctrl');
        protB.connect(ch, 'peer-b', 'peer-a', peerForB.signal, resolve, msg => messagesAtB.push(msg), (_ok, reason) => reject(new Error(reason)), async data => ch.send(data));
      })
    ]);

    await sessionA.send({ type: 'chat', text: 'secret relay hello' });
    await new Promise(r => setTimeout(r, 60));
    assert.deepEqual(messagesAtB, [{ type: 'chat', text: 'secret relay hello' }]);
    assert.ok(sessionB);
  } finally {
    pair.controller.abort();
  }

  // Test mismatched CPace password over a shared relay envelope.
  const mismatchPair = connectRelayPeerPair(hub, {
    url: 'wss://relay-cpace-bad.test',
    roomId: 'room-cpace-bad',
    passwordA: ''
  });
  try {
    const [peerForA, peerForB] = await Promise.all([mismatchPair.readyA, mismatchPair.readyB]);
    const [protA, protB] = await Promise.all([
      preparePasswordSession('room-cpace-bad', 'pw-one'),
      preparePasswordSession('room-cpace-bad', 'pw-two')
    ]);
    const chA = peerForA.openChannel('ctrl');
    const chB = peerForB.openChannel('ctrl');
    const errA = new Promise(resolve => {
      protA.connect(chA, 'peer-a', 'peer-b', peerForA.signal,
        () => resolve('ready'), () => {}, (_ok, reason) => resolve(reason), async data => chA.send(data));
    });
    const errB = new Promise(resolve => {
      protB.connect(chB, 'peer-b', 'peer-a', peerForB.signal,
        () => resolve('ready'), () => {}, (_ok, reason) => resolve(reason), async data => chB.send(data));
    });
    assert.equal(await errA, 'handshake');
    assert.equal(await errB, 'handshake');
  } finally {
    mismatchPair.controller.abort();
  }
});
