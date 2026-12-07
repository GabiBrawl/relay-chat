import { joinRoom } from './lib/nostr.bundle.mjs';
import { createTransfer } from './lib/transfer.mjs';

export const roomLimit = 8;
const fileBufferLimit = 1024 * 1024;
const fileBufferThreshold = fileBufferLimit / 2;

export function extractDtlsFingerprints(sdp) {
  if (!sdp || typeof sdp !== 'string') return [];
  const fingerprints = new Set();
  for (const match of sdp.matchAll(/^a=fingerprint:([^\r\n]+)$/gm)) {
    const value = match[1]?.trim().toLowerCase();
    if (value) fingerprints.add(value);
  }
  return [...fingerprints].sort();
}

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

async function sendChunk(channel, data, signal) {
  if (channel.bufferedAmount > fileBufferLimit) {
    await new Promise((resolve, reject) => {
      const events = new AbortController();
      const finish = error => {
        events.abort();
        signal.removeEventListener('abort', fail);
        error ? reject(error) : resolve();
      };
      const fail = () => finish(new Error('File connection closed.'));
      channel.addEventListener('bufferedamountlow', () => finish(), { signal: events.signal });
      signal.addEventListener('abort', fail, { once: true });
      if (signal.aborted || channel.readyState !== 'open') fail();
    });
  }
  if (signal.aborted || channel.readyState !== 'open') throw new Error('File connection closed.');
  channel.send(data);
}

export async function connectChat({ code, password, direct = false, callbacks }) {
  const room = joinRoom({
    appId: 'gabibrawl-portfolio-relay-chat-v1',
    identity: 'none',
    maxUsers: direct ? 2 : roomLimit,
    ...(password && { password }),
    rtcConfig: { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] }
  }, code);
  const action = room.makeAction('relay-chat-v1', { maxPayloadBytes: 16 * 1024 });
  let self;
  try {
    self = await room.getSelf();
  } catch (error) {
    await room.leave().catch(() => {});
    throw error;
  }
  const peers = new Map();
  let closed = false;

  function removePeer(id) {
    const peer = peers.get(id);
    if (!peer) return;
    peers.delete(id);
    peer.events.abort();
    for (const { transfer, channel, lifetime } of peer.files.values()) {
      lifetime.abort();
      transfer.close();
      channel.close();
    }
    callbacks.leave(id);
  }

  action.onMessage((packet, { peerId }) => {
    if (peers.has(peerId)) callbacks.message(peerId, packet);
  });
  room.onPeerStream((stream, { peerId, metadata }) => {
    if (!peers.has(peerId)) return;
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
    const peer = { events: new AbortController(), files: new Map() };
    peers.set(peerId, peer);
    callbacks.join(peerId);
    function bindFiles(direction, id) {
      const channel = connection.createDataChannel('relay-chat-file-v2', { negotiated: true, id });
      channel.binaryType = 'arraybuffer';
      channel.bufferedAmountLowThreshold = fileBufferThreshold;
      const lifetime = new AbortController();
      const transfer = createTransfer({
        maxMessageSize: connection.sctp?.maxMessageSize,
        allowLargeWindow: () => peers.size === 1,
        send: data => sendChunk(channel, data, lifetime.signal),
        offer(name, size, metadata) {
          if (direction === 'receive') callbacks.fileOffer(peerId, size, metadata.id);
          else void transfer.reject();
        },
        update: message => callbacks.fileUpdate(peerId, direction, message),
        progress: (bytes, total) => callbacks.fileProgress(peerId, direction, bytes, total),
        done: (message, blob, _name, writer, fileId, integrity) =>
          callbacks.fileDone(peerId, direction, message, { blob, writer, fileId, integrity }),
        failed: error => callbacks.fileDone(peerId, direction, error.message)
      });
      peer.files.set(direction, { transfer, channel, lifetime });
      const options = { signal: peer.events.signal };
      channel.addEventListener('open', () => callbacks.fileReady(peerId, direction, true), options);
      channel.addEventListener('message', event => transfer.receive(event.data), options);
      function closeFileChannel() {
        if (lifetime.signal.aborted) return;
        lifetime.abort();
        transfer.close();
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
  }, { replay: true });
  room.onPeerLeave(({ peerId }) => removePeer(peerId));
  room.onError(({ code: error }) => callbacks.error(error));

  return {
    id: self.peerId,
    send: (packet, target) => action.send(packet, target ? { target } : {}),
    addAudio: (stream, target, call) => room.addStream(stream, { target, metadata: { call } }),
    removeAudio: (stream, target) => room.removeStream(stream, { target }),
    addCamera: (stream, target, call, camera) => room.addStream(stream, { target, metadata: { call, camera } }),
    removeCamera: (stream, target) => room.removeStream(stream, { target }),
    transfer(id, direction) {
      const file = peers.get(id)?.files.get(direction);
      return file?.channel.readyState === 'open' ? file.transfer : undefined;
    },
    close() {
      if (closed) return;
      closed = true;
      for (const id of peers.keys()) removePeer(id);
      return room.leave().catch(() => {});
    }
  };
}
