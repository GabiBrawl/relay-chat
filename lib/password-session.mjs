import { cpace } from './cpace.bundle.mjs?v=sw-1';

const encode = new TextEncoder();
const decode = new TextDecoder('utf-8', { fatal: true });
const suite = 'relay-chat-cpace-aesgcm-v1';
const confirmation = suite + '/confirm';
const maxControlBytes = 16 * 1024;
export const sealedFileOverhead = 17;

function bytesOf(value) {
  if (!(value instanceof ArrayBuffer)) throw new Error('Expected binary data.');
  return new Uint8Array(value);
}

function ivFor(sequence) {
  if (sequence >= 2n ** 32n) throw new Error('Encryption key exhausted.');
  const iv = new Uint8Array(12);
  new DataView(iv.buffer).setBigUint64(4, sequence);
  return iv;
}

// Each ordered channel has separate keys in each direction and implicit counters.
function orderedCipher(key, receiving) {
  let sequence = 0n;
  return async bytes => {
    const algorithm = { name: 'AES-GCM', iv: ivFor(sequence++) };
    const use = receiving ? 'decrypt' : 'encrypt';
    return crypto.subtle[use](algorithm, await key, bytes);
  };
}

export function readOrdered(channel, onMessage, onError, signal, transform) {
  let queued = Promise.resolve();
  let count = 0;
  let bytes = 0;
  let failed = false;
  const fail = () => {
    if (failed || signal.aborted) return;
    failed = true;
    onError();
  };
  channel.addEventListener('message', ({ data }) => {
    if (failed || signal.aborted) return;
    if (!(data instanceof ArrayBuffer) || !data.byteLength || count >= 2048 || bytes + data.byteLength > 32 * 1024 * 1024) {
      fail();
      return;
    }
    count++;
    bytes += data.byteLength;
    const prepared = transform ? Promise.resolve().then(() => transform(data)) : null;
    if (prepared) void prepared.catch(() => {});
    queued = queued.then(async () => {
      try {
        if (!failed && !signal.aborted) await onMessage(prepared ? await prepared : data);
      } catch {
        fail();
      } finally {
        count--;
        bytes -= data.byteLength;
      }
    });
  }, { signal });
}

export function sealedFileChannel(session, id) {
  const seal = orderedCipher(session.key('send', `file/${id}`), false);
  const open = orderedCipher(session.key('receive', `file/${id}`), true);
  return {
    async seal(data) {
      const text = typeof data === 'string';
      const bytes = text ? encode.encode(data) : ArrayBuffer.isView(data)
        ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : bytesOf(data);
      const frame = new Uint8Array(bytes.byteLength + 1);
      frame[0] = Number(text);
      frame.set(bytes, 1);
      return seal(frame);
    },
    async open(data) {
      const frame = bytesOf(await open(data));
      if (frame[0] === 0) return frame.buffer.slice(1);
      if (frame[0] === 1) return decode.decode(frame.subarray(1));
      throw new Error('Invalid encrypted file frame.');
    }
  };
}

