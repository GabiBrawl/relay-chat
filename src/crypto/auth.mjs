import { deviceId, importPublicKey } from '../../lib/identity.bundle.mjs?v=sw-1';

const encode = new TextEncoder();
const keyPattern = /^04[0-9a-f]{128}$/;
const noncePattern = /^[0-9a-f]{64}$/;
const signaturePattern = /^[0-9a-f]{128}$/;
const timeoutMs = 8000;

function hex(bytes) {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

export function extractDtlsFingerprints(sdp) {
  if (typeof sdp !== 'string') return [];
  return [...new Set(Array.from(sdp.matchAll(/^a=fingerprint:([^\r\n]+)$/gm), match =>
    match[1].trim().toLowerCase()).filter(Boolean))].sort();
}

function transcript(roomId, signer, signerDtls, verifier, verifierDtls) {
  return encode.encode(JSON.stringify(['relay-chat/AUTH/v1', roomId,
    [signer.publicKey, signer.encryptionKey, signer.nonce, signer.timestamp, signerDtls],
    [verifier.publicKey, verifier.encryptionKey, verifier.nonce, verifier.timestamp, verifierDtls]
  ]));
}

/**
 * Authenticates both peers over an already-established signaling or transport channel using ECDSA P-256 bound to session fingerprints/keys.
 */
export function authenticateChannel({ channel, readBindings, roomId, getIdentity, signal, expectedDevice }) {
  if (signal.aborted) return Promise.reject(signal.reason);
  const events = new AbortController();
  return new Promise((resolve, reject) => {
    let remote;
    let pendingVerify;
    let begin;
    let failHello;
    const localHello = new Promise((resolve, reject) => {
      begin = resolve;
      failHello = reject;
    });
    void localHello.catch(() => {});
    let started = false;
    let sendingProof;
    let verifying = false;
    let settled = false;
    let helloTimer;
    function sendPayload(payload) {
      if (!settled && !signal.aborted && channel.readyState === 'open') {
        channel.send(payload);
      }
    }
    async function sendHello() {
      const identity = await getIdentity();
      const { local: localDtls = [], remote: remoteDtls = [] } = readBindings();
      if (!localDtls.length || !remoteDtls.length) throw new Error('Missing connection bindings.');
      const hello = {
        kind: 'AUTH_HELLO', publicKey: identity.publicKey, encryptionKey: identity.encryptionKey,
        nonce: hex(crypto.getRandomValues(new Uint8Array(32))), timestamp: Date.now()
      };
      const encoded = JSON.stringify(hello);
      if (settled || signal.aborted) throw new Error('Authentication ended.');
      sendPayload(encoded);
      if (!remote) {
        helloTimer = setInterval(() => {
          if (remote || settled || signal.aborted) {
            clearInterval(helloTimer);
            return;
          }
          try { sendPayload(encoded); } catch { fail(); }
        }, 200);
      }
      return { identity, hello, encoded, localDtls, remoteDtls };
    }

    function finish(error, peer) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearInterval(helloTimer);
      signal.removeEventListener('abort', abort);
      events.abort();
      if (error) {
        failHello(error);
        channel.close();
        reject(error);
      } else {
        // Keep the channel open until peer teardown so a final verification packet can drain.
        signal.addEventListener('abort', () => channel.close(), { once: true });
        resolve(peer);
      }
    }
    const fail = () => finish(new Error('Could not authenticate the device.'));
    const abort = () => finish(signal.reason || new Error('Authentication ended.'));
    const timer = setTimeout(fail, timeoutMs);
    const options = { signal: events.signal };
    signal.addEventListener('abort', abort, { once: true });
    const start = () => {
      if (started || settled) return;
      started = true;
      void sendHello().then(begin, fail);
    };
    async function verifyRemote(packet) {
      if (!remote || verifying || !signaturePattern.test(packet.signature)) throw new Error();
      verifying = true;
      const local = await localHello;
      const { publicKey, encryptionKey } = remote;
      const [key, peerId] = await Promise.all([
        importPublicKey(publicKey, 'ECDSA'), deviceId(publicKey), importPublicKey(encryptionKey, 'ECDH')
      ]);
      if (expectedDevice && peerId !== expectedDevice) throw new Error();
      const signature = Uint8Array.from(packet.signature.match(/../g), byte => parseInt(byte, 16));
      if (!await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, signature,
        transcript(roomId, remote, local.remoteDtls, local.hello, local.localDtls))) throw new Error();
      await sendingProof;
      finish(null, { publicKey, encryptionKey, deviceId: peerId });
    }
    if (channel.readyState === 'open') start();
    else channel.addEventListener('open', start, { ...options, once: true });
    channel.addEventListener('close', fail, options);
    channel.addEventListener('error', fail, options);
    channel.addEventListener('message', async ({ data }) => {
      try {
        if (typeof data !== 'string' || data.length > 1024) throw new Error();
        const packet = JSON.parse(data);
        if (channel.readyState === 'open') start();
        if (packet.kind === 'AUTH_HELLO' && keyPattern.test(packet.publicKey) &&
            keyPattern.test(packet.encryptionKey) && noncePattern.test(packet.nonce) &&
            Number.isSafeInteger(packet.timestamp) && packet.timestamp > 0) {
          if (remote) {
            if (packet.publicKey !== remote.publicKey || packet.encryptionKey !== remote.encryptionKey ||
                packet.nonce !== remote.nonce || packet.timestamp !== remote.timestamp) {
              throw new Error();
            }
            return;
          }
          remote = packet;
          clearInterval(helloTimer);
          sendingProof = (async () => {
            const local = await localHello;
            if (packet.nonce === local.hello.nonce) throw new Error();
            sendPayload(local.encoded);
            const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, local.identity.signingKey,
              transcript(roomId, local.hello, local.localDtls, remote, local.remoteDtls));
            sendPayload(JSON.stringify({ kind: 'AUTH_VERIFY', signature: hex(new Uint8Array(signature)) }));
          })();
          await sendingProof;
          if (pendingVerify && !settled) await verifyRemote(pendingVerify);
          return;
        }
        if (packet.kind !== 'AUTH_VERIFY' || verifying || pendingVerify || !signaturePattern.test(packet.signature)) throw new Error();
        if (!remote) {
          pendingVerify = packet;
          const local = await localHello;
          if (!remote && !settled) sendPayload(local.encoded);
          return;
        }
        await verifyRemote(packet);
      } catch {
        fail();
      }
    }, options);
  });
}

export function authenticateIdentity(connection, roomId, getIdentity, signal, expectedDevice) {
  if (signal.aborted) return Promise.reject(signal.reason);
  const channel = connection.createDataChannel('relay-chat-auth-v1', { negotiated: true, id: 67 });
  return authenticateChannel({
    channel,
    readBindings: () => ({
      local: extractDtlsFingerprints(connection.localDescription?.sdp),
      remote: extractDtlsFingerprints(connection.remoteDescription?.sdp)
    }),
    roomId,
    getIdentity,
    signal,
    expectedDevice
  });
}
