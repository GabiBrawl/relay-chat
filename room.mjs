import { joinRoom } from './lib/nostr.bundle.mjs?v=sw-1';
import { createPeerLanePool } from './lib/peer-lanes.mjs?v=sw-1';
import { createRelayFallback } from './lib/relay-fallback.mjs?v=sw-1';
import { createTransfer } from './lib/transfer.mjs?v=sw-1';
import { observePairingProgress } from './lib/pairing-progress.mjs?v=sw-1';
import { authenticateChannel, authenticateIdentity, extractDtlsFingerprints } from './src/crypto/auth.mjs?v=sw-1';
export { extractDtlsFingerprints } from './src/crypto/auth.mjs?v=sw-1';

export const roomLimit = 8;
const fileBufferMin = 512 * 1024;
const fileBufferMax = 4 * 1024 * 1024;
const fileBufferThreshold = fileBufferMin >> 1;

export async function derivePeerVerification(roomCode, selfId, localDtls, peerId, remoteDtls) {
  if (!selfId || !peerId || !localDtls.length || !remoteDtls.length || !globalThis.crypto?.subtle) return null;
  const localEntry = [selfId, ...localDtls];
  const remoteEntry = [peerId, ...remoteDtls];
  const pair = selfId < peerId ? [localEntry, remoteEntry] : [remoteEntry, localEntry];
  const payload = new TextEncoder().encode(JSON.stringify(['relay-chat-sas-v1', roomCode, pair]));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', payload));
  const hex = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
  const view = new DataView(digest.buffer);
  const groups = [];
  for (let index = 0; index < 4; index += 1) {
    groups.push(String(view.getUint32(index * 4) % 10000).padStart(4, '0'));
  }
  return {
    code: groups.join(' '),
    digest: hex,
    localKey: localDtls.join(','),
    remoteKey: remoteDtls.join(',')
  };
}

async function waitForBufferLow(channel, signal) {
  await new Promise((resolve, reject) => {
    const events = new AbortController();
    const finish = error => {
      events.abort();
      signal.removeEventListener('abort', fail);
      error ? reject(error) : resolve();
    };
    const fail = () => finish(new Error('File connection closed.'));
    channel.addEventListener('bufferedamountlow', () => finish(), { signal: events.signal });
    channel.addEventListener('close', fail, { signal: events.signal });
    channel.addEventListener('error', fail, { signal: events.signal });
    signal.addEventListener('abort', fail, { once: true });
    if (signal.aborted || channel.readyState !== 'open') fail();
  });
}

function createChannelBuffer(channel, signal) {
  let limit = fileBufferMin;
  let windowStart = performance.now();
  let windowStartBuffered = channel.bufferedAmount || 0;
  let windowBytesSent = 0;
  let rateEma = 0;
  channel.bufferedAmountLowThreshold = fileBufferThreshold;

  function sampleDrain() {
    const now = performance.now();
    const dt = now - windowStart;
    if (dt < 250) return;
    const buffered = channel.bufferedAmount || 0;
    if (dt < 2000) {
      const drained = Math.max(0, windowStartBuffered + windowBytesSent - buffered);
      if (drained > 0) {
        const instRate = (drained * 1000) / dt;
        rateEma = rateEma ? rateEma * 0.5 + instRate * 0.5 : instRate;
        const nextLimit = Math.min(fileBufferMax, Math.max(fileBufferMin, Math.round(rateEma * 0.25)));
        if (Math.abs(nextLimit - limit) >= 64 * 1024) {
          limit = nextLimit;
          channel.bufferedAmountLowThreshold = limit >> 1;
        }
      }
    }
    windowStart = now;
    windowStartBuffered = buffered;
    windowBytesSent = 0;
  }

  return async payload => {
    sampleDrain();
    if (channel.bufferedAmount > limit) {
      await waitForBufferLow(channel, signal);
      sampleDrain();
    }
    if (signal.aborted || channel.readyState !== 'open') throw new Error('File connection closed.');
    channel.send(payload);
    windowBytesSent += payload.byteLength ?? payload.length ?? 0;
  };
}

