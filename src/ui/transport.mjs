import { filesUrl, messageLimit, messagePattern, roomPattern, roomUrl, sizeFormat, voiceChannels } from './constants.mjs';
import { formatSize } from './dom.mjs';
import { parseInvite, roomInvite } from './invites.mjs';
import { dm } from './protocol.mjs';
import { savedName } from './storage.mjs';

function formatEta(seconds) {
  if (!Number.isFinite(seconds) || seconds < 1) return '';
  const rounded = Math.ceil(seconds);
  if (rounded < 60) return `${rounded}s left`;
  const minutes = Math.floor(rounded / 60);
  const remSeconds = rounded % 60;
  if (minutes < 60) return `${minutes}m ${String(remSeconds).padStart(2, '0')}s left`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${minutes % 60}m left`;
}

function updateTransferStats(state, bytes, total, now) {
  state.startedAt ??= now;
  state.startBytes ??= bytes;
  state.sampleTime ??= now;
  state.sampleBytes ??= bytes;
  const elapsed = now - state.sampleTime;
  if (elapsed >= 450 && bytes > state.sampleBytes) {
    const instant = (bytes - state.sampleBytes) / elapsed * 1000;
    state.rate = state.rate ? state.rate * 0.55 + instant * 0.45 : instant;
    state.sampleTime = now;
    state.sampleBytes = bytes;
  } else if (state.rate === undefined && now - state.startedAt >= 300 && bytes > state.startBytes) {
    state.rate = (bytes - state.startBytes) / (now - state.startedAt) * 1000;
  }
  const percent = total > 0 ? Math.min(100, Math.floor(bytes / total * 1000) / 10) : 100;
  const eta = state.rate > 0 && bytes < total ? formatEta((total - bytes) / state.rate) : '';
  return { percent, rate: state.rate, eta };
}

function formatProgressDetail(state, bytes, total, stats, now) {
  const { percent, rate, eta } = updateTransferStats(state, bytes, total, now);
  const parts = [`${sizeFormat.format(percent)}%`, `${formatSize(bytes)} / ${formatSize(total)}`];
  if (rate !== undefined) parts.push(`${formatSize(rate)}/s`);
  if (eta) parts.push(eta);
  if (stats?.lanes > 1) parts.push(`${stats.lanes} connections`);
  return parts.join(' · ');
}

export function createRoomTransport({
  root,
  get,
  lobbyView,
  roomView,
  timeline,
  empty,
  composer,
  inviteField,
  passwordField,
  narrow,
  getActive,
  setActive,
  modal,
  toasts,
  storage,
  identityUi,
  trusted,
  voice,
  messages,
  filesUi,
  roomUi,
  pairing,
  verifyScanner,
  protocol
}) {
  function callbacks(current) {
    return {
      join(id, identity, meta) {
        if (current !== getActive()) return;
        if (current.direct) {
          if (current.directPeer && current.directPeer !== id) return;
          current.directPeer = id;
        }
        const mode = meta?.mode === 'relay' ? 'relay' : 'webrtc';
        current.peers.set(id, { name: current.names.get(id) || 'Guest', identity, mode });
        if (mode === 'relay') current.relayFallbackActive = true;
        else if (![...current.peers.values()].some(peer => peer.mode === 'relay')) current.relayFallbackActive = false;
        toasts.dismissToast('connection-relay-fallback-connecting');
        protocol.greet(current, id);
        roomUi.drawPeople(current);
      },
      leave(id) {
        const peer = current.peers.get(id);
        if (peer) voice.clearAudio(peer);
        current.peers.delete(id);
        if (current.direct && current.directPeer === id) {
          const lastName = current.names.get(id) || peer?.name;
          if (lastName) current.directName = lastName;
          current.directPeer = '';
          if (current.videoSession || current.startingVoice) voice.stopVoice(current, false);
        }
        if (current !== getActive()) return;
        if (modal.getActiveModal() === 'verify' && current.verifyPeer === id) modal.closeModal(false);
        filesUi.removeUpload(current, id);
        current.fileRequests.delete(id);
        filesUi.failFilePull(current, id, 'Peer disconnected.');
        for (const file of current.files.values()) filesUi.paintFile(current, file);
        filesUi.startFilePulls(current);
        roomUi.drawPeople(current);
      },
      peerMode(id, mode, identity) {
        const peer = current.peers.get(id);
        if (current !== getActive() || !peer) return;
        peer.mode = mode === 'relay' ? 'relay' : 'webrtc';
        if (identity) peer.identity = identity;
        if (peer.mode === 'relay') current.relayFallbackActive = true;
        else if (![...current.peers.values()].some(item => item.mode === 'relay')) current.relayFallbackActive = false;
        if (peer.mode === 'webrtc') {
          toasts.dismissToast('relay-feature-files');
          toasts.dismissToast('relay-feature-calls');
          toasts.dismissToast('connection-relay-fallback-connecting');
          toasts.pushToast(`Upgraded connection with ${peer.name} to direct P2P. Files and calls are now available.`,
            { id: `peer-upgrade-${id}`, tone: 'info' });
        }
        for (const file of current.files.values()) filesUi.paintFile(current, file);
        roomUi.drawPeople(current);
      },
      peerVerify(id, info) {
        const peer = current.peers.get(id);
        if (current !== getActive() || !peer || !info) return;
        const upgraded = Boolean(info.upgradedFromRelay);
        const changed = Boolean(!upgraded && (info.tampered || (peer.verifyDigest && peer.verifyDigest !== info.digest)));
        peer.verifyCode = info.code;
        peer.verifyDigest = info.digest;
        if (info.mode) peer.mode = info.mode;
        if (upgraded) {
          peer.verified = false;
          peer.tampered = false;
        } else if (changed) {
          peer.verified = false;
          peer.tampered = true;
          toasts.report(`Security warning: ${peer.name}’s connection keys changed. Re-verify their code.`);
        }
        roomUi.drawPeople(current);
        if (modal.getActiveModal() === 'verify' && current.verifyPeer === id) verifyScanner.drawVerifyModal(current, id);
      },
      message(id, packet) {
        const peer = current.peers.get(id);
        if (current !== getActive() || !peer || !packet) return;
        if (packet.kind === 'password-upgrade') {
          if (!current.password && !current.upgrading && !current.upgradeOffer && typeof packet.code === 'string' &&
              roomPattern.test(packet.code) && packet.code !== current.code) {
            current.upgradeOffer = { code: packet.code };
            get('upgrade-description').textContent = `${peer.name} invited you to move to a password-protected session.`;
            get('upgrade-notice').hidden = false;
          }
          return;
        }
        if (packet.kind === 'pairing-ready' && current.awaitingPc && current.awaitingPc.nonce === packet.nonce) {
          current.awaitingPc.connectedDevice = peer.identity.deviceId;
          if (current.awaitingPc.delivered && current.awaitingPc.deviceId === peer.identity.deviceId) {
            current.awaitingPc = undefined;
            toasts.showPairToast('connected');
          }
        }
        if (packet.type) filesUi.handleFilePacket(current, id, packet);
        if (packet.kind === 'profile') {
          const name = typeof packet.name === 'string' && packet.name.trim().slice(0, 24) || 'Guest';
          const previousName = peer.name;
          const topicCount = current.topics.size;
          peer.name = name;
          current.names.set(id, peer.name);
          if (current.direct && id === current.directPeer) current.directName = peer.name;
          if (!current.direct) protocol.learnTopics(current, packet.topics);
          const call = typeof packet.call === 'string' && messagePattern.test(packet.call) ? packet.call : null;
          const camera = current.direct && call && typeof packet.camera === 'string' && messagePattern.test(packet.camera)
            ? packet.camera : undefined;
          const voiceChannel = call ? (voiceChannels.includes(packet.voice) ? packet.voice : voiceChannels[0]) : null;
          const speaking = Boolean(packet.speaking);
          const endedVideoCall = current.direct && current.videoSession && current.call && peer.call && !call;
          const changed = peer.call !== call || peer.camera !== camera || peer.voice !== voiceChannel || peer.muted !== Boolean(packet.muted);
          if (call !== peer.call) voice.clearAudio(peer);
          peer.call = call;
          peer.camera = camera;
          if (camera && peer.pendingVideo?.call === call && peer.pendingVideo.camera === camera) {
            peer.video = peer.pendingVideo;
            peer.pendingVideo = undefined;
          }
          peer.voice = voiceChannel;
          peer.muted = Boolean(packet.muted);
          peer.speaking = speaking;
          if (endedVideoCall) {
            voice.stopVoice(current);
            return;
          }
          if (current.call && camera) current.videoSession = true;
          voice.syncVoice(current, id, peer);
          if (changed || previousName !== name || topicCount !== current.topics.size) roomUi.drawPeople(current);
          else voice.drawVoice(current);
          if (previousName !== name && modal.getActiveModal() === 'verify' && current.verifyPeer === id) {
            verifyScanner.drawVerifyModal(current, id);
          }
        }
        if (!current.direct && packet.kind === 'channel') {
          protocol.learnTopics(current, [packet.topic]);
          roomUi.drawPeople(current);
        }
        if ((packet.kind === 'text' || packet.kind === 'history') && typeof packet.id === 'string' && messagePattern.test(packet.id) &&
            typeof packet.text === 'string' && packet.text.trim() && packet.text.length <= messageLimit) {
          if (current.direct) {
            if (packet.kind === 'text' && id === current.directPeer && packet.to === current.transport?.id && typeof packet.to === 'string') {
              messages.addMessage(current, id, packet.id, packet.text, 'direct');
            }
          } else if (packet.kind === 'text' && packet.to === current.transport?.id && typeof packet.to === 'string') {
            current.directChats.add(id);
            messages.addMessage(current, id, packet.id, packet.text, dm(id));
          } else if (packet.to === undefined) {
            const topic = packet.topic ?? 'general';
            protocol.learnTopics(current, [topic]);
            if (current.topics.has(topic)) {
              const isHistory = packet.kind === 'history';
              let authorId = isHistory && typeof packet.author === 'string' && packet.author.trim() ? packet.author : id;
              if (isHistory && authorId === current.transport?.id) authorId = id;
              const authorName = isHistory && typeof packet.authorName === 'string' ? packet.authorName.trim().slice(0, 24) : peer.name;
              const ts = isHistory && Number.isFinite(packet.ts) ? packet.ts : Date.now();
              if (!isHistory) {
                messages.recordPublicHistory(current, { id: packet.id, text: packet.text, topic, authorId: id, authorName: peer.name, ts });
              }
              messages.addMessage(current, authorId, packet.id, packet.text, `room/${topic}`, {
                earlier: isHistory,
                authorName,
                sharerName: peer.name,
                timestamp: ts
              });
            }
          }
        }
        if (packet.kind === 'reaction' && (current.direct
            ? (id === current.directPeer && packet.to === current.transport?.id)
            : (packet.to === undefined || packet.to === current.transport?.id))) {
          messages.updateReaction(current, packet, id);
        }
      },
      audio(id, stream, call) {
        const peer = current.peers.get(id);
        if (current !== getActive() || !peer) return;
        peer.remoteStream = stream;
        peer.streamCall = call;
        voice.syncVoice(current, id, peer);
      },
      video(id, stream, call, camera) {
        const peer = current.peers.get(id);
        if (current !== getActive() || !current.direct || id !== current.directPeer || !peer ||
            typeof call !== 'string' || !messagePattern.test(call) ||
            typeof camera !== 'string' || !messagePattern.test(camera)) return;
        const video = { call, camera, stream };
        if (call === peer.call && camera === peer.camera) peer.video = video;
        else peer.pendingVideo = video;
        stream.getVideoTracks()[0].addEventListener('ended', () => {
          if (getActive() === current && current.peers.get(id) === peer) voice.drawDirectVideo(current);
        }, { once: true });
        voice.drawDirectVideo(current);
      },
      fileReady(id, direction, ready) {
        const peer = current.peers.get(id);
        if (current !== getActive() || !peer) return;
        if (direction === 'send') {
          if (!ready) {
            filesUi.removeUpload(current, id);
            current.fileRequests.delete(id);
          }
          return;
        }
        peer.fileReceive = ready;
        if (!ready) filesUi.failFilePull(current, id, 'File connection closed.');
        for (const file of current.files.values()) filesUi.paintFile(current, file);
        filesUi.startFilePulls(current);
      },
      fileOffer(id, size, fileId) {
        if (getActive() === current) void filesUi.acceptFilePull(current, id, size, fileId);
      },
      fileUpdate(id, direction, message) {
        const file = current.filePulls.get(id)?.file;
        if (direction === 'receive' && file) file.detail.textContent = message;
      },
      fileProgress(id, direction, bytes, total, stats = {}) {
        if (getActive() !== current || total <= 0) return;
        const now = performance.now();
        if (direction === 'send') {
          const upload = current.fileUploads.get(id);
          if (!upload) return;
          if (upload.lastUi && bytes < total && now - upload.lastUi < 120) return;
          upload.lastUi = now;
          upload.meter.value = bytes / total;
          upload.detail.textContent = formatProgressDetail(upload, bytes, total, stats, now);
          return;
        }
        const file = current.filePulls.get(id)?.file;
        if (!file) return;
        if (!file.meter.hidden && bytes < total && now - (file.lastProgress || 0) < 120) return;
        file.lastProgress = now;
        file.transferStats ??= {};
        file.meter.hidden = false;
        file.meter.value = bytes / total;
        file.detail.textContent = formatProgressDetail(file.transferStats, bytes, total, stats, now);
      },
      filePaused(id, direction, state) {
        if (direction === 'receive') filesUi.pauseFilePull(current, id, state);
      },
      fileDone: (...args) => filesUi.finishFile(current, ...args),
      error(code) {
        if (current !== getActive()) return;
        if (code === 'relay-fallback-connecting') {
          current.relayFallbackActive = true;
          roomUi.drawPeople(current);
          toasts.pushToast('Direct connection blocked — switching to chat-only relay mode (encrypted text chat only).',
            { id: 'connection-relay-fallback-connecting', tone: 'loading' });
          return;
        }
        if (code === 'relay-failed') toasts.dismissToast('connection-relay-fallback-connecting');
        if (current.trusted && ['decrypt-failed', 'password-auth-failed', 'identity-auth-failed', 'peer-connect-failed'].includes(code)) {
          toasts.pushToast(`Could not establish a secure chat with ${current.directName}. Go back to Trusted devices and try again.`,
            { id: 'trusted-connection', tone: 'warning' });
          return;
        }
        const errMessages = {
          'room-full': current.direct ? 'This 1-to-1 chat already has 2 people.' : 'This room is full (8 people).',
          'decrypt-failed': 'A peer could not connect. Check that you entered the same password.',
          'password-auth-failed': 'Could not verify a peer’s room password. Make sure both people entered the same password.',
          'identity-auth-failed': 'Could not authenticate a device. Ask them to reconnect.',
          'relay-failed': 'Public signaling relays are unavailable. Try again in a moment.',
          'peer-connect-failed': 'The devices found each other, but could not connect directly. Local-network restrictions or a firewall may be blocking the connection.'
        };
        if (errMessages[code]) toasts.pushToast(errMessages[code], { id: `connection-${code}`, tone: 'warning' });
      }
    };
  }

  function leave(resumePairing = true) {
    const current = getActive();
    if (!current) return;
    setActive(null);
    trusted.abortKnock();
    get('upload-rates').replaceChildren();
    toasts.hidePairToast();
    modal.closeModal(false);
    voice.stopVoice(current, false);
    for (const { timer } of current.filePulls.values()) clearTimeout(timer);
    current.filePulls.clear();
    void current.transport?.close();
    current.closePreviousTransport?.();
    get('upgrade-notice').hidden = true;
    get('upgrade-join').disabled = false;
    get('relay-notice').hidden = true;
    get('relay-details').open = false;
    get('voice-relay-note').hidden = true;
    get('mobile-voice-relay-note').hidden = true;
    for (const batch of current.fileBatches.values()) {
      if (batch.archive) URL.revokeObjectURL(batch.archive.url);
    }
    for (const source of current.fileSources.values()) filesUi.discardSource(source);
    current.fileSources.clear();
    filesUi.clearPausedTransfers(current);
    void filesUi.syncWakeLock(current);
    timeline.replaceChildren(empty);
    messages.showReactions();
    empty.hidden = false;
    composer.value = '';
    get('text-view').hidden = false;
    get('voice-view').hidden = true;
    roomView.hidden = true;
    lobbyView.hidden = false;
    root.dataset.roomMode = 'room';
    roomView.dataset.roomMode = 'room';
    get('direct-peer').hidden = true;
    get('direct-controls').hidden = true;
    get('open-invite').textContent = 'Invite people';
    get('leave').textContent = 'Leave room';
    get('confirm-leave').textContent = 'Leave room';
    get('channel-form').reset();
    roomUi.setChannelForm(false);
    inviteField.value = '';
    passwordField.value = '';
    pairing.showLobby(false);
    roomUi.setMobileView('chats');
    pairing.drawRecentRooms();
    toasts.report('');
    toasts.clearToasts();
    verifyScanner.onResetVerifyModal();
    get('invite').textContent = 'Copy invite';
    if (resumePairing) {
      void pairing.startPairing();
      trusted.watchTrustedDevices();
    }
  }

  async function prepareTransport(current, code, password) {
    const { connectChat } = await import(roomUrl);
    let pending = [];
    let transport;
    let confirmPeer;
    const peerJoined = new Promise(resolve => { confirmPeer = resolve; });
    const guardedCallbacks = Object.fromEntries(Object.entries(callbacks(current)).map(([event, handler]) => [
      event,
      (...args) => {
        if (event === 'join') confirmPeer(true);
        if (getActive() === current && pending) pending.push(() => handler(...args));
        else if (getActive() === current && current.transport === transport) handler(...args);
        else if (event === 'fileDone' && args[3]?.writer) filesUi.discardSource(args[3]);
        else if (event === 'filePaused' && args[2]?.writer) filesUi.discardSource(args[2]);
      }
    ]));
    transport = await connectChat({
      code, password, direct: current.direct,
      preferRelayFallback: Boolean(current.preferRelayFallback),
      identity: () => current.identity,
      expectedDevice: current.expectedDevice, callbacks: guardedCallbacks
    });
    return {
      transport,
      async waitForPeer() {
        let timer;
        try {
          return await Promise.race([peerJoined, new Promise(resolve => {
            timer = setTimeout(() => resolve(false), 15000);
          })]);
        } finally {
          clearTimeout(timer);
        }
      },
      activate() {
        current.transport = transport;
        if (current.preferRelayRequested) transport.preferRelayFallback?.();
        const events = pending;
        pending = null;
        for (const event of events) event();
        filesUi.startFilePulls(current);
        roomUi.drawPeople(current);
      }
    };
  }

  async function connectRoom(current) {
    const assets = Promise.all([current.identity, import(filesUrl)]);
    void assets.catch(() => {});
    let connection;
    try {
      connection = await prepareTransport(current, current.code, current.password);
      const [identity, fileTools] = await assets;
      current.fileTools = fileTools;
      if (getActive() !== current) { await connection.transport.close(); return; }
      current.deviceId = identity.deviceId;
      storage.rememberRecentRoom(current);
      roomUi.drawSelfIdentity(current);
      connection.activate();
      toasts.clearConnectTimer();
      toasts.dismissToast('status');
      return current;
    } catch (error) {
      if (connection?.transport !== current.transport) void connection?.transport.close();
      if (getActive() !== current) return;
      const message = error?.name === 'PasskeyLockedError' ? error.message : current.direct
        ? 'Could not start the chat. Open the tool over HTTPS and try again.'
        : 'Could not start the room. Open the tool over HTTPS and try again.';
      leave();
      toasts.report(message);
      inviteField.focus();
    }
  }

  async function openRoom(create, pairingReceipt, direct = false, trustedRoom, pairedIdentity, options = {}) {
    if (getActive()) return;
    if (typeof crypto.randomUUID !== 'function') { toasts.report('Open Relay Chat over HTTPS or localhost.'); return; }
    const password = trustedRoom?.password || passwordField.value;
    const parsed = trustedRoom ? { code: trustedRoom.code, protectedRoom: true, direct: true } : create
      ? { code: crypto.randomUUID().replaceAll('-', ''), protectedRoom: Boolean(password), direct: Boolean(direct) }
      : parseInvite(inviteField.value);
    if (!parsed) {
      const inviteState = pairing.syncInviteState({ showError: true });
      if (inviteState.kind === 'empty') pairing.setInviteError('Paste an invite link, room code, or pairing code to join.');
      inviteField.focus();
      return;
    }
    if (parsed.protectedRoom && !password) {
      pairing.showLobby(true, true, Boolean(parsed.direct));
      toasts.report('Enter the password to join.');
      passwordField.focus();
      return;
    }
    const mode = parsed.direct ? 'direct' : 'room';
    if (!trustedRoom) trusted.abortKnock();
    const session = pairedIdentity || identityUi.identityChoice();
    const current = {
      code: parsed.code,
      direct: Boolean(parsed.direct),
      sidebarOpen: true,
      directPeer: '',
      directName: trustedRoom?.label || '',
      name: session.persistent ? savedName(session.deviceId) : `Guest-${crypto.randomUUID().slice(0, 4)}`,
      customName: false,
      invite: roomInvite(parsed.code, parsed.direct, password),
      password,
      pairingReceipt,
      trusted: Boolean(trustedRoom),
      preferRelayFallback: Boolean(options?.preferRelayFallback || trustedRoom?.relayFallback || pairingReceipt?.relayFallback),
      preferRelayRequested: false,
      relayFallbackActive: false,
      preferRelay() {
        this.preferRelayFallback = true;
        this.preferRelayRequested = true;
        this.transport?.preferRelayFallback?.();
      },
      expectedDevice: trustedRoom?.expectedDevice || (parsed.direct ? pairingReceipt?.deviceId : undefined),
      ...session,
      peers: new Map(),
      names: new Map(),
      directChats: new Set(),
      topics: new Set(['general', 'off-topic']),
      conversation: parsed.direct ? 'direct' : 'room/general',
      voiceView: '',
      voice: null,
      call: null,
      stream: null,
      muted: false,
      deafened: false,
      speaking: false,
      audioLevel: 0,
      startingVoice: false,
      drafts: new Map(),
      unread: new Map(),
      messages: new Map(),
      seenMessageIds: new Set(),
      seenHistoryIds: new Set(),
      historyDividers: new Set(),
      files: new Map(),
      fileBatches: new Map(),
      fileSources: new Map(),
      filePulls: new Map(),
      fileUploads: new Map(),
      fileRequests: new Map(),
      pausedTransfers: { byId: new Map(), byFp: new Map() },
      publicHistory: []
    };
    void current.identity.catch(() => {});
    if (modal.getActiveModal() === 'identity') modal.closeModal(false);
    pairing.closePairing();
    trusted.stopTrustedListeners();
    setActive(current);
    roomUi.drawSelfIdentity(current);
    root.dataset.roomMode = mode;
    roomView.dataset.roomMode = mode;
    get('direct-peer').hidden = !current.direct;
    get('direct-controls').hidden = !current.direct;
    roomUi.placeSettings();
    get('settings-leave').textContent = current.direct ? 'Leave chat' : 'Leave room';
    roomUi.showRoomSecurity(password);
    get('name').value = current.name;
    get('history').checked = false;
    get('invite-text').value = current.invite;
    get('text-view').hidden = false;
    get('voice-view').hidden = true;
    roomView.hidden = false;
    lobbyView.hidden = true;
    passwordField.value = '';
    get('call').disabled = true;
    roomUi.drawPeople(current);
    if (modal.getActiveModal() === 'none') {
      get(current.direct ? 'direct-settings' : narrow.matches ? 'mobile-invite' : 'open-invite').focus({ preventScroll: true });
    }
    toasts.scheduleConnectToast(current);
    current.ready = connectRoom(current);
    return current.ready;
  }

  async function upgradePassword(current, { code, password }, propose) {
    if (!current.transport || current.password || current.upgrading) return;
    current.upgrading = true;
    get('upgrade-join').disabled = true;
    toasts.pushToast('Opening a password-protected session…', { id: 'password-upgrade', tone: 'loading' });
    let connection;
    try {
      connection = await prepareTransport(current, code, password);
      if (!propose && getActive() === current && !await connection.waitForPeer()) {
        throw new Error('No peer confirmed the password.');
      }
    } catch {
      void connection?.transport.close();
      if (getActive() === current) {
        current.upgrading = false;
        get('upgrade-join').disabled = false;
        toasts.pushToast(propose ? 'Could not open the protected session. Try again.'
          : 'Could not join the protected session. Check the password and try again.',
        { id: 'password-upgrade', tone: 'error' });
      }
      return;
    }
    if (getActive() !== current) { await connection.transport.close(); return; }
    const previous = current.transport;
    const invitations = propose ? await Promise.allSettled([...current.peers.keys()].map(async id =>
      previous.send({ kind: 'password-upgrade', code }, id)
    )) : [];
    if (getActive() !== current) { await connection.transport.close(); return; }

    voice.stopVoice(current, false);
    for (const id of current.filePulls.keys()) filesUi.releaseFilePull(current, id);
    for (const file of current.files.values()) {
      if (file.intent) {
        file.intent = undefined;
        file.error = 'Transfer ended when the session changed.';
      }
    }
    get('upload-rates').replaceChildren();
    current.fileRequests.clear();
    current.fileUploads.clear();
    filesUi.updateHostCounts(current);
    void filesUi.syncWakeLock(current);
    current.peers.clear();
    current.directPeer = '';
    current.voiceView = '';
    current.pairingReceipt = undefined;
    const previousCode = current.code;
    current.code = code;
    current.password = password;
    current.invite = roomInvite(code, current.direct, password);
    storage.rememberRecentRoom(current, previousCode);
    current.upgradeOffer = undefined;
    current.upgrading = false;
    get('invite-text').value = current.invite;
    get('upgrade-notice').hidden = true;
    get('upgrade-join').disabled = false;
    modal.closeModal(false);
    roomUi.showRoomSecurity(password);
    connection.activate();
    roomUi.selectConversation(current, current.conversation);
    for (const file of current.files.values()) filesUi.paintFile(current, file);

    // Give invitation packets already queued on the old connection time to arrive.
    const timer = setTimeout(() => current.closePreviousTransport(), propose ? 5000 : 0);
    current.closePreviousTransport = () => {
      clearTimeout(timer);
      current.closePreviousTransport = undefined;
      void previous.close();
    };
    if (invitations.some(result => result.status === 'rejected')) {
      toasts.pushToast('Password added. Some participants may need a new invite.', { id: 'password-upgrade', tone: 'warning' });
    } else {
      toasts.pushToast('Password added. Use the new invite to bring others in.', { id: 'password-upgrade', tone: 'success' });
    }
  }

  return {
    leave,
    openRoom,
    upgradePassword
  };
}
