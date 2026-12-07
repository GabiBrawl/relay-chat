const counters = new Map();
const windowSize = 512;

function frameIv(sequence) {
  const iv = new Uint8Array(12);
  new DataView(iv.buffer).setUint32(8, sequence);
  return iv;
}

self.addEventListener('rtctransform', ({ transformer }) => {
  const { direction, key, scope } = transformer.options;
  const state = counters.get(scope) || { next: 0, highest: -1, seen: new Set() };
  counters.set(scope, state);

  const frames = new TransformStream({
    async transform(frame, output) {
      try {
        if (direction === 'send') {
          if (state.next >= 2 ** 32) return;
          const sequence = state.next++;
          const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: frameIv(sequence) }, key, frame.data);
          const payload = new Uint8Array(4 + encrypted.byteLength);
          new DataView(payload.buffer).setUint32(0, sequence);
          payload.set(new Uint8Array(encrypted), 4);
          frame.data = payload.buffer;
        } else {
          if (frame.data.byteLength < 20) return;
          const sequence = new DataView(frame.data).getUint32(0);
          if (sequence <= state.highest - windowSize || state.seen.has(sequence)) return;
          const plaintext = await crypto.subtle.decrypt(
            { name: 'AES-GCM', iv: frameIv(sequence) }, key, new Uint8Array(frame.data, 4)
          );
          if (sequence <= state.highest - windowSize || state.seen.has(sequence)) return;
          state.highest = Math.max(state.highest, sequence);
          state.seen.add(sequence);
          for (const prior of state.seen) {
            if (prior <= state.highest - windowSize) state.seen.delete(prior);
          }
          frame.data = plaintext;
        }
        output.enqueue(frame);
      } catch {
        // Drop frames if authentication or encryption fails.
      }
    }
  });
  void transformer.readable.pipeThrough(frames).pipeTo(transformer.writable).catch(() => {});
});

self.addEventListener('message', ({ data }) => {
  for (const scope of data.forget) counters.delete(scope);
});
self.postMessage('ready');