export async function preparePasswordSession(code, password) {
  const passwordKey = await crypto.subtle.importKey('raw', encode.encode(password), 'PBKDF2', false, ['deriveBits']);
  const secret = new Uint8Array(await crypto.subtle.deriveBits({
    name: 'PBKDF2', salt: encode.encode(JSON.stringify([suite, code])), hash: 'SHA-256', iterations: 200000
  }, passwordKey, 256));

  function connect(channel, selfId, peerId, signal, onReady, onMessage, onError, write) {
    const ids = [selfId, peerId].sort();
    const channelId = encode.encode(JSON.stringify([suite, code, ids]));
    const localNonce = crypto.getRandomValues(new Uint8Array(32));
    const frame = (type, bytes) => {
      const out = new Uint8Array(1 + bytes.length);
      out[0] = type;
      out.set(bytes, 1);
      return out;
    };
    const nonceFrame = frame(1, localNonce);
    let phase = 'nonce';
    let sid, remoteNonce, pendingShare, exchange, encrypt, decrypt, session, nonceTimer;
    let sends = Promise.resolve();
    const timer = setTimeout(() => fail(), 12000);

    function fail(reason = 'transport') {
      if (signal.aborted || phase === 'closed') return;
      const authenticated = phase === 'ready';
      phase = 'closed';
      clearTimeout(timer);
      clearInterval(nonceTimer);
      exchange?.ephemeralSecret.fill(0);
      onError(authenticated, reason);
    }
    signal.addEventListener('abort', () => {
      phase = 'closed';
      clearTimeout(timer);
      clearInterval(nonceTimer);
      exchange?.ephemeralSecret.fill(0);
    }, { once: true });

    const sendNonce = () => {
      if (signal.aborted || phase === 'closed' || channel.readyState !== 'open') return Promise.resolve();
      return write(nonceFrame);
    };
    const hello = () => {
      void sendNonce().catch(fail);
      clearInterval(nonceTimer);
      nonceTimer = setInterval(() => {
        if (phase !== 'nonce' || signal.aborted) {
          clearInterval(nonceTimer);
          return;
        }
        void sendNonce().catch(fail);
      }, 200);
    };
    if (channel.readyState === 'open') hello();
    else channel.addEventListener('open', hello, { once: true, signal });
    channel.addEventListener('close', fail, { once: true, signal });
    channel.addEventListener('error', fail, { once: true, signal });

    async function startShare(peerNonce) {
      if (peerNonce.every((byte, i) => byte === localNonce[i])) throw new Error('Invalid session nonce.');
      remoteNonce = peerNonce;
      clearInterval(nonceTimer);
      sid = new Uint8Array(64);
      sid.set(selfId === ids[0] ? localNonce : peerNonce);
      sid.set(selfId === ids[0] ? peerNonce : localNonce, 32);
      exchange = cpace.init({ PRS: secret, sid, CI: channelId });
      phase = 'share';
      await sendNonce();
      await write(frame(2, exchange.share));
    }

    async function finishShare(peerShare) {
      if (peerShare.length !== 32 || peerShare.every((byte, i) => byte === exchange.share[i])) {
        throw new Error('Invalid peer share.');
      }
      let shared;
      try {
        shared = cpace.deriveIskSymmetric({
          ephemeralSecret: exchange.ephemeralSecret, ownShare: exchange.share, peerShare,
          ownAD: encode.encode(selfId), peerAD: encode.encode(peerId), sid
        });
      } finally {
        exchange.ephemeralSecret.fill(0);
        exchange = undefined;
      }
      let root;
      try {
        root = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
      } finally {
        shared.fill(0);
      }
      if (signal.aborted || phase === 'closed') return;
      session = {
        key(direction, purpose) {
          const sender = direction === 'send' ? selfId : peerId;
          return crypto.subtle.deriveKey({
            name: 'HKDF', hash: 'SHA-256', salt: sid,
            info: encode.encode(JSON.stringify([suite, sender, purpose]))
          }, root, { name: 'AES-GCM', length: 256 }, false, [direction === 'send' ? 'encrypt' : 'decrypt']);
        },
        send(packet) {
          const operation = sends.then(async () => {
            if (phase !== 'ready') throw new Error('Password session closed.');
            const payload = encode.encode(JSON.stringify(packet));
            if (payload.byteLength > maxControlBytes) throw new Error('Message too large.');
            const encrypted = await encrypt(payload);
            try { await write(encrypted); } catch (error) { fail(); throw error; }
          });
          sends = operation.catch(() => {});
          return operation;
        }
      };
      encrypt = orderedCipher(session.key('send', 'control'), false);
      decrypt = orderedCipher(session.key('receive', 'control'), true);
      phase = 'confirm';
      await write(await encrypt(encode.encode(confirmation)));
    }

    readOrdered(channel, async data => {
      const bytes = bytesOf(data);
      if (phase === 'nonce') {
        if (bytes.length !== 33 || (bytes[0] !== 1 && bytes[0] !== 2)) throw new Error('Invalid session nonce.');
        if (bytes[0] === 2) {
          if (pendingShare) throw new Error('Duplicate peer share.');
          pendingShare = bytes.subarray(1);
          await sendNonce();
          return;
        }
        await startShare(bytes.subarray(1));
        if (pendingShare) {
          const share = pendingShare;
          pendingShare = undefined;
          await finishShare(share);
        }
      } else if (phase === 'share') {
        if (bytes.length !== 33 || (bytes[0] !== 1 && bytes[0] !== 2)) throw new Error('Invalid peer share.');
        if (bytes[0] === 1) {
          const peerNonce = bytes.subarray(1);
          if (!peerNonce.every((byte, i) => byte === remoteNonce[i])) throw new Error('Invalid session nonce.');
          return;
        }
        await finishShare(bytes.subarray(1));
      } else if (phase === 'confirm') {
        if (bytes.length === 33 && bytes[0] === 1) {
          const peerNonce = bytes.subarray(1);
          if (!remoteNonce || !peerNonce.every((byte, i) => byte === remoteNonce[i])) throw new Error('Invalid session nonce.');
          return;
        }
        if (bytes.byteLength !== confirmation.length + 16 || decode.decode(await decrypt(bytes)) !== confirmation) {
          throw new Error('Password confirmation failed.');
        }
        if (signal.aborted || phase === 'closed') return;
        clearTimeout(timer);
        phase = 'ready';
        await onReady(session);
      } else if (phase === 'ready') {
        if (bytes.byteLength > maxControlBytes + 16) throw new Error('Message too large.');
        const packet = JSON.parse(decode.decode(await decrypt(bytes)));
        if (!signal.aborted && phase === 'ready') onMessage(packet);
      }
    }, () => fail('handshake'), signal);
  }

  return { connect, close: () => secret.fill(0) };
}
