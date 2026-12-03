import { memoryLimit } from './lib/transfer.mjs';

export const previewLimit = 12 * 1024 * 1024;
const directoryName = 'relay-chat-receive';
const stagedNames = new Set();
const rasterTypes = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp',
  gif: 'image/gif', avif: 'image/avif' };

export function previewType(name, size) {
  const extension = name.split('.').at(-1)?.toLowerCase();
  return size <= previewLimit && Object.hasOwn(rasterTypes, extension) ? rasterTypes[extension] : '';
}

async function pruneStages(directory) {
  if (!directory.values) return;
  for await (const entry of directory.values()) {
    const time = /^receive-(\d{13})-[a-f\d-]{36}\.part$/.exec(entry.name)?.[1];
    if (time && !stagedNames.has(entry.name) && Date.now() - Number(time) > 86400000) {
      await directory.removeEntry(entry.name).catch(() => {});
    }
  }
}

async function workerStage(name) {
  const worker = new Worker(new URL('./lib/storage-worker.mjs', import.meta.url), { type: 'module' });
  let pending;
  function finish(error, result) {
    const request = pending;
    if (!request) return;
    pending = null;
    clearTimeout(request.timer);
    if (error) request.reject(error);
    else request.resolve(result);
  }
  function request(action, bytes) {
    return new Promise((resolve, reject) => {
      pending = { resolve, reject, timer: setTimeout(() => finish(new Error('Browser storage stopped responding.')), 20000) };
      try { worker.postMessage({ action, directoryName, name, bytes }); } catch (error) { finish(error); }
    });
  }
  function terminate() {
    finish(new Error('The receiver closed browser storage.'));
    worker.terminate();
  }
  worker.onmessage = ({ data }) => finish(data.error ? new DOMException(data.error.message, data.error.name) : null, data);
  worker.onerror = event => finish(new Error(event.message || 'Browser storage stopped responding.'));
  try { await request('open'); } catch (error) { terminate(); throw error; }
  return {
    hasDigest: true,
    write: bytes => request('write', bytes),
    async close() {
      try { return (await request('close')).sha256; } finally { terminate(); }
    },
    abort: terminate
  };
}

async function browserStage() {
  const root = await navigator.storage.getDirectory();
  const directory = await root.getDirectoryHandle(directoryName, { create: true });
  const name = `receive-${Date.now()}-${crypto.randomUUID()}.part`;
  stagedNames.add(name);
  const discard = async () => {
    try { await directory.removeEntry(name); } catch {} finally { stagedNames.delete(name); }
  };
  try {
    const handle = await directory.getFileHandle(name, { create: true });
    const writer = typeof handle.createWritable === 'function' ? await handle.createWritable() : await workerStage(name);
    let closed = false;
    void pruneStages(directory).catch(() => {});
    return {
      hasDigest: Boolean(writer.hasDigest),
      write: data => writer.write(data),
      async close() {
        const digest = await writer.close();
        closed = true;
        return digest;
      },
      async abort() {
        if (!closed) {
          closed = true;
          try { await writer.abort(); } catch {}
        }
        await discard();
      },
      getFile: () => handle.getFile(),
      discard
    };
  } catch (error) {
    await discard();
    throw error;
  }
}

export async function receiveDestination(name, size, { preview = false, saveDirectly = false } = {}) {
  if (saveDirectly && typeof window.showSaveFilePicker === 'function') {
    const handle = await window.showSaveFilePicker({ suggestedName: name });
    const writable = await handle.createWritable();
    return {
      write: data => writable.write(data),
      close() {},
      abort: () => writable.abort(),
      commit: () => writable.close()
    };
  }
  if (preview) return null;
  if (typeof navigator.storage?.getDirectory === 'function') {
    try { return await browserStage(); } catch (error) {
      if (size > memoryLimit && error.name === 'QuotaExceededError') {
        throw new Error('Browser storage is full. Use Save to disk if your browser supports it.');
      }
    }
  }
  if (size > memoryLimit) throw new Error('This file needs disk-backed browser storage. Try Save to disk or another browser.');
  return null;
}
