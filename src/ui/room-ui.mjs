import { topicPattern, voiceChannels } from './constants.mjs';
import { button, node, setRelayBlocked, shieldIcon } from './dom.mjs';
import { dm, selectedPeer } from './protocol.mjs';
import { deviceBadge, saveNickname } from './storage.mjs';

export function securityLevel(password) {
  if (!password) return { mode: 'open', label: 'Anyone with the link can join' };
  const shortOrRepetitive = [...password].length < 15 || /^(.{1,8})\1+$/su.test(password);
  return shortOrRepetitive
    ? { mode: 'weak', label: 'Weak password' }
    : { mode: 'strong', label: 'Secure password' };
}

export function createRoomUi({
  root,
  get,
  roomView,
  timeline,
  empty,
  composer,
  inviteField,
  narrow,
  signal,
  getActive,
  modal,
  broadcast,
  profile,
  peerVerifyStatus,
  showReactions,
  recordPublicHistory,
  addMessage,
  updateCallBar,
  drawVoice,
  joinVoice,
  updateIdentityOptions,
  openVerify,
  leave,
  report
}) {
  function drawSelfIdentity(current) {
    get('self-name').textContent = current.name;
    get('self-avatar').textContent = (Array.from(current.name)[0] || '?').toUpperCase();
    get('self-status').textContent = current.call
      ? `You · ${current.voice || 'In audio'}${current.muted ? ' · Muted' : ''}`
      : 'You';
    const edit = get('self-edit');
    edit.setAttribute('aria-label', `Rename ${current.name}`);
    edit.title = current.persistent && current.deviceId
      ? `Rename yourself · Device ID ${current.deviceId}`
      : 'Rename yourself';
  }

  function drawSidebar(current) {
    const expanded = !current.direct && current.sidebarOpen;
    roomView.dataset.sidebar = expanded ? 'expanded' : 'collapsed';
    const toggle = get('sidebar-toggle');
    toggle.hidden = current.direct;
    toggle.setAttribute('aria-expanded', String(expanded));
    toggle.title = expanded ? 'Hide sidebar' : 'Show sidebar';
    toggle.setAttribute('aria-label', toggle.title);
  }

  function conversationLabel(current) {
    if (current.direct) {
      const peer = current.directPeer ? current.peers.get(current.directPeer) : undefined;
      return peer?.name || current.directName || 'Waiting for peer';
    }
    const peer = selectedPeer(current);
    return peer ? current.peers.get(peer)?.name ?? current.names.get(peer) ?? 'Guest'
      : `# ${current.conversation.slice(5)}`;
  }

  function setMobileView(view) {
    roomView.dataset.mobileView = view;
    const tab = view === 'call' ? 'voice' : view;
    for (const tabBtn of root.querySelectorAll('[data-chat-tab]')) {
      if (tabBtn.dataset.chatTab === tab) tabBtn.setAttribute('aria-current', 'true');
      else tabBtn.removeAttribute('aria-current');
    }
    const active = getActive();
    const peopleCount = active ? active.peers.size + 1 : 1;
    get('section-title').textContent = { voice: 'Voice', people: `People · ${peopleCount}`, settings: 'Settings' }[view] || '';
    get('drawer-scroll').scrollTop = 0;
  }

  function showVoice(current, channel) {
    current.voiceView = channel;
    setMobileView('call');
    get('text-view').hidden = true;
    get('voice-view').hidden = false;
    drawPeople(current);
  }

  function linkTo(current, key, label) {
    const item = button(label);
    const unread = current.unread.get(key);
    item.classList.add('relay-chat-nav');
    item.setAttribute('aria-pressed', String(key.startsWith('voice/')
      ? current.voiceView === key.slice(6) : !current.voiceView && current.conversation === key));
    item.title = label;
    if (unread) {
      const badge = node('span', 'relay-chat-unread', String(unread));
      badge.setAttribute('aria-label', `${unread} unread`);
      item.append(badge);
    }
    item.addEventListener('click', () => {
      if (modal.getActiveModal() === 'channels') modal.closeModal(false);
      if (key.startsWith('voice/')) showVoice(current, key.slice(6));
      else selectConversation(current, key);
      if (narrow.matches) root.querySelector('[aria-current=true]').focus({ preventScroll: true });
    });
    return item;
  }

  function selectConversation(current, key) {
    showReactions();
    current.voiceView = '';
    setMobileView('chats');
    get('text-view').hidden = false;
    get('voice-view').hidden = true;
    if (current.conversation !== key) {
      current.drafts.set(current.conversation, composer.value);
      current.conversation = key;
      composer.value = current.drafts.get(key) || '';
    }
    current.unread.delete(key);
    let found = false;
    for (const row of timeline.querySelectorAll('[data-conversation]')) {
      row.hidden = row.dataset.conversation !== key;
      if (!row.hidden) found = true;
    }
    const direct = selectedPeer(current);
    empty.hidden = found;
    get('empty-label').textContent = direct ? 'No direct messages yet.' : 'No messages in this channel yet.';
    get('conversation').textContent = conversationLabel(current);
    drawPeople(current);
    timeline.scrollTop = timeline.scrollHeight;
  }

  function noteUnread(current, key) {
    if (current.voiceView || key !== current.conversation || (narrow.matches && roomView.dataset.mobileView !== 'chats')) {
      current.unread.set(key, (current.unread.get(key) || 0) + 1);
      drawPeople(current);
    }
  }

  const defaultSecurityTransport = 'WebRTC encrypts chat, files, and calls in transit and checks for tampering. Compare each person’s unique code in People to verify who is on the other end.';
  const defaultSecurityRoute = 'Messages stay in this tab. Public Nostr relays help peers connect. Chat, files, and audio go directly between devices, and peers can see each other’s IP addresses.';
  const defaultSecurityMobileNote = 'Peers can see each other’s IP addresses. Messages stay in this tab.';
  const relaySecurityTransport = 'Chat-only relay mode uses ephemeral P-256 ECDH + AES-GCM (and CPace room encryption if password-protected), signed with each device’s ECDSA key. Verify each person’s unique code in People as usual.';
  const relaySecurityRoute = 'Messages stay in this tab. Because direct P2P was blocked, encrypted chat messages are routed through public Nostr relays instead—files, voice, and video are disabled.';

  function drawDirectHeader(current) {
    if (!current.direct) return;
    const id = current.directPeer;
    const peer = id ? current.peers.get(id) : undefined;
    const label = peer?.name || current.directName || 'Waiting for peer';
    get('direct-avatar').textContent = peer || current.directName ? (Array.from(label)[0] || '?').toUpperCase() : '?';
    get('direct-name').textContent = label;
    const statusNode = get('direct-status');
    const verifyBtn = get('direct-verify');
    if (peer) {
      if (peer.call) {
        statusNode.textContent = 'In call';
        statusNode.dataset.state = 'call';
      } else if (peer.mode === 'relay') {
        statusNode.textContent = 'Chat-only · Relay';
        statusNode.dataset.state = 'relay';
      } else {
        statusNode.textContent = 'Online';
        statusNode.dataset.state = 'online';
      }
      const { state, label: verifyLabel } = peerVerifyStatus(peer);
      verifyBtn.hidden = false;
      get('direct-trust-label').textContent = state === 'trusted' ? 'Trusted' : verifyLabel;
      verifyBtn.dataset.verifyState = state;
      verifyBtn.setAttribute('aria-label', `${verifyLabel}. Open verification code for ${peer.name}`);
    } else {
      statusNode.textContent = current.relayFallbackActive ? 'Trying chat-only relay' : current.directName ? 'Offline · Waiting' : 'Share invite';
      statusNode.dataset.state = 'waiting';
      verifyBtn.hidden = true;
    }
    const callBtn = get('direct-call');
    callBtn.hidden = Boolean(current.call);
    const unavailable = !current.transport || !peer || current.startingVoice;
    const relayBlocked = Boolean(peer?.mode === 'relay');
    setRelayBlocked(callBtn, relayBlocked, unavailable, 'Calls require direct P2P (unavailable in chat-only relay mode)', 'Start call');
    const incoming = Boolean(peer?.call && !current.call);
    callBtn.dataset.incoming = String(incoming);
    callBtn.classList.toggle('relay-chat-primary', Boolean(peer && !relayBlocked && !current.call));
    get('direct-call-label').textContent = incoming ? 'Join call' : 'Call';
    const videoBtn = get('direct-video');
    const videoLabel = incoming ? 'Join with video' : 'Start video call';
    videoBtn.hidden = callBtn.hidden;
    setRelayBlocked(videoBtn, relayBlocked, unavailable, 'Video calls require direct P2P (unavailable in chat-only relay mode)', videoLabel);
    videoBtn.dataset.incoming = String(incoming && Boolean(peer?.camera));
    videoBtn.setAttribute('aria-label', videoLabel);
    get('open-invite').textContent = 'Invite';
    get('leave').textContent = 'Leave chat';
    get('confirm-leave').textContent = 'Leave chat';
  }

  function updateSend(current) {
    get('send').disabled = composer.disabled || !composer.value.trim() || Boolean(current?.sending);
  }

  function drawMobileSecurity(current) {
    const { mode, label } = securityLevel(current.password);
    const shield = get('shield');
    shield.setAttribute('aria-label', `Room security: ${label}`);
    shield.title = label;
    for (const option of get('security-panel').querySelectorAll('[data-security-option]')) {
      if (option.dataset.securityOption === mode) option.setAttribute('aria-current', 'true');
      else option.removeAttribute('aria-current');
    }
  }

  function showRoomSecurity(password) {
    const meter = get('security');
    const { mode, label } = securityLevel(password);
    meter.open = false;
    root.dataset.securityLevel = mode;
    get('security-label').textContent = label;
    get('security-summary').title = label;
    get('security-detail').textContent = mode === 'open'
      ? 'Anyone with the invite link can join. Add a password to encrypt chat, files, and supported calls with separate keys.'
      : mode === 'weak'
      ? 'This room uses a separate layer of encryption. Short or repetitive passwords are easier to guess.'
      : 'This room uses a separate layer of encryption for chat, files, and supported calls.';
  }

  function drawPeople(current) {
    drawSidebar(current);
    let unreadChannels = false;
    let unreadPeople = false;
    for (const key of current.unread.keys()) {
      unreadChannels ||= key.startsWith('room/');
      unreadPeople ||= key.startsWith('dm/');
      if (unreadChannels && unreadPeople) break;
    }
    for (const [tab, label, unread] of [['chats', 'Chats', unreadChannels], ['people', 'People', unreadPeople]]) {
      const tabBtn = root.querySelector(`[data-chat-tab="${tab}"]`);
      tabBtn.toggleAttribute('data-unread', unread);
      if (unread) tabBtn.setAttribute('aria-label', `${label}, unread messages`);
      else tabBtn.removeAttribute('aria-label');
    }

    const items = [];
    drawSelfIdentity(current);

    for (const [id, peer] of current.peers) {
      const row = node('li');
      const info = node('div', 'relay-chat-person-info');
      const sub = node('span', 'relay-chat-person-sub');
      const { state, label } = peerVerifyStatus(peer);
      const verifyTag = node('span', 'relay-chat-verify-state', label);
      verifyTag.dataset.verifyState = state;
      sub.append(verifyTag);
      if (peer.mode === 'relay') {
        sub.append(node('span', 'relay-chat-relay-badge', ' · Chat-only relay'));
      }
      if (peer.call) {
        sub.append(node('span', 'relay-chat-voice-inline', ` · ${peer.voice || 'Voice'}${peer.muted ? ' · Muted' : ''}`));
      }
      info.append(linkTo(current, dm(id), peer.name), sub);
      const recognized = state === 'trusted' || state === 'verified';
      const action = button('');
      action.innerHTML = shieldIcon;
      action.classList.add('relay-chat-verify-btn');
      action.dataset.verifyState = state;
      action.setAttribute('aria-haspopup', 'dialog');
      action.setAttribute('aria-label', recognized ? `View verification code for ${peer.name}` : `Verify ${peer.name}`);
      action.title = recognized ? 'View verification code' : 'Verify device';
      action.addEventListener('click', event => openVerify(current, id, event.currentTarget));
      row.append(node('span', 'relay-chat-avatar', (Array.from(peer.name)[0] || '?').toUpperCase()), info, action);
      items.push(row);
    }

    for (const [id, name] of current.names) {
      if (current.peers.has(id) || !current.directChats.has(id)) continue;
      const row = node('li', 'relay-chat-offline');
      const info = node('div', 'relay-chat-person-info');
      info.append(linkTo(current, dm(id), name), node('span', 'relay-chat-person-sub', 'Offline'));
      row.append(node('span', 'relay-chat-avatar', (Array.from(name)[0] || '?').toUpperCase()), info);
      items.push(row);
    }
    get('people').replaceChildren(...items);
    const badges = get('room-devices');
    badges.hidden = current.direct || !current.peers.size;
    badges.replaceChildren(...(current.direct ? [] : [...current.peers.values()].map(peer => {
      const badge = node('span', 'relay-chat-device-badge', deviceBadge(peer.identity.deviceId));
      badge.title = `${peer.name} · ${peer.identity.deviceId}`;
      return badge;
    })));
    const count = current.peers.size;
    const peopleCount = count + 1;
    const solo = count === 0;
    const directPeer = current.directPeer ? current.peers.get(current.directPeer) : undefined;
    if (roomView.dataset.mobileView === 'people') get('section-title').textContent = `People · ${peopleCount}`;
    if (current.direct) {
      const waitingFor = current.trusted ? current.directName : 'your peer';
      get('empty-label').textContent = solo ? `Waiting for ${waitingFor}`
        : `Connected with ${directPeer?.name || 'your peer'}`;
      get('empty-description').textContent = solo
        ? current.relayFallbackActive
          ? 'Direct P2P was blocked — trying chat-only relay mode over public Nostr relays.'
          : current.trusted ? 'Opening your private chat.' : 'Share the invite link or QR code to start a 1-to-1 chat.'
        : directPeer?.mode === 'relay'
          ? 'Chat-only relay connected — encrypted text works; files and calls require direct P2P.'
          : 'Send a message, share a file, or tap Call.';
      get('empty-invite').textContent = 'Share invite';
      get('empty-invite').hidden = !solo || current.trusted;
      get('empty-description').hidden = false;
    } else {
      get('empty-label').textContent = solo ? "It's just you for now"
        : selectedPeer(current) ? 'No direct messages yet.' : 'No messages in this channel yet.';
      get('empty-description').textContent = 'Invite someone to start chatting.';
      get('empty-invite').textContent = 'Invite';
      get('empty-invite').hidden = !solo;
      get('empty-description').hidden = !solo;
    }
    get('add-password').hidden = !solo || Boolean(current.password) || !current.transport;
    get('password-hint').hidden = get('add-password').hidden;
    get('security-password').hidden = get('mobile-password').hidden = Boolean(current.password) || !current.transport;
    drawMobileSecurity(current);
    const peersList = [...current.peers.values()];
    const anyRelay = peersList.some(peer => peer.mode === 'relay');
    const allRelay = peersList.length > 0 && peersList.every(peer => peer.mode === 'relay');
    const relayOnlySecurity = allRelay || (Boolean(current.relayFallbackActive) && peersList.length === 0);
    get('security-transport').textContent = relayOnlySecurity ? relaySecurityTransport : defaultSecurityTransport;
    get('security-route').textContent = relayOnlySecurity ? relaySecurityRoute : defaultSecurityRoute;
    get('security-mobile-note').textContent = relayOnlySecurity ? relaySecurityRoute : defaultSecurityMobileNote;
    const showRelayNotice = anyRelay || Boolean(current.relayFallbackActive);
    get('relay-notice').hidden = !showRelayNotice;
    if (!showRelayNotice) get('relay-details').open = false;
    else if (peersList.length === 0) {
      get('relay-summary').textContent = 'Direct connection was blocked — trying chat-only relay mode over public Nostr relays (encrypted text only).';
    } else if (allRelay) {
      get('relay-summary').textContent = 'Chat-only relay mode active. Encrypted text chat works over public Nostr relays; files, voice, and video require direct peer-to-peer.';
    } else {
      get('relay-summary').textContent = 'Mixed connections: relay-only peers can chat via text, but cannot send/receive files or join voice/video calls.';
    }
    get('voice-relay-note').hidden = !(allRelay && !current.direct);
    get('mobile-voice-relay-note').hidden = !(allRelay && !current.direct);
    const historyOn = get('history').checked;
    get('count').textContent = String(peopleCount);
    const baseConnection = allRelay ? `${peopleCount} online · Chat-only relay`
      : anyRelay ? `${peopleCount} online · Mixed relay/P2P`
      : current.relayFallbackActive && count === 0 ? `${peopleCount} online · Trying relay`
      : `${peopleCount} online`;
    get('connection').textContent = historyOn ? `${baseConnection} · History on` : baseConnection;
    const direct = selectedPeer(current);
    get('conversation').textContent = conversationLabel(current);
    get('channels').replaceChildren(...Array.from(current.topics, topic => linkTo(current, `room/${topic}`, `# ${topic}`)));
    composer.placeholder = current.direct
      ? (directPeer ? `Message ${directPeer.name}` : 'Waiting for peer…')
      : `Message ${conversationLabel(current)}`;
    composer.disabled = !current.transport || (current.direct ? !directPeer : (direct ? !current.peers.has(direct) : count === 0));
    updateSend(current);
    get('mobile-title').textContent = current.voiceView || conversationLabel(current);
    get('voices').replaceChildren(...voiceChannels.map(channel => {
      const group = node('div', 'relay-chat-voice-group');
      const participants = [...current.peers.values()].filter(peer => peer.call && peer.voice === channel);
      const joined = Boolean(current.call && current.voice === channel);
      const link = linkTo(current, `voice/${channel}`, channel);
      link.append(node('span', 'relay-chat-voice-label', `${participants.length + Number(joined)} in call`));
      group.append(link);
      for (const peer of participants) {
        group.append(node('span', 'relay-chat-voice-member', peer.muted ? `${peer.name} · muted` : peer.name));
      }
      if (joined) group.append(node('span', 'relay-chat-voice-member', current.muted ? `${current.name} · you · muted` : `${current.name} · you`));
      return group;
    }));
    get('mobile-voices').replaceChildren(...voiceChannels.map(channel => {
      const joined = Boolean(current.call && current.voice === channel);
      const voiceCount = [...current.peers.values()].filter(peer => peer.call && peer.voice === channel).length + Number(joined);
      const card = node('article', 'relay-chat-voice-directory-card');
      const name = node('h3', '', channel);
      const join = button(joined ? 'Open call' : 'Join');
      join.setAttribute('aria-label', joined ? `Open ${channel} call` : `Join ${channel}`);
      setRelayBlocked(join, !joined && allRelay, !current.transport || current.startingVoice,
        'Voice calls require direct P2P (unavailable in chat-only relay mode)');
      join.addEventListener('click', () => {
        if (join.getAttribute('aria-disabled') === 'true') {
          void joinVoice(current, channel);
          return;
        }
        showVoice(current, channel);
        get('voice-back').focus({ preventScroll: true });
        if (!joined) void joinVoice(current, channel);
      });
      card.append(name, node('p', '', `${voiceCount} in call`), join);
      return card;
    }));
    drawVoice(current);
    drawDirectHeader(current);
    const hasAttachTarget = current.direct ? Boolean(directPeer) : (direct ? current.peers.has(direct) : Boolean(count));
    const attachUnavailable = !current.transport || !hasAttachTarget;
    const attachRelayBlocked = Boolean(hasAttachTarget && (current.direct
      ? directPeer?.mode === 'relay'
      : direct
        ? current.peers.get(direct)?.mode === 'relay'
        : allRelay));
    setRelayBlocked(get('attach'), attachRelayBlocked, attachUnavailable,
      'File sharing requires direct P2P (unavailable in chat-only relay mode)', 'Attach files');
  }

  function setChannelForm(expanded) {
    const toggle = get('toggle-channel-form');
    get('channel-form').hidden = !expanded;
    get('channel-name').setCustomValidity('');
    toggle.setAttribute('aria-expanded', String(expanded));
    toggle.setAttribute('aria-label', expanded ? 'Cancel new channel' : 'New channel');
    toggle.textContent = expanded ? '−' : '+';
  }

  function placeChannelList() {
    setChannelForm(false);
    if (narrow.matches) get('channel-panel').append(get('channel-section'));
    else get('channel-home').after(get('channel-section'));
  }

  function placeSettings() {
    const section = get('settings-section');
    const mobileRoom = narrow.matches && !getActive()?.direct;
    const parent = get(mobileRoom ? 'drawer-scroll' : 'settings-panel');
    if (section.parentElement === parent) return;
    if (mobileRoom) parent.append(section);
    else parent.prepend(section);
  }

  function openChannels(trigger) {
    if (!getActive()) return;
    modal.openModal('channels', trigger, 'Channels');
    get('nav').setAttribute('aria-expanded', 'true');
  }

  function handleLeave(event) {
    modal.openModal('leave', event.currentTarget, getActive()?.direct ? 'Leave chat?' : 'Leave room?');
  }

  const syncViewport = () => {
    // Some mobile browsers resize only the visual viewport for the keyboard.
    if (window.visualViewport?.scale === 1) {
      root.style.setProperty('--chat-viewport-height', `${window.visualViewport.height}px`);
    }
  };

  root.dataset.roomMode = 'room';
  placeChannelList();
  syncViewport();

  root.addEventListener('click', event => {
    const security = get('security');
    if (security.open && !security.contains(event.target)) security.open = false;
  }, { signal });
  composer.addEventListener('input', () => updateSend(getActive()), { signal });
  get('nav').addEventListener('click', event => openChannels(event.currentTarget), { signal });
  get('sidebar-toggle').addEventListener('click', () => {
    const active = getActive();
    if (!active || active.direct) return;
    active.sidebarOpen = roomView.dataset.sidebar !== 'expanded';
    drawSidebar(active);
  }, { signal });
  get('self-edit').addEventListener('click', event => {
    const active = getActive();
    if (!active) return;
    if (narrow.matches && !active.direct) {
      setMobileView('settings');
      updateCallBar(active);
    } else {
      modal.openModal('settings', event.currentTarget, active.direct ? 'Chat settings' : 'Room settings');
    }
    get('name').focus();
  }, { signal });
  for (const tabBtn of root.querySelectorAll('[data-chat-tab]')) {
    tabBtn.addEventListener('click', () => {
      const active = getActive();
      if (!active) return;
      const view = tabBtn.dataset.chatTab;
      if (view === 'chats') {
        if (roomView.dataset.mobileView === 'chats') {
          openChannels(tabBtn);
        } else {
          selectConversation(active, active.conversation);
        }
      } else if (view === 'voice' && active.call && roomView.dataset.mobileView !== 'call') {
        showVoice(active, active.voice);
      } else {
        setMobileView(view);
        updateCallBar(active);
      }
    }, { signal });
  }
  get('voice-back').addEventListener('click', () => {
    setMobileView('voice');
    const active = getActive();
    if (active) updateCallBar(active);
    root.querySelector('[data-chat-tab=voice]').focus({ preventScroll: true });
  }, { signal });
  get('shield').addEventListener('click', event =>
    modal.openModal('security', event.currentTarget, getActive()?.direct ? 'Chat security' : 'Room security'), { signal });
  narrow.addEventListener('change', () => {
    const active = getActive();
    const showSettingsPage = modal.getActiveModal() === 'settings' && narrow.matches && active && !active.direct;
    if (modal.getActiveModal() === 'channels' || showSettingsPage) modal.closeModal(false);
    placeChannelList();
    if (!active) return;
    placeSettings();
    setMobileView(showSettingsPage ? 'settings' : active.voiceView ? 'call' : 'chats');
    if (showSettingsPage) root.querySelector('[data-chat-tab="settings"]').focus({ preventScroll: true });
    drawVoice(active);
  }, { signal });
  window.addEventListener('resize', syncViewport, { signal });
  window.visualViewport?.addEventListener('resize', syncViewport, { signal });
  get('voice-current').addEventListener('click', () => {
    const active = getActive();
    if (active?.voice && !active.direct) {
      showVoice(active, active.voice);
      if (narrow.matches) root.querySelector('[data-chat-tab=voice]').focus({ preventScroll: true });
    }
  }, { signal });
  get('history').addEventListener('change', () => {
    const active = getActive();
    if (active) drawPeople(active);
  }, { signal });
  get('identity').addEventListener('submit', event => {
    event.preventDefault();
    const active = getActive();
    if (!active) return;
    const name = get('name').value.trim().slice(0, 24);
    if (!name) return;
    active.name = name;
    active.customName = true;
    get('name').value = name;
    if (active.persistent) {
      saveNickname(name);
      updateIdentityOptions();
    }
    profile(active);
    drawPeople(active);
  }, { signal });
  get('toggle-channel-form').addEventListener('click', () => {
    const expanded = get('channel-form').hidden;
    setChannelForm(expanded);
    if (expanded) get('channel-name').focus();
  }, { signal });
  get('channel-name').addEventListener('input', event => event.currentTarget.setCustomValidity(''), { signal });
  get('channel-form').addEventListener('submit', event => {
    event.preventDefault();
    const current = getActive();
    if (!current) return;
    const field = get('channel-name');
    const topic = field.value.trim().toLowerCase().replace(/\s+/g, '-');
    if (!topicPattern.test(topic) || (!current.topics.has(topic) && current.topics.size >= 16)) {
      field.setCustomValidity(!topicPattern.test(topic)
        ? 'Use letters, numbers, and hyphens for the channel name.'
        : 'This room already has 16 channels.');
      field.reportValidity();
      return;
    }
    current.topics.add(topic);
    broadcast(current, { kind: 'channel', topic });
    field.value = '';
    setChannelForm(false);
    if (modal.getActiveModal() === 'channels') {
      modal.closeModal(false);
    }
    report('');
    selectConversation(current, `room/${topic}`);
    if (!composer.disabled) composer.focus();
    else if (narrow.matches) get('nav').focus({ preventScroll: true });
  }, { signal });

  get('confirm-leave').addEventListener('click', () => {
    modal.closeModal(false);
    leave();
    inviteField.focus();
  }, { signal });
  get('cancel-leave').addEventListener('click', () => modal.closeModal(), { signal });
  for (const control of ['leave', 'drawer-leave', 'direct-leave', 'settings-leave']) {
    get(control).addEventListener('click', handleLeave, { signal });
  }
  for (const control of ['room-settings', 'direct-settings']) {
    get(control).addEventListener('click', event => {
      const active = getActive();
      if (active) modal.openModal('settings', event.currentTarget, active.direct ? 'Chat settings' : 'Room settings');
    }, { signal });
  }
  get('direct-verify').addEventListener('click', event => {
    const active = getActive();
    if (active?.directPeer) openVerify(active, active.directPeer, event.currentTarget);
  }, { signal });

  get('compose').addEventListener('submit', async event => {
    event.preventDefault();
    const current = getActive();
    const transport = current?.transport;
    const draft = composer.value;
    const text = draft.trim();
    const target = current && selectedPeer(current);
    if (!transport || !current.peers.size || (current.direct && !target) || (target && !current.peers.has(target)) || !text || current.sending) return;
    current.sending = true;
    updateSend(current);
    const id = crypto.randomUUID();
    const conversation = current.conversation;
    const topic = conversation.slice(5);
    const route = target ? { to: target } : { topic };
    try {
      await transport.send({ kind: 'text', id, text, ...route }, target);
      if (getActive() !== current) return;
      if (target) {
        if (!current.direct) current.directChats.add(target);
      } else {
        recordPublicHistory(current, {
          id,
          text,
          topic,
          authorId: transport.id,
          authorName: current.name,
          ts: Date.now()
        });
      }
      addMessage(current, transport.id, id, text, conversation);
      if (current.conversation === conversation && composer.value === draft) composer.value = '';
      else if (current.drafts.get(conversation) === draft) current.drafts.delete(conversation);
    } catch {
      if (getActive() === current) report('Message could not be sent. Try again.');
    } finally {
      current.sending = false;
      if (current === getActive()) updateSend(current);
    }
  }, { signal });

  return {
    drawSelfIdentity,
    drawSidebar,
    selectConversation,
    setMobileView,
    noteUnread,
    drawDirectHeader,
    drawPeople,
    showRoomSecurity,
    setChannelForm,
    placeSettings
  };
}
