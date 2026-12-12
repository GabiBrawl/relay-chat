import { fileIdPattern, riskyFileExtension, riskyFileType, sizeFormat, topicPattern } from './constants.mjs';
import { button, chevronIcon, downloadIcon, downloadLink, fileIcon, formatSize, node } from './dom.mjs';

export function createFilesUi({
  get,
  timeline,
  signal,
  getActive,
  messageRow,
  append,
  noteUnread,
  send,
  broadcast,
  dm,
  learnTopics,
  selectedPeer,
  report,
  pushToast
}) {
  function unpullableRelayOnly(current, file) {
    if (file.ready) return false;
    const sources = [...file.sources].map(id => current.peers.get(id)).filter(Boolean);
    return sources.length > 0 && sources.every(peer => peer.mode === 'relay');
  }
  let wakeLock;
  let wakeLockWanted = false;
  let wakeLockPending = false;

  async function syncWakeLock(current) {
    const activeNow = Boolean(current && getActive() === current &&
      (current.fileUploads.size > 0 || [...current.filePulls.values()].some(pull => pull.timer === undefined)));
    wakeLockWanted = activeNow;
    if (typeof navigator === 'undefined' || !navigator.wakeLock?.request) return;
    if (!wakeLockWanted) {
      const lock = wakeLock;
      wakeLock = undefined;
      await lock?.release?.().catch(() => {});
      return;
    }
    if (wakeLock || wakeLockPending) return;
    wakeLockPending = true;
    try {
      const lock = await navigator.wakeLock.request('screen');
      lock.addEventListener?.('release', () => {
        if (wakeLock === lock) wakeLock = undefined;
      });
      if (!wakeLockWanted) await lock.release?.().catch(() => {});
      else wakeLock = lock;
    } catch {
    } finally {
      wakeLockPending = false;
    }
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void syncWakeLock(getActive());
    }, { signal });
  }

  function discardSource(source) {
    if (!source) return;
    if (source.url) URL.revokeObjectURL(source.url);
    void source.writer?.discard?.();
    if (source.writer && !source.writer.discard) void source.writer.abort?.().catch(() => {});
    if (source.stripeSlots) source.stripeSlots = null;
    if (source.chunks) source.chunks = null;
  }

  function fpKeyFor(name, size, fp) {
    return fp ? `${fp}\0${size}\0${name}` : '';
  }

  function findPausedTransfer(current, file) {
    const paused = current?.pausedTransfers;
    if (!paused) return undefined;
    const byId = paused.byId.get(file.fileId);
    if (byId && byId.size === file.size) return byId;
    const fpk = fpKeyFor(file.name, file.size, file.fp);
    const byFp = fpk ? paused.byFp.get(fpk) : undefined;
    if (byFp && byFp.size === file.size) return byFp;
    return undefined;
  }

  function savePausedTransfer(current, file, state) {
    if (!current?.pausedTransfers || !file || !state) return undefined;
    const entry = {
      ...state,
      id: state.id || file.fileId,
      fp: state.fp || file.fp || '',
      name: state.name || file.name,
      size: state.size ?? file.size,
      file
    };
    const oldById = current.pausedTransfers.byId.get(entry.id);
    if (oldById && oldById !== entry && oldById.writer !== entry.writer) discardSource(oldById);
    const fpk = fpKeyFor(entry.name, entry.size, entry.fp);
    const oldByFp = fpk ? current.pausedTransfers.byFp.get(fpk) : undefined;
    if (oldByFp && oldByFp !== entry && oldByFp !== oldById && oldByFp.writer !== entry.writer) {
      if (oldByFp.file && oldByFp.file.pausedState === oldByFp) oldByFp.file.pausedState = undefined;
      discardSource(oldByFp);
    }
    current.pausedTransfers.byId.set(entry.id, entry);
    if (fpk) current.pausedTransfers.byFp.set(fpk, entry);
    file.pausedState = entry;
    return entry;
  }

  function takePausedTransfer(current, file) {
    const entry = (file.pausedState && file.pausedState.size === file.size ? file.pausedState : null) ||
      findPausedTransfer(current, file);
    if (!entry) return undefined;
    if (current.pausedTransfers?.byId.get(entry.id) === entry) current.pausedTransfers.byId.delete(entry.id);
    const fpk = fpKeyFor(entry.name, entry.size, entry.fp);
    if (fpk && current.pausedTransfers?.byFp.get(fpk) === entry) current.pausedTransfers.byFp.delete(fpk);
    const prevFile = entry.file;
    if (prevFile) prevFile.pausedState = undefined;
    file.pausedState = undefined;
    if (prevFile && prevFile !== file) {
      prevFile.error = '';
      paintFile(current, prevFile);
    }
    return entry;
  }

  function deletePausedEntry(current, entry, { discard = false } = {}) {
    if (!entry) return;
    if (current?.pausedTransfers?.byId.get(entry.id) === entry) current.pausedTransfers.byId.delete(entry.id);
    const fpk = fpKeyFor(entry.name, entry.size, entry.fp);
    if (fpk && current?.pausedTransfers?.byFp.get(fpk) === entry) current.pausedTransfers.byFp.delete(fpk);
    const owner = entry.file;
    if (owner && owner.pausedState === entry) owner.pausedState = undefined;
    if (discard) discardSource(entry);
    if (owner) {
      owner.error = '';
      paintFile(current, owner);
    }
  }

  function clearPausedTransfers(current) {
    if (!current?.pausedTransfers) return;
    const seen = new Set();
    for (const entry of current.pausedTransfers.byId.values()) seen.add(entry);
    for (const entry of current.pausedTransfers.byFp.values()) seen.add(entry);
    current.pausedTransfers.byId.clear();
    current.pausedTransfers.byFp.clear();
    for (const entry of seen) {
      if (entry.file) entry.file.pausedState = undefined;
      discardSource(entry);
    }
  }

  function updateHostCounts(current) {
    if (!current) return;
    const counts = new Map();
    for (const upload of current.fileUploads.values()) {
      counts.set(upload.fileId, (counts.get(upload.fileId) || 0) + 1);
    }
    const batchCounts = new Map();
    for (const file of current.files.values()) {
      const count = counts.get(file.fileId) || 0;
      const own = file.senderId === current.transport?.id;
      if (own) {
        if (file.batch) batchCounts.set(file.batch, (batchCounts.get(file.batch) || 0) + count);
        file.detail.textContent = count > 0
          ? `${count} ${count === 1 ? 'peer' : 'peers'} downloading right now`
          : '';
      } else if (!file.intent && !file.pausedState && current.fileSources.has(file.fileId)) {
        const hostLabel = count > 0 ? `${count} ${count === 1 ? 'peer' : 'peers'} downloading from you` : '';
        file.detail.textContent = [hostLabel, file.completedSummary].filter(Boolean).join(' · ') ||
          (file.ready ? '' : 'Waiting for a device with this file.');
      }
    }
    for (const batch of current.fileBatches.values()) {
      if (!batch.own) continue;
      const count = batchCounts.get(batch) || 0;
      batch.status.textContent = count > 0
        ? `${count} active ${count === 1 ? 'download' : 'downloads'} right now`
        : '';
    }
  }

  function downloadFile(file, source) {
    source.url ??= URL.createObjectURL(source.blob);
    downloadLink(file.name, source.url);
  }

  function paintFileBatch(current, batch) {
    if (batch.own) return;
    if (batch.files.length < batch.count) {
      batch.download.disabled = true;
      batch.status.textContent = `${batch.files.length} of ${batch.count} attachments listed`;
      return;
    }
    if (batch.downloading) {
      const remaining = batch.files.filter(file => !current.fileSources.has(file.fileId));
      if (remaining.some(file => file.intent)) {
        batch.download.disabled = true;
        batch.status.textContent = `Receiving ${batch.count - remaining.length} of ${batch.count} files…`;
        return;
      }
      batch.downloading = false;
      if (remaining.length) {
        batch.error = 'Some files could not be received. Try Download all again.';
      } else {
        try {
          const archive = current.fileTools.fileArchive(batch.files.map(file => ({
            name: file.name,
            blob: current.fileSources.get(file.fileId).blob
          })));
          batch.archive = { url: URL.createObjectURL(archive) };
          downloadLink('attachments.tar', batch.archive.url);
        } catch {
          batch.error = 'Could not create the archive. Try again or download files individually.';
        }
      }
    }
    batch.download.disabled = !batch.archive && batch.files.some(file => !file.ready);
    const hasRelayOnlyFile = batch.download.disabled && batch.files.some(file => unpullableRelayOnly(current, file));
    batch.status.textContent = batch.error || (hasRelayOnlyFile
      ? 'Requires direct P2P (unavailable in chat-only relay mode).'
      : batch.download.disabled ? 'Waiting for all attachments to be available.' : '');
  }

  function paintFile(current, file) {
    const own = file.senderId === current.transport?.id;
    file.ready = current.fileSources.has(file.fileId) || [...file.sources].some(id => current.peers.get(id)?.fileReceive);
    file.download.disabled = Boolean(file.intent) || !file.ready;
    const paused = !own && !current.fileSources.has(file.fileId) ? (file.pausedState || findPausedTransfer(current, file)) : undefined;
    if (!file.intent) {
      file.pause.hidden = true;
      if (paused) {
        const pct = file.size > 0 ? `${sizeFormat.format(Math.floor(paused.received / file.size * 1000) / 10)}%` : '0%';
        const prefix = file.error || 'Paused';
        const hint = file.ready ? 'click Download to resume' : 'waiting for peer to reconnect';
        file.meter.hidden = false;
        file.meter.value = file.size > 0 ? Math.min(1, paused.received / file.size) : 0;
        file.cancel.textContent = 'Discard';
        file.cancel.hidden = false;
        file.actions.hidden = false;
        file.download.title = `Resume ${file.name}`;
        file.download.setAttribute('aria-label', `Resume ${file.name}`);
        file.detail.textContent = `${prefix} · ${pct} (${formatSize(paused.received)} / ${formatSize(file.size)}) saved — ${hint}`;
      } else {
        file.meter.hidden = true;
        file.cancel.textContent = 'Cancel';
        file.cancel.hidden = true;
        file.actions.hidden = true;
        file.download.title = `Download ${file.name}`;
        file.download.setAttribute('aria-label', `Download ${file.name}`);
        if (own) {
          updateHostCounts(current);
        } else {
          file.detail.textContent = file.error || file.completedSummary || (file.ready
            ? ''
            : unpullableRelayOnly(current, file)
              ? 'Requires direct P2P (unavailable in chat-only relay mode).'
              : 'Waiting for a device with this file.');
        }
      }
    }
    if (file.batch) paintFileBatch(current, file.batch);
  }

  function queueFile(current, file, intent) {
    if (file.intent || current.fileSources.has(file.fileId)) return;
    file.intent = intent;
    file.error = '';
    file.completedSummary = '';
    file.transferStats = undefined;
    file.lastProgress = 0;
    file.attempted = new Set();
    file.pause.hidden = true;
    file.cancel.textContent = 'Cancel';
    file.cancel.hidden = true;
    file.actions.hidden = true;
    file.detail.textContent = 'Waiting for a file connection…';
    paintFile(current, file);
  }

  function releaseFilePull(current, source) {
    const pull = current.filePulls.get(source);
    if (!pull) return;
    current.filePulls.delete(source);
    clearTimeout(pull.timer);
    pull.file.source = undefined;
    pull.file.pause.hidden = true;
    if (!pull.file.pausedState) {
      pull.file.meter.hidden = true;
      pull.file.cancel.hidden = true;
      pull.file.actions.hidden = true;
    }
    void syncWakeLock(current);
    return pull.file;
  }

  function pauseFilePull(current, source, state) {
    if (getActive() !== current || !state) {
      discardSource(state);
      return;
    }
    const pull = current.filePulls.get(source);
    const file = pull?.file;
    if (!file) {
      discardSource(state);
      return;
    }
    pull.pausedEmitted = true;
    savePausedTransfer(current, file, state);
  }

  function failFilePull(current, source, message) {
    const pull = current.filePulls.get(source);
    const cancelled = pull?.cancelled;
    const manuallyPaused = pull?.paused;
    const file = releaseFilePull(current, source);
    if (!file || getActive() !== current) return;
    if (cancelled) {
      const existing = file.pausedState || findPausedTransfer(current, file);
      if (existing) deletePausedEntry(current, existing, { discard: true });
    }
    file.attempted.add(source);
    file.error = manuallyPaused ? 'Paused' : message;
    file.transferStats = undefined;
    file.completedSummary = '';
    if (cancelled || manuallyPaused || ![...file.sources].some(id => current.peers.get(id)?.fileReceive !== false &&
        current.peers.has(id) && !file.attempted.has(id))) {
      file.intent = undefined;
      paintFile(current, file);
    }
    if (!manuallyPaused) startFilePulls(current);
  }

  function startFilePulls(current) {
    if (getActive() !== current || !current.transport) return;
    for (const file of current.files.values()) {
      if (!file.intent || file.source) continue;
      const sources = [...file.sources].filter(id => current.peers.has(id) &&
        current.peers.get(id).fileReceive !== false && !file.attempted.has(id));
      const source = sources.find(id => current.peers.get(id).fileReceive &&
        !current.filePulls.has(id) && !current.transport.transfer(id, 'receive')?.busy);
      if (!source) {
        if (!sources.length) {
          file.intent = undefined;
          file.error = 'File unavailable. Try again when a device with this file reconnects.';
          paintFile(current, file);
        }
        continue;
      }
      file.source = source;
      file.detail.textContent = 'Requesting file…';
      const pull = { file, timer: setTimeout(() => failFilePull(current, source, 'The sender did not respond.'), 15000) };
      current.filePulls.set(source, pull);
      void send(current, { type: 'file-request', fileId: file.fileId }, source).catch(() => {
        if (current.filePulls.get(source) === pull) failFilePull(current, source, 'Could not reach this device.');
      });
    }
  }

  async function acceptFilePull(current, source, size, fileId) {
    const transfer = current.transport?.transfer(source, 'receive');
    const pull = current.filePulls.get(source);
    if (!transfer || !pull || pull.file.fileId !== fileId || pull.file.size !== size) {
      await transfer?.reject();
      return;
    }
    clearTimeout(pull.timer);
    pull.timer = undefined;
    pull.pausedEmitted = false;
    const file = pull.file;
    const resume = takePausedTransfer(current, file);
    try {
      const writer = resume?.writer || await current.fileTools.receiveDestination(size, {
        guest: !current.persistent,
        preview: file.intent !== 'batch' && current.fileTools.isImagePreview(file.mimeType, size)
      });
      if (getActive() !== current || current.filePulls.get(source) !== pull) {
        if (resume) savePausedTransfer(current, resume.file || file, resume);
        else await writer?.abort();
        return;
      }
      let acceptOptions;
      if (resume?.striped) {
        acceptOptions = { resume };
      } else if (resume && !resume.striped && resume.received > 0 && resume.chunks) {
        const tailHash = await current.fileTools.sliceDigest(new Blob(resume.chunks), resume.received);
        acceptOptions = { offset: resume.received, tailHash, chunks: resume.chunks };
      }
      await transfer.accept(writer, acceptOptions);
      if (current.filePulls.get(source) === pull) {
        file.pause.hidden = !transfer.canPause;
        file.cancel.textContent = 'Cancel';
        file.cancel.hidden = !transfer.canCancel;
        file.actions.hidden = file.pause.hidden && file.cancel.hidden;
        void syncWakeLock(current);
      }
    } catch (error) {
      if (current.filePulls.get(source) !== pull) return;
      if (resume && !pull.pausedEmitted) savePausedTransfer(current, resume.file || file, resume);
      await transfer.reject();
      failFilePull(current, source, error.message);
    }
  }

  function trimFileCache(current) {
    const cached = [...current.fileSources].filter(([id, source]) => {
      const batch = current.files.get(id).batch;
      // The archive Blob can reference files in browser storage.
      return !source.own && !batch?.downloading && !batch?.archive;
    });
    if (cached.length <= 8) return;
    const uploading = new Set(Array.from(current.fileUploads.values(), upload => upload.fileId));
    for (const [fileId, source] of cached.slice(0, cached.length - 8)) {
      if (uploading.has(fileId)) continue;
      current.fileSources.delete(fileId);
      discardSource(source);
      const file = current.files.get(fileId);
      file.body.querySelector('img')?.remove();
      paintFile(current, file);
      if (!file.directPeer) broadcast(current, { type: 'file-available', fileId, available: false });
    }
  }

  function removeUpload(current, peer) {
    current.fileUploads.get(peer)?.row.remove();
    current.fileUploads.delete(peer);
    updateHostCounts(current);
    void syncWakeLock(current);
  }

  function serveFileRequest(current, peer, fileId) {
    const file = current.files.get(fileId);
    const source = current.fileSources.get(fileId);
    const transfer = current.transport?.transfer(peer, 'send');
    if (!file || (file.directPeer && file.directPeer !== peer) || !source || !transfer) {
      broadcast(current, { type: 'file-unavailable', fileId }, peer);
      return;
    }
    if (transfer.busy) {
      if (!current.fileRequests.has(peer)) current.fileRequests.set(peer, fileId);
      else broadcast(current, { type: 'file-unavailable', fileId }, peer);
      return;
    }
    const blob = source.own ? source.blob : new File([source.blob], file.name, { type: file.mimeType });
    const row = node('li');
    const filename = node('strong', 'relay-chat-upload-name', file.name);
    filename.title = file.name;
    const recipient = node('span', '', `To ${current.peers.get(peer)?.name || 'Guest'}`);
    const detail = node('span', '', 'Starting upload…');
    const meter = node('progress');
    meter.value = 0;
    meter.setAttribute('aria-label', `Upload progress for ${file.name}`);
    row.append(filename, recipient, meter, detail);
    get('upload-rates').append(row);
    current.fileUploads.set(peer, { fileId, row, detail, meter, sampleTime: performance.now(), sampleBytes: 0 });
    updateHostCounts(current);
    void syncWakeLock(current);
    void transfer.offer(blob, { id: fileId, ...(source.fp && { fp: source.fp }), expireOffer: true });
  }

  function finishFile(current, peer, direction, message, { blob, writer, fileId, integrity } = {}) {
    if (direction === 'send') {
      removeUpload(current, peer);
      const next = current.fileRequests.get(peer);
      current.fileRequests.delete(peer);
      if (getActive() === current) {
        if (next) serveFileRequest(current, peer, next);
        trimFileCache(current);
      }
      return;
    }
    const pull = current.filePulls.get(peer);
    if (getActive() !== current || !pull || (fileId && fileId !== pull.file.fileId)) {
      discardSource({ writer });
      return;
    }
    if (!blob || !integrity?.verified) {
      discardSource({ writer });
      failFilePull(current, peer, pull.paused ? 'Paused' : (blob ? 'File verification failed.' : message));
      return;
    }
    const file = releaseFilePull(current, peer);
    deletePausedEntry(current, findPausedTransfer(current, file), { discard: false });
    const elapsedSec = file.transferStats?.startedAt
      ? Math.max(0.1, (performance.now() - file.transferStats.startedAt) / 1000)
      : 0;
    const startBytes = file.transferStats?.startBytes || 0;
    const sessionBytes = Math.max(0, file.size - startBytes);
    const avgRate = elapsedSec > 0 && sessionBytes > 0 ? sessionBytes / elapsedSec : 0;
    file.transferStats = undefined;
    const save = file.intent === 'download';
    file.intent = undefined;
    file.error = '';
    file.completedSummary = avgRate > 0 && sessionBytes >= 1024 * 1024
      ? `${save ? 'Saved' : 'Received'} in ${elapsedSec >= 60 ? `${Math.floor(elapsedSec / 60)}m ${Math.round(elapsedSec % 60)}s` : `${elapsedSec.toFixed(1)}s`} · ${formatSize(avgRate)}/s`
      : '';
    const source = { blob, writer, ...(file.fp && { fp: file.fp }) };
    current.fileSources.set(file.fileId, source);
    if (current.fileTools.isImagePreview(file.mimeType, file.size)) {
      const image = node('img', 'relay-chat-image');
      image.alt = file.name;
      image.loading = 'lazy';
      source.url = URL.createObjectURL(blob.slice(0, blob.size, file.mimeType));
      image.src = source.url;
      image.addEventListener('error', () => image.remove(), { once: true });
      file.body.append(image);
    }
    if (save) downloadFile(file, source);
    paintFile(current, file);
    if (!file.directPeer) broadcast(current, { type: 'file-available', fileId: file.fileId, available: true });
    trimFileCache(current);
    startFilePulls(current);
  }

  function fileBatch(current, offer, conversation, own, person) {
    if (!offer.batchId) return;
    const key = JSON.stringify([offer.senderId, conversation, offer.batchId]);
    const existing = current.fileBatches.get(key);
    if (existing) {
      return existing.count === offer.batchSize && existing.files.length < existing.count ? existing : undefined;
    }
    const row = messageRow(person, own);
    const card = node('div', 'relay-chat-attachments');
    const header = node('div', 'relay-chat-attachments-header');
    const toggle = button('');
    toggle.classList.add('relay-chat-attachments-toggle');
    toggle.innerHTML = chevronIcon;
    const summary = node('span', 'relay-chat-attachments-summary');
    const total = node('span', 'relay-chat-file-size');
    summary.append(node('strong', '', `${offer.batchSize} attachments`), total);
    toggle.append(summary);
    const download = button('');
    download.classList.add('relay-chat-primary', 'relay-chat-attachments-download');
    download.innerHTML = downloadIcon;
    download.append('Download all');
    download.title = 'Download attachments as a TAR archive';
    download.hidden = own;
    header.append(toggle, download);
    const status = node('p', 'relay-chat-attachments-status');
    status.setAttribute('role', 'status');
    const list = node('ul', 'relay-chat-attachments-list');
    list.setAttribute('role', 'list');
    list.id = `attachments-${offer.fileId}`;
    list.hidden = offer.batchSize > 3;
    toggle.setAttribute('aria-controls', list.id);
    toggle.setAttribute('aria-expanded', String(!list.hidden));
    toggle.addEventListener('click', () => {
      list.hidden = !list.hidden;
      toggle.setAttribute('aria-expanded', String(!list.hidden));
    });
    card.append(header, status, list);
    row.append(card);
    const batch = { row, list, total, bytes: 0, flagged: 0, download, status, files: [], count: offer.batchSize, own };
    current.fileBatches.set(key, batch);
    download.addEventListener('click', () => {
      if (getActive() !== current || download.disabled) return;
      if (batch.archive) {
        downloadLink('attachments.tar', batch.archive.url);
        return;
      }
      batch.error = '';
      for (const file of batch.files) queueFile(current, file, 'batch');
      batch.downloading = true;
      paintFileBatch(current, batch);
      startFilePulls(current);
    });
    return batch;
  }

  function fileCard(current, offer) {
    const { senderId, channelId, fileId, name, size } = offer;
    const directPeer = offer.directPeer || offer.to || '';
    const own = senderId === current.transport?.id;
    const person = own ? current.name : current.names.get(senderId) || current.peers.get(senderId)?.name || 'Guest';
    const conversation = offer.conversation || (directPeer ? dm(directPeer) : `room/${channelId}`);
    const batch = fileBatch(current, offer, conversation, own, person);
    const row = batch?.row || messageRow(person, own);
    const nearEnd = timeline.scrollHeight - timeline.scrollTop - timeline.clientHeight < 110;
    const body = node(batch ? 'li' : 'div', 'relay-chat-file');
    if (!batch) body.classList.add('relay-chat-attachments');
    const detail = node('p', 'relay-chat-file-meta');
    const meter = node('progress');
    meter.max = 1;
    meter.hidden = true;
    meter.setAttribute('aria-label', 'File download progress');
    const download = button('');
    download.classList.add('relay-chat-icon-button', 'relay-chat-file-download');
    download.innerHTML = downloadIcon;
    download.setAttribute('aria-label', `Download ${name}`);
    download.title = `Download ${name}`;
    const pause = button('Pause');
    pause.hidden = true;
    const cancel = button('Cancel');
    cancel.hidden = true;
    const actions = node('div', 'relay-chat-file-actions');
    actions.hidden = true;
    actions.append(pause, cancel);
    const header = node('div', 'relay-chat-file-row');
    const icon = node('span', 'relay-chat-file-icon');
    icon.innerHTML = fileIcon;
    const info = node('div', 'relay-chat-file-info');
    const filename = node('strong', '', name);
    filename.title = name;
    info.append(filename, node('p', 'relay-chat-file-size', own && !batch ? `${formatSize(size)} · Sent` : formatSize(size)));
    const risky = !own && (riskyFileExtension.test(name.trim()) || riskyFileType.test(offer.mimeType));
    if (risky) {
      const senderVerified = Boolean(current.peers.get(senderId)?.verified);
      icon.classList.add('relay-chat-file-icon-warning');
      info.append(node('p', 'relay-chat-file-warning', senderVerified ? 'Archive or executable file.' : 'Archive or executable from an unverified sender.'));
    }
    header.append(icon, info, download);
    body.append(header, detail, meter, actions);
    const file = { ...offer, directPeer, batch, body, detail, meter, download, pause, cancel, actions, sources: new Set([senderId]) };
    current.files.set(fileId, file);
    if (batch) {
      batch.list.append(body);
      batch.files.push(file);
      batch.bytes += size;
      if (risky) batch.flagged++;
      if (batch.files.length === batch.count) {
        batch.total.textContent = formatSize(batch.bytes);
        if (batch.flagged) {
          const label = batch.flagged === 1 ? 'warning' : 'warnings';
          batch.total.append(node('span', 'relay-chat-attachments-warnings', ` · ${batch.flagged} ${label}`));
        }
      }
    } else {
      row.append(body);
    }
    download.addEventListener('click', () => {
      if (getActive() !== current) return;
      const source = current.fileSources.get(fileId);
      if (source) downloadFile(file, source);
      else {
        queueFile(current, file, 'download');
        startFilePulls(current);
      }
    });
    pause.addEventListener('click', () => {
      const pull = current.filePulls.get(file.source);
      const transfer = current.transport?.transfer(file.source, 'receive');
      if (getActive() !== current || !pull || !transfer?.canPause) return;
      pull.paused = true;
      pause.hidden = true;
      cancel.hidden = true;
      actions.hidden = true;
      void transfer.pause();
    });
    cancel.addEventListener('click', () => {
      if (getActive() !== current) return;
      const pull = current.filePulls.get(file.source);
      if (pull) {
        const transfer = current.transport?.transfer(file.source, 'receive');
        if (!transfer?.canCancel) return;
        pull.cancelled = true;
        pause.hidden = true;
        cancel.hidden = true;
        actions.hidden = true;
        void transfer.cancel();
        return;
      }
      const paused = file.pausedState || findPausedTransfer(current, file);
      if (paused) {
        deletePausedEntry(current, paused, { discard: true });
        file.error = '';
        paintFile(current, file);
      }
    });
    paintFile(current, file);
    if (!batch || batch.files.length === 1) append(current, row, conversation);
    else if (!row.hidden && nearEnd) timeline.scrollTop = timeline.scrollHeight;
    if (!own && (!batch || batch.files.length === 1)) noteUnread(current, conversation);
    return file;
  }

  function handleFilePacket(current, peer, packet) {
    if (typeof packet.fileId !== 'string' || !fileIdPattern.test(packet.fileId)) return;
    if (packet.type === 'file-offer') {
      if (current.files.has(packet.fileId) || packet.senderId !== peer || typeof packet.name !== 'string' ||
          !packet.name || packet.name.length > 255 || !Number.isSafeInteger(packet.size) || packet.size < 0 ||
          typeof packet.mimeType !== 'string' || packet.mimeType.length > 127) return;
      let offer;
      if (packet.to !== undefined) {
        if (packet.to !== current.transport?.id) return;
        current.directChats.add(peer);
        offer = {
          fileId: packet.fileId, directPeer: peer, conversation: current.direct ? 'direct' : dm(peer),
          name: packet.name, size: packet.size, mimeType: packet.mimeType.toLowerCase(), senderId: peer
        };
      } else {
        if (current.direct || typeof packet.channelId !== 'string' || !topicPattern.test(packet.channelId)) return;
        learnTopics(current, [packet.channelId]);
        if (!current.topics.has(packet.channelId)) return;
        offer = {
          fileId: packet.fileId, channelId: packet.channelId,
          name: packet.name, size: packet.size, mimeType: packet.mimeType.toLowerCase(), senderId: peer
        };
      }
      if (typeof packet.fp === 'string' && fileIdPattern.test(packet.fp)) offer.fp = packet.fp;
      if (typeof packet.batchId === 'string' && fileIdPattern.test(packet.batchId) &&
          Number.isSafeInteger(packet.batchSize) && packet.batchSize > 1) {
        offer.batchId = packet.batchId;
        offer.batchSize = packet.batchSize;
      }
      const file = fileCard(current, offer);
      if (get('auto-images').checked && current.fileTools.isImagePreview(file.mimeType, file.size)) {
        queueFile(current, file, 'auto');
        startFilePulls(current);
      }
      return;
    }
    const file = current.files.get(packet.fileId);
    if (!file) return;
    if (file.directPeer && file.directPeer !== peer) return;
    if (packet.type === 'file-request') {
      serveFileRequest(current, peer, file.fileId);
    } else if (packet.type === 'file-available' && typeof packet.available === 'boolean') {
      if (packet.available) file.sources.add(peer);
      else file.sources.delete(peer);
      paintFile(current, file);
      startFilePulls(current);
    } else if (packet.type === 'file-unavailable') {
      const pull = current.filePulls.get(peer);
      if (pull?.file === file && pull.timer) failFilePull(current, peer, 'This device cannot send the file right now.');
    }
  }

  get('attach').addEventListener('click', () => {
    if (get('attach').getAttribute('aria-disabled') === 'true') {
      const msg = 'File sharing is unavailable in chat-only relay mode because public Nostr relays only forward small encrypted chat packets. Put devices on different networks or enable router NAT loopback to restore direct P2P.';
      if (pushToast) pushToast(msg, { id: 'relay-feature-files', tone: 'info' });
      else report?.(msg);
      return;
    }
    get('file').click();
  }, { signal });
  get('file').addEventListener('change', async event => {
    const files = Array.from(event.target.files);
    event.target.value = '';
    const current = getActive();
    const target = current && selectedPeer(current);
    if (!files.length || !current?.transport || !current.peers.size ||
        (current.direct && !target) || (target && !current.peers.has(target))) return;
    const conversation = current.conversation;
    const batch = files.length > 1 ? {
      batchId: crypto.randomUUID().replaceAll('-', ''),
      batchSize: files.length
    } : {};
    if (target && !current.direct) current.directChats.add(target);
    for (const file of files) {
      const fp = await current.fileTools?.fileFingerprint?.(file).catch(() => '');
      if (getActive() !== current || !current.transport || !current.peers.size ||
          (current.direct && !target) || (target && !current.peers.has(target))) return;
      const fileId = crypto.randomUUID().replaceAll('-', '');
      const offer = {
        type: 'file-offer',
        fileId,
        ...(fp && { fp }),
        ...batch,
        ...(target ? { to: target } : { channelId: conversation.slice(5) }),
        name: file.name.slice(0, 255),
        size: file.size,
        mimeType: file.type.slice(0, 127),
        senderId: current.transport.id
      };
      current.fileSources.set(fileId, { blob: file, own: true, ...(fp && { fp }), ...(target && { peerId: target }) });
      fileCard(current, { ...offer, conversation });
      broadcast(current, offer, target);
    }
  }, { signal });

  return {
    discardSource,
    paintFile,
    startFilePulls,
    releaseFilePull,
    pauseFilePull,
    failFilePull,
    acceptFilePull,
    removeUpload,
    finishFile,
    handleFilePacket,
    updateHostCounts,
    clearPausedTransfers,
    syncWakeLock
  };
}
