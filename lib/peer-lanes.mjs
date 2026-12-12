const setupTimeoutMs = 12000;
const disconnectedTimeoutMs = 5000;
const idleTimeoutMs = 30000;
const dialStaggerMs = 40;

export function createPeerLanePool({
  isOfferer,
  rtcConfig,
  signal,
  sendSignal,
  maxAuxLanes,
  protection,
  sealed,
  bufferThreshold,
  extractDtlsFingerprints,
  createSender,
  onLane,
  isTransferBusy
}) {
  const slots = new Map();
  let nextEpoch = 0;
  let desiredCount = 0;
  let lastNeedSent = 0;
  let idleTimer;
  let closed = false;

  signal.addEventListener('abort', () => closeAll(), { once: true });

  function resetIdleTimer() {
    clearTimeout(idleTimer);
    if (closed || !slots.size) return;
    idleTimer = setTimeout(() => {
      if (closed) return;
      if (isTransferBusy()) {
        resetIdleTimer();
        return;
      }
      closeAll();
    }, idleTimeoutMs);
  }

  function closeSlot(slot) {
    const entry = slots.get(slot);
    if (!entry) return;
    slots.delete(slot);
    clearTimeout(entry.setupTimer);
    clearTimeout(entry.disconnectTimer);
    entry.lifetime.abort();
    for (const handle of entry.handles) handle.close();
    entry.handles.length = 0;
    try { entry.sendChannel?.close(); } catch {}
    try { entry.receiveChannel?.close(); } catch {}
    try { entry.pc?.close(); } catch {}
  }

  function closeAll() {
    clearTimeout(idleTimer);
    idleTimer = undefined;
    desiredCount = 0;
    lastNeedSent = 0;
    for (const slot of [...slots.keys()]) closeSlot(slot);
  }

  function bindChannel(entry, direction, channel, channelId) {
    channel.binaryType = 'arraybuffer';
    channel.bufferedAmountLowThreshold = bufferThreshold;
    const tag = `aux-${entry.slot}-e${entry.epoch}-${channelId}`;
    const frame = sealed && protection.sealedFileChannel(sealed, tag);
    const { signal: laneSignal } = entry.lifetime;

    const attachIfVerified = () => {
      if (closed || laneSignal.aborted || entry.attached.has(direction)) return;
      const remoteDtls = extractDtlsFingerprints(entry.pc.remoteDescription?.sdp);
      if (!entry.expectedRemoteDtls.length ||
          remoteDtls.join(',') !== entry.expectedRemoteDtls.join(',')) {
        closeSlot(entry.slot);
        return;
      }
      entry.attached.add(direction);
      if (entry.attached.size === 2) clearTimeout(entry.setupTimer);

      const messageSize = entry.pc.sctp?.maxMessageSize;
      const effectiveMax = frame && messageSize > protection.sealedFileOverhead
        ? messageSize - protection.sealedFileOverhead
        : messageSize;

      const send = createSender(channel, frame, laneSignal);
      const handle = onLane({
        slot: entry.slot,
        direction,
        maxMessageSize: effectiveMax,
        send,
        drop: () => closeSlot(entry.slot)
      });
      entry.handles.push(handle);

      if (direction === 'receive') {
        if (frame) {
          protection.readOrdered(
            channel,
            plaintext => handle.receive(plaintext),
            () => closeSlot(entry.slot),
            laneSignal,
            data => frame.open(data)
          );
        } else {
          channel.addEventListener('message', event => handle.receive(event.data), { signal: laneSignal });
        }
      }
    };

    if (channel.readyState === 'open') attachIfVerified();
    else channel.addEventListener('open', attachIfVerified, { once: true, signal: laneSignal });
    channel.addEventListener('close', () => closeSlot(entry.slot), { once: true, signal: laneSignal });
    channel.addEventListener('error', () => closeSlot(entry.slot), { once: true, signal: laneSignal });
  }

  function createSlotEntry(slot, epoch) {
    closeSlot(slot);
    const pc = new RTCPeerConnection(rtcConfig);
    const lifetime = new AbortController();
    const sendId = isOfferer ? 0 : 1;
    const receiveId = isOfferer ? 1 : 0;
    const sendChannel = pc.createDataChannel('relay-chat-file-lane', { negotiated: true, id: sendId });
    const receiveChannel = pc.createDataChannel('relay-chat-file-lane', { negotiated: true, id: receiveId });

    const entry = {
      slot,
      epoch,
      pc,
      lifetime,
      sendChannel,
      receiveChannel,
      handles: [],
      attached: new Set(),
      pendingCandidates: [],
      expectedRemoteDtls: [],
      disconnectTimer: undefined,
      setupTimer: setTimeout(() => {
        if (entry.attached.size < 2) closeSlot(slot);
      }, setupTimeoutMs)
    };
    slots.set(slot, entry);

    pc.addEventListener('icecandidate', event => {
      if (closed || lifetime.signal.aborted || !event.candidate) return;
      void sendSignal({
        kind: 'file-lane',
        op: 'cand',
        slot,
        epoch,
        cand: event.candidate.toJSON()
      });
    }, { signal: lifetime.signal });

    const onStateChange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed' ||
          pc.iceConnectionState === 'failed' || pc.iceConnectionState === 'closed') {
        closeSlot(slot);
        return;
      }
      if (pc.iceConnectionState === 'disconnected' || pc.connectionState === 'disconnected') {
        entry.disconnectTimer ??= setTimeout(() => {
          if (pc.iceConnectionState === 'disconnected' || pc.connectionState === 'disconnected') {
            closeSlot(slot);
          }
        }, disconnectedTimeoutMs);
        return;
      }
      if (entry.disconnectTimer) {
        clearTimeout(entry.disconnectTimer);
        entry.disconnectTimer = undefined;
      }
    };
    pc.addEventListener('connectionstatechange', onStateChange, { signal: lifetime.signal });
    pc.addEventListener('iceconnectionstatechange', onStateChange, { signal: lifetime.signal });

    bindChannel(entry, 'send', sendChannel, sendId);
    bindChannel(entry, 'receive', receiveChannel, receiveId);
    resetIdleTimer();
    return entry;
  }

  async function dialSlot(slot) {
    if (closed || !isOfferer || slots.has(slot)) return;
    const epoch = ++nextEpoch;
    const entry = createSlotEntry(slot, epoch);
    try {
      const offer = await entry.pc.createOffer();
      if (closed || entry.lifetime.signal.aborted) return;
      await entry.pc.setLocalDescription(offer);
      if (closed || entry.lifetime.signal.aborted) return;
      void sendSignal({
        kind: 'file-lane',
        op: 'offer',
        slot,
        epoch,
        sdp: { type: offer.type, sdp: offer.sdp }
      });
    } catch {
      closeSlot(slot);
    }
  }

  function ensureAuxCount(targetAux) {
    if (closed || signal.aborted) return;
    const cap = Math.max(0, maxAuxLanes());
    const clamped = Math.max(0, Math.min(cap, targetAux));
    desiredCount = Math.max(desiredCount, clamped);
    resetIdleTimer();
    if (!desiredCount) return;

    if (!isOfferer) {
      if (desiredCount > lastNeedSent) {
        lastNeedSent = desiredCount;
        void sendSignal({ kind: 'file-lane', op: 'need', count: desiredCount });
      }
      return;
    }

    let delayIndex = 0;
    for (let slot = 1; slot <= desiredCount; slot += 1) {
      if (slots.has(slot)) continue;
      const delay = delayIndex * dialStaggerMs;
      delayIndex += 1;
      if (delay === 0) {
        void dialSlot(slot);
      } else {
        setTimeout(() => {
          if (!closed && !signal.aborted && slot <= desiredCount) void dialSlot(slot);
        }, delay);
      }
    }
  }

  async function flushCandidates(entry) {
    while (entry.pendingCandidates.length) {
      const cand = entry.pendingCandidates.shift();
      if (closed || entry.lifetime.signal.aborted) return;
      await entry.pc.addIceCandidate(cand).catch(() => {});
    }
  }

  async function handleSignal(packet) {
    if (closed || signal.aborted || !packet || packet.kind !== 'file-lane') return;
    resetIdleTimer();
    const maxSlots = Math.max(0, maxAuxLanes());

    if (packet.op === 'need') {
      if (!isOfferer || !Number.isSafeInteger(packet.count) || packet.count < 1) return;
      ensureAuxCount(packet.count);
      return;
    }

    const slot = packet.slot;
    const epoch = packet.epoch;
    if (!Number.isSafeInteger(slot) || slot < 1 || slot > maxSlots ||
        !Number.isSafeInteger(epoch) || epoch < 1) return;

    if (packet.op === 'offer') {
      if (isOfferer || !packet.sdp || packet.sdp.type !== 'offer' || typeof packet.sdp.sdp !== 'string') return;
      const existing = slots.get(slot);
      if (existing && epoch <= existing.epoch) return;
      const remoteDtls = extractDtlsFingerprints(packet.sdp.sdp);
      if (!remoteDtls.length) return;
      const entry = createSlotEntry(slot, epoch);
      entry.expectedRemoteDtls = remoteDtls;
      try {
        await entry.pc.setRemoteDescription(packet.sdp);
        if (closed || entry.lifetime.signal.aborted) return;
        await flushCandidates(entry);
        const answer = await entry.pc.createAnswer();
        if (closed || entry.lifetime.signal.aborted) return;
        await entry.pc.setLocalDescription(answer);
        if (closed || entry.lifetime.signal.aborted) return;
        void sendSignal({
          kind: 'file-lane',
          op: 'answer',
          slot,
          epoch,
          sdp: { type: answer.type, sdp: answer.sdp }
        });
      } catch {
        closeSlot(slot);
      }
      return;
    }

    if (packet.op === 'answer') {
      if (!isOfferer || !packet.sdp || packet.sdp.type !== 'answer' || typeof packet.sdp.sdp !== 'string') return;
      const entry = slots.get(slot);
      if (!entry || entry.epoch !== epoch || entry.pc.signalingState !== 'have-local-offer') return;
      const remoteDtls = extractDtlsFingerprints(packet.sdp.sdp);
      if (!remoteDtls.length) {
        closeSlot(slot);
        return;
      }
      entry.expectedRemoteDtls = remoteDtls;
      try {
        await entry.pc.setRemoteDescription(packet.sdp);
        if (closed || entry.lifetime.signal.aborted) return;
        await flushCandidates(entry);
      } catch {
        closeSlot(slot);
      }
      return;
    }

    if (packet.op === 'cand' && packet.cand && typeof packet.cand === 'object') {
      const entry = slots.get(slot);
      if (!entry || entry.epoch !== epoch) return;
      if (entry.pc.remoteDescription) {
        await entry.pc.addIceCandidate(packet.cand).catch(() => {});
      } else if (entry.pendingCandidates.length < 64) {
        entry.pendingCandidates.push(packet.cand);
      }
    }
  }

  return {
    ensureAuxCount,
    handleSignal,
    syncTransfer(direction, transfer) {
      for (const entry of slots.values()) {
        if (!entry.attached.has(direction)) continue;
        const channel = direction === 'send' ? entry.sendChannel : entry.receiveChannel;
        if (channel.readyState !== 'open') continue;
        const channelId = direction === 'send' ? (isOfferer ? 0 : 1) : (isOfferer ? 1 : 0);
        const tag = `aux-${entry.slot}-e${entry.epoch}-${channelId}`;
        const frame = sealed && protection.sealedFileChannel(sealed, tag);
        const messageSize = entry.pc.sctp?.maxMessageSize;
        const effectiveMax = frame && messageSize > protection.sealedFileOverhead
          ? messageSize - protection.sealedFileOverhead
          : messageSize;
        const send = createSender(channel, frame, entry.lifetime.signal);
        const handle = transfer.attachLane({ id: entry.slot, maxMessageSize: effectiveMax, send });
        entry.handles.push(handle);
      }
    },
    close() {
      if (closed) return;
      closed = true;
      closeAll();
    }
  };
}
