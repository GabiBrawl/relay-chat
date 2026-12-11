import { joinRoom } from './lib/nostr.bundle.mjs?v=sw-1';
import { authenticateIdentity } from './src/crypto/auth.mjs?v=sw-1';
import { observePairingProgress, pairingStatus } from './lib/pairing-progress.mjs?v=sw-1';

const prefix = 'relay-chat-pair:';
const codePattern = /^[a-f0-9]{32}$/;
const appUrl = new URL('./', import.meta.url);
const productionUrl = new URL('https://chat.gabibrawl.dev/');
const legacyOrigin = 'https://www.gabibrawl.dev';
export const pairingLifetime = 120000;

function isAppUrl(url) {
  const isChatPage = [appUrl, productionUrl].some(app =>
    url.origin === app.origin && (url.pathname === app.pathname || url.pathname === `${app.pathname}index.html`));
  const isLegacyPage = url.origin === legacyOrigin && (
    ['/tool-pages/relay-chat/', '/tool-pages/relay-chat/index.html'].includes(url.pathname) ||
    (['/', '/index.html'].includes(url.pathname) && url.searchParams.get('tools') === 'relay-chat')
  );
  return isChatPage || isLegacyPage;
}

function pairingLinkUrl(token) {
  const url = new URL(appUrl);
  url.hash = new URLSearchParams({ pair: token });
  return url.href;
}

function createCodeRenderer(canvas, value) {
  const qr = window.qrcodegen.QrCode.encodeText(value, window.qrcodegen.QrCode.Ecc.LOW);
  const scale = 5;
  canvas.width = canvas.height = (qr.size + 8) * scale;
  const styles = getComputedStyle(canvas);
  const light = styles.getPropertyValue('--chat-ink').trim() || styles.getPropertyValue('--primary').trim() || '#e8e4d9';
  const dark = styles.getPropertyValue('--chat-surface').trim() || styles.getPropertyValue('--background').trim() || '#0a0a0a';
  const context = canvas.getContext('2d');
  const modules = [];
  for (let y = 0; y < qr.size; y += 1) {
    for (let x = 0; x < qr.size; x += 1) {
      if (qr.getModule(x, y)) modules.push({ x: (x + 4) * scale, y: (y + 4) * scale });
    }
  }
  function draw() {
    context.fillStyle = light;
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = dark;
    for (const { x, y } of modules) context.fillRect(x, y, scale, scale);
  }
  return { draw, context, modules, scale, light, dark };
}

export function drawCode(canvas, value) {
  const { draw } = createCodeRenderer(canvas, value);
  draw();
}

function samplePath(points) {
  let length = 0;
  const segments = points.slice(1).map(([x, y], index) => {
    const [startX, startY] = points[index];
    const dx = x - startX;
    const dy = y - startY;
    const distance = Math.hypot(dx, dy);
    const segment = { x: startX, y: startY, dx, dy, start: length, distance };
    length += distance;
    return segment;
  });
  return fraction => {
    const position = fraction * length;
    const { x, y, dx, dy, start, distance } = segments.find(segment => position < segment.start + segment.distance);
    const progress = (position - start) / distance;
    return { x: x + dx * progress, y: y + dy * progress };
  };
}

function ease(progress) {
  const time = Math.max(0, Math.min(1, progress));
  return time * time * (3 - 2 * time);
}

const pairingAnimationDuration = { failed: 1000, received: 640 };

