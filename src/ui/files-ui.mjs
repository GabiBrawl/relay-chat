import { fileIdPattern, riskyFileExtension, riskyFileType, topicPattern } from './constants.mjs';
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
  selectedPeer
}) {
  function discardSource(source) {
    if (source.url) URL.revokeObjectURL(source.url);
    void source.writer?.discard?.();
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
    batch.status.textContent = batch.error || (batch.download.disabled ? 'Waiting for all attachments to be available.' : '');
  }

  function paintFile(current, file) {
    file.ready = current.fileSources.has(file.fileId) || [...file.sources].some(id => current.peers.get(id)?.fileReceive);
    file.download.disabled = Boolean(file.intent) || !file.ready;
    if (!file.intent) file.detail.textContent = file.error || (file.ready ? '' : 'Waiting for a device with this file.');
    if (file.batch) paintFileBatch(current, file.batch);
  }

  function queueFile(current, file, intent) {
    if (file.intent || current.fileSources.has(file.fileId)) return;
    file.intent = intent;
    file.error = '';
    file.attempted = new Set();
    file.detail.textContent = 'Waiting for a file connection…';
    paintFile(current, file);
  }

  function releaseFilePull(current, source) {
    const pull = current.filePulls.get(source);
    if (!pull) return;
    current.filePulls.delete(source);
    clearTimeout(pull.timer);
    pull.file.source = undefined;
    pull.file.meter.hidden = true;
    pull.file.cancel.hidden = true;
    return pull.file;
  }

  function failFilePull(current, source, message) {
    const cancelled = current.filePulls.get(source)?.cancelled;
    const file = releaseFilePull(current, source);
    if (!file || getActive() !== current) return;
    file.attempted.add(source);
    file.error = message;
    if (cancelled || ![...file.sources].some(id => current.peers.get(id)?.fileReceive !== false &&
        current.peers.has(id) && !file.attempted.has(id))) {
      file.intent = undefined;
      paintFile(current, file);
    }
    startFilePulls(current);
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
    const file = pull.file;
    try {
      const writer = await current.fileTools.receiveDestination(size, {
        memoryOnly: !current.persistent,
        preview: file.intent !== 'batch' && current.fileTools.isImagePreview(file.mimeType, size)
      });
      if (getActive() !== current || current.filePulls.get(source) !== pull) {
        await writer?.abort();
        return;
      }
      await transfer.accept(writer);
      if (current.filePulls.get(source) === pull) file.cancel.hidden = !transfer.canCancel;
    } catch (error) {
      if (current.filePulls.get(source) !== pull) return;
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
    void transfer.offer(blob, { id: fileId, expireOffer: true });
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
      failFilePull(current, peer, blob ? 'File verification failed.' : message);
      return;
    }
    const file = releaseFilePull(current, peer);
    const save = file.intent === 'download';
    file.intent = undefined;
    file.error = '';
    const source = { blob, writer };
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
    const cancel = button('Cancel');
    cancel.hidden = true;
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
    body.append(header, detail, meter, cancel);
    const file = { ...offer, directPeer, batch, body, detail, meter, download, cancel, sources: new Set([senderId]) };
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
    cancel.addEventListener('click', () => {
      const pull = current.filePulls.get(file.source);
      const transfer = current.transport?.transfer(file.source, 'receive');
      if (getActive() !== current || !pull || !transfer?.canCancel) return;
      pull.cancelled = true;
      cancel.hidden = true;
      void transfer.cancel();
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

  get('attach').addEventListener('click', () => get('file').click(), { signal });
  get('file').addEventListener('change', event => {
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
      const fileId = crypto.randomUUID().replaceAll('-', '');
      const offer = {
        type: 'file-offer',
        fileId,
        ...batch,
        ...(target ? { to: target } : { channelId: conversation.slice(5) }),
        name: file.name.slice(0, 255),
        size: file.size,
        mimeType: file.type.slice(0, 127),
        senderId: current.transport.id
      };
      current.fileSources.set(fileId, { blob: file, own: true, ...(target && { peerId: target }) });
      fileCard(current, { ...offer, conversation });
      broadcast(current, offer, target);
    }
  }, { signal });

  return {
    discardSource,
    paintFile,
    startFilePulls,
    releaseFilePull,
    failFilePull,
    acceptFilePull,
    removeUpload,
    finishFile,
    handleFilePacket
  };
}
