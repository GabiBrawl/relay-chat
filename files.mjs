import { fileFingerprint, memoryLimit, sliceDigest } from './lib/transfer.mjs?v=sw-1';
export { fileFingerprint, sliceDigest } from './lib/transfer.mjs?v=sw-1';
export { fileArchive } from './lib/file-archive.mjs?v=sw-1';

const previewLimit = 12 * 1024 * 1024;
const writeBatchSize = 1024 * 1024;
const workerQueueLimit = 24 * 1024 * 1024;
const directoryName = 'relay-chat-receive';
const stagedNames = new Set();
export function isImagePreview(mimeType, size) {
  return size <= previewLimit && mimeType.startsWith('image/');
}

async function pruneStages(directory) {
  if (!directory.values) return;
  for await (const entry of directory.values()) {
    const match = /^(receive|guest)-(\d{13})-[a-f\d-]{36}\.part$/.exec(entry.name);
    if (!match) continue;
    const maxAge = match[1] === 'guest' ? 3600000 : 86400000;
    if (!stagedNames.has(entry.name) && Date.now() - Number(match[2]) > maxAge) {
      await directory.removeEntry(entry.name).catch(() => {});
    }
  }
}

async function workerStage(name) {
  const worker = new Worker(new URL('./lib/storage-worker.mjs?v=sw-1', import.meta.url), { type: 'module' });
  const pending = new Map();
  let nextId = 1;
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
    if (!pending.size) return;
    stallTimer = setTimeout(() => terminate(new Error('Browser storage stopped responding.')), 20000);
  }

  function terminate(reason = new Error('The receiver closed browser storage.')) {
    clearStall();
    workerError ??= reason;
    for (const request of pending.values()) request.reject(reason);
    pending.clear();
    if (drainWaiter) {
      const wake = drainWaiter;
      drainWaiter = undefined;
      wake.reject(reason);
    }
    worker.terminate();
  }

  function enqueue(action, extra = {}, transfer = []) {
    if (workerError) return Promise.reject(workerError);
    return new Promise((resolve, reject) => {
      const id = nextId++;
      const size = extra.bytes?.byteLength ?? 0;
      inFlightBytes += size;
      pending.set(id, { resolve, reject, size });
      armStall();
      try {
        worker.postMessage({ id, action, directoryName, name, ...extra }, transfer);
      } catch (error) {
        inFlightBytes -= size;
        pending.delete(id);
        armStall();
        reject(error);
      }
    });
  }

  worker.onmessage = ({ data }) => {
    const request = pending.get(data.id);
    if (!request) return;
    pending.delete(data.id);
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
    supportsRandomAccess: true,
    drain,
    write(bytes) {
      const done = enqueue('write', { bytes }, [bytes.buffer]);
      done.catch(() => {});
      return inFlightBytes >= workerQueueLimit ? drain() : undefined;
    },
    async writeStripe(offset, bytes) {
      const copy = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
        ? bytes
        : bytes.slice();
      const result = await enqueue('writeStripe', { offset, bytes: copy }, [copy.buffer]);
      return new Uint8Array(result.digest);
    },
    async reset() {
      await enqueue('reset');
    },
    async close(options = {}) {
      try {
        return (await enqueue('close', { skipDigest: Boolean(options?.skipDigest) })).sha256;
      } finally {
        terminate();
      }
    },
    abort: () => terminate()
  };
}

async function browserStage({ guest = false } = {}) {
  const root = await navigator.storage.getDirectory();
  const directory = await root.getDirectoryHandle(directoryName, { create: true });
  const name = `${guest ? 'guest' : 'receive'}-${Date.now()}-${crypto.randomUUID()}.part`;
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
    let fallbackQueue = Promise.resolve();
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
      supportsRandomAccess: Boolean(writer.supportsRandomAccess || !writer.streamed),
      drain: () => writer.drain?.(),
      async write(data) {
        if (buffered + data.byteLength > buffer.byteLength) await flush(true);
        buffer.set(data, buffered);
        buffered += data.byteLength;
      },
      async writeStripe(offset, data) {
        if (writer.writeStripe) return writer.writeStripe(offset, data);
        const digestPromise = crypto.subtle.digest('SHA-256', data);
        const writeOp = fallbackQueue.then(() => writer.write({ type: 'write', position: offset, data }));
        fallbackQueue = writeOp.catch(() => {});
        const [digest] = await Promise.all([digestPromise, writeOp]);
        return new Uint8Array(digest);
      },
      flush: () => flush(false),
      async reset() {
        buffered = 0;
        await writer.reset?.();
      },
      async close(options = {}) {
        await flush(true);
        const digest = await writer.close(options);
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

export async function receiveDestination(size, { preview = false, memoryOnly = false, guest = false } = {}) {
  if (preview) return null;
  if (!memoryOnly && typeof navigator.storage?.getDirectory === 'function') {
    try { return await browserStage({ guest }); } catch (error) {
      if (size > memoryLimit && error.name === 'QuotaExceededError') {
        throw new Error('Browser storage is full.');
      }
    }
  }
  if (size > memoryLimit) throw new Error(memoryOnly
    ? 'This file exceeds the session memory limit.'
    : 'This file needs disk-backed browser storage. Try another browser or regular window.');
  return null;
}
