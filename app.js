(function () {
  'use strict';

  const script = document.currentScript.src;
  const roomUrl = new URL('./room.mjs', script).href;
  const filesUrl = new URL('./files.mjs', script).href;
  const pairingUrl = new URL('./pairing.mjs', script).href;
  const inviteUrl = new URL('./', script);
  const productionUrl = new URL('https://chat.gabibrawl.dev/');
  const legacyOrigin = 'https://www.gabibrawl.dev';
  const roomPattern = /^[a-f0-9]{32}$/;
  const messagePattern = /^[a-f0-9-]{36}$/;
  const reactions = [['👍', 'Thumbs up'], ['❤️', 'Heart'], ['😂', 'Laugh']];
  const messageLimit = 2000;
  const historyLimit = 60;
  const topicPattern = /^[a-z0-9][a-z0-9-]{0,23}$/;
  const sizeFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
  const voiceChannels = ['Lounge', 'Gaming'];

  const scanIcon = `<svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true"><path d="M2 6V2h4M12 2h4v4M16 12v4h-4M6 16H2v-4" stroke="currentColor" stroke-width="1.8"/><rect x="6" y="6" width="2.2" height="2.2" fill="currentColor"/><rect x="9.8" y="6" width="2.2" height="2.2" fill="currentColor"/><rect x="6" y="9.8" width="2.2" height="2.2" fill="currentColor"/><rect x="9.8" y="9.8" width="2.2" height="2.2" fill="currentColor"/></svg>`;
  const navIcon = `<svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true"><path d="M2.5 4.5h13M2.5 9h13M2.5 13.5h13" stroke="currentColor" stroke-width="1.8"/></svg>`;
  const plusIcon = `<svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true"><path d="M9 3v12M3 9h12" stroke="currentColor" stroke-width="1.8"/></svg>`;
  const clipIcon = `<svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true"><path d="M12.8 5.2L6.9 11.1a1.75 1.75 0 0 0 2.48 2.48l6.2-6.2a3.2 3.2 0 1 0-4.53-4.53L4.5 9.4a4.65 4.65 0 0 0 6.58 6.58l5.1-5.1" stroke="currentColor" stroke-width="1.5" stroke-linecap="square"/></svg>`;
  const micIcon = `<svg width="17" height="17" viewBox="0 0 18 18" fill="none" aria-hidden="true"><rect x="6.25" y="2" width="5.5" height="9" rx="2.75" stroke="currentColor" stroke-width="1.6"/><path d="M3.5 8.5a5.5 5.5 0 0 0 11 0M9 14v2.5M6.5 16.5h5" stroke="currentColor" stroke-width="1.6"/></svg>`;
  const micMutedIcon = `<svg width="17" height="17" viewBox="0 0 18 18" fill="none" aria-hidden="true"><rect x="6.25" y="2" width="5.5" height="9" rx="2.75" stroke="currentColor" stroke-width="1.6"/><path d="M3.5 8.5a5.5 5.5 0 0 0 11 0M9 14v2.5M6.5 16.5h5M2.5 2.5l13 13" stroke="currentColor" stroke-width="1.6"/></svg>`;

  function render() {
    return `
      <section class="relay-chat">
        <form class="relay-chat-lobby" data-chat-lobby>
          <div class="relay-chat-intro">
            <h2 data-chat-lobby-title>Talk in a room</h2>
            <p class="relay-chat-intro-lead">Chat, pass files, or hop on a call. No account needed.</p>
            <button type="button" class="relay-chat-button relay-chat-lobby-scan" data-chat-lobby-scan>${scanIcon}<span>Scan a code</span></button>
            <p class="relay-chat-intro-sub">Join a room, or bring a PC into the room you’re in.</p>
          </div>
          <div class="relay-chat-fields">
            <div class="relay-chat-pairing" data-chat-pair-panel>
              <div class="relay-chat-pair-qr-wrap">
                <canvas data-chat-pair-qr role="img" aria-label="PC pairing QR code"></canvas>
              </div>
              <div class="relay-chat-pair-details">
                <label>Pairing code <span class="relay-chat-code-row"><input data-chat-pair-token readonly aria-label="Pairing code">
                  <button type="button" class="relay-chat-button" data-chat-pair-copy>Copy</button></span></label>
                <div class="relay-chat-pair-meta"><span role="status" data-chat-pair-status></span><span class="relay-chat-pair-expiry" data-chat-pair-expiry></span></div>
                <p>On a phone that’s already in a room, choose Scan and point it here to bring this PC in.</p>
              </div>
            </div>
            <button type="button" class="relay-chat-button relay-chat-primary relay-chat-create" data-chat-create>Create a room</button>
            <div class="relay-chat-join">
              <label>Have an invite? <input name="invite" maxlength="2048" placeholder="Paste a link or room code" spellcheck="false" autocomplete="off"></label>
              <button type="submit" class="relay-chat-button" value="join">Join</button>
            </div>
            <label class="relay-chat-password">Room password <input name="password" maxlength="128" type="password" placeholder="Optional" autocomplete="off"></label>
          </div>
        </form>

        <div class="relay-chat-room" data-chat-room data-navigation-open="false" hidden>
          <header class="relay-chat-header">
            <button type="button" class="relay-chat-button relay-chat-icon-button relay-chat-mobile-nav" data-chat-nav aria-label="Room navigation" aria-expanded="false">${navIcon}</button>
            <div class="relay-chat-room-heading">
              <h2 class="relay-chat-desktop-title">Room</h2>
              <h2 class="relay-chat-mobile-title" data-chat-mobile-title># general</h2>
              <p data-chat-connection role="status"></p>
            </div>
            <div class="relay-chat-actions">
              <button type="button" class="relay-chat-button relay-chat-desktop-only" data-chat-open-invite aria-expanded="false">Invite</button>
              <button type="button" class="relay-chat-button relay-chat-scan-btn" data-chat-scan aria-label="Scan a code" aria-expanded="false"><span class="relay-chat-scan-label">Scan</span><span class="relay-chat-scan-plus" aria-hidden="true">${plusIcon}</span></button>
              <button type="button" class="relay-chat-button relay-chat-desktop-only" data-chat-leave>Leave room</button>
            </div>
          </header>
          <div class="relay-chat-invite" data-chat-invite-fallback hidden>
            <canvas data-chat-invite-qr role="img" aria-label="Room invite QR code"></canvas>
            <div class="relay-chat-invite-copy">
              <label>Room invite <input data-chat-invite-text type="text" readonly></label>
              <div class="relay-chat-actions">
                <button type="button" class="relay-chat-button" data-chat-invite>Copy invite</button>
                <button type="button" class="relay-chat-button" data-chat-invite-close>Close</button>
              </div>
              <p>Share this link or scan the QR code from another device to join this room.</p>
            </div>
          </div>
          <div class="relay-chat-voice-strip" data-chat-voice-strip hidden>
            <button type="button" class="relay-chat-voice-jump" data-chat-voice-current>
              <span class="relay-chat-voice-meter" aria-hidden="true"><span class="relay-chat-voice-level" data-chat-voice-level></span></span>
              <span class="relay-chat-voice-current-label" data-chat-voice-current-label>Voice · Lounge</span>
            </button>
            <div class="relay-chat-voice-strip-actions">
              <button type="button" class="relay-chat-button relay-chat-icon-button" data-chat-strip-mute aria-label="Mute microphone" aria-pressed="false">${micIcon}</button>
              <button type="button" class="relay-chat-button relay-chat-danger" data-chat-strip-leave>Leave</button>
            </div>
          </div>
          <div class="relay-chat-layout">
            <div class="relay-chat-conversation" data-chat-text-view>
              <div class="relay-chat-conversation-header"><h3 data-chat-conversation></h3></div>
              <div class="relay-chat-timeline" data-chat-timeline role="log" aria-label="Room messages" tabindex="0">
                <p class="relay-chat-empty" data-chat-empty>Messages will appear here. Open Invite to bring someone in.</p>
              </div>
              <form class="relay-chat-compose" data-chat-compose>
                <div class="relay-chat-attach" data-chat-attach-panel hidden>
                  <label>Send a file to <select data-chat-recipient></select></label>
                  <button type="button" class="relay-chat-button" data-chat-pick>Choose file</button>
                  <input type="file" data-chat-file hidden>
                </div>
                <div class="relay-chat-compose-row">
                  <button type="button" class="relay-chat-button relay-chat-icon-button relay-chat-plus" data-chat-attach aria-label="Attach a file" aria-expanded="false" disabled>${clipIcon}</button>
                  <label class="sr-only" for="relay-chat-message">Message</label>
                  <input id="relay-chat-message" data-chat-message maxlength="${messageLimit}" placeholder="Write a message" autocomplete="off" disabled>
                  <button type="submit" class="relay-chat-button relay-chat-primary" data-chat-send disabled>Send</button>
                </div>
              </form>
            </div>
            <section class="relay-chat-voice-view" data-chat-voice-view hidden>
              <header class="relay-chat-voice-header">
                <div>
                  <h2 data-chat-voice-title></h2>
                  <span data-chat-voice-count></span>
                </div>
              </header>
              <div class="relay-chat-voice-cards" data-chat-voice-cards></div>
              <div class="relay-chat-voice-controls">
                <div class="relay-chat-actions">
                  <button type="button" class="relay-chat-button relay-chat-primary" data-chat-call>Join voice</button>
                  <button type="button" class="relay-chat-button" data-chat-mute aria-pressed="false" hidden>Mute</button>
                  <button type="button" class="relay-chat-button" data-chat-deafen aria-pressed="false" hidden>Deafen</button>
                  <button type="button" class="relay-chat-button" data-chat-play hidden>Enable audio</button>
                </div>
                <p>Your microphone is only used after you join. Audio goes directly between devices.</p>
              </div>
            </section>
            <div class="relay-chat-backdrop" data-chat-backdrop aria-hidden="true"></div>
            <aside class="relay-chat-people" data-chat-navigation aria-label="Room navigation">
              <div class="relay-chat-drawer-head">
                <span>Room</span>
                <button type="button" class="relay-chat-button relay-chat-icon-button" data-chat-nav-close aria-label="Close navigation">✕</button>
              </div>
              <section class="relay-chat-rail-section">
                <h3>Text</h3>
                <div class="relay-chat-links" data-chat-channels></div>
                <form class="relay-chat-channel-form" data-chat-channel-form>
                  <label class="sr-only" for="relay-chat-channel-name">Channel name</label>
                  <input id="relay-chat-channel-name" data-chat-channel-name maxlength="24" placeholder="New channel">
                  <button type="submit" class="relay-chat-button" aria-label="Add channel">+</button>
                </form>
              </section>
              <section class="relay-chat-rail-section">
                <h3>Voice</h3>
                <div class="relay-chat-links" data-chat-voices></div>
              </section>
              <section class="relay-chat-rail-section">
                <h3>People <span data-chat-count></span></h3>
                <ul data-chat-people></ul>
              </section>
              <section class="relay-chat-rail-section relay-chat-preferences" aria-label="Chat preferences">
                <label><input type="checkbox" data-chat-chime checked> Message chime</label>
                <label><input type="checkbox" data-chat-auto-images> Auto-receive image previews up to 12 MiB</label>
                <label><input type="checkbox" data-chat-history> Share recent channel messages with newcomers</label>
              </section>
              <form class="relay-chat-rail-section relay-chat-identity" data-chat-identity>
                <label for="relay-chat-name">Display name
                  <span class="relay-chat-identity-row">
                    <input id="relay-chat-name" data-chat-name maxlength="24" autocomplete="nickname">
                    <button type="submit" class="relay-chat-button">Rename</button>
                  </span>
                </label>
              </form>
              <section class="relay-chat-rail-section relay-chat-drawer-actions">
                <button type="button" class="relay-chat-button" data-chat-drawer-invite>Invite QR &amp; link</button>
                <button type="button" class="relay-chat-button relay-chat-danger" data-chat-drawer-leave>Leave room</button>
              </section>
            </aside>
          </div>
          <div data-chat-audio hidden></div>
        </div>

        <section class="relay-chat-scanner" data-chat-scan-panel hidden aria-label="Scan a code">
          <header class="relay-chat-scanner-header">
            <button type="button" class="relay-chat-button" data-chat-scan-close>Close</button>
            <span>Scan a code</span>
          </header>
          <div class="relay-chat-scan-preview">
            <video data-chat-scan-video playsinline muted hidden></video>
            <div class="relay-chat-viewfinder" aria-hidden="true">
              <span></span><span></span><span></span><span></span>
            </div>
            <p class="relay-chat-scan-guide">Point at an invite code to join a room, or at a PC’s pairing code to invite it.</p>
          </div>
          <form class="relay-chat-manual-code" data-chat-manual-form>
            <label>QR text or code <input data-chat-scan-token maxlength="2048" placeholder="Paste invite URL or relay-chat-pair:…" spellcheck="false" autocomplete="off"></label>
            <button type="submit" class="relay-chat-button" data-chat-send-pair>Continue</button>
          </form>
          <p class="relay-chat-scan-status" role="status" data-chat-scan-status></p>
          <section class="relay-chat-confirm" data-chat-confirm hidden aria-live="polite">
            <span class="relay-chat-confirm-badge">PC pairing code found</span>
            <h2 data-chat-confirm-title></h2>
            <p data-chat-confirm-detail></p>
            <div class="relay-chat-confirm-actions">
              <button type="button" class="relay-chat-button relay-chat-primary" data-chat-confirm-yes>Invite this PC</button>
              <button type="button" class="relay-chat-button" data-chat-confirm-no>Cancel</button>
            </div>
          </section>
        </section>

        <p class="relay-chat-status" data-chat-status role="status"></p>
        <p class="relay-chat-privacy"><strong>Messages stay in this tab.</strong> Public Nostr relays help peers connect. Chat, files, and audio go directly between devices, and peers can see each other’s IP addresses.</p>
      </section>`;
  }

  function node(tag, className = '', value = '') {
    const element = document.createElement(tag);
    if (className) element.className = className;
    element.textContent = value;
    return element;
  }

  function button(label) {
    const element = node('button', 'relay-chat-button', label);
    element.type = 'button';
    return element;
  }

  function parseInvite(value) {
    const raw = value.trim();
    if (roomPattern.test(raw)) return { code: raw, protectedRoom: false };
    try {
      const url = new URL(raw, window.location.href);
      const isChatPage = [inviteUrl, productionUrl].some(app =>
        url.origin === app.origin && (url.pathname === app.pathname || url.pathname === `${app.pathname}index.html`));
      const isLegacyPage = url.origin === legacyOrigin && (
        ['/tool-pages/relay-chat/', '/tool-pages/relay-chat/index.html'].includes(url.pathname) ||
        (['/', '/index.html'].includes(url.pathname) && url.searchParams.get('tools') === 'relay-chat')
      );
      if (!isChatPage && !isLegacyPage) return null;
      const params = new URLSearchParams(url.hash.slice(1));
      const code = params.get('room');
      if (roomPattern.test(code || '')) return { code, protectedRoom: params.get('protected') === '1' };
    } catch {}
    return null;
  }

  function formatCountdown(ms) {
    const total = Math.max(0, Math.ceil(ms / 1000));
    const minutes = Math.floor(total / 60);
    const seconds = total % 60;
    return `${minutes}:${String(seconds).padStart(2, '0')}`;
  }

  function formatClock(timestamp) {
    const date = timestamp ? new Date(timestamp) : new Date();
    return {
      label: date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false }),
      iso: date.toISOString()
    };
  }

  function mount(container) {
    const root = container.querySelector('.relay-chat');
    const get = name => root.querySelector(`[data-chat-${name}]`);
    const events = new AbortController();
    const options = { signal: events.signal };
    const lobby = get('lobby');
    const roomView = get('room');
    const timeline = get('timeline');
    const empty = get('empty');
    const composer = get('message');
    const status = get('status');
    const recipient = get('recipient');
    const attachPanel = get('attach-panel');
    const inviteFallback = get('invite-fallback');
    const state = new URLSearchParams(window.location.hash.slice(1));
    const incoming = state.get('room');
    const hasIncomingInvite = roomPattern.test(incoming || '');
    if (hasIncomingInvite) {
      lobby.elements.invite.value = window.location.href;
      get('lobby-title').textContent = 'Join a room';
      get('create').hidden = true;
      get('pair-panel').hidden = true;
      if (state.get('protected') === '1') lobby.elements.password.placeholder = 'Required for this room';
    }

    let active;
    let copyTimer;
    let pairCopyTimer;
    let audioContext;
    let pairController;
    let pairRefresh;
    let pairClock;
    let scanController;
    let scanTrigger;
    let finishConfirmation;
    let sendingPair = false;
    const narrow = matchMedia('(max-width: 670px)');
    const nickname = () => {
      try { return localStorage.getItem('relay-chat-name')?.trim().slice(0, 24) || ''; } catch { return ''; }
    };
    const scanned = new Set();
    const preferences = ['chime', 'auto-images'];
    for (const key of preferences) {
      const field = get(key);
      try {
        const saved = localStorage.getItem(`relay-chat-${key}`);
        if (saved !== null) field.checked = saved === 'true';
      } catch {}
      field.addEventListener('change', () => {
        try { localStorage.setItem(`relay-chat-${key}`, String(field.checked)); } catch {}
      }, options);
    }
    const report = message => { status.textContent = message; };

    function unlockChime() {
      if (!get('chime').checked) return;
      try {
        audioContext ??= new AudioContext();
        if (audioContext.state === 'suspended') void audioContext.resume().catch(() => {});
      } catch {}
    }

    function chime() {
      if (!get('chime').checked || audioContext?.state !== 'running') return;
      const at = audioContext.currentTime;
      const gain = audioContext.createGain();
      const tone = audioContext.createOscillator();
      tone.type = 'sine';
      tone.frequency.setValueAtTime(740, at);
      tone.frequency.setValueAtTime(980, at + .07);
      gain.gain.setValueAtTime(.0001, at);
      gain.gain.exponentialRampToValueAtTime(.07, at + .025);
      gain.gain.exponentialRampToValueAtTime(.0001, at + .19);
      tone.connect(gain).connect(audioContext.destination);
      tone.start(at);
      tone.stop(at + .2);
      tone.onended = () => { tone.disconnect(); gain.disconnect(); };
    }

    root.addEventListener('pointerdown', unlockChime, options);
    root.addEventListener('keydown', unlockChime, options);

    function send(current, packet, target) {
      if (!current.transport) return Promise.resolve();
      return current.transport.send(packet, target);
    }

    function broadcast(current, packet, target) {
      void send(current, packet, target).catch(() => {
        if (active === current) report('A peer could not be reached. Try again once they reconnect.');
      });
    }

    function profile(current, target) {
      broadcast(current, {
        kind: 'profile',
        name: current.name,
        call: current.call,
        voice: current.voice,
        muted: current.muted,
        speaking: current.speaking,
        topics: [...current.topics]
      }, target);
    }

    function greet(current, id) {
      const peer = current.peers.get(id);
      if (!current.transport || !peer || peer.greeted) return;
      peer.greeted = true;
      profile(current, id);
      if (get('history').checked) {
        for (const entry of current.publicHistory) {
          broadcast(current, {
            kind: 'history',
            id: entry.id,
            text: entry.text,
            topic: entry.topic,
            author: entry.authorId,
            authorName: entry.authorName,
            ts: entry.ts
          }, id);
        }
      }
    }

    function dm(id) { return `dm/${id}`; }

    function selectedPeer(current) {
      return current.conversation.startsWith('dm/') ? current.conversation.slice(3) : '';
    }

    function conversationLabel(current) {
      const peer = selectedPeer(current);
      return peer ? current.peers.get(peer)?.name ?? current.names.get(peer) ?? 'Guest'
        : `# ${current.conversation.slice(5)}`;
    }

    function linkTo(current, key, label) {
      const item = button(label);
      const unread = current.unread.get(key);
      item.classList.add('relay-chat-nav');
      item.setAttribute('aria-pressed', String(key.startsWith('voice/')
        ? current.voiceView === key.slice(6) : !current.voiceView && current.conversation === key));
      item.title = label;
      if (unread) item.append(node('span', 'relay-chat-unread', String(unread)));
      item.addEventListener('click', () => {
        if (key.startsWith('voice/')) showVoice(current, key.slice(6));
        else selectConversation(current, key);
        showNavigation(false);
      });
      return item;
    }

    function selectConversation(current, key) {
      current.voiceView = '';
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
      empty.textContent = direct ? 'No direct messages yet.' : 'No messages in this channel yet.';
      get('conversation').textContent = conversationLabel(current);
      showAttach(false);
      drawPeople(current);
      timeline.scrollTop = timeline.scrollHeight;
    }

    function showNavigation(open) {
      roomView.dataset.navigationOpen = String(open);
      get('nav').setAttribute('aria-expanded', String(open));
    }

    function showVoice(current, channel) {
      current.voiceView = channel;
      get('text-view').hidden = true;
      get('voice-view').hidden = false;
      drawPeople(current);
    }

    function drawVoice(current) {
      const selected = current.voiceView || current.voice || voiceChannels[0];
      const connected = current.voice === selected;
      const inChannel = [...current.peers.values()].filter(peer => peer.call && peer.voice === selected);
      const count = inChannel.length + Number(connected);
      get('voice-title').textContent = selected;
      get('voice-count').textContent = `Voice · ${count} in channel`;
      const callButton = get('call');
      callButton.disabled = !current.transport || current.startingVoice;
      callButton.textContent = connected ? 'Leave voice' : current.stream ? 'Switch to this channel' : 'Join voice';
      const muteButton = get('mute');
      const deafenButton = get('deafen');
      muteButton.hidden = deafenButton.hidden = !connected;
      muteButton.textContent = current.muted ? 'Unmute' : 'Mute';
      muteButton.setAttribute('aria-pressed', String(Boolean(current.muted)));
      deafenButton.textContent = current.deafened ? 'Listen' : 'Deafen';
      deafenButton.setAttribute('aria-pressed', String(Boolean(current.deafened)));

      get('voice-strip').hidden = !(current.call && !current.voiceView);
      get('voice-current-label').textContent = `Voice · ${current.voice ?? ''}`;
      const stripMute = get('strip-mute');
      stripMute.innerHTML = current.muted ? micMutedIcon : micIcon;
      stripMute.setAttribute('aria-label', current.muted ? 'Unmute microphone' : 'Mute microphone');
      stripMute.setAttribute('aria-pressed', String(Boolean(current.muted)));
      const levelBar = get('voice-level');
      if (levelBar) {
        const pct = current.muted ? 0 : Math.max(18, Math.min(100, Math.round((current.audioLevel || 0) * 100)));
        levelBar.style.width = `${pct}%`;
        levelBar.dataset.muted = String(Boolean(current.muted));
      }

      const cards = [...inChannel.map(peer => [peer, false]), [current, true]].map(([person, self]) => {
        const present = self ? connected : true;
        const card = node('article', 'relay-chat-voice-card');
        card.dataset.state = !present ? 'away' : person.muted ? 'muted' : person.speaking ? 'speaking' : 'connected';
        const display = person.name || 'Guest';
        card.append(
          node('span', 'relay-chat-avatar', Array.from(display)[0].toUpperCase()),
          node('h3', '', self ? `${display} · you` : display),
          node('span', 'relay-chat-voice-badge', !present ? 'Not in voice' : person.muted ? 'Muted' : person.speaking ? 'Speaking' : 'Connected')
        );
        return card;
      });
      get('voice-cards').replaceChildren(...cards);
    }

    function noteUnread(current, key) {
      if (current.voiceView || key !== current.conversation) {
        current.unread.set(key, (current.unread.get(key) || 0) + 1);
        drawPeople(current);
      }
    }

    function drawPeople(current) {
      const own = [current.name, current.call, current.voice, current.muted, true];
      const people = [own, ...Array.from(current.peers.values(), peer => [peer.name, peer.call, peer.voice, peer.muted])];
      const ids = [...current.peers.keys()];
      get('people').replaceChildren(...people.map(([name, call, voice, muted, self], index) => {
        const row = node('li');
        row.append(node('span', 'relay-chat-avatar', Array.from(name)[0].toUpperCase()));
        row.append(self ? node('span', 'relay-chat-person-name', `${name} (you)`)
          : linkTo(current, dm(ids[index - 1]), name));
        if (call) row.append(node('span', 'relay-chat-voice-label', muted ? `${voice || 'Voice'} · Muted` : (voice || 'In audio')));
        return row;
      }));
      for (const [id, name] of current.names) {
        if (current.peers.has(id) || !current.directChats.has(id)) continue;
        const row = node('li', 'relay-chat-offline');
        row.append(linkTo(current, dm(id), name), node('span', 'relay-chat-voice-label', 'Offline'));
        get('people').append(row);
      }
      const count = current.peers.size;
      const historyOn = get('history').checked;
      get('count').textContent = String(people.length);
      get('connection').textContent = historyOn ? `${people.length} online · History on` : `${people.length} online`;
      const direct = selectedPeer(current);
      get('conversation').textContent = conversationLabel(current);
      get('channels').replaceChildren(...Array.from(current.topics, topic => linkTo(current, `room/${topic}`, `# ${topic}`)));
      composer.placeholder = `Message ${conversationLabel(current)}`;
      composer.disabled = get('send').disabled = direct ? !current.peers.has(direct) : count === 0;
      get('mobile-title').textContent = current.voiceView || conversationLabel(current);
      get('voices').replaceChildren(...voiceChannels.map(channel => {
        const group = node('div', 'relay-chat-voice-group');
        group.append(linkTo(current, `voice/${channel}`, channel));
        for (const peer of current.peers.values()) {
          if (peer.call && peer.voice === channel) group.append(node('span', 'relay-chat-voice-member', peer.muted ? `${peer.name} · muted` : peer.name));
        }
        if (current.call && current.voice === channel) group.append(node('span', 'relay-chat-voice-member', current.muted ? `${current.name} · you · muted` : `${current.name} · you`));
        return group;
      }));
      drawVoice(current);
      const previous = recipient.value;
      recipient.replaceChildren(...Array.from(current.peers, ([id, peer]) => {
        const option = node('option', '', peer.name);
        option.value = id;
        return peer.fileReady && (!direct || id === direct) ? option : null;
      }).filter(Boolean));
      if (Array.from(recipient.options).some(option => option.value === previous)) recipient.value = previous;
      get('attach').disabled = !recipient.options.length;
      if (get('attach').disabled) showAttach(false);
    }

    function showAttach(open) {
      attachPanel.hidden = !open;
      get('attach').setAttribute('aria-expanded', String(open));
    }

    function append(current, row, conversation, beforeLive = false) {
      const nearEnd = timeline.scrollHeight - timeline.scrollTop - timeline.clientHeight < 110;
      row.dataset.conversation = conversation;
      row.hidden = current.conversation !== conversation;
      if (!row.hidden) empty.hidden = true;
      if (beforeLive) {
        const firstLive = [...timeline.querySelectorAll('[data-conversation]')].find(
          item => item.dataset.conversation === conversation && !item.dataset.earlier
        );
        if (firstLive) firstLive.before(row);
        else timeline.append(row);
      } else {
        timeline.append(row);
      }
      if (nearEnd && !row.hidden) timeline.scrollTop = timeline.scrollHeight;
    }

    function ensureEarlierDivider(current, conversation, sharerName) {
      if (current.historyDividers.has(conversation)) return;
      current.historyDividers.add(conversation);
      const divider = node('div', 'relay-chat-divider');
      divider.dataset.earlier = 'true';
      const label = sharerName ? `Earlier messages · Shared by ${sharerName}` : 'Earlier messages';
      divider.append(node('span', '', label));
      append(current, divider, conversation, true);
    }

    function messageRow(name, isOwn, timestamp) {
      const row = node('article', isOwn ? 'relay-chat-message relay-chat-own' : 'relay-chat-message');
      const author = node('div', 'relay-chat-message-meta');
      const clock = formatClock(timestamp);
      const time = node('time', '', clock.label);
      time.dateTime = clock.iso;
      author.append(node('b', '', name), time);
      row.append(author);
      return row;
    }

    function recordPublicHistory(current, entry) {
      if (current.seenHistoryIds.has(entry.id)) return;
      current.seenHistoryIds.add(entry.id);
      current.publicHistory.push(entry);
      if (current.publicHistory.length > historyLimit) {
        const removed = current.publicHistory.shift();
        current.seenHistoryIds.delete(removed.id);
      }
    }

    function addMessage(current, author, id, text, conversation, options = {}) {
      const { earlier = false, authorName = '', sharerName = '', timestamp = Date.now() } = options;
      if (current.seenMessageIds.has(id)) return;
      current.seenMessageIds.add(id);
      const key = `${author}/${id}`;
      const isOwn = author === current.transport?.id;
      const resolvedName = isOwn
        ? current.name
        : current.peers.get(author)?.name || authorName || current.names.get(author) || 'Guest';
      if (earlier) ensureEarlierDivider(current, conversation, sharerName);
      const row = messageRow(resolvedName, isOwn, timestamp);
      if (earlier) {
        row.classList.add('relay-chat-message-earlier');
        row.dataset.earlier = 'true';
      }
      row.append(node('p', 'relay-chat-body', text));
      const tray = node('div', 'relay-chat-reactions');
      const votes = reactions.map(() => new Set());
      const reactionButtons = reactions.map(([emoji, label], index) => {
        const element = button(emoji);
        element.setAttribute('aria-label', label);
        element.setAttribute('aria-pressed', 'false');
        element.addEventListener('click', () => {
          if (current !== active || !current.transport) return;
          const self = current.transport.id;
          const selected = !votes[index].has(self);
          updateReaction(current, { author, id, index, selected }, self);
          const target = conversation.startsWith('dm/') ? conversation.slice(3) : undefined;
          if (!target || current.peers.has(target)) {
            broadcast(current, { kind: 'reaction', author, id, index, selected, ...(target && { to: target }) }, target);
          }
        });
        tray.append(element);
        return element;
      });
      row.append(tray);
      current.messages.set(id, { votes, reactionButtons, row, conversation, key });
      if (current.messages.size > 300) {
        const oldest = current.messages.keys().next().value;
        current.messages.get(oldest).row.remove();
        current.messages.delete(oldest);
      }
      append(current, row, conversation, earlier);
      if (!isOwn && !earlier) {
        noteUnread(current, conversation);
        chime();
      }
    }

    function updateReaction(current, { author, id, index, selected }, reactor) {
      if (typeof author !== 'string' || typeof id !== 'string' || !Number.isInteger(index) ||
          index < 0 || index >= reactions.length || typeof selected !== 'boolean') return;
      const message = current.messages.get(id);
      if (!message) return;
      if (message.conversation.startsWith('dm/') && reactor !== current.transport?.id &&
          message.conversation !== dm(reactor)) return;
      const votes = message.votes[index];
      if (selected) votes.add(reactor);
      else votes.delete(reactor);
      const element = message.reactionButtons[index];
      element.textContent = votes.size ? `${reactions[index][0]} ${votes.size}` : reactions[index][0];
      element.setAttribute('aria-pressed', String(votes.has(current.transport?.id)));
    }

    function formatSize(size) {
      const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
      const power = size ? Math.min(units.length - 1, Math.floor(Math.log(size) / Math.log(1024))) : 0;
      return `${sizeFormat.format(size / 1024 ** power)} ${units[power]}`;
    }

    function fileCard(current, id, name, size, direction) {
      const own = direction === 'send';
      const person = current.peers.get(id)?.name || 'Guest';
      const row = messageRow(own ? current.name : person, own);
      const body = node('div', 'relay-chat-file');
      const detail = node('p', 'relay-chat-file-meta', own ? `${formatSize(size)} · Waiting for ${person} to accept` : `${formatSize(size)} · Wants to send you a file`);
      const controls = node('div', 'relay-chat-actions');
      const meter = node('progress');
      meter.max = 1;
      meter.value = 0;
      meter.hidden = true;
      meter.setAttribute('aria-label', own ? 'File upload progress' : 'File download progress');
      body.append(node('strong', '', name), detail, meter, controls);
      row.append(body);
      const file = { row, body, detail, controls, size, meter };
      current.files.set(`${direction}/${id}`, file);
      current.directChats.add(id);
      append(current, row, dm(id));
      if (!own) noteUnread(current, dm(id));
      return file;
    }

    function discardDownload(download) {
      URL.revokeObjectURL(download.url);
      void download.writer?.discard?.();
    }

    async function finishFile(current, id, direction, message, { blob, name, writer, integrity } = {}) {
      const key = `${direction}/${id}`;
      const file = current.files.get(key);
      if (!file || current !== active) {
        await writer?.abort().catch(() => {});
        return;
      }
      current.files.delete(key);
      file.meter.hidden = true;
      file.controls.replaceChildren();
      file.detail.textContent = message;
      if (direction === 'send') return;
      if (integrity && !integrity.verified) {
        file.detail.textContent = 'File verification failed.';
        await writer?.abort().catch(() => {});
        return;
      }
      if (writer?.commit) {
        try {
          await writer.commit();
          file.detail.textContent = 'Saved to disk · SHA-256 verified';
        } catch {
          file.detail.textContent = 'The browser could not save this file.';
        }
      } else if (blob && integrity?.verified) {
        const type = current.fileTools.previewType(name, blob.size);
        const url = URL.createObjectURL(type ? blob.slice(0, blob.size, type) : blob);
        current.downloads.push({ file, url, writer });
        const oldest = current.downloads.length > 8 && current.downloads.shift();
        if (oldest) {
          discardDownload(oldest);
          oldest.file.controls.replaceChildren();
          oldest.file.body.querySelector('img')?.remove();
          oldest.file.detail.textContent = 'Download expired in this tab.';
        }
        file.detail.textContent = 'Received · SHA-256 verified';
        if (type) {
          const image = node('img', 'relay-chat-image');
          image.alt = name;
          image.loading = 'lazy';
          image.src = url;
          image.addEventListener('error', () => image.remove(), { once: true });
          file.body.insertBefore(image, file.controls);
        }
        const download = node('a', 'relay-chat-button relay-chat-primary', 'Download');
        download.href = url;
        download.download = name;
        file.controls.append(download);
      }
    }

    async function acceptFile(current, id, file, name, size, acceptOptions) {
      const transfer = current.transport?.transfer(id, 'receive');
      if (!transfer || file.accepting) return;
      file.accepting = true;
      const controls = [...file.controls.children];
      controls.forEach(control => { control.disabled = true; });
      try {
        const writer = await current.fileTools.receiveDestination(name, size, acceptOptions);
        if (active !== current || current.files.get(`receive/${id}`) !== file) {
          await writer?.abort();
          return;
        }
        file.controls.replaceChildren();
        await transfer.accept(writer);
      } catch (error) {
        if (active !== current || current.files.get(`receive/${id}`) !== file) return;
        if (error.name !== 'AbortError') file.detail.textContent = error.message;
        file.controls.replaceChildren(...controls);
        controls.forEach(control => { control.disabled = false; });
        file.accepting = false;
      }
    }

    function clearAudio(peer) {
      if (peer.audio) {
        peer.audio.srcObject = null;
        peer.audio.remove();
        peer.audio = null;
      }
    }

    function syncVoice(current, id, peer) {
      if (!current.transport) return;
      const stream = current.stream;
      const call = current.call;
      const remoteCall = peer.voice === current.voice ? peer.call : null;
      if (stream && remoteCall && peer.sentTo !== remoteCall) {
        peer.sentTo = remoteCall;
        void current.transport.addAudio(stream, id, call).catch(() => {
          if (active !== current || current.call !== call || peer.sentTo !== remoteCall) return;
          peer.sentTo = null;
          report('Audio could not connect to a peer.');
        });
      } else if (stream && !remoteCall && peer.sentTo) {
        current.transport.removeAudio(stream, id);
        peer.sentTo = null;
      }
      if (!call || !remoteCall || peer.streamCall !== remoteCall) {
        clearAudio(peer);
        return;
      }
      if (!peer.audio) {
        const audio = node('audio');
        audio.autoplay = true;
        audio.muted = current.deafened;
        audio.srcObject = peer.remoteStream;
        get('audio').append(audio);
        peer.audio = audio;
        void audio.play().catch(() => { if (active === current && peer.audio === audio) get('play').hidden = false; });
      }
    }

    function stopVoice(current, announce = true) {
      const stream = current.stream;
      current.stream = null;
      current.call = null;
      current.voice = null;
      current.speaking = false;
      current.audioLevel = 0;
      current.muted = false;
      current.deafened = false;
      current.startingVoice = false;
      current.stopMeter?.();
      current.stopMeter = undefined;
      for (const [id, peer] of current.peers) {
        if (stream && peer.sentTo) current.transport?.removeAudio(stream, id);
        peer.sentTo = null;
        clearAudio(peer);
      }
      stream?.getTracks().forEach(track => track.stop());
      get('mute').hidden = get('deafen').hidden = get('play').hidden = true;
      if (announce && current.transport) {
        profile(current);
        drawPeople(current);
      } else {
        drawVoice(current);
      }
    }

    function meterVoice(current, stream) {
      try {
        audioContext ??= new AudioContext();
        void audioContext.resume().catch(() => {});
        const source = audioContext.createMediaStreamSource(stream);
        const analyser = audioContext.createAnalyser();
        source.connect(analyser);
        const samples = new Float32Array(analyser.fftSize);
        let lastVoice = 0;
        const timer = setInterval(() => {
          if (current !== active || !current.stream) return;
          analyser.getFloatTimeDomainData(samples);
          const level = Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length);
          current.audioLevel = current.muted ? 0 : Math.min(1, level * 5);
          if (level > .025) lastVoice = performance.now();
          const speaking = !current.muted && performance.now() - lastVoice < 350 && lastVoice > 0;
          const levelBar = get('voice-level');
          if (levelBar) {
            const pct = current.muted ? 0 : Math.max(18, Math.min(100, Math.round(current.audioLevel * 100)));
            levelBar.style.width = `${pct}%`;
          }
          if (speaking === current.speaking) return;
          current.speaking = speaking;
          profile(current);
          drawVoice(current);
        }, 120);
        current.stopMeter = () => { clearInterval(timer); source.disconnect(); analyser.disconnect(); };
      } catch {}
    }

    function toggleMute(current) {
      if (!current?.stream) return;
      current.muted = !current.muted;
      if (current.muted) {
        current.speaking = false;
        current.audioLevel = 0;
      }
      for (const track of current.stream.getAudioTracks()) track.enabled = !current.muted;
      profile(current);
      drawPeople(current);
    }

    function learnTopics(current, topics) {
      if (!Array.isArray(topics)) return;
      for (const topic of topics.slice(0, 16)) {
        if (typeof topic === 'string' && topicPattern.test(topic) && current.topics.size < 16) current.topics.add(topic);
      }
    }

    function callbacks(current) {
      return {
        join(id) {
          if (current !== active) return;
          current.peers.set(id, { name: current.names.get(id) || 'Guest' });
          greet(current, id);
          drawPeople(current);
        },
        leave(id) {
          const peer = current.peers.get(id);
          if (peer) clearAudio(peer);
          current.peers.delete(id);
          if (current !== active) return;
          for (const direction of ['send', 'receive']) void finishFile(current, id, direction, 'Peer disconnected.');
          drawPeople(current);
        },
        message(id, packet) {
          const peer = current.peers.get(id);
          if (current !== active || !peer || !packet) return;
          if (packet.kind === 'profile') {
            const name = typeof packet.name === 'string' && packet.name.trim().slice(0, 24) || 'Guest';
            const previousName = peer.name;
            const topicCount = current.topics.size;
            peer.name = name;
            current.names.set(id, peer.name);
            learnTopics(current, packet.topics);
            const call = typeof packet.call === 'string' && messagePattern.test(packet.call) ? packet.call : null;
            const voice = call ? (voiceChannels.includes(packet.voice) ? packet.voice : voiceChannels[0]) : null;
            const speaking = Boolean(packet.speaking);
            const changed = peer.call !== call || peer.voice !== voice || peer.muted !== Boolean(packet.muted);
            if (call !== peer.call) clearAudio(peer);
            peer.call = call;
            peer.voice = voice;
            peer.muted = Boolean(packet.muted);
            peer.speaking = speaking;
            syncVoice(current, id, peer);
            if (changed || previousName !== name || topicCount !== current.topics.size) drawPeople(current);
            else drawVoice(current);
          }
          if (packet.kind === 'channel') {
            learnTopics(current, [packet.topic]);
            drawPeople(current);
          }
          if ((packet.kind === 'text' || packet.kind === 'history') && typeof packet.id === 'string' && messagePattern.test(packet.id) &&
              typeof packet.text === 'string' && packet.text.trim() && packet.text.length <= messageLimit) {
            if (packet.kind === 'text' && packet.to === current.transport?.id && typeof packet.to === 'string') {
              current.directChats.add(id);
              addMessage(current, id, packet.id, packet.text, dm(id));
            } else if (packet.to === undefined) {
              const topic = packet.topic ?? 'general';
              learnTopics(current, [topic]);
              if (current.topics.has(topic)) {
                const isHistory = packet.kind === 'history';
                const authorId = isHistory && typeof packet.author === 'string' && packet.author.trim() ? packet.author : id;
                const authorName = isHistory && typeof packet.authorName === 'string' ? packet.authorName.trim().slice(0, 24) : peer.name;
                const ts = isHistory && Number.isFinite(packet.ts) ? packet.ts : Date.now();
                if (!isHistory) {
                  recordPublicHistory(current, { id: packet.id, text: packet.text, topic, authorId: id, authorName: peer.name, ts });
                }
                addMessage(current, authorId, packet.id, packet.text, `room/${topic}`, {
                  earlier: isHistory,
                  authorName,
                  sharerName: peer.name,
                  timestamp: ts
                });
              }
            }
          }
          if (packet.kind === 'reaction' && (packet.to === undefined || packet.to === current.transport?.id)) {
            updateReaction(current, packet, id);
          }
        },
        audio(id, stream, call) {
          const peer = current.peers.get(id);
          if (current !== active || !peer) return;
          peer.remoteStream = stream;
          peer.streamCall = call;
          syncVoice(current, id, peer);
        },
        fileReady(id, direction, ready) {
          const peer = current.peers.get(id);
          if (current !== active || !peer) return;
          if (direction === 'send') peer.fileReady = ready;
          if (!ready) void finishFile(current, id, direction, 'File connection closed.');
          drawPeople(current);
        },
        fileOffer(id, name, size) {
          if (current !== active) return;
          const file = fileCard(current, id, name, size, 'receive');
          const accept = button('Accept');
          accept.classList.add('relay-chat-primary');
          const decline = button('Decline');
          accept.addEventListener('click', () => void acceptFile(current, id, file, name, size));
          file.controls.append(accept);
          if (typeof window.showSaveFilePicker === 'function') {
            const save = button('Save to disk');
            save.addEventListener('click', () => void acceptFile(current, id, file, name, size, { saveDirectly: true }));
            file.controls.append(save);
          }
          decline.addEventListener('click', () => {
            void current.transport?.transfer(id, 'receive')?.reject();
            void finishFile(current, id, 'receive', 'Declined');
          });
          file.controls.append(decline);
          if (get('auto-images').checked && current.fileTools.previewType(name, size)) {
            void acceptFile(current, id, file, name, size, { preview: true });
          }
        },
        fileUpdate(id, direction, message) {
          const file = current.files.get(`${direction}/${id}`);
          if (file) file.detail.textContent = message;
        },
        fileProgress(id, direction, bytes, total) {
          const file = current.files.get(`${direction}/${id}`);
          if (!file || total <= 0) return;
          const now = performance.now();
          if (bytes < total && now - (file.lastProgress || 0) < 120) return;
          file.lastProgress = now;
          file.meter.hidden = false;
          file.meter.value = bytes / total;
          const transfer = current.transport?.transfer(id, direction);
          if (transfer?.canCancel && !file.controls.childElementCount) {
            const cancel = button('Cancel');
            cancel.addEventListener('click', () => { void transfer.cancel(); });
            file.controls.append(cancel);
          }
          file.started ??= now;
          const seconds = (now - file.started) / 1000;
          const speed = seconds > 1 ? bytes / seconds : 0;
          const remaining = speed && bytes < total ? ` · ${formatSize(speed)}/s · ${Math.ceil((total - bytes) / speed)} s left` : '';
          file.detail.textContent = `${formatSize(bytes)} of ${formatSize(total)}${remaining}`;
        },
        fileDone: (...args) => { void finishFile(current, ...args); },
        error(code) {
          if (current !== active) return;
          const messages = {
            'room-full': 'This room is full (8 people).',
            'decrypt-failed': 'A peer could not connect. Check that you entered the same room password.',
            'relay-failed': 'Public signaling relays are unavailable. Try again in a moment.',
            'peer-connect-failed': 'A direct connection could not be made. Try a different network.'
          };
          if (messages[code]) report(messages[code]);
        }
      };
    }

    function leave(resumePairing = true) {
      const current = active;
      if (!current) return;
      active = null;
      stopScanning();
      stopVoice(current, false);
      current.downloads.forEach(discardDownload);
      void current.transport?.close();
      timeline.replaceChildren(empty);
      empty.hidden = false;
      composer.value = '';
      inviteFallback.hidden = true;
      get('open-invite').setAttribute('aria-expanded', 'false');
      get('text-view').hidden = false;
      get('voice-view').hidden = true;
      roomView.hidden = true;
      lobby.hidden = false;
      get('lobby-title').textContent = 'Talk in a room';
      get('create').hidden = false;
      get('pair-panel').hidden = false;
      showNavigation(false);
      report('');
      clearTimeout(copyTimer);
      get('invite').textContent = 'Copy invite';
      if (resumePairing && !narrow.matches) void startPairing();
    }

    async function openRoom(create) {
      if (active) return;
      if (typeof crypto.randomUUID !== 'function') { report('Open Relay Chat over HTTPS or localhost.'); return; }
      const password = lobby.elements.password.value;
      const parsed = create ? { code: crypto.randomUUID().replaceAll('-', ''), protectedRoom: Boolean(password) }
        : parseInvite(lobby.elements.invite.value);
      if (!parsed) { report('Paste a valid invite link or room code.'); return; }
      if (parsed.protectedRoom && !password) { report('Enter the room password to join.'); lobby.elements.password.focus(); return; }
      const url = new URL(inviteUrl);
      url.hash = new URLSearchParams({ room: parsed.code, ...(password && { protected: '1' }) });
      const current = {
        code: parsed.code,
        name: nickname() || `Guest-${crypto.randomUUID().slice(0, 4)}`,
        invite: url.href,
        password,
        peers: new Map(),
        names: new Map(),
        directChats: new Set(),
        topics: new Set(['general', 'off-topic']),
        conversation: 'room/general',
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
        downloads: [],
        publicHistory: []
      };
      closePairing();
      stopScanning();
      active = current;
      get('name').value = current.name;
      get('history').checked = false;
      get('invite-text').value = current.invite;
      inviteFallback.hidden = true;
      get('open-invite').setAttribute('aria-expanded', 'false');
      get('text-view').hidden = false;
      get('voice-view').hidden = true;
      roomView.hidden = false;
      lobby.hidden = true;
      lobby.elements.password.value = '';
      get('call').disabled = true;
      drawPeople(current);
      report('Connecting to public relays…');
      void import(pairingUrl).then(({ drawCode }) => {
        if (active === current) drawCode(get('invite-qr'), current.invite);
      }).catch(() => {});
      try {
        const [{ connectChat }, fileTools] = await Promise.all([import(roomUrl), import(filesUrl)]);
        if (active !== current) return;
        current.fileTools = fileTools;
        const transport = await connectChat({ code: parsed.code, password, callbacks: callbacks(current) });
        if (active !== current) { await transport.close(); return; }
        current.transport = transport;
        for (const id of current.peers.keys()) greet(current, id);
        drawPeople(current);
        if (status.textContent === 'Connecting to public relays…') report('');
      } catch {
        if (active !== current) return;
        leave();
        report('Could not start the room. Open the tool over HTTPS and try again.');
      }
    }

    get('create').addEventListener('click', () => void openRoom(true), options);
    lobby.addEventListener('submit', event => {
      event.preventDefault();
      void openRoom(false);
    }, options);
    get('nav').addEventListener('click', () => showNavigation(roomView.dataset.navigationOpen !== 'true'), options);
    get('nav-close').addEventListener('click', () => showNavigation(false), options);
    get('backdrop').addEventListener('click', () => showNavigation(false), options);
    get('voice-current').addEventListener('click', () => {
      if (active?.voice) {
        showVoice(active, active.voice);
        showNavigation(false);
      }
    }, options);
    get('strip-mute').addEventListener('click', () => toggleMute(active), options);
    get('strip-leave').addEventListener('click', () => { if (active) stopVoice(active); }, options);

    get('history').addEventListener('change', () => {
      if (active) drawPeople(active);
    }, options);

    get('identity').addEventListener('submit', event => {
      event.preventDefault();
      if (!active) return;
      const name = get('name').value.trim().slice(0, 24);
      if (!name) return;
      active.name = name;
      get('name').value = name;
      try { localStorage.setItem('relay-chat-name', name); } catch {}
      profile(active);
      drawPeople(active);
    }, options);

    get('channel-form').addEventListener('submit', event => {
      event.preventDefault();
      const current = active;
      if (!current) return;
      const field = get('channel-name');
      const topic = field.value.trim().toLowerCase().replace(/\s+/g, '-');
      if (!topicPattern.test(topic)) { report('Use letters, numbers, and hyphens for the channel name.'); return; }
      if (!current.topics.has(topic) && current.topics.size >= 16) { report('This room already has 16 channels.'); return; }
      current.topics.add(topic);
      broadcast(current, { kind: 'channel', topic });
      field.value = '';
      report('');
      selectConversation(current, `room/${topic}`);
      showNavigation(false);
      if (!composer.disabled) composer.focus();
    }, options);

    function closePairing() {
      clearTimeout(pairRefresh);
      clearInterval(pairClock);
      pairRefresh = undefined;
      pairClock = undefined;
      pairController?.abort();
      pairController = undefined;
    }

    async function startPairing() {
      if (active || hasIncomingInvite || narrow.matches || pairController) return;
      const controller = new AbortController();
      pairController = controller;
      get('pair-panel').hidden = false;
      get('pair-status').textContent = 'Preparing pairing code…';
      get('pair-expiry').textContent = '';
      try {
        const { newPairingCode, pairingLifetime, receiveRoomInvite } = await import(pairingUrl);
        if (controller.signal.aborted || active) return;
        const token = newPairingCode(get('pair-qr'));
        get('pair-token').value = `relay-chat-pair:${token}`;
        get('pair-status').textContent = 'Waiting for a phone in a room to scan…';
        const deadline = Date.now() + pairingLifetime;
        const updateClock = () => {
          const left = deadline - Date.now();
          get('pair-expiry').textContent = left > 0 ? `Expires in ${formatCountdown(left)}` : 'Refreshing…';
        };
        updateClock();
        pairClock = setInterval(updateClock, 1000);
        const deviceLabel = () => nickname() || `DESKTOP-${token.slice(0, 4).toUpperCase()}`;
        const validateInvite = (url, password) => {
          const parsed = parseInvite(url);
          return Boolean(parsed && (!parsed.protectedRoom || password));
        };
        const invitation = await receiveRoomInvite(token, controller.signal, deviceLabel, validateInvite);
        if (controller.signal.aborted || active) return;
        get('pair-status').textContent = 'Invite received. Joining room…';
        lobby.elements.invite.value = invitation.url;
        lobby.elements.password.value = invitation.password;
        await openRoom(false);
      } catch (error) {
        if (controller.signal.aborted || active) return;
        const expired = /timed out/i.test(error?.message || '');
        const cancelled = error?.code === 'cancelled';
        get('pair-status').textContent = cancelled ? 'Invitation cancelled. Refreshing code…'
          : expired ? 'Pairing code expired. Refreshing…'
          : (error.message || 'Could not pair with the phone.');
        closePairing();
        if (expired || cancelled) {
          pairRefresh = setTimeout(() => { void startPairing(); }, 250);
        }
      }
    }

    get('pair-copy').addEventListener('click', async () => {
      const value = get('pair-token').value;
      if (!value) return;
      try {
        await navigator.clipboard.writeText(value);
        clearTimeout(pairCopyTimer);
        get('pair-copy').textContent = 'Copied!';
        pairCopyTimer = setTimeout(() => { get('pair-copy').textContent = 'Copy'; }, 2000);
      } catch {
        get('pair-token').focus();
        get('pair-token').select();
      }
    }, options);

    narrow.addEventListener('change', () => {
      if (active || hasIncomingInvite) return;
      if (narrow.matches) closePairing();
      else void startPairing();
    }, options);

    function hideConfirmation(accepted = false) {
      get('confirm').hidden = true;
      const done = finishConfirmation;
      finishConfirmation = undefined;
      if (done) done(accepted);
    }

    function askConfirmation(pcName) {
      return new Promise(resolve => {
        finishConfirmation = resolve;
        get('confirm-title').textContent = `Invite ${pcName} to this room?`;
        get('confirm-detail').textContent = 'It will join “Room” and see who is in it. Only do this if the PC is yours or you can see it.';
        get('confirm').hidden = false;
        get('confirm-yes').focus();
      });
    }

    get('confirm-yes').addEventListener('click', () => hideConfirmation(true), options);
    get('confirm-no').addEventListener('click', () => {
      get('scan-status').textContent = 'Cancelling…';
      hideConfirmation(false);
    }, options);

    function stopScanning() {
      hideConfirmation(false);
      scanController?.abort();
      scanController = undefined;
      sendingPair = false;
      scanned.clear();
      get('scan-panel').hidden = true;
      get('scan').setAttribute('aria-expanded', 'false');
      get('scan-token').value = '';
      get('scan-status').textContent = '';
      if (scanTrigger?.isConnected && !scanTrigger.hidden) scanTrigger.focus({ preventScroll: true });
      scanTrigger = undefined;
    }

    async function handleScannedCode(rawValue, fromManual = false) {
      const controller = scanController;
      const value = rawValue.trim();
      if (!controller || !value || finishConfirmation) return;

      const isExplicitPair = value.toLowerCase().startsWith('relay-chat-pair:');
      const parsedInvite = !isExplicitPair ? parseInvite(value) : null;
      const looksLikeInviteUrl = Boolean(parsedInvite && (value.includes('#') || value.includes('room=')));

      if (looksLikeInviteUrl || (!active && parsedInvite)) {
        if (active && active.code === parsedInvite.code) {
          stopScanning();
          report('You are already in this room.');
          return;
        }
        stopScanning();
        if (active) leave(false);
        lobby.elements.invite.value = value;
        if (parsedInvite.protectedRoom && !lobby.elements.password.value) {
          get('lobby-title').textContent = 'Join a room';
          get('create').hidden = true;
          get('pair-panel').hidden = true;
          lobby.elements.password.placeholder = 'Required for this room';
          lobby.elements.password.focus();
          report('Enter the room password to join.');
        } else {
          await openRoom(false);
        }
        return;
      }

      const { readPairingCode, sendRoomInvite } = await import(pairingUrl);
      if (controller.signal.aborted) return;
      const token = readPairingCode(value);
      if (!token) {
        if (fromManual) get('scan-status').textContent = 'Enter a valid room invite link or PC pairing code.';
        return;
      }

      if (!active) {
        get('scan-status').textContent = 'Create or join a room first, then scan a PC pairing code to invite it.';
        return;
      }

      if (sendingPair || (!fromManual && scanned.has(token))) return;
      sendingPair = true;
      scanned.add(token);
      get('scan-status').textContent = 'Contacting the PC…';
      try {
        const accepted = await sendRoomInvite(
          token,
          { url: active.invite, password: active.password || '' },
          controller.signal,
          askConfirmation
        );
        if (controller.signal.aborted) return;
        if (accepted) {
          get('scan-status').textContent = 'Invite sent. The PC is joining automatically.';
          get('scan-token').value = '';
        } else {
          scanned.delete(token);
          get('scan-status').textContent = 'Invitation cancelled.';
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          scanned.delete(token);
          get('scan-status').textContent = error.message || 'Could not contact the PC.';
        }
      } finally {
        if (scanController === controller) sendingPair = false;
      }
    }

    async function openScanner(trigger) {
      if (scanController) { stopScanning(); return; }
      const controller = new AbortController();
      scanController = controller;
      scanTrigger = trigger;
      get('scan-panel').hidden = false;
      get('confirm').hidden = true;
      get('scan').setAttribute('aria-expanded', 'true');
      get('scan-status').textContent = 'Starting camera…';
      try {
        const { scanPairingCodes } = await import(pairingUrl);
        if (controller.signal.aborted) return;
        get('scan-status').textContent = '';
        await scanPairingCodes(get('scan-video'), controller.signal, code => handleScannedCode(code, false));
      } catch {
        if (!controller.signal.aborted) {
          get('scan-status').textContent = 'Camera unavailable. Paste an invite link or PC pairing code below.';
        }
      }
    }

    get('lobby-scan').addEventListener('click', () => void openScanner(get('lobby-scan')), options);
    get('scan').addEventListener('click', () => void openScanner(get('scan')), options);
    get('scan-close').addEventListener('click', stopScanning, options);
    get('manual-form').addEventListener('submit', event => {
      event.preventDefault();
      void handleScannedCode(get('scan-token').value, true);
    }, options);

    function toggleInvitePanel(forceOpen) {
      const current = active;
      if (!current) return;
      const open = typeof forceOpen === 'boolean' ? forceOpen : inviteFallback.hidden;
      inviteFallback.hidden = !open;
      get('open-invite').setAttribute('aria-expanded', String(open));
      if (open) {
        get('invite-text').value = current.invite;
        void import(pairingUrl).then(({ drawCode }) => {
          if (active === current) drawCode(get('invite-qr'), current.invite);
        }).catch(() => {});
      }
    }

    get('open-invite').addEventListener('click', () => toggleInvitePanel(), options);
    get('invite-close').addEventListener('click', () => toggleInvitePanel(false), options);
    get('drawer-invite').addEventListener('click', () => {
      showNavigation(false);
      toggleInvitePanel(true);
    }, options);
    get('invite').addEventListener('click', async () => {
      const current = active;
      if (!current) return;
      try {
        await navigator.clipboard.writeText(current.invite);
        if (active !== current) return;
        clearTimeout(copyTimer);
        get('invite').textContent = 'Copied!';
        copyTimer = setTimeout(() => { get('invite').textContent = 'Copy invite'; }, 2000);
      } catch {
        if (active !== current) return;
        toggleInvitePanel(true);
        const field = get('invite-text');
        field.focus();
        field.select();
      }
    }, options);

    function handleLeave() {
      leave();
      lobby.elements.invite.focus();
    }
    get('leave').addEventListener('click', handleLeave, options);
    get('drawer-leave').addEventListener('click', handleLeave, options);

    get('compose').addEventListener('submit', async event => {
      event.preventDefault();
      const current = active;
      const transport = current?.transport;
      const draft = composer.value;
      const text = draft.trim();
      const target = current && selectedPeer(current);
      if (!transport || !current.peers.size || (target && !current.peers.has(target)) || !text || current.sending) return;
      current.sending = true;
      const id = crypto.randomUUID();
      const conversation = current.conversation;
      const topic = conversation.slice(5);
      const route = target ? { to: target } : { topic };
      try {
        await transport.send({ kind: 'text', id, text, ...route }, target);
        if (active !== current) return;
        if (target) {
          current.directChats.add(target);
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
        if (active === current) report('Message could not be sent. Try again.');
      } finally {
        current.sending = false;
      }
    }, options);

    get('attach').addEventListener('click', () => showAttach(attachPanel.hidden), options);
    get('pick').addEventListener('click', () => get('file').click(), options);
    get('file').addEventListener('change', event => {
      const [file] = event.target.files;
      event.target.value = '';
      const current = active;
      const id = recipient.value;
      const transfer = current?.transport?.transfer(id, 'send');
      if (!file) return;
      if (!transfer || transfer.busy) { report('Wait for your current upload to this person to finish.'); return; }
      fileCard(current, id, file.name, file.size, 'send');
      selectConversation(current, dm(id));
      report('');
      void transfer.offer(file);
    }, options);

    get('call').addEventListener('click', async () => {
      const current = active;
      if (!current?.transport || current.startingVoice) return;
      const selected = current.voiceView || current.voice || voiceChannels[0];
      if (current.stream && current.voice === selected) {
        stopVoice(current);
        return;
      }
      if (current.stream && current.voice !== selected) {
        current.voice = selected;
        current.call = crypto.randomUUID();
        profile(current);
        for (const [id, peer] of current.peers) syncVoice(current, id, peer);
        drawPeople(current);
        report('');
        return;
      }
      current.startingVoice = true;
      drawVoice(current);
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
        if (current !== active) { stream.getTracks().forEach(track => track.stop()); return; }
        current.stream = stream;
        current.call = crypto.randomUUID();
        current.voice = selected;
        current.muted = false;
        current.deafened = false;
        current.speaking = false;
        current.audioLevel = 0;
        current.startingVoice = false;
        meterVoice(current, stream);
        profile(current);
        for (const [id, peer] of current.peers) syncVoice(current, id, peer);
        drawPeople(current);
        report('');
        for (const track of stream.getAudioTracks()) track.addEventListener('ended', () => {
          if (active === current && current.stream === stream) stopVoice(current);
        }, { once: true });
      } catch {
        if (current === active) {
          current.startingVoice = false;
          drawVoice(current);
          report('Could not access your microphone. Check browser permissions.');
        }
      }
    }, options);

    get('mute').addEventListener('click', () => toggleMute(active), options);

    get('deafen').addEventListener('click', () => {
      if (!active?.stream) return;
      active.deafened = !active.deafened;
      for (const peer of active.peers.values()) if (peer.audio) peer.audio.muted = active.deafened;
      drawVoice(active);
    }, options);

    get('play').addEventListener('click', async () => {
      const audio = [...get('audio').querySelectorAll('audio')];
      const results = await Promise.allSettled(audio.map(element => element.play()));
      get('play').hidden = results.every(result => result.status === 'fulfilled');
    }, options);

    window.addEventListener('pagehide', event => {
      closePairing();
      stopScanning();
      if (!event.persisted) leave(false);
      else if (active) stopVoice(active);
    }, options);

    if (!hasIncomingInvite && !narrow.matches) {
      void startPairing();
    }

    return () => {
      events.abort();
      closePairing();
      leave(false);
      if (audioContext) void audioContext.close().catch(() => {});
    };
  }

  const container = document.getElementById('chat');
  container.innerHTML = render();
  const cleanup = mount(container);
  window.addEventListener('pagehide', event => {
    if (!event.persisted) cleanup();
  });
})();