export async function connectChat({ code, password, direct = false, preferRelayFallback = false, identity, expectedDevice, callbacks }) {
  const protection = password ? await import('./lib/password-session.mjs?v=sw-1') : null;
  const passwordSession = await protection?.preparePasswordSession(code, password);
  const mediaTools = passwordSession ? await import('./lib/sealed-media.mjs?v=sw-1') : null;
  const appId = passwordSession ? 'gabibrawl-relay-chat-password-prototype-v1' : 'gabibrawl-portfolio-relay-chat-v1';
  const roomLifetime = new AbortController();
  let activateRelay = () => {};
  const room = joinRoom({
    appId,
    identity: 'none',
    maxUsers: direct ? 2 : roomLimit,
    rtcConfig: { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] },
    rtcPolyfill: class extends RTCPeerConnection {
      constructor(config) {
        super(config);
        observePairingProgress(this, roomLifetime.signal, () => {}, () => activateRelay());
      }
    }
  }, code);
  const action = passwordSession ? null : room.makeAction('relay-chat-v1', { maxPayloadBytes: 16 * 1024 });
  let self;
  let mediaWorker;
  try {
    self = await room.getSelf();
    mediaWorker = await mediaTools?.openSealedMedia();
  } catch (error) {
    roomLifetime.abort();
    passwordSession?.close();
    mediaWorker?.terminate();
    await room.leave().catch(() => {});
    throw error;
  }
  const peers = new Map();
  const upgradingPeers = new Map();
  let closed = false;
  let preferTimer = null;

  function createChannelSender(channel, frame, signal) {
    const sendWithBuffer = createChannelBuffer(channel, signal);
    let txQueue = Promise.resolve();
    return data => {
      const sealed = frame ? frame.seal(data) : Promise.resolve(data);
      void sealed.catch(() => {});
      const operation = txQueue.then(async () => sendWithBuffer(await sealed));
      txQueue = operation.catch(() => {});
      return operation;
    };
  }

  function teardownPeerState(peer) {
    peer.lanePool?.close();
    peer.events.abort();
    peer.control?.close();
    for (const { transfer, channel, lifetime } of peer.files.values()) {
      lifetime.abort();
      transfer.close({ preserve: true });
      channel.close();
    }
    peer.files.clear();
  }

  function removePeer(id) {
    const upgrading = upgradingPeers.get(id);
    if (upgrading) {
      upgradingPeers.delete(id);
      teardownPeerState(upgrading);
    }
    const peer = peers.get(id);
    if (!peer) return;
    peers.delete(id);
    teardownPeerState(peer);
    if (peer.ready) callbacks.leave(id);
  }

  function receivePacket(peerId, packet, candidate) {
    const peer = candidate || peers.get(peerId);
    if (packet?.kind === 'file-lane') {
      if (peer?.ready) void peer.lanePool?.handleSignal(packet);
      return;
    }
    if (peer?.ready) callbacks.message(peerId, packet);
    else if (peer?.pending.length < 32) peer.pending.push(packet);
  }
  action?.onMessage((packet, { peerId }) => {
    const activePeer = peers.get(peerId);
    if (activePeer?.mode === 'webrtc') {
      receivePacket(peerId, packet, activePeer);
      return;
    }
    const candidate = upgradingPeers.get(peerId);
    if (candidate) receivePacket(peerId, packet, candidate);
  });
  room.onPeerStream((stream, { peerId, metadata }) => {
    const peer = peers.get(peerId);
    if (!peer?.ready || peer.mode !== 'webrtc' || (passwordSession && !peer.media?.(stream))) return;
    const audio = stream.getAudioTracks().length;
    const video = stream.getVideoTracks().length;
    if (audio && !video) {
      callbacks.audio(peerId, stream, metadata?.call);
    } else if (direct && video === 1 && !audio) {
      callbacks.video(peerId, stream, metadata?.call, metadata?.camera);
    }
  });
  function setupProtectedPeer({ peerId, peer, channel, authenticated, sendControl, onReady, onReject, onMedia }) {
    peer.control = channel;
    passwordSession.connect(channel, self.peerId, peerId, peer.events.signal, async session => {
      const peerIdentity = await authenticated;
      if (peer.events.signal.aborted) return;
      peer.sealed = session;
      if (onMedia) await onMedia(session);
      if (!peer.events.signal.aborted) onReady(peerIdentity);
    }, packet => receivePacket(peerId, packet, peer), (verified, reason) => onReject(verified ? null :
      reason === 'handshake' ? 'password-auth-failed' : 'peer-connect-failed'),
    sendControl);
  }

  const relayFallback = createRelayFallback({
    appId,
    roomId: code,
    selfId: self.peerId,
    password: password || '',
    maxPeers: direct ? 2 : roomLimit,
    signal: roomLifetime.signal,
    shouldAcceptPeer: peerId => {
      const existing = peers.get(peerId);
      return !existing || existing.mode === 'relay';
    },
    onRelayError(errCode) {
      if (!closed && errCode === 'relay-failed') callbacks.error('relay-failed');
    },
    onPeer({ peerId, bindings, openChannel, signal: fbSignal }) {
      const existing = peers.get(peerId);
      if (closed || (existing && existing.mode === 'webrtc')) {
        relayFallback.retirePeer(peerId);
        return;
      }
      if (existing?.mode === 'relay') removePeer(peerId);
      clearTimeout(preferTimer);
      const events = new AbortController();
      fbSignal.addEventListener('abort', () => {
        if (peers.get(peerId) === peer) removePeer(peerId);
      }, { once: true, signal: events.signal });
      const dataCh = openChannel('data');
      const peer = {
        mode: 'relay',
        events,
        files: new Map(),
        pending: [],
        sendPacket: passwordSession
          ? packet => peer.sealed.send(packet)
          : async packet => {
            if (dataCh.readyState !== 'open') throw new Error('Relay connection closed.');
            dataCh.send(JSON.stringify(packet));
          }
      };
      peers.set(peerId, peer);
      if (!passwordSession) {
        dataCh.addEventListener('message', ({ data }) => {
          if (typeof data !== 'string' || peer.events.signal.aborted) return;
          let packet;
          try { packet = JSON.parse(data); } catch { return; }
          receivePacket(peerId, packet, peer);
        }, { signal: peer.events.signal });
      }
      function rejectRelayPeer(error) {
        if (peer.events.signal.aborted) return;
        removePeer(peerId);
        relayFallback.retirePeer(peerId);
        if (error) callbacks.error(error);
      }
      const authenticated = authenticateChannel({
        channel: openChannel('auth'),
        readBindings: () => bindings,
        roomId: code,
        getIdentity: identity,
        signal: peer.events.signal,
        expectedDevice
      });
      void authenticated.catch(() => rejectRelayPeer('identity-auth-failed'));
      const activateRelayPeer = peerIdentity => {
        if (peer.events.signal.aborted || peers.get(peerId) !== peer) return;
        peer.ready = true;
        callbacks.join(peerId, peerIdentity, { mode: 'relay' });
        for (const packet of peer.pending.splice(0)) {
          if (packet?.kind !== 'file-lane') callbacks.message(peerId, packet);
        }
        void derivePeerVerification(code, self.peerId, [bindings.local], peerId, [bindings.remote]).then(info => {
          if (!info || closed || peer.events.signal.aborted || peers.get(peerId) !== peer) return;
          peer.verification = info;
          callbacks.peerVerify?.(peerId, { code: info.code, digest: info.digest, tampered: false, mode: 'relay' });
        });
      };
      if (!passwordSession) {
        void authenticated.then(peerIdentity => {
          if (!peer.events.signal.aborted) activateRelayPeer(peerIdentity);
        }).catch(() => rejectRelayPeer('identity-auth-failed'));
      } else {
        try {
          const ctrlCh = openChannel('ctrl');
          setupProtectedPeer({
            peerId, peer, channel: ctrlCh, authenticated,
            sendControl: async data => {
              if (peer.events.signal.aborted || ctrlCh.readyState !== 'open') throw new Error('Relay connection closed.');
              ctrlCh.send(data);
            },
            onReady: activateRelayPeer,
            onReject: rejectRelayPeer
          });
        } catch {
          rejectRelayPeer('password-auth-failed');
        }
      }
    },
    onPeerLeave(peerId) {
      if (peers.get(peerId)?.mode === 'relay') removePeer(peerId);
    }
  });

  activateRelay = () => {
    if (closed || roomLifetime.signal.aborted || relayFallback.active) return;
    clearTimeout(preferTimer);
    relayFallback.activate();
    callbacks.error('relay-fallback-connecting');
  };
  if (preferRelayFallback) {
    preferTimer = setTimeout(() => {
      if (!peers.size) activateRelay();
    }, 3000);
  }

  room.onPeerJoin(({ peerId }) => {
    if (closed) return;
    const existing = peers.get(peerId);
    if (existing?.mode === 'webrtc') return;
    const connection = room.getPeers()[peerId]?.connection;
    if (!connection) return;
    clearTimeout(preferTimer);
    const prevUpgrading = upgradingPeers.get(peerId);
    if (prevUpgrading) {
      if (prevUpgrading.connection === connection) return;
      upgradingPeers.delete(peerId);
      teardownPeerState(prevUpgrading);
    }
    const peer = {
      mode: 'webrtc',
      connection,
      events: new AbortController(),
      files: new Map(),
      pending: [],
      sendPacket: passwordSession
        ? packet => peer.sealed.send(packet)
        : packet => action.send(packet, { target: peerId })
    };
    const isUpgrade = existing?.mode === 'relay';
    if (isUpgrade) upgradingPeers.set(peerId, peer);
    else peers.set(peerId, peer);

    function rejectPeer(error) {
      if (peer.events.signal.aborted) return;
      if (upgradingPeers.get(peerId) === peer) {
        upgradingPeers.delete(peerId);
        teardownPeerState(peer);
      } else {
        removePeer(peerId);
      }
      connection.close();
      if (error && !isUpgrade) callbacks.error(error);
    }
    const authenticated = authenticateIdentity(connection, code, identity, peer.events.signal, expectedDevice);
    void authenticated.catch(() => rejectPeer('identity-auth-failed'));
    if (!passwordSession) {
      void authenticated.then(peerIdentity => {
        if (!peer.events.signal.aborted) activatePeer(peerId, connection, peer, peerIdentity);
      }).catch(() => rejectPeer('identity-auth-failed'));
    } else {
      try {
        const channel = connection.createDataChannel('relay-chat-sealed-v1', { negotiated: true, id: 66 });
        channel.binaryType = 'arraybuffer';
        channel.bufferedAmountLowThreshold = fileBufferThreshold;
        setupProtectedPeer({
          peerId, peer, channel, authenticated,
          sendControl: createChannelSender(channel, null, peer.events.signal),
          onMedia: async session => {
            if (mediaWorker) peer.media = await mediaTools.installSealedMedia(connection, mediaWorker, session, peer.events.signal);
          },
          onReady: peerIdentity => activatePeer(peerId, connection, peer, peerIdentity),
          onReject: rejectPeer
        });
      } catch {
        rejectPeer('password-auth-failed');
      }
    }
  }, { replay: true });

  function activatePeer(peerId, connection, peer, identity) {
    if (upgradingPeers.get(peerId) === peer) upgradingPeers.delete(peerId);
    const prior = peers.get(peerId);
    const upgradedFromRelay = Boolean(prior && prior !== peer && prior.mode === 'relay');
    if (prior && prior !== peer) {
      peers.delete(peerId);
      teardownPeerState(prior);
      relayFallback.retirePeer(peerId);
    }
    peers.set(peerId, peer);
    peer.ready = true;
    const rtcConfig = {
      iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
        { urls: 'stun:stun.cloudflare.com:3478' }
      ]
    };
    peer.lanePool = createPeerLanePool({
      isOfferer: self.peerId < peerId,
      rtcConfig,
      signal: peer.events.signal,
      sendSignal: packet => (action ? action.send(packet, { target: peerId }) : peer.sealed.send(packet)).catch(() => {}),
      maxAuxLanes: () => (direct || peers.size === 1 ? 5 : 2),
      protection,
      sealed: peer.sealed,
      bufferThreshold: fileBufferThreshold,
      extractDtlsFingerprints,
      createSender: createChannelSender,
      isTransferBusy: () => [...peer.files.values()].some(({ transfer }) => transfer.busy),
      onLane({ slot, direction, maxMessageSize, send, drop }) {
        const entry = peer.files.get(direction);
        if (!entry) return { receive() {}, close() {} };
        return entry.transfer.attachLane({ id: slot, maxMessageSize, send, drop });
      }
    });
    if (upgradedFromRelay) callbacks.peerMode?.(peerId, 'webrtc', identity);
    else callbacks.join(peerId, identity, { mode: 'webrtc' });
    for (const packet of peer.pending.splice(0)) {
      if (packet?.kind === 'file-lane') void peer.lanePool.handleSignal(packet);
      else callbacks.message(peerId, packet);
    }
    function bindFiles(direction, id) {
      const messageSize = connection.sctp?.maxMessageSize;
      if (peer.sealed && messageSize > 0 && messageSize <= protection.sealedFileOverhead) {
        throw new Error('The data channel cannot carry encrypted file frames.');
      }
      const channel = connection.createDataChannel('relay-chat-file-v2', { negotiated: true, id });
      channel.binaryType = 'arraybuffer';
      channel.bufferedAmountLowThreshold = fileBufferThreshold;
      const lifetime = new AbortController();
      const frame = peer.sealed && protection.sealedFileChannel(peer.sealed, id);
      const transfer = createTransfer({
        maxMessageSize: frame ? (messageSize || 16 * 1024) - protection.sealedFileOverhead : messageSize,
        allowLargeWindow: () => peers.size === 1,
        requestLanes: count => peer.lanePool?.ensureAuxCount(count - 1),
        send: createChannelSender(channel, frame, lifetime.signal),
        offer(name, size, metadata) {
          if (direction === 'receive') callbacks.fileOffer(peerId, size, metadata.id);
          else void transfer.reject();
        },
        update: message => callbacks.fileUpdate(peerId, direction, message),
        progress: (bytes, total, stats) => callbacks.fileProgress(peerId, direction, bytes, total, stats),
        paused: state => callbacks.filePaused?.(peerId, direction, state),
        done: (message, blob, _name, writer, fileId, integrity) =>
          callbacks.fileDone(peerId, direction, message, { blob, writer, fileId, integrity }),
        failed: error => callbacks.fileDone(peerId, direction, error.message)
      });
      peer.files.set(direction, { transfer, channel, lifetime });
      const options = { signal: peer.events.signal };
      channel.addEventListener('open', () => callbacks.fileReady(peerId, direction, true), options);
      if (frame) protection.readOrdered(channel, plaintext => {
        if (!lifetime.signal.aborted) transfer.receive(plaintext);
      }, closeFileChannel, lifetime.signal, data => frame.open(data));
      else channel.addEventListener('message', event => transfer.receive(event.data), options);
      function closeFileChannel() {
        if (lifetime.signal.aborted) return;
        lifetime.abort();
        transfer.close({ preserve: true });
        channel.close();
        peer.files.delete(direction);
        callbacks.fileReady(peerId, direction, false);
      }
      channel.addEventListener('close', closeFileChannel, options);
      channel.addEventListener('error', closeFileChannel, options);
    }
    const first = self.peerId < peerId;
    for (const [direction, id] of [['send', first ? 64 : 65], ['receive', first ? 65 : 64]]) {
      try { bindFiles(direction, id); } catch { callbacks.fileReady(peerId, direction, false); }
    }
    let verifySeq = 0;
    let firstSync = true;
    async function syncVerification() {
      const localDtls = extractDtlsFingerprints(connection.localDescription?.sdp);
      const remoteDtls = extractDtlsFingerprints(connection.remoteDescription?.sdp);
      if (!localDtls.length || !remoteDtls.length) return;
      const localKey = localDtls.join(',');
      const remoteKey = remoteDtls.join(',');
      if (peer.verification && peer.verification.localKey === localKey && peer.verification.remoteKey === remoteKey) return;
      const seq = ++verifySeq;
      const info = await derivePeerVerification(code, self.peerId, localDtls, peerId, remoteDtls);
      if (!info || closed || seq !== verifySeq || peer.events.signal.aborted || !peers.has(peerId)) return;
      const isInitialUpgradeSync = firstSync && upgradedFromRelay;
      firstSync = false;
      const tampered = Boolean(!isInitialUpgradeSync && peer.verification && peer.verification.digest !== info.digest);
      peer.verification = info;
      callbacks.peerVerify?.(peerId, { code: info.code, digest: info.digest, tampered, mode: 'webrtc', upgradedFromRelay: isInitialUpgradeSync });
    }
    void syncVerification();
    connection.addEventListener('signalingstatechange', () => {
      if (connection.signalingState === 'stable') void syncVerification();
    }, { signal: peer.events.signal });
  }
  room.onPeerLeave(({ peerId }) => {
    const upgrading = upgradingPeers.get(peerId);
    if (upgrading) {
      upgradingPeers.delete(peerId);
      teardownPeerState(upgrading);
    }
    if (peers.get(peerId)?.mode === 'webrtc') removePeer(peerId);
  });
  room.onError(({ code: error }) => {
    if (error === 'peer-connect-failed') {
      if (!relayFallback.active) activateRelay();
      return;
    }
    callbacks.error(error);
  });

  function addMedia(stream, target, metadata) {
    const peer = peers.get(target);
    if (!peer?.ready) return Promise.reject(new Error('Device authentication is incomplete.'));
    if (peer.mode === 'relay') return Promise.reject(new Error('Voice and video calls require direct peer-to-peer and are unavailable in chat-only relay mode.'));
    if (passwordSession && !peer.media) return Promise.reject(new Error('Protected media is unavailable.'));
    return room.addStream(stream, { target, metadata });
  }

  return {
    id: self.peerId,
    preferRelayFallback: () => activateRelay(),
    async send(packet, target) {
      if (target) {
        const peer = peers.get(target);
        if (!peer?.ready) throw new Error('Device authentication is incomplete.');
        return peer.sendPacket(packet);
      }
      const rtcIds = [];
      const extraSends = [];
      for (const [id, peer] of peers.entries()) {
        if (!peer.ready) continue;
        if (action && peer.mode === 'webrtc') rtcIds.push(id);
        else extraSends.push(peer.sendPacket(packet));
      }
      const ops = [];
      if (rtcIds.length) ops.push(action.send(packet, { target: rtcIds }));
      if (extraSends.length) ops.push(...extraSends);
      await Promise.all(ops);
    },
    mediaAvailable: !passwordSession || Boolean(mediaWorker),
    addAudio: (stream, target, call) => addMedia(stream, target, { call }),
    removeAudio: (stream, target) => room.removeStream(stream, { target }),
    addCamera: (stream, target, call, camera) => addMedia(stream, target, { call, camera }),
    removeCamera: (stream, target) => room.removeStream(stream, { target }),
    transfer(id, direction) {
      const file = peers.get(id)?.files.get(direction);
      return file?.channel.readyState === 'open' ? file.transfer : undefined;
    },
    close() {
      if (closed) return;
      closed = true;
      clearTimeout(preferTimer);
      roomLifetime.abort();
      for (const id of [...upgradingPeers.keys()]) {
        const candidate = upgradingPeers.get(id);
        upgradingPeers.delete(id);
        if (candidate) teardownPeerState(candidate);
      }
      for (const id of [...peers.keys()]) removePeer(id);
      relayFallback.close();
      passwordSession?.close();
      mediaWorker?.terminate();
      return room.leave().catch(() => {});
    }
  };
}
