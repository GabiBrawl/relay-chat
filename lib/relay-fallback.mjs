import { defaultRelayUrls, getRelaySockets } from './nostr.bundle.mjs?v=sw-1';
import { bytesToHex, generateNostrKeypair, hexToBytes, signNostrHash } from './nostr-secp.mjs?v=sw-1';

const encode = new TextEncoder();
const decode = new TextDecoder('utf-8', { fatal: true });
const pubPattern = /^04[0-9a-f]{128}$/;
const maxEnvelopeBytes = 28 * 1024;
const maxEventAgeMs = 90000;
const maxEventFutureMs = 60000;
const maxOutOfOrder = 128;
const maxChannelBuffer = 64;
const peerIdleTimeoutMs = 70000;
const relayCount = 5;

function fnv1a(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function deterministicUrls(appId, providedUrls) {
  if (Array.isArray(providedUrls) && providedUrls.length) return [...providedUrls];
  const openUrls = [];
  try {
    for (const [url, socket] of Object.entries(getRelaySockets() || {})) {
      if (socket && socket.readyState === 1) openUrls.push(url);
    }
  } catch {}
  const list = [...defaultRelayUrls];
  let seed = (fnv1a(appId) || 1) >>> 0;
  for (let i = list.length - 1; i > 0; i--) {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    const j = Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  const seen = new Set(openUrls);
  for (const url of list) {
    if (!seen.has(url)) {
      seen.add(url);
      openUrls.push(url);
    }
  }
  return openUrls;
}

function toBase64(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = '';
  for (let i = 0; i < u8.length; i += 4096) {
    bin += String.fromCharCode(...u8.subarray(i, i + 4096));
  }
  return btoa(bin);
}

function fromBase64(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function toBase64Url(bytes) {
  return toBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function deriveAesKey(rawMaterial, saltBytes, infoText) {
  const baseKey = await crypto.subtle.importKey('raw', rawMaterial, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: saltBytes, info: encode.encode(infoText) },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

function sealWithKey(key, plaintextBytes, aadText) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const algorithm = aadText
    ? { name: 'AES-GCM', iv, additionalData: encode.encode(aadText) }
    : { name: 'AES-GCM', iv };
  return crypto.subtle.encrypt(algorithm, key, plaintextBytes).then(cipher => {
    const out = new Uint8Array(12 + cipher.byteLength);
    out.set(iv, 0);
    out.set(new Uint8Array(cipher), 12);
    return toBase64(out);
  });
}

function openWithKey(key, payloadB64, aadText) {
  const raw = fromBase64(payloadB64);
  if (raw.byteLength < 13) throw new Error('Malformed relay ciphertext.');
  const iv = raw.subarray(0, 12);
  const cipher = raw.subarray(12);
  const algorithm = aadText
    ? { name: 'AES-GCM', iv, additionalData: encode.encode(aadText) }
    : { name: 'AES-GCM', iv };
  return crypto.subtle.decrypt(algorithm, key, cipher).then(plain => new Uint8Array(plain));
}

function buildChannelAdapter(name, writeFrame) {
  const target = new EventTarget();
  let state = 'open';
  const buffered = [];
  let listenerCount = 0;
  const origAdd = target.addEventListener.bind(target);
  const origRemove = target.removeEventListener.bind(target);

  function flush() {
    if (state !== 'open' || !buffered.length) return;
    for (const data of buffered.splice(0)) {
      const event = new Event('message');
      event.data = data;
      target.dispatchEvent(event);
    }
  }

  target.addEventListener = (type, listener, options) => {
    if (type === 'message') listenerCount++;
    origAdd(type, listener, options);
    if (type === 'message') queueMicrotask(flush);
  };
  target.removeEventListener = (type, listener, options) => {
    if (type === 'message' && listenerCount > 0) listenerCount--;
    origRemove(type, listener, options);
  };

  return Object.assign(target, {
    get readyState() { return state; },
    send(payload) {
      if (state !== 'open') throw new Error(`Relay channel ${name} is closed.`);
      writeFrame(name, payload);
    },
    _deliver(data) {
      if (state !== 'open') return;
      if (listenerCount === 0) {
        if (buffered.length < maxChannelBuffer) buffered.push(data);
        return;
      }
      const event = new Event('message');
      event.data = data;
      target.dispatchEvent(event);
    },
    close() {
      if (state === 'closed') return;
      state = 'closed';
      buffered.length = 0;
      target.dispatchEvent(new Event('close'));
    }
  });
}

function isValidPeerId(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 128;
}

/**
 * Provides an encrypted, ordered Nostr-relay fallback transport when direct WebRTC fails.
 */
export function createRelayFallback({
  appId,
  roomId,
  selfId,
  password = '',
  maxPeers = 8,
  signal,
  urls,
  connectSocket = url => new WebSocket(url),
  shouldAcceptPeer = () => true,
  onRelayError,
  onPeer,
  onPeerLeave
}) {
  if (!appId || !roomId || !selfId) throw new Error('Relay fallback requires appId, roomId, and selfId.');
  let closed = Boolean(signal?.aborted);
  let active = false;
  let setupStarted = false;
  let relayFailureReported = false;
  const candidateUrls = deterministicUrls(appId, urls);
  const subId = toBase64Url(crypto.getRandomValues(new Uint8Array(16)));
  const signer = generateNostrKeypair();
  const seenEventIds = new Set();
  const peerMap = new Map();
  const activeSockets = new Map();
  const blockedUrls = new Set();
  const publishQueue = [];
  let publishDrainTimer = null;
  let burstCredits = 6;
  let lastPublishAt = 0;
  let announceTimer = null;
  let announceIndex = 0;
  let connectAttemptCursor = 0;
  let anyEverOpened = false;

  const readyPromise = (async () => {
    const topicDigest = new Uint8Array(
      await crypto.subtle.digest('SHA-256', encode.encode(`relay-chat-fallback-topic-v1\0${appId}\0${roomId}`))
    );
    const topic = toBase64Url(topicDigest.subarray(0, 24));
    const kind = 20000 + (fnv1a(topic) % 10000);
    const envMaterial = new Uint8Array(
      await crypto.subtle.digest('SHA-256', encode.encode(`relay-chat-fallback-env-v1\0${appId}\0${roomId}\0${password || ''}`))
    );
    const envSalt = new Uint8Array(
      await crypto.subtle.digest('SHA-256', encode.encode(`relay-chat-fallback-salt-v1\0${appId}\0${roomId}`))
    );
    const envelopeKey = await deriveAesKey(envMaterial, envSalt, 'relay-chat-fallback-envelope-v1');
    const eph = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const ephRaw = new Uint8Array(await crypto.subtle.exportKey('raw', eph.publicKey));
    const ephHex = bytesToHex(ephRaw);
    const localBinding = `relay-fallback-ecdh-v1:${ephHex}`;
    return { topic, kind, envelopeKey, eph, ephHex, localBinding };
  })();
  void readyPromise.catch(() => {});

  function recordSeenId(id) {
    if (seenEventIds.has(id)) return false;
    seenEventIds.add(id);
    if (seenEventIds.size > 2048) {
      const oldest = seenEventIds.values().next().value;
      if (oldest !== undefined) seenEventIds.delete(oldest);
    }
    return true;
  }

  function scheduleRelayPublish(envelope, immediate = false) {
    if (closed) return;
    if (publishQueue.length >= 256) publishQueue.shift();
    publishQueue.push(envelope);
    void drainPublishQueue(immediate);
  }

  async function publishNow(envelope) {
    const { topic, kind, envelopeKey } = await readyPromise;
    if (closed) return;
    const plainBytes = encode.encode(JSON.stringify(envelope));
    if (plainBytes.byteLength > maxEnvelopeBytes) return;
    const content = await sealWithKey(envelopeKey, plainBytes, topic);
    const createdAt = Math.floor(Date.now() / 1000);
    const tags = [['x', topic]];
    const idBytes = new Uint8Array(
      await crypto.subtle.digest('SHA-256', encode.encode(JSON.stringify([0, signer.pubkey, createdAt, kind, tags, content])))
    );
    const sig = bytesToHex(await signNostrHash(idBytes, signer.secretKey));
    const event = {
      id: bytesToHex(idBytes),
      pubkey: signer.pubkey,
      created_at: createdAt,
      kind,
      tags,
      content,
      sig
    };
    const frame = JSON.stringify(['EVENT', event]);
    for (const socket of activeSockets.values()) {
      if (socket.readyState === 1) {
        try { socket.send(frame); } catch {}
      }
    }
  }

  async function drainPublishQueue(immediate = false) {
    if (closed || !publishQueue.length || publishDrainTimer) return;
    const now = Date.now();
    if (now - lastPublishAt > 1500) burstCredits = Math.min(6, burstCredits + 3);
    const delay = immediate || burstCredits > 0 ? 0 : Math.max(0, 75 - (now - lastPublishAt));
    if (delay > 0) {
      publishDrainTimer = setTimeout(() => {
        publishDrainTimer = null;
        void drainPublishQueue(true);
      }, delay);
      return;
    }
    const next = publishQueue.shift();
    if (burstCredits > 0 && !immediate) burstCredits--;
    lastPublishAt = Date.now();
    try { await publishNow(next); } catch {}
    if (publishQueue.length && !closed) void drainPublishQueue(false);
  }

  function sendHello(targetId, echoEph) {
    if (closed || !active) return;
    void readyPromise.then(({ ephHex }) => {
      if (closed || !active) return;
      scheduleRelayPublish({
        t: 'h',
        from: selfId,
        eph: ephHex,
        ts: Date.now(),
        ...(targetId ? { to: targetId } : {}),
        ...(echoEph ? { re: echoEph } : {})
      }, true);
    });
  }

  function scheduleAnnounce() {
    if (closed || !active) return;
    clearTimeout(announceTimer);
    sendHello();
    const intervals = [2500, 5000, 10000, 25000];
    const waitMs = intervals[Math.min(announceIndex, intervals.length - 1)];
    announceIndex++;
    announceTimer = setTimeout(scheduleAnnounce, waitMs);
  }

  function removePeer(peerId, notify = true) {
    const state = peerMap.get(peerId);
    if (!state) return;
    peerMap.delete(peerId);
    state.closed = true;
    clearTimeout(state.ackTimer);
    clearTimeout(state.idleTimer);
    for (const entry of state.unacked.values()) clearTimeout(entry.timer);
    state.unacked.clear();
    state.outOfOrder.clear();
    state.controller.abort();
    for (const ch of state.channels.values()) ch.close();
    state.channels.clear();
    if (notify && state.notified) onPeerLeave?.(peerId);
  }

  function ensureRelayConnections() {
    if (closed) return;
    while (activeSockets.size < Math.min(relayCount, candidateUrls.length) && connectAttemptCursor < candidateUrls.length) {
      const url = candidateUrls[connectAttemptCursor++];
      if (!url || activeSockets.has(url) || blockedUrls.has(url)) continue;
      let socket;
      try {
        socket = connectSocket(url);
      } catch {
        blockedUrls.add(url);
        continue;
      }
      activeSockets.set(url, socket);
      const cleanup = (retire = false) => {
        if (activeSockets.get(url) !== socket) return;
        activeSockets.delete(url);
        if (retire) blockedUrls.add(url);
        if (!closed) {
          ensureRelayConnections();
          if (activeSockets.size === 0 && connectAttemptCursor >= candidateUrls.length && !anyEverOpened && !relayFailureReported) {
            relayFailureReported = true;
            if (active) onRelayError?.('relay-failed');
          }
        }
      };
      let seenEose = false;
      const subscribe = async () => {
        try {
          const { topic, kind } = await readyPromise;
          if (closed || socket.readyState !== 1) return;
          anyEverOpened = true;
          seenEose = false;
          const since = Math.max(0, Math.floor(Date.now() / 1000) - 60);
          socket.send(JSON.stringify(['REQ', subId, { kinds: [kind], since, '#x': [topic] }]));
          if (active) sendHello();
        } catch {}
      };
      if (socket.readyState === 1) void subscribe();
      socket.addEventListener?.('open', () => void subscribe());
      socket.addEventListener?.('close', () => cleanup(false));
      socket.addEventListener?.('error', () => cleanup(true));
      socket.addEventListener?.('message', ({ data }) => {
        if (closed || typeof data !== 'string') return;
        void handleRelayMessage(url, data, () => cleanup(true), {
          get seenEose() { return seenEose; },
          markEose() { seenEose = true; }
        });
      });
    }
    if (activeSockets.size === 0 && connectAttemptCursor >= candidateUrls.length && !anyEverOpened && !relayFailureReported) {
      relayFailureReported = true;
      if (active) onRelayError?.('relay-failed');
    }
  }

  async function createPeerState(peerId, peerEphHex) {
    const { eph, localBinding, topic } = await readyPromise;
    const remotePubKey = await crypto.subtle.importKey('raw', hexToBytes(peerEphHex), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    const sharedBits = await crypto.subtle.deriveBits({ name: 'ECDH', public: remotePubKey }, eph.privateKey, 256);
    const ids = [selfId, peerId].sort();
    const pairSalt = new Uint8Array(
      await crypto.subtle.digest('SHA-256', encode.encode(`relay-chat-fallback-pair\0${appId}\0${roomId}\0${ids[0]}\0${ids[1]}`))
    );
    const sendKey = await deriveAesKey(sharedBits, pairSalt, `dir\0${selfId}\0${peerId}`);
    const recvKey = await deriveAesKey(sharedBits, pairSalt, `dir\0${peerId}\0${selfId}`);
    const controller = new AbortController();
    const channels = new Map();
    const unacked = new Map();
    const pendingFrames = new Set();
    const outOfOrder = new Map();
    let nextSendSeq = 0;
    let nextRecvSeq = 0;
    let lastAckSent = -1;
    let ackTimer = null;
    let writeChain = Promise.resolve();
    const state = {
      peerId,
      peerEphHex,
      sendKey,
      recvKey,
      controller,
      channels,
      unacked,
      outOfOrder,
      closed: false,
      notified: false,
      get ackTimer() { return ackTimer; },
      idleTimer: null,
      openChannel(name) {
        let ch = channels.get(name);
        if (!ch) {
          ch = buildChannelAdapter(name, enqueueOutbound);
          channels.set(name, ch);
        }
        return ch;
      },
      resetIdle() {
        clearTimeout(state.idleTimer);
        state.idleTimer = setTimeout(() => removePeer(peerId), peerIdleTimeoutMs);
      }
    };

    function flushAckNow() {
      clearTimeout(ackTimer);
      ackTimer = null;
      if (state.closed || closed || nextRecvSeq - 1 <= lastAckSent) return;
      lastAckSent = nextRecvSeq - 1;
      scheduleRelayPublish({ t: 'a', from: selfId, to: peerId, ack: lastAckSent, ts: Date.now() });
    }

    function scheduleAck() {
      if (state.closed || closed || ackTimer || nextRecvSeq - 1 <= lastAckSent) return;
      ackTimer = setTimeout(flushAckNow, 120);
    }

    function publishFrameEntry(seq, entry) {
      if (state.closed || closed || !unacked.has(seq)) return;
      lastAckSent = Math.max(lastAckSent, nextRecvSeq - 1);
      scheduleRelayPublish({
        t: 'f',
        from: selfId,
        to: peerId,
        seq,
        ack: nextRecvSeq - 1,
        b64: entry.cipherB64,
        ts: Date.now()
      }, seq === 0);
      if (entry.retries >= 4) return;
      entry.retries += 1;
      const backoff = Math.min(15000, 2500 * (2 ** (entry.retries - 1)));
      entry.timer = setTimeout(() => publishFrameEntry(seq, entry), backoff);
    }

    function enqueueOutbound(chName, payload) {
      if (state.closed || closed) return;
      const isText = typeof payload === 'string';
      const payloadBytes = isText ? encode.encode(payload)
        : payload instanceof Uint8Array ? payload : new Uint8Array(payload);
      if (payloadBytes.byteLength > maxEnvelopeBytes) return;
      // Handshake timers in auth.mjs / password-session.mjs repeat identical initial frames;
      // avoid emitting duplicate Nostr events while the initial reliable frame is pending or unacked.
      if ((chName === 'auth' || chName === 'ctrl') && (unacked.size > 0 || pendingFrames.size > 0)) {
        const matchesPayload = entry => entry.chName === chName && entry.isText === isText &&
          entry.payloadBytes.byteLength === payloadBytes.byteLength &&
          entry.payloadBytes.every((b, idx) => b === payloadBytes[idx]);
        for (const pending of unacked.values()) {
          if (matchesPayload(pending)) return;
        }
        for (const pending of pendingFrames) {
          if (matchesPayload(pending)) return;
        }
      }
      const queuedMeta = { chName, isText, payloadBytes };
      pendingFrames.add(queuedMeta);
      writeChain = writeChain.then(async () => {
        if (state.closed || closed) return;
        const seq = nextSendSeq++;
        const packed = encode.encode(JSON.stringify({ ch: chName, k: isText ? 's' : 'b', d: toBase64(payloadBytes) }));
        const cipherB64 = await sealWithKey(sendKey, packed, `${topic}\0${selfId}\0${peerId}\0${seq}`);
        if (state.closed || closed) return;
        const entry = { chName, isText, payloadBytes, cipherB64, retries: 0, timer: null };
        unacked.set(seq, entry);
        publishFrameEntry(seq, entry);
      }).catch(() => {}).finally(() => {
        pendingFrames.delete(queuedMeta);
      });
    }

    state.handleAck = ack => {
      if (!Number.isSafeInteger(ack) || ack < 0) return;
      for (const [seq, entry] of unacked.entries()) {
        if (seq <= ack) {
          clearTimeout(entry.timer);
          unacked.delete(seq);
        }
      }
    };

    state.handleFrame = async (seq, ack, b64) => {
      state.resetIdle();
      state.handleAck(ack);
      if (!Number.isSafeInteger(seq) || seq < 0 || typeof b64 !== 'string') return;
      if (seq < nextRecvSeq) {
        scheduleAck();
        return;
      }
      if (seq - nextRecvSeq >= maxOutOfOrder) return;
      if (!outOfOrder.has(seq)) {
        const plain = await openWithKey(recvKey, b64, `${topic}\0${peerId}\0${selfId}\0${seq}`);
        if (state.closed || closed) return;
        const frame = JSON.parse(decode.decode(plain));
        if (!frame || typeof frame.ch !== 'string' || (frame.k !== 's' && frame.k !== 'b') || typeof frame.d !== 'string') return;
        const delivered = frame.k === 's' ? decode.decode(fromBase64(frame.d)) : fromBase64(frame.d).buffer;
        outOfOrder.set(seq, { ch: frame.ch, data: delivered });
      }
      while (outOfOrder.has(nextRecvSeq)) {
        const next = outOfOrder.get(nextRecvSeq);
        outOfOrder.delete(nextRecvSeq);
        nextRecvSeq++;
        state.openChannel(next.ch)._deliver(next.data);
      }
      scheduleAck();
    };

    state.resetIdle();
    return state;
  }

  const inboundChains = new Map();

  function emitPeerReady(peerId, peerState, localBinding) {
    peerState.notified = true;
    onPeer?.({
      peerId,
      bindings: { local: localBinding, remote: `relay-fallback-ecdh-v1:${peerState.peerEphHex}` },
      openChannel: peerState.openChannel,
      signal: peerState.controller.signal
    });
  }

  async function handleRelayMessage(url, raw, retireRelay, socketState) {
    let tuple;
    try { tuple = JSON.parse(raw); } catch { return; }
    if (!Array.isArray(tuple)) return;
    const [msgType, arg1, arg2, arg3] = tuple;
    if (msgType === 'EOSE' && arg1 === subId) {
      socketState?.markEose?.();
      return;
    }
    if (msgType === 'CLOSED' && arg1 === subId && typeof arg2 === 'string' && /^(blocked|restricted|auth-required|pow):/.test(arg2)) {
      retireRelay();
      return;
    }
    if (msgType === 'OK' && arg2 === false && typeof arg3 === 'string' && /^(blocked|restricted|auth-required|pow):/.test(arg3)) {
      retireRelay();
      return;
    }
    if (msgType !== 'EVENT' || arg1 !== subId || !arg2 || typeof arg2 !== 'object') return;
    const isHistorical = Boolean(socketState && !socketState.seenEose);
    if (isHistorical && !active) return;
    const { id, content } = arg2;
    if (typeof id !== 'string' || typeof content !== 'string' || content.length > maxEnvelopeBytes * 2 || !recordSeenId(id)) return;
    const { topic, envelopeKey, localBinding, ephHex } = await readyPromise;
    if (closed) return;
    let envelope;
    try {
      const bytes = await openWithKey(envelopeKey, content, topic);
      envelope = JSON.parse(decode.decode(bytes));
    } catch {
      return;
    }
    if (!envelope || typeof envelope !== 'object' || !isValidPeerId(envelope.from) || envelope.from === selfId) return;
    if (!Number.isSafeInteger(envelope.ts) || Date.now() - envelope.ts > maxEventAgeMs || envelope.ts - Date.now() > maxEventFutureMs) return;
    if (envelope.to && envelope.to !== selfId) return;
    const peerId = envelope.from;

    if (envelope.t === 'bye') {
      const chain = (inboundChains.get(peerId) || Promise.resolve()).then(() => {
        if (!closed) removePeer(peerId);
      }).catch(() => {});
      inboundChains.set(peerId, chain);
      return;
    }
    if (envelope.t === 'h') {
      if (!pubPattern.test(envelope.eph) || !shouldAcceptPeer(peerId)) return;
      const chain = (inboundChains.get(peerId) || Promise.resolve()).then(async () => {
        if (closed || !shouldAcceptPeer(peerId)) return;
        const existing = peerMap.get(peerId);
        if (existing) {
          existing.resetIdle();
          if (existing.peerEphHex === envelope.eph) {
            // Notify responder once peer echoes our current ephemeral key back to us.
            if (!existing.notified && envelope.re === ephHex) {
              emitPeerReady(peerId, existing, localBinding);
            } else if (active && !envelope.to) {
              sendHello(peerId, envelope.eph);
            }
            return;
          }
          removePeer(peerId, true);
        } else if (peerMap.size >= maxPeers) {
          return;
        }
        if (!active) {
          active = true;
          scheduleAnnounce();
        }
        const peerState = await createPeerState(peerId, envelope.eph);
        if (closed || peerMap.has(peerId) || !shouldAcceptPeer(peerId)) {
          peerState.controller.abort();
          clearTimeout(peerState.idleTimer);
          return;
        }
        peerMap.set(peerId, peerState);
        // Require the peer to echo our current ephemeral key before activating auth/session
        // so stale Nostr events replayed from closed tabs cannot trigger false auth failures.
        sendHello(peerId, envelope.eph);
        if (envelope.re === ephHex) emitPeerReady(peerId, peerState, localBinding);
      }).catch(() => {});
      inboundChains.set(peerId, chain);
      return;
    }
    if (envelope.t === 'a' || envelope.t === 'f') {
      const chain = inboundChains.get(peerId) || Promise.resolve();
      const next = chain.then(async () => {
        const peerState = peerMap.get(peerId);
        if (!peerState || peerState.closed || closed) return;
        if (envelope.t === 'a') {
          peerState.resetIdle();
          peerState.handleAck(envelope.ack);
        } else {
          await peerState.handleFrame(envelope.seq, envelope.ack, envelope.b64);
        }
      }).catch(() => {});
      inboundChains.set(peerId, next);
    }
  }

  function startListening() {
    if (closed || setupStarted) return;
    setupStarted = true;
    ensureRelayConnections();
  }

  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(announceTimer);
    clearTimeout(publishDrainTimer);
    publishQueue.length = 0;
    const notifyBye = active && anyEverOpened;
    for (const id of [...peerMap.keys()]) removePeer(id, false);
    if (notifyBye) {
      void publishNow({ t: 'bye', from: selfId, ts: Date.now() }).catch(() => {}).finally(closeSockets);
    } else {
      closeSockets();
    }
    function closeSockets() {
      for (const socket of activeSockets.values()) {
        try {
          if (socket.readyState === 1) socket.send(JSON.stringify(['CLOSE', subId]));
          socket.close();
        } catch {}
      }
      activeSockets.clear();
    }
  }

  signal?.addEventListener('abort', close, { once: true });
  startListening();

  return {
    get active() { return active; },
    activate() {
      if (closed) return;
      startListening();
      if (active) return;
      active = true;
      scheduleAnnounce();
      if (activeSockets.size === 0 && connectAttemptCursor >= candidateUrls.length && !anyEverOpened && !relayFailureReported) {
        relayFailureReported = true;
        onRelayError?.('relay-failed');
      }
    },
    retirePeer(peerId) {
      removePeer(peerId, false);
    },
    hasPeer(peerId) {
      return peerMap.has(peerId);
    },
    close
  };
}
