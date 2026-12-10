import { topicPattern } from './constants.mjs';

export function dm(id) {
  return `dm/${id}`;
}

export function selectedPeer(current) {
  if (current.direct) return current.directPeer || '';
  return current.conversation.startsWith('dm/') ? current.conversation.slice(3) : '';
}

export function createProtocol({ get, getActive, report }) {
  function send(current, packet, target) {
    if (!current.transport) return Promise.resolve();
    return current.transport.send(packet, target);
  }

  function broadcast(current, packet, target) {
    void send(current, packet, target).catch(() => {
      if (getActive() === current) report('A peer could not be reached. Try again once they reconnect.');
    });
  }

  function profile(current, target) {
    broadcast(current, {
      kind: 'profile',
      name: current.name,
      call: current.call,
      voice: current.voice,
      ...(current.camera && { camera: current.camera.id }),
      muted: current.muted,
      speaking: current.speaking,
      topics: [...current.topics]
    }, target);
  }

  function greet(current, id) {
    const peer = current.peers.get(id);
    if (!current.transport || !peer || peer.greeted) return;
    peer.greeted = true;
    profile(current, id);
    if (current.pairingReceipt?.peerId === id && current.pairingReceipt.deviceId === peer.identity.deviceId) {
      broadcast(current, { kind: 'pairing-ready', nonce: current.pairingReceipt.nonce }, id);
      current.pairingReceipt = undefined;
    }
    if (!current.direct && get('history').checked) {
      for (const entry of current.publicHistory) {
        broadcast(current, {
          kind: 'history',
          id: entry.id,
          text: entry.text,
          topic: entry.topic,
          author: entry.authorId,
          authorName: entry.authorName,
          ts: entry.ts
        }, id);
      }
    }
  }

  function learnTopics(current, topics) {
    if (!Array.isArray(topics)) return;
    for (const topic of topics.slice(0, 16)) {
      if (typeof topic === 'string' && topicPattern.test(topic) && current.topics.size < 16) current.topics.add(topic);
    }
  }

  return { send, broadcast, profile, greet, learnTopics };
}