function createPairingAnimator(canvas, { context, modules, scale, light, dark }) {
  const size = canvas.width;
  const half = scale / 2;
  const shield = samplePath([
    [0.50, 0.17], [0.76, 0.28], [0.74, 0.54], [0.69, 0.66],
    [0.61, 0.75], [0.50, 0.83], [0.39, 0.75], [0.31, 0.66],
    [0.26, 0.54], [0.24, 0.28], [0.50, 0.17]
  ]);
  const check = samplePath([[0.28, 0.51], [0.43, 0.67], [0.73, 0.34]]);
  const link = samplePath([
    [0.45, 0.38], [0.27, 0.38], [0.21, 0.41], [0.18, 0.47],
    [0.18, 0.53], [0.21, 0.59], [0.27, 0.62], [0.45, 0.62]
  ]);
  const slash = samplePath([[0.275, 0.175], [0.725, 0.825]]);
  const particles = modules.map(({ x, y }, index) => {
    const side = index % 2 === 0 ? -1 : 1;
    const slot = Math.floor(index / 2);
    const tilt = side * 0.46;
    const fraction = (slot * 0.618034) % 1;
    const scatter = ((index * 0.754878) % 1) - 0.5;
    const broken = link(fraction);
    const linkX = (broken.x - 0.5) * -side;
    const linkY = broken.y - 0.5;
    const grid = { x: x + half, y: y + half, square: scale };
    return {
      grid,
      from: { ...grid },
      position: { ...grid },
      side,
      delay: (index * 0.414214) % 1,
      angle: fraction * Math.PI * 2,
      radius: 0.985 + scatter * 0.25,
      cosTilt: Math.cos(tilt),
      sinTilt: Math.sin(tilt),
      shield: shield((index * 0.618034) % 1),
      check: check((index * 0.618034) % 1),
      broken: {
        x: 0.5 + linkX * 0.82 + linkY * 0.57,
        y: 0.5 - linkX * 0.57 + linkY * 0.82
      },
      slash: index % 5 === 0 ? slash((index * 0.618034) % 1) : null,
      scatter
    };
  });

  function begin() {
    for (const { from, position } of particles) Object.assign(from, position);
  }

  function draw(phase, elapsed) {
    context.fillStyle = light;
    context.fillRect(0, 0, size, size);
    context.fillStyle = dark;
    const returning = phase === 'failed' ? ease((elapsed - 670) / 330) : 0;
    const assembling = phase === 'connecting' ? 1000 : 360;
    for (const particle of particles) {
      const { grid, from, position, side, delay, scatter } = particle;
      const blend = ease((elapsed - delay * 160) / assembling);
      let x, y, square;
      if (phase === 'connecting') {
        const { angle, radius, cosTilt, sinTilt } = particle;
        const spin = angle + side * elapsed / 1300 * Math.PI;
        const orbitX = Math.cos(spin) * 0.24 * radius;
        const orbitY = Math.sin(spin) * 0.27 * radius;
        x = 0.5 + side * 0.115 + orbitX * cosTilt - orbitY * sinTilt;
        y = 0.5 + orbitX * sinTilt + orbitY * cosTilt;
        square = scale * 0.68;
      } else if (phase === 'verifying') {
        ({ x, y } = particle.shield);
        const sweep = (1 + Math.cos((y - elapsed / 1150) * Math.PI * 2)) / 2;
        x += scatter * 0.07;
        y += (delay - 0.5) * 0.055;
        square = scale * (0.44 + 0.42 * sweep);
      } else if (phase === 'received') {
        ({ x, y } = particle.check);
        x += scatter * 0.098;
        y += (delay - 0.5) * 0.088;
        square = scale * 0.72;
      } else if (particle.slash) {
        ({ x, y } = particle.slash);
        x += scatter * 0.028;
        y -= scatter * 0.028;
        square = scale * 0.84;
      } else {
        ({ x, y } = particle.broken);
        const pull = ease(elapsed / 520);
        x += side * 0.05 * pull + scatter * 0.055;
        y -= side * 0.04 * pull - (delay - 0.5) * 0.05;
        square = scale * 0.72;
      }
      const arc = Math.sin(Math.PI * blend) * size * 0.09 * side;
      const nextX = from.x + (x * size - from.x) * blend;
      const nextY = from.y + (y * size - from.y) * blend + arc;
      const nextSquare = from.square + (square - from.square) * blend;
      position.x = nextX + (grid.x - nextX) * returning;
      position.y = nextY + (grid.y - nextY) * returning;
      position.square = nextSquare + (scale - nextSquare) * returning;
      context.fillRect(position.x - position.square / 2, position.y - position.square / 2, position.square, position.square);
    }
  }

  return { begin, draw };
}

