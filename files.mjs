import { memoryLimit } from './lib/transfer.mjs';
export { fileArchive } from './lib/file-archive.mjs';

const previewLimit = 12 * 1024 * 1024;
const writeBatchSize = 1024 * 1024;
const workerQueueLimit = 8 * 1024 * 1024;
const directoryName = 'relay-chat-receive';
const stagedNames = new Set();
export function isImagePreview(mimeType, size) {
  return size <= previewLimit && mimeType.startsWith('image/');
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
  const pending = [];
  let inFlightBytes = 0;
  let stallTimer;
  let workerError;
  let drainWaiter;

  function clearStall() {
    clearTimeout(stallTimer);
    stallTimer = undefined;
  }

  function armStall() {
    clearStall();
    if (!pending.length) return;
    stallTimer = setTimeout(() => terminate(new Error('Browser storage stopped responding.')), 20000);
  }

  function terminate(reason = new Error('The receiver closed browser storage.')) {
    clearStall();
    workerError ??= reason;
    while (pending.length) pending.shift().reject(reason);
    if (drainWaiter) {
      const wake = drainWaiter;
      drainWaiter = undefined;
      wake.reject(reason);
    }
    worker.terminate();
  }

  function enqueue(action, bytes, transfer = []) {
    if (workerError) return Promise.reject(workerError);
    return new Promise((resolve, reject) => {
      const size = bytes?.byteLength ?? 0;
      inFlightBytes += size;
      pending.push({ resolve, reject, size });
      armStall();
      try {
        worker.postMessage({ action, directoryName, name, bytes }, transfer);
      } catch (error) {
        inFlightBytes -= size;
        pending.pop();
        armStall();
        reject(error);
      }
    });
  }

  worker.onmessage = ({ data }) => {
    const request = pending.shift();
    if (!request) return;
    inFlightBytes -= request.size;
    armStall();
    if (data.error) {
      const error = new DOMException(data.error.message, data.error.name);
      workerError ??= error;
      request.reject(error);
      if (drainWaiter) {
        const wake = drainWaiter;
        drainWaiter = undefined;
        wake.reject(error);
      }
      return;
    }
    request.resolve(data);
    if (drainWaiter && inFlightBytes < workerQueueLimit) {
      const wake = drainWaiter;
      drainWaiter = undefined;
      wake.resolve();
    }
  };
  worker.onerror = event => terminate(new Error(event.message || 'Browser storage stopped responding.'));

  try {
    await enqueue('open');
  } catch (error) {
    terminate(error);
    throw error;
  }

  function drain() {
    if (workerError) return Promise.reject(workerError);
    if (inFlightBytes < workerQueueLimit) return Promise.resolve();
    return new Promise((resolve, reject) => { drainWaiter = { resolve, reject }; });
  }

  return {
    hasDigest: true,
    streamed: true,
    drain,
    write(bytes) {
      const done = enqueue('write', bytes, [bytes.buffer]);
      done.catch(() => {});
      return inFlightBytes >= workerQueueLimit ? drain() : undefined;
    },
    async reset() {
      await enqueue('reset');
    },
    async close() {
      try {
        return (await enqueue('close')).sha256;
      } finally {
        terminate();
      }
    },
    abort: () => terminate()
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
    let writer;
    if (typeof Worker === 'function') {
      try { writer = await workerStage(name); } catch {}
    }
    if (!writer) {
      if (typeof handle.createWritable !== 'function') throw new Error('Browser storage is unavailable.');
      writer = await handle.createWritable();
    }
    let closed = false;
    let buffer = new Uint8Array(writeBatchSize);
    let buffered = 0;
    async function flush(force = false) {
      if (!buffered) {
        if (writer.drain) await writer.drain();
        return;
      }
      if (writer.streamed && !force && buffered < buffer.byteLength) {
        await writer.drain();
        return;
      }
      if (writer.streamed) {
        const chunk = buffered === buffer.byteLength ? buffer : buffer.subarray(0, buffered).slice();
        buffer = new Uint8Array(writeBatchSize);
        buffered = 0;
        await writer.write(chunk);
        return;
      }
      await writer.write(buffer.subarray(0, buffered));
      buffered = 0;
    }
    void pruneStages(directory).catch(() => {});
    return {
      hasDigest: Boolean(writer.hasDigest),
      async write(data) {
        if (buffered + data.byteLength > buffer.byteLength) await flush(true);
        buffer.set(data, buffered);
        buffered += data.byteLength;
      },
      flush: () => flush(false),
      async reset() {
        buffered = 0;
        await writer.reset?.();
      },
      async close() {
        await flush(true);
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

export async function receiveDestination(size, { preview = false, memoryOnly = false } = {}) {
  if (preview) return null;
  if (!memoryOnly && typeof navigator.storage?.getDirectory === 'function') {
    try { return await browserStage(); } catch (error) {
      if (size > memoryLimit && error.name === 'QuotaExceededError') {
        throw new Error('Browser storage is full.');
      }
    }
  }
  if (size > memoryLimit) throw new Error(memoryOnly
    ? 'This file exceeds the guest session memory limit.'
    : 'This file needs disk-backed browser storage. Try Save to disk or another browser.');
  return null;
}
