export async function openSealedMedia() {
  if (typeof RTCRtpScriptTransform !== 'function' || typeof Worker !== 'function' ||
      typeof RTCRtpSender !== 'function' || !('transform' in RTCRtpSender.prototype) ||
      typeof RTCRtpReceiver !== 'function' || !('transform' in RTCRtpReceiver.prototype)) return null;
  let worker;
  try {
    worker = new Worker(new URL('./sealed-media-worker.mjs?v=sw-1', import.meta.url), { type: 'module' });
    await new Promise((resolve, reject) => {
      const timer = setTimeout(reject, 5000);
      worker.addEventListener('message', ({ data }) => {
        clearTimeout(timer);
        if (data === 'ready') resolve();
        else reject();
      }, { once: true });
      worker.addEventListener('error', () => { clearTimeout(timer); reject(); }, { once: true });
    });
    return worker;
  } catch {
    worker?.terminate();
    return null;
  }
}

export async function installSealedMedia(connection, worker, session, signal) {
  const mediaId = crypto.randomUUID();
  const keys = new Map();
  const transformed = new WeakMap();
  await Promise.all(['send', 'receive'].flatMap(direction => ['audio', 'video'].map(async kind => {
    keys.set(`${direction}/${kind}`, await session.key(direction, `media/${kind}`));
  })));
  if (signal.aborted) return;

  function attach(endpoint, direction, kind) {
    const previous = transformed.get(endpoint);
    if (previous && endpoint.transform === previous) return;
    const name = `${direction}/${kind}`;
    const key = keys.get(name);
    if (!key || signal.aborted) throw new Error('Protected media is unavailable.');
    const transform = new RTCRtpScriptTransform(worker, { direction, key, scope: `${mediaId}/${name}` });
    endpoint.transform = transform;
    transformed.set(endpoint, transform);
  }

  const addTrack = connection.addTrack;
  connection.addTrack = function (track, ...streams) {
    const sender = addTrack.call(this, track, ...streams);
    try {
      attach(sender, 'send', track.kind);
      return sender;
    } catch (error) {
      this.removeTrack(sender);
      throw error;
    }
  };
  connection.addEventListener('track', ({ receiver, track }) => {
    try { attach(receiver, 'receive', track.kind); } catch { track.stop(); }
  }, { capture: true, signal });
  signal.addEventListener('abort', () => {
    worker.postMessage({ forget: [...keys.keys()].map(name => `${mediaId}/${name}`) });
  }, { once: true });

  return stream => {
    try {
      const receivers = connection.getReceivers();
      return stream.getTracks().every(track => {
        const receiver = receivers.find(candidate => candidate.track === track);
        if (!receiver) return false;
        attach(receiver, 'receive', track.kind);
        return true;
      });
    } catch {
      return false;
    }
  };
}