export function newPairingCode(canvas) {
  const token = crypto.randomUUID().replaceAll('-', '');
  const renderer = createCodeRenderer(canvas, pairingLinkUrl(token));
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let animator;
  let phase;
  let frame;
  let started;
  renderer.draw();

  function stopAnimation() {
    if (frame === undefined) return;
    cancelAnimationFrame(frame);
    frame = undefined;
    phase = undefined;
    animator = undefined;
    canvas.removeAttribute('data-animating');
    renderer.draw();
  }

  function animate(now) {
    const elapsed = Math.max(0, now - started);
    if (motion.matches || (phase === 'failed' && elapsed >= pairingAnimationDuration.failed)) {
      stopAnimation();
      return;
    }
    animator.draw(phase, elapsed);
    frame = requestAnimationFrame(animate);
  }

  function setAnimation(nextPhase) {
    if (phase === nextPhase || motion.matches || document.hidden) return;
    animator ??= createPairingAnimator(canvas, renderer);
    animator.begin();
    phase = nextPhase;
    started = performance.now();
    canvas.setAttribute('data-animating', '');
    frame ??= requestAnimationFrame(animate);
  }

  function remainingSuccessTime() {
    return phase !== 'received' || motion.matches || document.hidden
      ? 0
      : Math.max(0, started + pairingAnimationDuration.received - performance.now());
  }

  return { token, setAnimation, stopAnimation, remainingSuccessTime };
}

export function readPairingCode(value, { allowBare = true } = {}) {
  const raw = value.trim();
  if (raw.toLowerCase().startsWith(prefix)) {
    const token = raw.slice(prefix.length).replaceAll('-', '').toLowerCase();
    return codePattern.test(token) ? token : '';
  }
  try {
    const url = new URL(raw, appUrl);
    if (isAppUrl(url)) {
      const params = new URLSearchParams(url.hash.slice(1));
      const token = (params.get('pair') || '').replaceAll('-', '').toLowerCase();
      return codePattern.test(token) ? token : '';
    }
  } catch {}
  if (!allowBare) return '';
  const token = raw.replaceAll('-', '').toLowerCase();
  return codePattern.test(token) ? token : '';
}

function pairingLink(token, signal, getIdentity, setup, timeout = 45000, trusted, onStatus) {
  if (signal.aborted) return Promise.reject(signal.reason);
  const lifetime = new AbortController();
  let lastPhase;
  const report = phase => {
    if (!onStatus || signal.aborted || lifetime.signal.aborted || phase === lastPhase) return;
    lastPhase = phase;
    onStatus(pairingStatus[phase], phase);
  };
  const room = joinRoom({
    appId: trusted ? 'gabibrawl-relay-chat-trusted-v2' : 'gabibrawl-relay-chat-pair-v1',
    password: trusted?.password || token, maxUsers: 2, identity: 'none',
    rtcConfig: { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] },
    ...(onStatus ? { rtcPolyfill: class extends RTCPeerConnection {
      constructor(config) {
        super(config);
        observePairingProgress(this, lifetime.signal, report);
      }

      setRemoteDescription(description) {
        if (description?.type === 'offer' || description?.type === 'answer') {
          report('connecting');
        }
        return super.setRemoteDescription(description);
      }
    } } : {})
  }, token);
  return new Promise((resolve, reject) => {
    let peerConnectionFailed = false;
    let timer;
    let settled = false;
    function finish(error, result) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      error ? reject(error) : resolve(result);
    }
    function setTimeoutForPairing(ms) {
      if (settled) return false;
      clearTimeout(timer);
      timer = setTimeout(() => finish(trusted?.keepAlive ? null : new Error(peerConnectionFailed
        ? 'The devices found each other, but could not connect directly. Local-network restrictions or a firewall may be blocking the connection.'
        : 'The pairing code timed out. Keep both devices on Relay Chat and try a fresh code.')), ms);
      return true;
    }
    setTimeoutForPairing(timeout);
    const abort = () => finish(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    const action = room.makeAction('relay-chat-pair-v1');
    const peers = new Map();
    room.onPeerJoin(({ peerId }) => {
      const connection = room.getPeers()[peerId]?.connection;
      if (!connection || peers.get(peerId)?.connection === connection) return;
      report('verifying');
      peerConnectionFailed = false;
      peers.get(peerId)?.controller.abort();
      const controller = new AbortController();
      const peerSignal = controller.signal;
      lifetime.signal.addEventListener('abort', () => controller.abort(), { once: true, signal: peerSignal });
      const peer = { connection, controller, verified: undefined };
      const verified = authenticateIdentity(connection, token, getIdentity, peerSignal, trusted?.expectedDevice)
        .then(identity => (peerSignal.aborted ? null : identity));
      peer.verified = verified;
      peers.set(peerId, peer);
      void verified.catch(error => {
        if (peerSignal.aborted) return;
        if (trusted?.keepAlive) {
          if (peers.get(peerId) === peer) {
            controller.abort();
            peers.delete(peerId);
          }
          return;
        }
        finish(error);
      });
    }, { replay: true });
    const peerLeft = setup(room, action, finish, async id => {
      const peer = peers.get(id);
      const identity = await peer?.verified;
      return peer && peers.get(id) === peer && !peer.controller.signal.aborted ? identity : null;
    }, setTimeoutForPairing);
    room.onPeerLeave(({ peerId }) => {
      peers.get(peerId)?.controller.abort();
      peers.delete(peerId);
      peerLeft?.(peerId);
    });
    room.onError(({ code }) => {
      if (code === 'relay-failed' || code === 'room-full') finish(new Error('Could not reach this pairing device.'));
      if (code === 'peer-connect-failed') {
        peerConnectionFailed = true;
        report('failed');
      }
    });
  }).finally(() => {
    lifetime.abort();
    return room.leave().catch(() => {});
  });
}

