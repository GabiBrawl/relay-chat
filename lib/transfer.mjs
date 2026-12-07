import { createSha256 } from './sha256.mjs';

const chunkSize = 16 * 1024;
const previousChunkLimit = 64 * 1024;
const maxChunkSize = 256 * 1024;
const chunkSizes = [maxChunkSize, maxChunkSize / 2, previousChunkLimit, previousChunkLimit / 2, chunkSize];
const readBatchSize = 2 * 1024 * 1024;
const fastDigestLimit = 64 * 1024 * 1024;
export const memoryLimit = 256 * 1024 * 1024;
const ackInterval = chunkSize * 16;
const transferWindow = ackInterval * 8;
const directTransferWindow = 16 * 1024 * 1024;
const stallTimeoutMs = 60000;
const digestSampleSize = 64 * 1024;
const idPattern = /^[a-f0-9]{16,64}$/;

function fileName(value) {
  return value.replace(/[\\/\x00-\x1f\x7f]/g, '_').trim().slice(0, 255) || 'download';
}

function fnvHex(bytes) {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < bytes.length; i += 1) {
    h1 ^= bytes[i];
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= bytes[i] ^ (i & 255);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return ((h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0')).repeat(2);
}

async function shaHex(bytes) {
  if (globalThis.crypto?.subtle) {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).slice(0, 16).join('');
  }
  return fnvHex(bytes);
}

export async function fileFingerprint(file) {
  const headEnd = Math.min(file.size, digestSampleSize);
  const tailStart = Math.max(headEnd, file.size - digestSampleSize);
  const [head, tail] = await Promise.all([
    headEnd > 0 ? file.slice(0, headEnd).arrayBuffer() : Promise.resolve(new ArrayBuffer(0)),
    tailStart < file.size ? file.slice(tailStart, file.size).arrayBuffer() : Promise.resolve(new ArrayBuffer(0))
  ]);
  const meta = new TextEncoder().encode(`${fileName(file.name)}\0${file.size}\0${file.lastModified ?? 0}\0`);
  const combined = new Uint8Array(meta.byteLength + head.byteLength + tail.byteLength);
  combined.set(meta, 0);
  combined.set(new Uint8Array(head), meta.byteLength);
  combined.set(new Uint8Array(tail), meta.byteLength + head.byteLength);
  return shaHex(combined);
}

export async function sliceDigest(blob, offset) {
  if (!blob || offset <= 0) return '';
  const start = Math.max(0, offset - digestSampleSize);
  const bytes = new Uint8Array(await blob.slice(start, offset).arrayBuffer());
  return shaHex(bytes);
}

async function hashBlobPrefix(hasher, blob, limit) {
  for (let pos = 0; pos < limit;) {
    const end = Math.min(limit, pos + digestSampleSize);
    hasher.update(new Uint8Array(await blob.slice(pos, end).arrayBuffer()));
    pos = end;
  }
}

function parseBatch(batch) {
  if (!batch || typeof batch !== 'object') return null;
  if (!Number.isSafeInteger(batch.index) || !Number.isSafeInteger(batch.total) ||
      !Number.isSafeInteger(batch.totalSize) || batch.index < 1 || batch.total < 1 ||
      batch.index > batch.total || batch.totalSize < 0) return null;
  return { index: batch.index, total: batch.total, totalSize: batch.totalSize };
}

export function createTransfer({
  send, update, offer, progress, done, failed, paused, maxMessageSize = chunkSize,
  allowLargeWindow = () => false
}) {
  let active;
  let closed = false;
  let queue = Promise.resolve();
  let wireQueue = Promise.resolve();
  let cancelling = false;
  let cancelTimer;
  let queuedBytes = 0;

  function write(data) {
    const operation = wireQueue.then(() => {
      if (closed) throw new Error('The transfer ended.');
      return send(data);
    });
    wireQueue = operation.catch(() => {});
    return operation;
  }

  function control(kind, fields = {}) {
    return write(JSON.stringify({ kind, ...fields }));
  }

  function canCancel() {
    return !closed && (active?.type === 'receiving' && !active.committing ||
      active?.type === 'sending' && active.started && !active.finished);
  }

  function notify(transfer) {
    if (!transfer?.wait) return;
    const wake = transfer.wait;
    transfer.wait = undefined;
    wake();
  }

  function release(transfer, error, { preserve = false } = {}) {
    if (!transfer) return;
    clearTimeout(transfer.timer);
    if (active === transfer) active = undefined;
    if (preserve && transfer.type === 'receiving' && !transfer.committing &&
        transfer.received > 0 && (transfer.writer?.pause || transfer.chunks)) {
      const writer = transfer.writer;
      transfer.writer = undefined;
      if (writer?.pause) void writer.pause().catch(() => {});
      paused?.({
        id: transfer.id || '',
        name: transfer.name,
        size: transfer.size,
        received: transfer.received,
        chunks: transfer.chunks || null
      });
      transfer.chunks = undefined;
    } else if (transfer.writer) {
      const writer = transfer.writer;
      transfer.writer = undefined;
      void writer.abort().catch(() => {});
    }
    transfer.error = error;
    notify(transfer);
  }

  function fail(error) {
    if (closed) return;
    clearTimeout(cancelTimer);
    cancelling = false;
    release(active, error, { preserve: true });
    failed(error);
  }

  function arm(transfer) {
    clearTimeout(transfer.timer);
    transfer.timer = setTimeout(() => {
      if (active === transfer) fail(new Error('The transfer stalled. Check the connection and try again.'));
    }, stallTimeoutMs);
  }

  function waitFor(transfer, ready) {
    if (ready()) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const check = () => {
        if (closed || active !== transfer) {
          reject(transfer.error ?? new Error('The transfer ended.'));
          return;
        }
        if (ready()) resolve();
        else transfer.wait = check;
      };
      transfer.wait = check;
    });
  }

  function requireActive(type) {
    if (active?.type !== type) throw new Error('Unexpected transfer message.');
    return active;
  }

  async function sendSlices(transfer, baseOffset, batch) {
    for (let start = 0; start < batch.byteLength;) {
      if (closed || active !== transfer) return;
      const bytes = batch.subarray(start, start + transfer.chunkBytes);
      const end = baseOffset + start + bytes.byteLength;
      if (end - transfer.ack > transfer.window) {
        await waitFor(transfer, () => end - transfer.ack <= transfer.window);
        transfer.window = Math.min(transfer.window * 2, transfer.windowLimit);
        continue;
      }
      transfer.sent = end;
      await write(bytes);
      start += bytes.byteLength;
    }
  }

  async function pump(transfer) {
    try {
      const { file } = transfer;
      let sha256;
      if (transfer.sent === 0 && file.size <= fastDigestLimit && globalThis.crypto?.subtle) {
        const full = new Uint8Array(await file.arrayBuffer());
        if (closed || active !== transfer) return;
        if (full.byteLength !== file.size) throw new Error('Could not read the file.');
        const digestPromise = globalThis.crypto.subtle.digest('SHA-256', full);
        await sendSlices(transfer, 0, full);
        if (closed || active !== transfer) return;
        if (transfer.ack < file.size) await waitFor(transfer, () => transfer.ack === file.size);
        if (closed || active !== transfer) return;
        sha256 = Array.from(new Uint8Array(await digestPromise), b => b.toString(16).padStart(2, '0')).join('');
      } else {
        const hasher = createSha256();
        if (transfer.sent > 0) {
          await hashBlobPrefix(hasher, file, transfer.sent);
          if (closed || active !== transfer) return;
        }
        let offset = transfer.sent;
        let nextRead = offset < file.size
          ? file.slice(offset, Math.min(file.size, offset + readBatchSize)).arrayBuffer()
          : null;
        while (offset < file.size && !closed && active === transfer) {
          const batchEnd = Math.min(file.size, offset + readBatchSize);
          const batch = new Uint8Array(await nextRead);
          if (closed || active !== transfer) return;
          if (batch.byteLength !== batchEnd - offset) throw new Error('Could not read the file.');
          nextRead = batchEnd < file.size
            ? file.slice(batchEnd, Math.min(file.size, batchEnd + readBatchSize)).arrayBuffer()
            : null;
          hasher.update(batch);
          await sendSlices(transfer, offset, batch);
          offset = batchEnd;
        }
        if (closed || active !== transfer) return;
        if (transfer.ack < file.size) await waitFor(transfer, () => transfer.ack === file.size);
        if (closed || active !== transfer) return;
        sha256 = hasher.digestHex();
      }
      transfer.sha256 = sha256;
      transfer.finished = true;
      update('Verifying SHA-256 and saving…');
      await control('end', { sha256 });
      await waitFor(transfer, () => transfer.confirmed);
      if (closed || active !== transfer) return;
      const verified = transfer.verified !== false;
      const transferId = transfer.id;
      release(transfer);
      progress(file.size, file.size);
      done(`Sent ${file.name}.`, null, file.name, null, transferId, { sha256, verified });
    } catch (error) {
      if (active === transfer) fail(error);
    }
  }

  async function onMessage(data) {
    if (closed) return;
    if (typeof data !== 'string') {
      if (cancelling) return;
      const transfer = requireActive('receiving');
      const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : data;
      if (!ArrayBuffer.isView(bytes) || !bytes.byteLength || bytes.byteLength > maxChunkSize ||
          transfer.received + bytes.byteLength > transfer.size) throw new Error('Invalid file chunk.');
      arm(transfer);
      if (transfer.writer) {
        try {
          await transfer.writer.write(bytes);
        } catch (error) {
          if (active === transfer) throw error;
          return;
        }
      } else transfer.chunks.push(bytes);
      if (closed || active !== transfer) return;
      transfer.hasher?.update(bytes);
      transfer.received += bytes.byteLength;
      transfer.sinceAck = (transfer.sinceAck ?? 0) + bytes.byteLength;
      progress(transfer.received, transfer.size);
      if (transfer.sinceAck >= ackInterval || transfer.received === transfer.size) {
        await transfer.writer?.flush?.();
        if (closed || active !== transfer) return;
        transfer.sinceAck = 0;
        await control('ack', { bytes: transfer.received });
      }
      return;
    }

    if (data.length > 4096) throw new Error('Invalid transfer message.');
    const packet = JSON.parse(data);
    if (packet?.kind === 'cancel') {
      if (!active && !cancelling) return;
      release(active, new Error('The other device cancelled the transfer.'));
      await control('cancelled');
      if (!cancelling) done('The other device cancelled the transfer.');
      return;
    }
    if (cancelling) {
      if (packet?.kind === 'cancelled') {
        clearTimeout(cancelTimer);
        cancelling = false;
        done('Transfer cancelled.');
      }
      return;
    }
    switch (packet?.kind) {
      case 'offer': {
        if (typeof packet.name !== 'string' || !Number.isSafeInteger(packet.size) || packet.size < 0) {
          throw new Error('Invalid file offer.');
        }
        if (active) {
          await control('reject');
          return;
        }
        const id = typeof packet.id === 'string' && idPattern.test(packet.id) ? packet.id : '';
        const batch = parseBatch(packet.batch);
        active = {
          type: 'offered',
          name: fileName(packet.name),
          size: packet.size,
          id,
          batch,
          autoResume: Boolean(packet.autoResume)
        };
        offer(active.name, active.size, { id: active.id, batch: active.batch, autoResume: active.autoResume });
        return;
      }
      case 'accept': {
        const transfer = requireActive('sending');
        if (transfer.started) throw new Error('Unexpected file acceptance.');
        transfer.started = true;
        let offset = 0;
        if (Number.isSafeInteger(packet.offset) && packet.offset > 0 && packet.offset < transfer.file.size) {
          const tailHash = typeof packet.tailHash === 'string' ? packet.tailHash : '';
          let valid = true;
          if (tailHash) {
            const expected = await sliceDigest(transfer.file, packet.offset);
            if (closed || active !== transfer) return;
            valid = tailHash === expected;
          }
          if (valid) {
            offset = packet.offset;
          } else {
            await control('restart');
            if (closed || active !== transfer) return;
          }
        }
        transfer.sent = offset;
        transfer.ack = offset;
        // Older receivers omit the advertised window, so keep their original flow control.
        transfer.window = packet.receiveWindow === transferWindow ? ackInterval * 2 : ackInterval;
        transfer.windowLimit = packet.maxReceiveWindow === directTransferWindow && allowLargeWindow()
          ? directTransferWindow
          : (packet.receiveWindow === transferWindow ? transferWindow : ackInterval);
        const peerLimit = packet.maxChunkBytes === maxChunkSize ? maxChunkSize
          : packet.chunkBytes === previousChunkLimit ? previousChunkLimit : chunkSize;
        const chunkLimit = Math.min(maxMessageSize || chunkSize, peerLimit);
        transfer.chunkBytes = chunkSizes.find(value => value <= chunkLimit) ?? Math.min(chunkSize, chunkLimit);
        arm(transfer);
        if (offset > 0) {
          progress(offset, transfer.file.size);
          update(`Resuming ${transfer.file.name}…`);
        } else {
          update(`Sending ${transfer.file.name}…`);
        }
        void pump(transfer);
        return;
      }
      case 'restart': {
        const transfer = requireActive('receiving');
        if (transfer.writer?.reset) await transfer.writer.reset();
        else if (transfer.chunks) transfer.chunks = [];
        if (transfer.hasher) transfer.hasher = createSha256();
        transfer.received = 0;
        transfer.sinceAck = 0;
        arm(transfer);
        progress(0, transfer.size);
        update(`Restarting ${transfer.name}…`);
        return;
      }
      case 'reject': {
        const transfer = requireActive('sending');
        if (transfer.started) throw new Error('Unexpected file rejection.');
        release(transfer);
        done('The receiver declined the file.');
        return;
      }
      case 'ack': {
        const transfer = requireActive('sending');
        if (!transfer.started || !Number.isSafeInteger(packet.bytes) ||
            packet.bytes <= transfer.ack || packet.bytes > transfer.sent) throw new Error('Invalid transfer confirmation.');
        transfer.ack = packet.bytes;
        if (transfer.window < transfer.windowLimit) {
          transfer.window = Math.min(transfer.window * 2, transfer.windowLimit);
        }
        arm(transfer);
        progress(transfer.ack, transfer.file.size);
        notify(transfer);
        return;
      }
      case 'end': {
        const transfer = requireActive('receiving');
        if (transfer.received !== transfer.size) throw new Error('The file is incomplete.');
        transfer.committing = true;
        update('Verifying SHA-256 and finishing…');
        arm(transfer);
        const writer = transfer.writer;
        const writerDigest = writer ? await writer.close() : '';
        if (closed) return;
        const blob = writer?.getFile ? await writer.getFile() : transfer.chunks ? new Blob(transfer.chunks) : null;
        if (closed) return;
        const receivedSha256 = typeof writerDigest === 'string' && writerDigest
          ? writerDigest
          : (transfer.hasher ? transfer.hasher.digestHex() : '');
        const expectedSha256 = typeof packet.sha256 === 'string' ? packet.sha256 : '';
        const verified = Boolean(expectedSha256 && receivedSha256 && expectedSha256 === receivedSha256);
        await control('complete', { verified, sha256: receivedSha256 });
        if (closed) return;
        transfer.writer = undefined;
        const completedId = transfer.id;
        release(transfer);
        progress(transfer.size, transfer.size);
        done(`Received ${transfer.name}.`, blob, transfer.name, writer, completedId, {
          sha256: receivedSha256,
          expectedSha256,
          verified
        });
        return;
      }
      case 'complete': {
        const transfer = requireActive('sending');
        if (!transfer.finished) throw new Error('Unexpected transfer confirmation.');
        transfer.verified = typeof packet.verified === 'boolean' ? packet.verified : true;
        transfer.confirmed = true;
        notify(transfer);
        return;
      }
      default: throw new Error('Unrecognized transfer message.');
    }
  }

  return {
    get busy() { return Boolean(active) || cancelling; },
    get canCancel() { return canCancel(); },
    get chunkBytes() { return active?.chunkBytes; },
    receive(data) {
      if (closed) return;
      const size = Math.max(256, typeof data === 'string' ? data.length * 2 : data?.byteLength ?? 0);
      queuedBytes += size;
      const receiveBufferLimit = (active?.receiveWindow ?? transferWindow) + ackInterval;
      if (queuedBytes > receiveBufferLimit) {
        queuedBytes -= size;
        fail(new Error('The peer exceeded the receive buffer.'));
        return;
      }
      queue = queue.then(() => onMessage(data)).catch(fail).finally(() => { queuedBytes -= size; });
    },
    async offer(file, options = {}) {
      if (closed || active || cancelling) return;
      const transfer = {
        type: 'sending',
        file,
        id: typeof options.id === 'string' && idPattern.test(options.id) ? options.id : '',
        sent: 0,
        ack: 0,
        batch: parseBatch(options.batch)
      };
      active = transfer;
      if (options.expireOffer) arm(transfer);
      try {
        if (!transfer.id) {
          transfer.id = await fileFingerprint(file);
          if (closed || active !== transfer) return;
        }
        await control('offer', {
          size: file.size,
          name: fileName(file.name),
          ...(transfer.id && { id: transfer.id }),
          ...(transfer.batch && { batch: transfer.batch }),
          ...(options.autoResume && { autoResume: true })
        });
      } catch (error) {
        if (active === transfer) fail(error);
      }
    },
    async accept(writer, options = {}) {
      if (closed || active?.type !== 'offered') {
        if (writer) await writer.abort().catch(() => {});
        return;
      }
      const transfer = active;
      const offset = Number.isSafeInteger(options.offset) && options.offset > 0 && options.offset < transfer.size
        ? options.offset
        : 0;
      const tailHash = offset > 0 && typeof options.tailHash === 'string' ? options.tailHash : '';
      if (!writer && transfer.size > memoryLimit) throw new Error('This file needs disk-backed browser storage.');
      const hasher = writer?.hasDigest ? null : createSha256();
      if (hasher && offset > 0) {
        if (Array.isArray(options.chunks)) {
          for (const chunk of options.chunks) hasher.update(chunk);
        } else if (options.prefixFile) {
          await hashBlobPrefix(hasher, options.prefixFile, offset);
          if (closed || active !== transfer) {
            if (writer) await writer.abort().catch(() => {});
            return;
          }
        } else if (typeof writer?.getFile === 'function') {
          const existing = await writer.getFile();
          await hashBlobPrefix(hasher, existing, offset);
          if (closed || active !== transfer) {
            if (writer) await writer.abort().catch(() => {});
            return;
          }
        }
      }
      transfer.type = 'receiving';
      transfer.writer = writer;
      transfer.hasher = hasher;
      transfer.chunks = writer ? null : (Array.isArray(options.chunks) ? [...options.chunks] : []);
      transfer.received = offset;
      transfer.sinceAck = 0;
      transfer.receiveWindow = allowLargeWindow() ? directTransferWindow : transferWindow;
      arm(transfer);
      if (offset > 0) {
        progress(offset, transfer.size);
        update(`Resuming ${transfer.name}…`);
      } else {
        update(`Receiving ${transfer.name}…`);
      }
      try {
        await control('accept', {
          receiveWindow: transferWindow,
          maxReceiveWindow: transfer.receiveWindow,
          chunkBytes: previousChunkLimit,
          maxChunkBytes: maxChunkSize,
          ...(offset > 0 && { offset, ...(tailHash && { tailHash }) })
        });
      } catch (error) {
        fail(error);
      }
    },
    async reject() {
      if (closed || active?.type !== 'offered') return;
      release(active);
      await control('reject').catch(fail);
    },
    async cancel() {
      if (!canCancel()) return;
      cancelling = true;
      release(active, new Error('Transfer cancelled.'));
      update('Cancelling transfer…');
      cancelTimer = setTimeout(() => fail(new Error('The peer did not confirm the cancellation. Reconnect and try again.')), stallTimeoutMs);
      await control('cancel').catch(fail);
    },
    close(options = {}) {
      closed = true;
      clearTimeout(cancelTimer);
      release(active, new Error('The transfer ended.'), { preserve: Boolean(options?.preserve) });
    }
  };
}
