import { createSha256 } from './sha256.mjs?v=sw-1';

let handle;
let offset = 0;
let hasher = createSha256();
let queue = Promise.resolve();

function hashExistingPrefix(size) {
  if (size <= 0) return;
  const buf = new Uint8Array(64 * 1024);
  let pos = 0;
  while (pos < size) {
    const view = buf.subarray(0, Math.min(buf.byteLength, size - pos));
    const read = handle.read(view, { at: pos });
    if (read <= 0) break;
    hasher.update(view.subarray(0, read));
    pos += read;
  }
}

function writeAll(bytes, at) {
  let written = 0;
  let pos = at;
  while (written < bytes.byteLength) {
    const count = handle.write(bytes.subarray(written), { at: pos });
    if (count < 1) throw new DOMException('Could not write the file.', 'QuotaExceededError');
    written += count;
    pos += count;
  }
  return pos;
}

async function processMessage(data) {
  const { id } = data;
  try {
    switch (data.action) {
      case 'open': {
        const root = await navigator.storage.getDirectory();
        const directory = await root.getDirectoryHandle(data.directoryName);
        const file = await directory.getFileHandle(data.name);
        handle = await file.createSyncAccessHandle();
        const currentSize = handle.getSize();
        offset = Math.max(0, Math.min(Number(data.offset) || 0, currentSize));
        if (currentSize !== offset) handle.truncate(offset);
        hasher = createSha256();
        hashExistingPrefix(offset);
        break;
      }
      case 'write': {
        const { bytes } = data;
        offset = writeAll(bytes, offset);
        hasher.update(bytes);
        break;
      }
      case 'writeStripe': {
        const { bytes, offset: stripeOffset } = data;
        const digestPromise = crypto.subtle.digest('SHA-256', bytes);
        writeAll(bytes, Number(stripeOffset) || 0);
        const digest = await digestPromise;
        self.postMessage({ id, digest }, [digest]);
        return;
      }
      case 'reset':
        offset = 0;
        handle.truncate(0);
        hasher = createSha256();
        break;
      case 'close': {
        handle.flush();
        handle.close();
        self.postMessage({ id, sha256: data.skipDigest ? '' : hasher.digestHex() });
        return;
      }
      default:
        throw new Error('Unknown storage operation.');
    }
    self.postMessage({ id });
  } catch (error) {
    self.postMessage({ id, error: { name: error.name, message: error.message } });
  }
}

self.onmessage = ({ data }) => {
  queue = queue.then(() => processMessage(data));
};