const trustedReplyTimeout = 60000;

function readTrustedRoom(value, address) {
  if (!value || typeof value.code !== 'string' || value.code === address.code || !codePattern.test(value.code) ||
      typeof value.password !== 'string' || !/^[a-f0-9]{64}$/.test(value.password)) return null;
  return { code: value.code, password: value.password, expectedDevice: address.expectedDevice };
}

export function openTrustedChannel(address, signal, getIdentity, timeout, { onInvite, onCancel }) {
  const verifiedPeers = new Set();
  let actionRef;
  let outgoing = null;
  let incoming = null;

  function clearOutgoing() {
    if (!outgoing) return;
    clearTimeout(outgoing.timer);
    outgoing.signal.removeEventListener('abort', outgoing.abort);
    outgoing = null;
  }

  function failOutgoing(error, notifyCancel = true) {
    if (!outgoing) return;
    const current = outgoing;
    clearOutgoing();
    if (notifyCancel && actionRef && !signal.aborted) {
      for (const peerId of verifiedPeers) {
        void actionRef.send({ kind: 'trusted-cancel', code: current.proposal.code }, { target: peerId }).catch(() => {});
      }
    }
    current.reject(error);
  }

  const done = pairingLink(address.code, signal, getIdentity, (room, action, _finish, authenticate) => {
    actionRef = action;
    room.onPeerJoin(async ({ peerId }) => {
      const identity = await authenticate(peerId)?.catch(() => null);
      if (!identity || signal.aborted) return;
      verifiedPeers.add(peerId);
      if (outgoing && !outgoing.signal.aborted) {
        void action.send({ kind: 'trusted-knock', room: outgoing.proposal }, { target: peerId }).catch(() => {});
      }
    }, { replay: true });
    action.onMessage(async (message, { peerId }) => {
      if (!['trusted-knock', 'trusted-ack', 'trusted-reply', 'trusted-cancel'].includes(message?.kind) ||
          !await authenticate(peerId)?.catch(() => null) || signal.aborted) return;
      verifiedPeers.add(peerId);
      if (message.kind === 'trusted-knock') {
        const remote = readTrustedRoom(message.room, address);
        if (!remote) return;
        if (outgoing) {
          // When both people request a chat, they have already consented. Pick the same proposal on both sides.
          if (remote.code >= outgoing.proposal.code) return;
          const current = outgoing;
          clearOutgoing();
          try {
            await action.send({ kind: 'trusted-reply', code: remote.code, decision: 'accepted' }, { target: peerId });
            await new Promise(resolve => setTimeout(resolve, 50));
            current.resolve({ room: remote });
          } catch (error) {
            current.reject(error);
          }
          return;
        }
        if (incoming?.code === remote.code) {
          void action.send({ kind: 'trusted-ack', code: remote.code }, { target: peerId }).catch(() => {});
          return;
        }
        if (incoming && incoming.peerId !== peerId) return;
        if (incoming) onCancel?.(incoming.code);
        const code = remote.code;
        const respond = async decision => {
          if (incoming?.code !== code) return;
          incoming = null;
          if (signal.aborted) return;
          await action.send({ kind: 'trusted-reply', code, decision }, { target: peerId });
          if (decision === 'accepted') await new Promise(resolve => setTimeout(resolve, 50));
        };
        incoming = { peerId, code, respond };
        onInvite(remote, respond);
        void action.send({ kind: 'trusted-ack', code }, { target: peerId }).catch(() => {});
        return;
      }
      if (message.kind === 'trusted-cancel') {
        if (incoming && incoming.peerId === peerId && incoming.code === message.code) {
          incoming = null;
          onCancel?.(message.code);
        }
        return;
      }
      if (!outgoing || message.code !== outgoing.proposal.code) return;
      if (message.kind === 'trusted-ack' && !outgoing.delivered) {
        outgoing.delivered = true;
        clearTimeout(outgoing.timer);
        outgoing.timer = setTimeout(() => failOutgoing(new Error('The chat request expired.')), trustedReplyTimeout);
        outgoing.onDelivered();
      } else if (message.kind === 'trusted-reply' && ['accepted', 'declined'].includes(message.decision)) {
        const current = outgoing;
        clearOutgoing();
        current.resolve(message.decision === 'declined' ? { declined: true } :
          { room: { ...current.proposal, expectedDevice: address.expectedDevice } });
      }
    });
    return peerId => {
      verifiedPeers.delete(peerId);
      if (incoming?.peerId === peerId) {
        const stale = incoming;
        incoming = null;
        onCancel?.(stale.code);
      }
    };
  }, timeout, { ...address, keepAlive: true }).finally(() => {
    failOutgoing(new Error('Could not reach device.'), false);
  });

  function knock(knockSignal, onDelivered) {
    if (signal.aborted) return Promise.reject(signal.reason || new Error('Trusted listener closed.'));
    if (knockSignal.aborted) return Promise.reject(knockSignal.reason);
    if (outgoing) return Promise.reject(new Error('Chat request already in progress.'));
    const proposal = {
      code: crypto.randomUUID().replaceAll('-', ''),
      password: Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join('')
    };
    return new Promise((resolve, reject) => {
      const abort = () => failOutgoing(knockSignal.reason);
      const timer = setTimeout(() => failOutgoing(new Error('Could not reach device.')), 30000);
      outgoing = { proposal, delivered: false, signal: knockSignal, onDelivered, resolve, reject, timer, abort };
      knockSignal.addEventListener('abort', abort, { once: true });
      if (actionRef) {
        for (const peerId of verifiedPeers) {
          void actionRef.send({ kind: 'trusted-knock', room: proposal }, { target: peerId }).catch(() => {});
        }
      }
    });
  }

  return { done, knock };
}

