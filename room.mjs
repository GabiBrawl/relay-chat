import { joinRoom } from './lib/nostr.bundle.mjs';
import { createTransfer } from './lib/transfer.mjs';

export const roomLimit = 8;

export async function connectChat({ code, password, callbacks }) {
  const room = joinRoom({
    appId: 'gabibrawl-portfolio-relay-chat-v1',
    identity: 'none',
    maxUsers: roomLimit,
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
    for (const { transfer, channel } of peer.files.values()) {
      transfer.close();
      channel.close();
    }
    callbacks.leave(id);
  }

  action.onMessage((packet, { peerId }) => {
    if (peers.has(peerId)) callbacks.message(peerId, packet);
  });
  room.onPeerStream((stream, { peerId, metadata }) => {
    if (peers.has(peerId) && stream.getAudioTracks().length && !stream.getVideoTracks().length) {
      callbacks.audio(peerId, stream, metadata?.call);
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
      const transfer = createTransfer({
        send(data) { channel.send(data); },
        offer(name, size) {
          if (direction === 'receive') callbacks.fileOffer(peerId, name, size);
          else void transfer.reject();
        },
        update: message => callbacks.fileUpdate(peerId, direction, message),
        progress: (bytes, total) => callbacks.fileProgress(peerId, direction, bytes, total),
        done: (message, blob, name, writer, _id, integrity) =>
          callbacks.fileDone(peerId, direction, message, { blob, name, writer, integrity }),
        failed: error => callbacks.fileDone(peerId, direction, error.message)
      });
      peer.files.set(direction, { transfer, channel });
      const options = { signal: peer.events.signal };
      channel.addEventListener('open', () => callbacks.fileReady(peerId, direction, true), options);
      channel.addEventListener('message', event => transfer.receive(event.data), options);
      function closeFileChannel() {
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
  }, { replay: true });
  room.onPeerLeave(({ peerId }) => removePeer(peerId));
  room.onError(({ code: error }) => callbacks.error(error));

  return {
    id: self.peerId,
    send: (packet, target) => action.send(packet, target ? { target } : {}),
    addAudio: (stream, target, call) => room.addStream(stream, { target, metadata: { call } }),
    removeAudio: (stream, target) => room.removeStream(stream, { target }),
    transfer: (id, direction) => peers.get(id)?.files.get(direction)?.transfer,
    close() {
      if (closed) return;
      closed = true;
      for (const id of peers.keys()) removePeer(id);
      return room.leave().catch(() => {});
    }
  };
}
