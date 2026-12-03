import { joinRoom } from './lib/nostr.bundle.mjs';

const prefix = 'relay-chat-pair:';
const codePattern = /^[a-f0-9]{32}$/;
export const pairingLifetime = 120000;

export function drawCode(canvas, value) {
  const qr = window.qrcodegen.QrCode.encodeText(value, window.qrcodegen.QrCode.Ecc.LOW);
  const scale = 5;
  canvas.width = canvas.height = (qr.size + 8) * scale;
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = '#000';
  for (let y = 0; y < qr.size; y += 1) {
    for (let x = 0; x < qr.size; x += 1) {
      if (qr.getModule(x, y)) context.fillRect((x + 4) * scale, (y + 4) * scale, scale, scale);
    }
  }
}

export function newPairingCode(canvas) {
  const token = crypto.randomUUID().replaceAll('-', '');
  drawCode(canvas, prefix + token);
  return token;
}

export function readPairingCode(value) {
  const raw = value.trim();
  const body = raw.toLowerCase().startsWith(prefix) ? raw.slice(prefix.length) : raw;
  const token = body.replaceAll('-', '').toLowerCase();
  return codePattern.test(token) ? token : '';
}

function pairingLink(token, signal, setup, timeout = 45000) {
  if (signal.aborted) return Promise.reject(signal.reason);
  const room = joinRoom({
    appId: 'gabibrawl-relay-chat-pair-v1', password: token, maxUsers: 2, identity: 'none',
    rtcConfig: { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] }
  }, token);
  return new Promise((resolve, reject) => {
    function finish(error, result) {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      error ? reject(error) : resolve(result);
    }
    const timer = setTimeout(() => finish(new Error('The pairing code timed out. Try a fresh code.')), timeout);
    const abort = () => finish(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    const action = room.makeAction('relay-chat-pair-v1');
    setup(room, action, finish);
    room.onError(({ code }) => {
      if (code === 'relay-failed' || code === 'room-full') finish(new Error('Could not reach this pairing device.'));
    });
  }).finally(() => room.leave().catch(() => {}));
}

export function receiveRoomInvite(token, signal, displayName, validateInvite) {
  let received = false;
  return pairingLink(token, signal, (_room, action, finish) => {
    action.onMessage(async (message, { peerId }) => {
      if (message?.kind === 'identify') {
        await action.send({ kind: 'device', name: displayName() }, { target: peerId }).catch(() => {});
        return;
      }
      if (message?.kind === 'cancel' && !received) {
        finish(Object.assign(new Error('Pairing cancelled on the phone.'), { code: 'cancelled' }));
        return;
      }
      if (received || message?.kind !== 'invite' || typeof message.url !== 'string' || message.url.length > 2048 ||
          typeof message.password !== 'string' || message.password.length > 128 ||
          !validateInvite(message.url, message.password)) return;
      received = true;
      try {
        await action.send({ kind: 'received' }, { target: peerId });
        finish(null, message);
      } catch (error) {
        finish(error);
      }
    });
  }, pairingLifetime);
}

export function sendRoomInvite(token, invitation, signal) {
  let target;
  let sent = false;
  return pairingLink(token, signal, (room, action, finish) => {
    room.onPeerJoin(({ peerId }) => {
      if (target) return;
      target = peerId;
      void action.send({ kind: 'identify' }, { target }).catch(finish);
    }, { replay: true });
    action.onMessage(async (message, { peerId }) => {
      if (peerId !== target) return;
      if (sent && message?.kind === 'received') finish(null, true);
      if (message?.kind !== 'device' || sent || signal.aborted) return;
      sent = true;
      try {
        await action.send({ ...invitation, kind: 'invite' }, { target });
      } catch (error) {
        finish(error);
      }
    });
  });
}

async function configureCamera(track, signal) {
  const capabilities = track?.getCapabilities?.();
  const range = capabilities?.zoom;
  const min = Math.max(1, range?.min ?? 1);
  const max = Math.min(2, range?.max ?? 1);
  if (capabilities?.focusMode?.includes('continuous')) {
    await track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
  }
  if (!range || max < min || signal.aborted) return;
  const applyZoom = zoom => track.applyConstraints({ advanced: [{ zoom }] });
  try {
    await applyZoom(max);
  } catch {
    return;
  }
  if (max === min) return;
  let value = max;
  return {
    get value() { return value; },
    async toggle() {
      if (signal.aborted) return;
      const next = value === max ? min : max;
      try {
        await applyZoom(next);
        value = next;
      } catch {
        // Keep the last working zoom if the device rejects the change.
      }
    }
  };
}

export async function scanPairingCodes(video, signal, onCode, onReady) {
  const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
  const stop = () => {
    stream.getTracks().forEach(track => track.stop());
    if (video.srcObject === stream) {
      video.srcObject = null;
      video.hidden = true;
    }
  };
  if (signal.aborted) { stop(); return; }
  signal.addEventListener('abort', stop, { once: true });
  video.srcObject = stream;
  video.hidden = false;
  try {
    await video.play();
    if (signal.aborted) return;
    const zoom = await configureCamera(stream.getVideoTracks()[0], signal).catch(() => {});
    if (signal.aborted) return;
    onReady(zoom);
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d', { willReadFrequently: true });
    while (!signal.aborted) {
      if (video.readyState >= 2 && video.videoWidth > 0) {
        const scale = Math.min(1, 640 / video.videoWidth);
        canvas.width = Math.round(video.videoWidth * scale);
        canvas.height = Math.round(video.videoHeight * scale);
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
        const result = window.jsQR(pixels.data, pixels.width, pixels.height, { inversionAttempts: 'dontInvert' });
        if (result?.data && onCode(result.data)) return;
      }
      await new Promise(resolve => setTimeout(resolve, 220));
    }
  } finally {
    signal.removeEventListener('abort', stop);
    stop();
  }
}