export function receiveRoomInvite(token, signal, displayName, validateInvite, getIdentity, onStatus) {
  let received = false;
  return pairingLink(token, signal, getIdentity, (_room, action, finish, authenticate) => {
    action.onMessage(async (message, { peerId }) => {
      const identity = await authenticate(peerId)?.catch(() => null);
      if (!identity || signal.aborted) return;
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
        finish(null, { ...message, deviceId: identity.deviceId });
      } catch (error) {
        finish(error);
      }
    });
  }, pairingLifetime, undefined, onStatus);
}

export function sendRoomInvite(token, prepareInvite, signal, getIdentity) {
  let target;
  let sent = false;
  return pairingLink(token, signal, getIdentity, (room, action, finish, authenticate) => {
    room.onPeerJoin(async ({ peerId }) => {
      if (target) return;
      target = peerId;
      if (!await authenticate(peerId).catch(() => null) || signal.aborted) return;
      try {
        const invitation = await prepareInvite();
        if (signal.aborted) return;
        sent = true;
        await action.send({ ...invitation, kind: 'invite' }, { target });
      } catch (error) {
        finish(error);
      }
    }, { replay: true });
    action.onMessage(async (message, { peerId }) => {
      if (peerId !== target || !sent || message?.kind !== 'received') return;
      const identity = await authenticate(peerId).catch(() => null);
      if (identity && !signal.aborted) finish(null, identity);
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
