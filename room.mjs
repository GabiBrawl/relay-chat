import { joinRoom } from './lib/nostr.bundle.mjs?v=sw-1';
import { createPeerLanePool } from './lib/peer-lanes.mjs?v=sw-1';
import { createTransfer } from './lib/transfer.mjs?v=sw-1';
import { authenticateIdentity, extractDtlsFingerprints } from './src/crypto/auth.mjs?v=sw-1';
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

export async function connectChat({ code, password, direct = false, identity, expectedDevice, callbacks }) {
  const protection = password ? await import('./lib/password-session.mjs?v=sw-1') : null;
  const passwordSession = await protection?.preparePasswordSession(code, password);
  const mediaTools = passwordSession ? await import('./lib/sealed-media.mjs?v=sw-1') : null;
  const room = joinRoom({
    appId: passwordSession ? 'gabibrawl-relay-chat-password-prototype-v1' : 'gabibrawl-portfolio-relay-chat-v1',
    identity: 'none',
    maxUsers: direct ? 2 : roomLimit,
    rtcConfig: { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] }
  }, code);
  const action = passwordSession ? null : room.makeAction('relay-chat-v1', { maxPayloadBytes: 16 * 1024 });
  let self;
  let mediaWorker;
  try {
    self = await room.getSelf();
    mediaWorker = await mediaTools?.openSealedMedia();
  } catch (error) {
    passwordSession?.close();
    mediaWorker?.terminate();
    await room.leave().catch(() => {});
    throw error;
  }
  const peers = new Map();
  let closed = false;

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

  function removePeer(id) {
    const peer = peers.get(id);
    if (!peer) return;
    peers.delete(id);
    peer.lanePool?.close();
    peer.events.abort();
    peer.control?.close();
    for (const { transfer, channel, lifetime } of peer.files.values()) {
      lifetime.abort();
      transfer.close({ preserve: true });
      channel.close();
    }
    if (peer.ready) callbacks.leave(id);
  }

  function receivePacket(peerId, packet) {
    const peer = peers.get(peerId);
    if (packet?.kind === 'file-lane') {
      if (peer?.ready) void peer.lanePool?.handleSignal(packet);
      return;
    }
    if (peer?.ready) callbacks.message(peerId, packet);
    else if (peer?.pending.length < 32) peer.pending.push(packet);
  }
  action?.onMessage((packet, { peerId }) => receivePacket(peerId, packet));
  room.onPeerStream((stream, { peerId, metadata }) => {
    const peer = peers.get(peerId);
    if (!peer?.ready || (passwordSession && !peer.media?.(stream))) return;
    const audio = stream.getAudioTracks().length;
    const video = stream.getVideoTracks().length;
    if (audio && !video) {
      callbacks.audio(peerId, stream, metadata?.call);
    } else if (direct && video === 1 && !audio) {
      callbacks.video(peerId, stream, metadata?.call, metadata?.camera);
    }
  });
  room.onPeerJoin(({ peerId }) => {
    if (closed || peers.has(peerId)) return;
    const connection = room.getPeers()[peerId]?.connection;
    if (!connection) return;
    const peer = { events: new AbortController(), files: new Map(), pending: [] };
    peers.set(peerId, peer);
    function rejectPeer(error) {
      if (peer.events.signal.aborted) return;
      removePeer(peerId);
      connection.close();
      if (error) callbacks.error(error);
    }
    const authenticated = authenticateIdentity(connection, code, identity, peer.events.signal, expectedDevice);
    void authenticated.catch(() => rejectPeer('identity-auth-failed'));
    if (!passwordSession) {
      void authenticated.then(peerIdentity => {
        if (!peer.events.signal.aborted) activatePeer(peerId, connection, peer, peerIdentity);
      }).catch(() => rejectPeer('identity-auth-failed'));
    }
    else {
      try {
        const channel = connection.createDataChannel('relay-chat-sealed-v1', { negotiated: true, id: 66 });
        channel.binaryType = 'arraybuffer';
        channel.bufferedAmountLowThreshold = fileBufferThreshold;
        peer.control = channel;
        passwordSession.connect(channel, self.peerId, peerId, peer.events.signal, async session => {
          const peerIdentity = await authenticated;
          if (peer.events.signal.aborted) return;
          peer.sealed = session;
          if (mediaWorker) peer.media = await mediaTools.installSealedMedia(connection, mediaWorker, session, peer.events.signal);
          if (!peer.events.signal.aborted) activatePeer(peerId, connection, peer, peerIdentity);
        }, packet => receivePacket(peerId, packet), (verified, reason) => rejectPeer(verified ? null :
          reason === 'handshake' ? 'password-auth-failed' : 'peer-connect-failed'),
        createChannelSender(channel, null, peer.events.signal));
      } catch {
        rejectPeer('password-auth-failed');
      }
    }
  }, { replay: true });

  function activatePeer(peerId, connection, peer, identity) {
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
    callbacks.join(peerId, identity);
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
      const tampered = Boolean(peer.verification && peer.verification.digest !== info.digest);
      peer.verification = info;
      callbacks.peerVerify?.(peerId, { code: info.code, digest: info.digest, tampered });
    }
    void syncVerification();
    connection.addEventListener('signalingstatechange', () => {
      if (connection.signalingState === 'stable') void syncVerification();
    }, { signal: peer.events.signal });
  }
  room.onPeerLeave(({ peerId }) => removePeer(peerId));
  room.onError(({ code: error }) => callbacks.error(error));

  function addMedia(stream, target, metadata) {
    if (!peers.get(target)?.ready) return Promise.reject(new Error('Device authentication is incomplete.'));
    if (passwordSession && !peers.get(target)?.media) return Promise.reject(new Error('Protected media is unavailable.'));
    return room.addStream(stream, { target, metadata });
  }

  return {
    id: self.peerId,
    async send(packet, target) {
      if (target) {
        const peer = peers.get(target);
        if (!peer?.ready) throw new Error('Device authentication is incomplete.');
        return action ? action.send(packet, { target }) : peer.sealed.send(packet);
      }
      const recipients = [...peers].filter(([, peer]) => peer.ready);
      if (action && recipients.length) return action.send(packet, { target: recipients.map(([id]) => id) });
      if (!action) await Promise.all(recipients.map(([, peer]) => peer.sealed.send(packet)));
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
      for (const id of peers.keys()) removePeer(id);
      passwordSession?.close();
      mediaWorker?.terminate();
      return room.leave().catch(() => {});
    }
  };
}
