(function () {
  'use strict';

  const script = document.currentScript.src;
  const roomUrl = new URL('./room.mjs', script).href;
  const filesUrl = new URL('./files.mjs', script).href;
  const pairingUrl = new URL('./pairing.mjs', script).href;
  const pairingPrefix = 'relay-chat-pair:';
  const inviteUrl = new URL('./', script);
  const productionUrl = new URL('https://chat.gabibrawl.dev/');
  const legacyOrigin = 'https://www.gabibrawl.dev';
  const roomPattern = /^[a-f0-9]{32}$/;
  const fileIdPattern = /^[a-f0-9]{32}$/;
  const messagePattern = /^[a-f0-9-]{36}$/;
  const reactions = [
    ['👍', 'Thumbs up'], ['❤️', 'Heart'], ['😂', 'Laugh'], ['🔥', 'Fire'],
    ['🎉', 'Celebrate'], ['👏', 'Applause'], ['🙌', 'High five'], ['👀', 'Eyes'],
    ['😮', 'Surprised'], ['😢', 'Sad'], ['🤔', 'Thinking'], ['💯', 'Absolutely']
  ];
  const messageLimit = 2000;
  const historyLimit = 60;
  const topicPattern = /^[a-z0-9][a-z0-9-]{0,23}$/;
  const sizeFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
  const voiceChannels = ['Lounge', 'Gaming'];

  const scanIcon = `<svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true"><path d="M2 6V2h4M12 2h4v4M16 12v4h-4M6 16H2v-4" stroke="currentColor" stroke-width="1.8"/><rect x="6" y="6" width="2.2" height="2.2" fill="currentColor"/><rect x="9.8" y="6" width="2.2" height="2.2" fill="currentColor"/><rect x="6" y="9.8" width="2.2" height="2.2" fill="currentColor"/><rect x="9.8" y="9.8" width="2.2" height="2.2" fill="currentColor"/></svg>`;
  const clipIcon = `<svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true"><path d="M12.8 5.2L6.9 11.1a1.75 1.75 0 0 0 2.48 2.48l6.2-6.2a3.2 3.2 0 1 0-4.53-4.53L4.5 9.4a4.65 4.65 0 0 0 6.58 6.58l5.1-5.1" stroke="currentColor" stroke-width="1.5" stroke-linecap="square"/></svg>`;
  const micIcon = `<svg width="17" height="17" viewBox="0 0 18 18" fill="none" aria-hidden="true"><rect x="6.25" y="2" width="5.5" height="9" rx="2.75" stroke="currentColor" stroke-width="1.6"/><path d="M3.5 8.5a5.5 5.5 0 0 0 11 0M9 14v2.5M6.5 16.5h5" stroke="currentColor" stroke-width="1.6"/></svg>`;
  const micMutedIcon = `<svg width="17" height="17" viewBox="0 0 18 18" fill="none" aria-hidden="true"><rect x="6.25" y="2" width="5.5" height="9" rx="2.75" stroke="currentColor" stroke-width="1.6"/><path d="M3.5 8.5a5.5 5.5 0 0 0 11 0M9 14v2.5M6.5 16.5h5M2.5 2.5l13 13" stroke="currentColor" stroke-width="1.6"/></svg>`;
  const refreshIcon = `<svg width="20" height="20" viewBox="0 0 18 18" fill="none" aria-hidden="true"><path d="M14.5 9a5.5 5.5 0 1 1-1.6-3.9M9.7 5.1h3.2V1.9" stroke="currentColor" stroke-width="1.7" stroke-linecap="square"/></svg>`;

  const tabIcon = path => `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
  const chatIcon = tabIcon('M3 4h18v13H9l-6 4z');
  const peopleIcon = tabIcon('M15 21v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2m18 0v-2a4 4 0 0 0-3-4M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0zm4-4a4 4 0 0 1 0 8');
  const settingsIcon = tabIcon('M3 6h7m4 0h7M3 12h13m4 0h1M3 18h3m4 0h11m-7-12a2 2 0 1 1-4 0 2 2 0 0 1 4 0zm6 6a2 2 0 1 1-4 0 2 2 0 0 1 4 0zm-10 6a2 2 0 1 1-4 0 2 2 0 0 1 4 0z');
  const shieldIcon = tabIcon('M12 3 4.5 6v5.5c0 4.4 3 7.8 7.5 9.5 4.5-1.7 7.5-5.1 7.5-9.5V6z');

  const chevronIcon = tabIcon('m6 9 6 6 6-6');
  const backIcon = tabIcon('m15 6-6 6 6 6');
  const closeIcon = tabIcon('m6 6 12 12M18 6 6 18');
  const sendIcon = tabIcon('M12 19V5m-6 6 6-6 6 6');
  const cameraIcon = tabIcon('M3 6h12v12H3zM15 10l6-3v10l-6-3');
  const phoneIcon = tabIcon('M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 2 .7 2.8a2 2 0 0 1-.4 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7A2 2 0 0 1 22 16.9z');
  const volumeIcon = tabIcon('M11 5 6 9H2v6h4l5 4zM15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14');
  const volumeMutedIcon = tabIcon('M11 5 6 9H2v6h4l5 4zM22 9l-6 6M16 9l6 6');

  const fileIcon = tabIcon('M6 3h8l4 4v14H6zM14 3v5h4');
  const downloadIcon = tabIcon('M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5');
  const toastIcon = path => `<svg width="16" height="16" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="square" aria-hidden="true"><path d="${path}"/></svg>`;
  const toastSuccessIcon = toastIcon('M3.8 9.4 7.2 12.8 14.2 5.4');
  const toastAlertIcon = toastIcon('M9 4.5v5.2M9 12.9v.6');
  const toastInfoIcon = toastIcon('M9 7.8v5.5M9 4.7v.6');
  const dateLabel = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
  const riskyFileExtension = /\.(?:7z|apk|app|appimage|bat|cab|cmd|com|deb|dmg|exe|gz|iso|jar|js|msi|ps1|rar|rpm|scr|sh|tar|tgz|vbs|xpi|xz|zip|zst)$/i;
  const riskyFileType = /(?:archive|compressed|zip|tar|diskimage|executable|msdownload|android.package)/i;

  function render() {
    return `
      <section class="relay-chat">
        <div class="relay-chat-lobby" data-chat-lobby-view>
          <form class="relay-chat-fields" data-chat-lobby>
            <h2 data-chat-lobby-title tabindex="-1">Start a chat</h2>
            <div class="relay-chat-home-actions" data-chat-home-actions>
              <p class="relay-chat-intro-lead">Chat, pass files, or hop on a call. No account needed.</p>
              <p class="relay-chat-mobile-help">Scan a room invite to join, or scan a PC’s pairing code to open a chat together.</p>
              <button type="button" class="relay-chat-button relay-chat-primary relay-chat-lobby-scan" data-chat-lobby-scan aria-haspopup="dialog">${scanIcon}<span>Scan a code</span></button>
              <div class="relay-chat-create-actions">
                <button type="button" class="relay-chat-button relay-chat-create-direct" data-chat-create-direct>1-to-1 chat</button>
                <button type="button" class="relay-chat-button relay-chat-create" data-chat-create>Create a room</button>
              </div>
            </div>
            <div class="relay-chat-join">
              <label data-chat-invite-entry>Have an invite? <input name="invite" maxlength="2048" placeholder="Invite link, room or pairing code" spellcheck="false" autocomplete="off" aria-describedby="relay-chat-invite-error"></label>
              <div class="relay-chat-invite-summary" data-chat-invite-summary hidden>
                <div class="relay-chat-invite-summary-info">
                  <strong data-chat-invite-summary-text></strong>
                  <span class="relay-chat-invite-detail" data-chat-invite-detail hidden></span>
                </div>
                <button type="button" class="relay-chat-button relay-chat-invite-clear" data-chat-invite-clear aria-label="Clear invite">Clear</button>
              </div>
              <p class="relay-chat-field-error" id="relay-chat-invite-error" data-chat-invite-error role="alert" hidden></p>
              <label data-chat-password-entry>Room encryption password <input name="password" maxlength="128" type="password" placeholder="Optional" autocomplete="off"></label>
              <button type="submit" class="relay-chat-button" data-chat-join>Join</button>
              <button type="button" class="relay-chat-button" data-chat-cancel-invite hidden>Cancel</button>
            </div>
          </form>
          <section class="relay-chat-pairing" data-chat-pair-panel aria-labelledby="relay-chat-pair-title">
            <h2 id="relay-chat-pair-title">Pairing code</h2>
            <div class="relay-chat-pair-details">
              <div class="relay-chat-pair-qr-box" data-chat-pair-preview hidden>
                <div class="relay-chat-pair-qr-wrap">
                  <canvas data-chat-pair-qr role="img" aria-label="PC pairing QR code"></canvas>
                  <button type="button" class="relay-chat-button relay-chat-icon-button relay-chat-pair-refresh" data-chat-pair-refresh aria-label="New pairing code" title="New code">${refreshIcon}</button>
                </div>
                <span class="relay-chat-pair-expiry" data-chat-pair-expiry></span>
              </div>
              <div class="relay-chat-code-row">
                <input data-chat-pair-token readonly aria-label="Pairing code text">
                <button type="button" class="relay-chat-button" data-chat-pair-copy disabled>Copy</button>
              </div>
              <p role="status" data-chat-pair-status></p>
            </div>
          </section>
        </div>

        <div class="relay-chat-room" data-chat-room data-mobile-view="chats" hidden>
          <header class="relay-chat-header">
            <div class="relay-chat-room-heading">
              <h1 class="relay-chat-desktop-title">Relay Chat</h1>
              <button type="button" class="relay-chat-mobile-title" data-chat-nav aria-controls="relay-chat-sheet" aria-haspopup="dialog" aria-expanded="false"><span data-chat-mobile-title># general</span>${chevronIcon}</button>
              <div class="relay-chat-direct-peer" data-chat-direct-peer hidden>
                <button type="button" class="relay-chat-button relay-chat-icon-button relay-chat-direct-back" data-chat-direct-leave aria-label="Leave chat">${backIcon}</button>
                <span class="relay-chat-avatar" data-chat-direct-avatar>?</span>
                <div class="relay-chat-direct-meta">
                  <strong data-chat-direct-name>Waiting for peer</strong>
                  <div class="relay-chat-direct-sub">
                    <span class="relay-chat-direct-status" data-chat-direct-status>Share invite to connect</span>
                    <button type="button" class="relay-chat-direct-verify" data-chat-direct-verify hidden>Unverified</button>
                  </div>
                </div>
              </div>
              <div class="relay-chat-room-meta">
                <p data-chat-connection role="status"></p>
                <details class="relay-chat-security" data-chat-security>
                  <summary>
                    <span class="sr-only">Room security. </span>
                    <span class="relay-chat-security-meter" aria-hidden="true"><i></i><i></i><i></i></span>
                    <span data-chat-security-label></span>
                  </summary>
                  <div class="relay-chat-security-details">
                    <h2>Room security</h2>
                    <p data-chat-security-detail></p>
                    <p>WebRTC encrypts chat, files, and calls in transit and checks for tampering. Compare each person’s unique code in People to verify who is on the other end.</p>
                    <p>Messages stay in this tab. Public Nostr relays help peers connect. Chat, files, and audio go directly between devices, and peers can see each other’s IP addresses.</p>
                    <button type="button" class="relay-chat-button" data-chat-security-password hidden>Add a password</button>
                  </div>
                </details>
              </div>
            </div>
            <div class="relay-chat-direct-controls" data-chat-direct-controls hidden>
              <button type="button" class="relay-chat-button relay-chat-direct-call" data-chat-direct-call disabled>${phoneIcon}<span data-chat-direct-call-label>Call</span></button>
              <button type="button" class="relay-chat-button relay-chat-icon-button relay-chat-direct-call" data-chat-direct-video aria-label="Start video call" title="Start video call" disabled>${cameraIcon}</button>
              <button type="button" class="relay-chat-button relay-chat-icon-button relay-chat-direct-settings-btn" data-chat-direct-settings aria-label="Chat settings" title="Settings" aria-haspopup="dialog">${settingsIcon}</button>
            </div>
            <button type="button" class="relay-chat-button relay-chat-icon-button relay-chat-mobile-shield" data-chat-shield aria-label="Room security: Link only" title="Link only" aria-haspopup="dialog">${shieldIcon}</button>
            <div class="relay-chat-actions">
              <button type="button" class="relay-chat-button relay-chat-icon-button relay-chat-desktop-only" data-chat-room-settings aria-label="Room settings" title="Settings" aria-haspopup="dialog">${settingsIcon}</button>
              <button type="button" class="relay-chat-button relay-chat-desktop-only" data-chat-open-invite aria-haspopup="dialog">Invite people</button>
              <button type="button" class="relay-chat-button relay-chat-desktop-only" data-chat-leave>Leave room</button>
            </div>
          </header>
          <div class="relay-chat-upgrade-notice" data-chat-upgrade-notice hidden>
            <p data-chat-upgrade-description role="status"></p>
            <button type="button" class="relay-chat-button relay-chat-primary" data-chat-upgrade-join>Join protected session</button>
            <button type="button" class="relay-chat-button" data-chat-upgrade-dismiss>Dismiss</button>
          </div>
          <div class="relay-chat-voice-strip" data-chat-voice-strip hidden>
            <button type="button" class="relay-chat-voice-jump" data-chat-voice-current>
              <span class="relay-chat-voice-meter" aria-hidden="true"><span class="relay-chat-voice-level" data-chat-voice-level></span></span>
              <span class="relay-chat-voice-current-label" data-chat-voice-current-label>Voice · Lounge</span>
            </button>
            <div class="relay-chat-voice-strip-actions">
              <button type="button" class="relay-chat-button relay-chat-icon-button" data-chat-strip-mute aria-label="Mute microphone" aria-pressed="false">${micIcon}</button>
              <button type="button" class="relay-chat-button relay-chat-icon-button" data-chat-strip-camera aria-label="Camera" aria-pressed="false" title="Turn camera on" hidden>${cameraIcon}</button>
              <button type="button" class="relay-chat-button relay-chat-icon-button" data-chat-strip-deafen aria-label="Deafen audio" aria-pressed="false" hidden>${volumeIcon}</button>
              <button type="button" class="relay-chat-button" data-chat-strip-play hidden>Enable audio</button>
              <button type="button" class="relay-chat-button relay-chat-danger" data-chat-strip-leave>Leave</button>
            </div>
          </div>
          <div class="relay-chat-layout">
            <div class="relay-chat-conversation" data-chat-text-view>
              <div class="relay-chat-conversation-header"><h3 data-chat-conversation></h3></div>
              <div class="relay-chat-video-stage" data-chat-video-stage hidden>
                <figure data-chat-remote-video-frame hidden>
                  <video data-chat-remote-video autoplay muted playsinline></video>
                  <figcaption data-chat-remote-video-name></figcaption>
                </figure>
                <figure data-chat-local-video-frame hidden>
                  <video data-chat-local-video autoplay muted playsinline></video>
                  <figcaption>You</figcaption>
                </figure>
              </div>
              <div class="relay-chat-timeline" data-chat-timeline role="log" aria-label="Room messages" tabindex="0">
                <div class="relay-chat-empty" data-chat-empty>
                  <div class="relay-chat-empty-content">
                    <span class="relay-chat-empty-icon">${chatIcon}</span>
                    <h3 data-chat-empty-label>No messages yet.</h3>
                    <p data-chat-empty-description>Invite someone to start chatting.</p>
                    <button type="button" class="relay-chat-button relay-chat-primary" data-chat-empty-invite aria-haspopup="dialog">Invite</button>
                    <a class="relay-chat-password-link" href="#relay-chat-sheet" data-chat-add-password aria-haspopup="dialog">Add a password first</a>
                  </div>
                </div>
              </div>
              <form class="relay-chat-compose" data-chat-compose>
                <input type="file" data-chat-file multiple hidden>
                <div class="relay-chat-compose-row">
                  <button type="button" class="relay-chat-button relay-chat-icon-button relay-chat-plus" data-chat-attach aria-label="Attach files" disabled>${clipIcon}</button>
                  <label class="sr-only" for="relay-chat-message">Message</label>
                  <input id="relay-chat-message" data-chat-message maxlength="${messageLimit}" placeholder="Write a message" autocomplete="off" disabled>
                  <button type="submit" class="relay-chat-button relay-chat-send" data-chat-send aria-label="Send message" disabled>${sendIcon}</button>
                </div>
              </form>
            </div>
            <section class="relay-chat-voice-view" data-chat-voice-view hidden>
              <header class="relay-chat-voice-header">
                <button type="button" class="relay-chat-button relay-chat-icon-button relay-chat-mobile-control" data-chat-voice-back aria-label="Back to voice channels">${backIcon}</button>
                <div>
                  <h2 data-chat-voice-title></h2>
                  <span data-chat-voice-count></span>
                  <span data-chat-call-timer hidden>00:00</span>
                </div>
                <span class="relay-chat-connection-chip" data-chat-call-route hidden>Direct</span>
              </header>
              <div class="relay-chat-voice-cards" data-chat-voice-cards></div>
              <div class="relay-chat-voice-controls">
                <div class="relay-chat-actions">
                  <button type="button" class="relay-chat-button relay-chat-primary" data-chat-call>Join voice</button>
                  <button type="button" class="relay-chat-button" data-chat-mute aria-pressed="false" hidden>Mute</button>
                  <button type="button" class="relay-chat-button" data-chat-deafen aria-pressed="false" hidden>Deafen</button>
                  <button type="button" class="relay-chat-button relay-chat-danger" data-chat-call-leave hidden>Leave</button>
                  <button type="button" class="relay-chat-button" data-chat-play hidden>Enable audio</button>
                </div>
                <p data-chat-mic-note>Your microphone is used only after you join.</p>
              </div>
            </section>
            <aside class="relay-chat-people" id="relay-chat-navigation" data-chat-navigation aria-label="Room navigation">
              <div class="relay-chat-drawer-head">
                <h2 data-chat-section-title>People</h2>
                <button type="button" class="relay-chat-button" data-chat-people-invite aria-haspopup="dialog">Invite</button>
              </div>
              <div class="relay-chat-drawer-scroll" data-chat-drawer-scroll>
                <div data-chat-channel-home></div>
                <section class="relay-chat-rail-section" data-room-section="chats" data-chat-channel-section>
                  <h3>Text</h3>
                  <div class="relay-chat-links" data-chat-channels></div>
                  <form class="relay-chat-channel-form" data-chat-channel-form>
                    <label class="sr-only" for="relay-chat-channel-name">Channel name</label>
                    <input id="relay-chat-channel-name" data-chat-channel-name maxlength="24" placeholder="New channel">
                    <button type="submit" class="relay-chat-button" aria-label="Add channel">Add</button>
                  </form>
                </section>
                <section class="relay-chat-rail-section" data-room-section="voice">
                  <h3>Voice</h3>
                  <div class="relay-chat-links" data-chat-voices></div>
                  <div class="relay-chat-voice-directory" data-chat-mobile-voices></div>
                  <p class="relay-chat-voice-privacy">Your microphone is used only after you join.</p>
                </section>
                <section class="relay-chat-rail-section" data-room-section="people">
                  <h3>People <span data-chat-count></span></h3>
                  <ul data-chat-people></ul>
                </section>
                <section class="relay-chat-rail-section relay-chat-transfer-settings" aria-label="File transfers">
                  <h3>File transfers</h3>
                  <ul class="relay-chat-upload-rates" data-chat-upload-rates aria-label="Active uploads"></ul>
                </section>
              </div>
              <section class="relay-chat-rail-section relay-chat-drawer-actions">
                <button type="button" class="relay-chat-button relay-chat-danger" data-chat-drawer-leave>Leave room</button>
              </section>
            </aside>
          </div>
          <nav class="relay-chat-bottom-nav" aria-label="Room views">
            <button type="button" class="relay-chat-button" data-chat-tab="chats" aria-current="true">${chatIcon}<span>Chats</span></button>
            <button type="button" class="relay-chat-button" data-chat-tab="voice">${micIcon}<span>Voice</span></button>
            <button type="button" class="relay-chat-button relay-chat-nav-scan" data-chat-mobile-invite aria-label="Scan a code" aria-haspopup="dialog" aria-expanded="false">${scanIcon}<span>Scan</span></button>
            <button type="button" class="relay-chat-button" data-chat-tab="people">${peopleIcon}<span>People</span></button>
            <button type="button" class="relay-chat-button" data-chat-tab="settings">${settingsIcon}<span>Settings</span></button>
          </nav>
          <div data-chat-audio hidden></div>
        </div>

        <dialog class="relay-chat-scanner" id="relay-chat-sheet" data-chat-scan-panel aria-labelledby="relay-chat-scan-title">
          <div class="relay-chat-sheet-handle" data-chat-sheet-handle aria-hidden="true"></div>
          <header class="relay-chat-scanner-header">
            <h2 id="relay-chat-scan-title"><span class="relay-chat-security-heading-icon">${shieldIcon}</span><span data-chat-scan-title>Scan a code</span></h2>
            <button type="button" class="relay-chat-button" data-chat-scan-close aria-label="Close" autofocus><span>Close</span><span aria-hidden="true">${closeIcon}</span></button>
          </header>
          <div class="relay-chat-scan-preview" data-chat-scan-preview hidden>
            <video data-chat-scan-video playsinline muted hidden></video>
            <div class="relay-chat-viewfinder" aria-hidden="true">
              <span></span><span></span><span></span><span></span>
            </div>
            <p class="relay-chat-scan-guide" data-chat-scan-guide>Point at a room invite, pairing, or verification code.</p>
            <button type="button" class="relay-chat-button relay-chat-scan-zoom" data-chat-scan-zoom aria-label="Toggle camera zoom" hidden>2×</button>
          </div>
          <footer class="relay-chat-scan-footer" data-chat-scan-footer hidden>
            <p role="status" data-chat-scan-status></p>
            <button type="button" class="relay-chat-button" data-chat-scan-paste hidden>Enter a code</button>
          </footer>
          <div class="relay-chat-security-sheet" data-chat-security-panel hidden>
            <ul class="relay-chat-security-options" aria-label="Connection protection">
              <li data-security-option="open">${shieldIcon}<div><strong>Link only</strong><p>Anyone with the invite link can join.</p></div><span class="relay-chat-security-current">Current</span></li>
              <li data-security-option="weak">${shieldIcon}<div><strong>Weak password</strong><p>Short or repetitive passwords are easier to guess.</p></div><span class="relay-chat-security-current">Current</span></li>
              <li data-security-option="strong">${shieldIcon}<div><strong>Secure password</strong><p>A strong shared password protects the extra encryption layer.</p></div><span class="relay-chat-security-current">Current</span></li>
            </ul>
            <p class="relay-chat-security-note">Peers can see each other’s IP addresses. Messages stay in this tab.</p>
            <button type="button" class="relay-chat-button" data-chat-mobile-password hidden>Add a password</button>
          </div>
          <div class="relay-chat-verify-sheet" data-chat-verify-panel hidden>
            <p class="relay-chat-verify-warning" data-chat-verify-warning hidden>Connection keys changed. Compare this code again before trusting this person.</p>
            <p class="relay-chat-verify-note">Compare this unique code with <strong data-chat-verify-peer></strong> on a call or in person. It matches on both devices only if no one is intercepting or tampering with your connection.</p>
            <div class="relay-chat-verify-code-box">
              <span class="relay-chat-verify-code-label">Verification code</span>
              <code class="relay-chat-verify-code" data-chat-verify-code>Preparing…</code>
            </div>
            <canvas class="relay-chat-verify-qr" data-chat-verify-qr role="img" aria-label="Peer verification QR code" hidden></canvas>
            <div class="relay-chat-verify-actions">
              <button type="button" class="relay-chat-button relay-chat-primary" data-chat-verify-confirm disabled>Mark as verified</button>
              <button type="button" class="relay-chat-button" data-chat-verify-scan>${scanIcon}<span>Scan their code</span></button>
              <button type="button" class="relay-chat-button" data-chat-verify-copy disabled>Copy code</button>
            </div>
          </div>
          <div class="relay-chat-channel-sheet" data-chat-channel-panel hidden></div>
          <div class="relay-chat-settings-sheet" data-chat-settings-panel hidden>
            <div class="relay-chat-settings" data-room-section="settings" data-chat-settings-section>
              <form class="relay-chat-rail-section relay-chat-identity" data-chat-identity>
                <h3>Profile</h3>
                <label for="relay-chat-name">Display name
                  <span class="relay-chat-identity-row">
                    <input id="relay-chat-name" data-chat-name maxlength="24" autocomplete="nickname">
                    <button type="submit" class="relay-chat-button">Rename</button>
                  </span>
                </label>
              </form>
              <section class="relay-chat-rail-section relay-chat-preferences" aria-label="Chat preferences">
                <h3>Privacy</h3>
                <label><input type="checkbox" data-chat-auto-images> Auto-receive image previews up to 12 MiB</label>
                <label data-chat-history-option><input type="checkbox" data-chat-history> Share recent channel messages with newcomers</label>
              </section>
              <section class="relay-chat-rail-section relay-chat-preferences" aria-label="Sound">
                <h3>Sound</h3>
                <label><input type="checkbox" data-chat-chime checked> Message chime</label>
              </section>
            </div>
            <div class="relay-chat-settings-sheet-actions">
              <button type="button" class="relay-chat-button" data-chat-settings-invite aria-haspopup="dialog">Share invite</button>
              <button type="button" class="relay-chat-button relay-chat-mobile-control" data-chat-settings-scan>${scanIcon} Scan a code</button>
              <button type="button" class="relay-chat-button relay-chat-danger" data-chat-settings-leave>Leave chat</button>
            </div>
          </div>
          <form class="relay-chat-invite" data-chat-password-panel hidden>
            <p data-chat-password-instructions></p>
            <p>Active calls and file transfers end when you switch.</p>
            <label>Password <input type="password" maxlength="128" autocomplete="new-password" required></label>
            <button type="submit" class="relay-chat-button relay-chat-primary" data-chat-password-submit>Add password</button>
          </form>
          <div class="relay-chat-invite" data-chat-leave-panel hidden>
            <p>Your messages and drafts in this tab will be cleared.</p>
            <button type="button" class="relay-chat-button relay-chat-danger" data-chat-confirm-leave>Leave room</button>
            <button type="button" class="relay-chat-button" data-chat-cancel-leave>Cancel</button>
          </div>
          <div class="relay-chat-invite" data-chat-invite-panel hidden>
            <canvas data-chat-invite-qr role="img" aria-label="Room invite QR code"></canvas>
            <label>Invite link <input data-chat-invite-text type="text" readonly></label>
            <button type="button" class="relay-chat-button relay-chat-primary" data-chat-invite>Copy invite</button>
            <button type="button" class="relay-chat-button relay-chat-mobile-control" data-chat-scan>${scanIcon} Scan a code</button>
          </div>
        </dialog>

        <div class="relay-chat-toasts" data-chat-toasts aria-live="polite" aria-atomic="false"></div>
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

  function isAppUrl(url) {
    const isChatPage = [inviteUrl, productionUrl].some(app =>
      url.origin === app.origin && (url.pathname === app.pathname || url.pathname === `${app.pathname}index.html`));
    const isLegacyPage = url.origin === legacyOrigin && (
      ['/tool-pages/relay-chat/', '/tool-pages/relay-chat/index.html'].includes(url.pathname) ||
      (['/', '/index.html'].includes(url.pathname) && url.searchParams.get('tools') === 'relay-chat')
    );
    return isChatPage || isLegacyPage;
  }

  function parsePairing(value) {
    const raw = value.trim();
    if (raw.toLowerCase().startsWith(pairingPrefix)) {
      const token = raw.slice(pairingPrefix.length).replaceAll('-', '').toLowerCase();
      return roomPattern.test(token) ? token : '';
    }
    try {
      const url = new URL(raw, window.location.href);
      if (!isAppUrl(url)) return '';
      const params = new URLSearchParams(url.hash.slice(1));
      const token = (params.get('pair') || '').replaceAll('-', '').toLowerCase();
      return roomPattern.test(token) ? token : '';
    } catch {
      return '';
    }
  }

  function parseInvite(value) {
    const raw = value.trim();
    const bare = raw.toLowerCase();
    if (roomPattern.test(bare)) return { code: bare, protectedRoom: false, direct: false };
    try {
      const url = new URL(raw, window.location.href);
      if (!isAppUrl(url)) return null;
      const params = new URLSearchParams(url.hash.slice(1));
      const code = (params.get('room') || '').trim().toLowerCase();
      if (roomPattern.test(code)) {
        return { code, protectedRoom: params.get('protected') === '1', direct: params.get('mode') === 'direct' };
      }
    } catch {}
    return null;
  }

  function inspectInviteInput(value) {
    const raw = value.trim();
    if (!raw) return { kind: 'empty' };
    const invite = parseInvite(raw);
    if (invite) {
      const modeLabel = invite.direct ? 'Direct chat' : 'Room chat';
      return {
        kind: 'invite',
        invite,
        summary: `${modeLabel} · room ${invite.code.slice(0, 4)}…`,
        detail: invite.protectedRoom ? 'Password required' : ''
      };
    }
    const pairToken = parsePairing(raw);
    if (pairToken) {
      return {
        kind: 'pairing',
        token: pairToken,
        summary: `PC pairing · code ${pairToken.slice(0, 4)}…`,
        detail: ''
      };
    }
    if (raw.toLowerCase().startsWith(pairingPrefix)) {
      return { kind: 'error', error: 'Malformed pairing code. Check that you copied the full code.' };
    }
    if (raw.includes('://') || raw.startsWith('#') || raw.startsWith('/') || /(?:^|[?#&])(?:room|pair)=/i.test(raw)) {
      try {
        const url = new URL(raw, window.location.href);
        if (!isAppUrl(url)) {
          return { kind: 'error', error: 'Unrecognized link. Paste a Relay Chat invite link.' };
        }
        const params = new URLSearchParams(url.hash.slice(1));
        if (params.has('pair')) {
          return { kind: 'error', error: 'Malformed pairing link. Check that you copied the full code.' };
        }
        const code = (params.get('room') || '').trim();
        if (!code) {
          return { kind: 'error', error: 'Malformed invite link: missing room code.' };
        }
        return { kind: 'error', error: 'Malformed invite link: room code must be 32 hex characters.' };
      } catch {
        return { kind: 'error', error: 'Malformed invite link. Paste a valid Relay Chat invite URL.' };
      }
    }
    if (/^[a-f0-9-]+$/i.test(raw)) {
      return { kind: 'error', error: 'Room or pairing code must be 32 hex characters.' };
    }
    return { kind: 'error', error: 'Enter a valid Relay Chat invite link, room code, or pairing code.' };
  }

  function parseVerifyCode(value) {
    const match = /^relay-chat-verify:([a-f0-9]{32}):([a-f0-9]{64})$/i.exec(value.trim());
    return match ? { roomCode: match[1].toLowerCase(), digest: match[2].toLowerCase() } : null;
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
    const lobbyView = get('lobby-view');
    const roomView = get('room');
    const timeline = get('timeline');
    const empty = get('empty');
    const composer = get('message');
    const status = get('status');
    const scanPanel = get('scan-panel');
    const inviteField = lobby.elements.invite;
    const passwordField = lobby.elements.password;
    const state = new URLSearchParams(window.location.hash.slice(1));
    let directInvite = roomPattern.test(state.get('room') || '');
    const initialPair = (state.get('pair') || '').replaceAll('-', '').toLowerCase();
    const hasInitialPair = !directInvite && roomPattern.test(initialPair);
    let active;
    let verifyCopyTimer;
    let pairCopyTimer;
    let connectToastTimer;
    let toastSequence = 0;
    const activeToasts = new Map();
    let audioContext;
    let pairController;
    let pairClock;
    let scanController;
    let verifyScanPeer;
    let activeModal = 'none';
    let modalTrigger;
    let cameraZoom;
    let openReactions;
    const narrow = matchMedia('(width < 768px)');
    const touchReactions = matchMedia('(hover: none)');
    const nickname = () => {
      try { return localStorage.getItem('relay-chat-name')?.trim().slice(0, 24) || ''; } catch { return ''; }
    };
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
    function inferToastTone(message) {
      if (/^verified\b/i.test(message) || /connected$/i.test(message)) return 'success';
      if (/^security warning:/i.test(message)) return 'error';
      if (/could not|unavailable|full|denied|try again|check that/i.test(message)) return 'warning';
      if (/connecting/i.test(message)) return 'loading';
      return 'info';
    }

    function toastVisual(tone) {
      if (tone === 'loading') return '<span class="relay-chat-toast-spinner" aria-hidden="true"></span>';
      if (tone === 'success') return toastSuccessIcon;
      if (tone === 'warning' || tone === 'error') return toastAlertIcon;
      return toastInfoIcon;
    }

    function dismissToast(id) {
      const entry = activeToasts.get(id);
      if (!entry) return;
      clearTimeout(entry.timer);
      activeToasts.delete(id);
      const { element } = entry;
      if (!element.isConnected) return;
      element.dataset.closing = 'true';
      element.dataset.open = 'false';
      const cleanup = () => element.remove();
      element.addEventListener('transitionend', cleanup, { once: true });
      setTimeout(cleanup, 260);
    }

    function clearToasts() {
      clearTimeout(connectToastTimer);
      connectToastTimer = undefined;
      for (const id of [...activeToasts.keys()]) dismissToast(id);
    }

    function pushToast(message, { id, tone = 'info', duration } = {}) {
      if (!message) {
        if (id) dismissToast(id);
        return;
      }
      const key = id || `toast-${++toastSequence}`;
      const existing = activeToasts.get(key);
      const life = duration ?? (tone === 'loading' ? 0 : tone === 'warning' || tone === 'error' ? 5500 : 3200);
      if (existing) {
        clearTimeout(existing.timer);
        existing.element.dataset.tone = tone;
        existing.element.setAttribute('role', tone === 'warning' || tone === 'error' ? 'alert' : 'status');
        existing.icon.innerHTML = toastVisual(tone);
        existing.text.textContent = message;
        if (life > 0) existing.timer = setTimeout(() => dismissToast(key), life);
        return;
      }
      while (activeToasts.size >= 3) {
        const oldest = [...activeToasts.entries()].find(([, item]) => item.element.dataset.tone !== 'loading')?.[0]
          ?? activeToasts.keys().next().value;
        dismissToast(oldest);
      }
      const element = node('div', 'relay-chat-toast');
      element.dataset.tone = tone;
      element.dataset.open = 'false';
      element.setAttribute('role', tone === 'warning' || tone === 'error' ? 'alert' : 'status');
      const icon = node('span', 'relay-chat-toast-icon');
      icon.innerHTML = toastVisual(tone);
      const text = node('span', 'relay-chat-toast-message', message);
      const close = button('');
      close.className = 'relay-chat-toast-close';
      close.innerHTML = closeIcon;
      close.setAttribute('aria-label', 'Dismiss notification');
      close.addEventListener('click', () => dismissToast(key));
      element.append(icon, text, close);
      get('toasts').append(element);
      requestAnimationFrame(() => {
        if (activeToasts.get(key)?.element === element) element.dataset.open = 'true';
      });
      const timer = life > 0 ? setTimeout(() => dismissToast(key), life) : undefined;
      activeToasts.set(key, { element, icon, text, timer });
    }

    const report = (message, tone) => {
      clearTimeout(connectToastTimer);
      connectToastTimer = undefined;
      if (!active) {
        status.textContent = message;
        return;
      }
      status.textContent = '';
      if (!message) {
        dismissToast('status');
        return;
      }
      const resolvedTone = tone || inferToastTone(message);
      pushToast(message, { id: resolvedTone === 'loading' ? 'status' : undefined, tone: resolvedTone });
    };

    function setInviteError(message) {
      const error = get('invite-error');
      error.textContent = message;
      error.hidden = !message;
      if (message) inviteField.setAttribute('aria-invalid', 'true');
      else inviteField.removeAttribute('aria-invalid');
    }

    function syncInviteState({ showError = false } = {}) {
      const parsedState = inspectInviteInput(inviteField.value);
      const ready = parsedState.kind === 'invite' || parsedState.kind === 'pairing';
      const summary = get('invite-summary');
      const detail = get('invite-detail');
      const join = get('join');
      const needsPassword = Boolean(
        parsedState.kind === 'invite' && parsedState.invite.protectedRoom ||
        directInvite && passwordField.required
      );
      const directMode = Boolean(parsedState.kind === 'invite' && parsedState.invite.direct);

      lobbyView.toggleAttribute('data-invite-ready', ready);
      get('invite-entry').hidden = directInvite || ready;
      summary.hidden = !ready;
      if (ready) {
        get('invite-summary-text').textContent = parsedState.summary;
        detail.textContent = parsedState.detail || '';
        detail.hidden = !parsedState.detail;
        get('invite-clear').hidden = directInvite;
        setInviteError('');
      } else {
        get('invite-summary-text').textContent = '';
        detail.textContent = '';
        detail.hidden = true;
        if (parsedState.kind === 'empty') setInviteError('');
        else if (showError || !get('invite-error').hidden) setInviteError(parsedState.error);
      }

      get('password-entry').hidden = parsedState.kind === 'pairing' || (directInvite && !needsPassword);
      passwordField.required = needsPassword;
      passwordField.placeholder = needsPassword ? 'Required for this chat' : 'Optional';

      join.classList.toggle('relay-chat-primary', directInvite || ready);
      join.textContent = parsedState.kind === 'pairing'
        ? 'Pair & join'
        : (directInvite || ready ? (directMode ? 'Join chat' : 'Join room') : 'Join');
      return parsedState;
    }

    function showLobby(invited, needsPassword = false, directMode = false) {
      directInvite = invited;
      if (invited) closePairing();
      lobbyView.toggleAttribute('data-invited', invited);
      get('lobby-title').textContent = invited
        ? (directMode ? 'You have been invited to a 1-to-1 chat.' : 'You have been invited to a room.')
        : 'Start a chat';
      get('home-actions').hidden = invited;
      get('pair-panel').hidden = invited;
      get('cancel-invite').hidden = !invited;
      passwordField.required = needsPassword;
      syncInviteState();
    }

    let invitePasted = false;
    inviteField.addEventListener('paste', () => {
      invitePasted = true;
    }, options);
    inviteField.addEventListener('input', () => {
      const wasPasted = invitePasted;
      invitePasted = false;
      report('');
      syncInviteState({ showError: wasPasted || !get('invite-error').hidden });
    }, options);
    inviteField.addEventListener('blur', () => {
      if (inviteField.value.trim()) syncInviteState({ showError: true });
    }, options);
    get('invite-clear').addEventListener('click', () => {
      inviteField.value = '';
      passwordField.value = '';
      report('');
      syncInviteState();
      inviteField.focus();
    }, options);

    if (directInvite) {
      inviteField.value = window.location.href;
      showLobby(true, state.get('protected') === '1', state.get('mode') === 'direct');
    } else if (hasInitialPair) {
      const url = new URL(window.location.href);
      const params = new URLSearchParams(url.hash.slice(1));
      params.delete('pair');
      url.hash = params.toString();
      history.replaceState(history.state, '', url);
    }

    get('cancel-invite').addEventListener('click', () => {
      const url = new URL(window.location.href);
      const params = new URLSearchParams(url.hash.slice(1));
      if (roomPattern.test(params.get('room') || '')) {
        params.delete('room');
        params.delete('mode');
        params.delete('protected');
        url.hash = params.toString();
        history.replaceState(history.state, '', url);
      }
      inviteField.value = '';
      passwordField.value = '';
      report('');
      showLobby(false);
      void startPairing();
      get('lobby-title').focus();
    }, options);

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
        ...(current.camera && { camera: current.camera.id }),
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
      if (current.pairingReceipt?.peerId === id) {
        broadcast(current, { kind: 'pairing-ready', nonce: current.pairingReceipt.nonce }, id);
        current.pairingReceipt = undefined;
      }
      if (!current.direct && get('history').checked) {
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
      if (current.direct) return current.directPeer || '';
      return current.conversation.startsWith('dm/') ? current.conversation.slice(3) : '';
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
        if (activeModal === 'channels') closeModal(false);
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

    function setMobileView(view) {
      roomView.dataset.mobileView = view;
      const tab = view === 'call' ? 'voice' : view;
      for (const button of root.querySelectorAll('[data-chat-tab]')) {
        if (button.dataset.chatTab === tab) button.setAttribute('aria-current', 'true');
        else button.removeAttribute('aria-current');
      }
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

    function updateCallBar(current) {
      if (current.direct) {
        get('voice-strip').hidden = !current.call;
        return;
      }
      const view = roomView.dataset.mobileView;
      const showingVoice = narrow.matches ? view === 'voice' || view === 'call' : Boolean(current.voiceView);
      get('voice-strip').hidden = !current.call || showingVoice;
    }

    function updateCallTimer(current) {
      if (!current.callStarted) return;
      const seconds = Math.floor((performance.now() - current.callStarted) / 1000);
      const minutes = String(Math.floor(seconds / 60)).padStart(2, '0');
      const clock = `${minutes}:${String(seconds % 60).padStart(2, '0')}`;
      get('call-timer').textContent = clock;
      if (current.direct && current.call) {
        const peer = current.directPeer ? current.peers.get(current.directPeer) : undefined;
        const prefix = peer?.call ? 'On call' : 'Calling';
        const state = peer?.call ? (peer.muted ? ` · ${peer.name} muted` : peer.speaking ? ` · ${peer.name} speaking` : '') : '';
        get('voice-current-label').textContent = `${prefix} · ${clock}${state}`;
      }
    }

    function drawVoice(current) {
      const selected = current.voiceView || current.voice || voiceChannels[0];
      const connected = Boolean(current.call && current.voice === selected);
      const inChannel = [...current.peers.values()].filter(peer => peer.call && peer.voice === selected);
      const count = inChannel.length + Number(connected);
      get('voice-title').textContent = selected;
      get('voice-count').textContent = `Voice · ${count} in channel`;
      const callButton = get('call');
      callButton.disabled = !current.transport || current.startingVoice;
      callButton.textContent = current.stream ? 'Switch to this channel' : 'Join voice';
      callButton.hidden = connected;
      get('call-leave').hidden = !connected;
      get('mic-note').hidden = connected;
      get('voice-count').hidden = connected;
      get('call-timer').hidden = !connected;
      get('call-route').hidden = !connected;
      get('voice-view').dataset.connected = String(connected);
      updateCallTimer(current);
      const muteButton = get('mute');
      const deafenButton = get('deafen');
      muteButton.hidden = deafenButton.hidden = !connected;
      muteButton.setAttribute('aria-pressed', String(Boolean(current.muted)));
      deafenButton.setAttribute('aria-pressed', String(Boolean(current.deafened)));

      updateCallBar(current);
      if (current.direct) {
        if (!current.call) get('voice-current-label').textContent = 'Call';
        const stripDeafen = get('strip-deafen');
        stripDeafen.hidden = false;
        stripDeafen.innerHTML = current.deafened ? volumeMutedIcon : volumeIcon;
        stripDeafen.setAttribute('aria-pressed', String(Boolean(current.deafened)));
        stripDeafen.setAttribute('aria-label', current.deafened ? 'Undeafen audio' : 'Deafen audio');
        get('strip-leave').textContent = 'End';
      } else {
        get('strip-deafen').hidden = true;
        get('strip-play').hidden = true;
        get('voice-current-label').textContent = `Voice · ${current.voice ?? ''}`;
        get('strip-leave').textContent = 'Leave';
      }
      const stripMute = get('strip-mute');
      stripMute.innerHTML = current.muted ? micMutedIcon : micIcon;
      stripMute.setAttribute('aria-label', current.muted ? 'Unmute microphone' : 'Mute microphone');
      stripMute.setAttribute('aria-pressed', String(Boolean(current.muted)));
      drawDirectVideo(current);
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
        if (present) {
          const meter = node('meter', 'relay-chat-participant-level');
          meter.max = 1;
          meter.value = person.muted ? 0 : (person.audioLevel || 0);
          meter.setAttribute('aria-label', `Microphone level for ${self ? 'you' : display}`);
          person.levelMeter = meter;
          card.append(meter);
        } else {
          person.levelMeter = null;
        }
        return card;
      });
      get('voice-cards').replaceChildren(...cards);
    }

    function noteUnread(current, key) {
      if (current.voiceView || key !== current.conversation || (narrow.matches && roomView.dataset.mobileView !== 'chats')) {
        current.unread.set(key, (current.unread.get(key) || 0) + 1);
        drawPeople(current);
      }
    }

    function peerVerifyStatus(peer) {
      if (peer.tampered) return { state: 'tampered', label: 'Key changed' };
      if (peer.verified) return { state: 'verified', label: 'Verified' };
      return { state: 'unverified', label: 'Unverified' };
    }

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
        statusNode.textContent = peer.call ? 'In call' : 'Online';
        statusNode.dataset.state = peer.call ? 'call' : 'online';
        const { state, label: verifyLabel } = peerVerifyStatus(peer);
        verifyBtn.hidden = false;
        verifyBtn.textContent = verifyLabel;
        verifyBtn.dataset.verifyState = state;
        verifyBtn.setAttribute('aria-label', `${verifyLabel}. Open verification code for ${peer.name}`);
      } else {
        statusNode.textContent = current.directName ? 'Offline · Waiting' : 'Share invite';
        statusNode.dataset.state = 'waiting';
        verifyBtn.hidden = true;
      }
      const callBtn = get('direct-call');
      callBtn.hidden = Boolean(current.call);
      callBtn.disabled = !current.transport || !peer || current.startingVoice;
      const incoming = Boolean(peer?.call && !current.call);
      callBtn.dataset.incoming = String(incoming);
      callBtn.classList.toggle('relay-chat-primary', Boolean(peer && !current.call));
      get('direct-call-label').textContent = incoming ? 'Join call' : 'Call';
      const videoBtn = get('direct-video');
      const videoLabel = incoming ? 'Join with video' : 'Start video call';
      videoBtn.hidden = callBtn.hidden;
      videoBtn.disabled = callBtn.disabled;
      videoBtn.dataset.incoming = String(incoming && Boolean(peer.camera));
      videoBtn.setAttribute('aria-label', videoLabel);
      videoBtn.title = videoLabel;
      get('open-invite').textContent = 'Invite';
      get('leave').textContent = 'Leave chat';
      get('confirm-leave').textContent = 'Leave chat';
    }

    function drawPeople(current) {
      let unreadChannels = false;
      let unreadPeople = false;
      for (const key of current.unread.keys()) {
        unreadChannels ||= key.startsWith('room/');
        unreadPeople ||= key.startsWith('dm/');
        if (unreadChannels && unreadPeople) break;
      }
      for (const [tab, label, unread] of [['chats', 'Chats', unreadChannels], ['people', 'People', unreadPeople]]) {
        const button = root.querySelector(`[data-chat-tab="${tab}"]`);
        button.toggleAttribute('data-unread', unread);
        if (unread) button.setAttribute('aria-label', `${label}, unread messages`);
        else button.removeAttribute('aria-label');
      }

      const list = get('people');
      const items = [];
      const selfRow = node('li', 'relay-chat-person-self');
      const selfInfo = node('div', 'relay-chat-person-info');
      selfInfo.append(node('span', 'relay-chat-person-name', 'You'), node('span', 'relay-chat-person-sub', current.name));
      selfRow.append(node('span', 'relay-chat-avatar', (Array.from(current.name)[0] || '?').toUpperCase()), selfInfo);
      if (current.call) {
        selfRow.append(node('span', 'relay-chat-voice-label', current.muted ? `${current.voice || 'Voice'} · Muted` : (current.voice || 'In audio')));
      }
      items.push(selfRow);

      for (const [id, peer] of current.peers) {
        const row = node('li');
        const info = node('div', 'relay-chat-person-info');
        const sub = node('span', 'relay-chat-person-sub');
        const { state, label } = peerVerifyStatus(peer);
        const verifyTag = node('span', 'relay-chat-verify-state', label);
        verifyTag.dataset.verifyState = state;
        sub.append(verifyTag);
        if (peer.call) {
          sub.append(node('span', 'relay-chat-voice-inline', ` · ${peer.voice || 'Voice'}${peer.muted ? ' · Muted' : ''}`));
        }
        info.append(linkTo(current, dm(id), peer.name), sub);
        const action = button(peer.verified ? 'Code' : 'Verify');
        action.classList.add('relay-chat-verify-btn');
        action.dataset.verifyState = state;
        action.setAttribute('aria-haspopup', 'dialog');
        action.setAttribute('aria-label', peer.verified ? `View verification code for ${peer.name}` : `Verify ${peer.name}`);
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
      list.replaceChildren(...items);
      const count = current.peers.size;
      const peopleCount = count + 1;
      const solo = count === 0;
      const directPeer = current.directPeer ? current.peers.get(current.directPeer) : undefined;
      if (roomView.dataset.mobileView === 'people') get('section-title').textContent = `People · ${peopleCount}`;
      if (current.direct) {
        get('empty-label').textContent = solo ? 'Waiting for your peer' : `Connected with ${directPeer?.name || 'your peer'}`;
        get('empty-description').textContent = solo
          ? 'Share the invite link or QR code to start a 1-to-1 chat.'
          : 'Send a message, share a file, or tap Call.';
        get('empty-invite').textContent = 'Share invite';
        get('empty-invite').hidden = !solo;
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
      get('security-password').hidden = get('mobile-password').hidden = Boolean(current.password) || !current.transport;
      drawMobileSecurity(current);
      const historyOn = get('history').checked;
      get('count').textContent = String(peopleCount);
      get('connection').textContent = historyOn ? `${peopleCount} online · History on` : `${peopleCount} online`;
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
        group.append(linkTo(current, `voice/${channel}`, channel));
        for (const peer of current.peers.values()) {
          if (peer.call && peer.voice === channel) group.append(node('span', 'relay-chat-voice-member', peer.muted ? `${peer.name} · muted` : peer.name));
        }
        if (current.call && current.voice === channel) group.append(node('span', 'relay-chat-voice-member', current.muted ? `${current.name} · you · muted` : `${current.name} · you`));
        return group;
      }));
      get('mobile-voices').replaceChildren(...voiceChannels.map(channel => {
        const joined = Boolean(current.call && current.voice === channel);
        const count = [...current.peers.values()].filter(peer => peer.call && peer.voice === channel).length + Number(joined);
        const card = node('article', 'relay-chat-voice-directory-card');
        const name = node('h3', '', channel);
        const join = button(joined ? 'Open call' : 'Join');
        join.setAttribute('aria-label', joined ? `Open ${channel} call` : `Join ${channel}`);
        join.disabled = !current.transport || current.startingVoice;
        join.addEventListener('click', () => {
          showVoice(current, channel);
          get('voice-back').focus({ preventScroll: true });
          if (!joined) void joinVoice(current, channel);
        });
        card.append(name, node('p', '', `${count} ${count === 1 ? 'member' : 'members'}`), join);
        return card;
      }));
      drawVoice(current);
      drawDirectHeader(current);
      get('attach').disabled = !current.transport || (current.direct ? !directPeer : (direct ? !current.peers.has(direct) : !count));
    }

    function updateSend(current) {
      get('send').disabled = composer.disabled || !composer.value.trim() || Boolean(current?.sending);
    }

    composer.addEventListener('input', () => updateSend(active), options);

    function securityLevel(password) {
      if (!password) return { mode: 'open', label: 'Link only' };
      const shortOrRepetitive = [...password].length < 15 || /^(.{1,8})\1+$/su.test(password);
      return shortOrRepetitive
        ? { mode: 'weak', label: 'Weak password' }
        : { mode: 'strong', label: 'Secure password' };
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
      get('security-detail').textContent = mode === 'open'
        ? 'Anyone with the invite link can join. Add a password to encrypt chat, files, and supported calls with separate keys.'
        : mode === 'weak'
        ? 'This room uses a separate layer of encryption. Short or repetitive passwords are easier to guess.'
        : 'This room uses a separate layer of encryption for chat, files, and supported calls.';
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
      if (row.dataset.messageDate) {
        let previousDate;
        for (const item of timeline.children) {
          if (item.dataset.conversation !== conversation || !item.dataset.messageDate) continue;
          item.firstElementChild.hidden = item.dataset.messageDate === previousDate;
          previousDate = item.dataset.messageDate;
        }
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
      const date = dateLabel.format(new Date(clock.iso));
      row.dataset.messageDate = date;
      const divider = node('div', 'relay-chat-divider relay-chat-date', date);
      row.append(divider, author);
      return row;
    }

    function showReactions(row) {
      const previous = openReactions;
      previous?.removeAttribute('data-reactions-open');
      openReactions = row === previous ? undefined : row;
      openReactions?.setAttribute('data-reactions-open', '');
    }

    root.addEventListener('click', event => {
      if (openReactions && !openReactions.contains(event.target)) showReactions();
      const security = get('security');
      if (security.open && !security.contains(event.target)) security.open = false;
    }, options);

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
      const isOwn = !earlier && author === current.transport?.id;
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
      row.tabIndex = 0;
      row.addEventListener('click', event => {
        if ((narrow.matches || touchReactions.matches) && !event.target.closest('button')) showReactions(row);
      });
      const pills = node('div', 'relay-chat-reactions');
      const pad = node('div', 'relay-chat-reaction-pad');
      pad.setAttribute('role', 'group');
      pad.setAttribute('aria-label', 'Add a reaction');
      const votes = reactions.map(() => new Set());
      function toggleReaction(index) {
        if (current !== active || !current.transport) return;
        const self = current.transport.id;
        const selected = !votes[index].has(self);
        const packet = { kind: 'reaction', author, id, index, selected };
        updateReaction(current, packet, self);
        const target = conversation === 'direct'
          ? current.directPeer
          : (conversation.startsWith('dm/') ? conversation.slice(3) : undefined);
        if (!target || current.peers.has(target)) {
          broadcast(current, { ...packet, ...(target && { to: target }) }, target);
        }
      }
      const buttons = reactions.map(([emoji, label], index) => {
        const element = button(emoji);
        element.setAttribute('aria-label', label);
        element.setAttribute('aria-pressed', 'false');
        element.addEventListener('click', () => toggleReaction(index));
        pad.append(element);
        return element;
      });
      row.append(pills, pad);
      current.messages.set(id, { author, votes, buttons, pills, counted: new Map(), toggleReaction, row, conversation });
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
      if (!message || message.author !== author) return;
      if (message.conversation === 'direct' && reactor !== current.transport?.id && reactor !== current.directPeer) return;
      if (message.conversation.startsWith('dm/') && reactor !== current.transport?.id &&
          message.conversation !== dm(reactor)) return;
      const votes = message.votes[index];
      if (selected) votes.add(reactor);
      else votes.delete(reactor);
      const pressed = String(votes.has(current.transport?.id));
      message.buttons[index].setAttribute('aria-pressed', pressed);
      let pill = message.counted.get(index);
      if (!pill && votes.size) {
        const [emoji, label] = reactions[index];
        pill = button(emoji);
        pill.setAttribute('aria-label', label);
        pill.addEventListener('click', () => message.toggleReaction(index));
        message.counted.set(index, pill);
        message.pills.append(pill);
      }
      if (!pill) return;
      pill.textContent = `${reactions[index][0]} ${votes.size}`;
      pill.hidden = !votes.size;
      pill.setAttribute('aria-pressed', pressed);
    }

    function formatSize(size) {
      const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
      const power = size ? Math.min(units.length - 1, Math.floor(Math.log(size) / Math.log(1024))) : 0;
      return `${sizeFormat.format(size / 1024 ** power)} ${units[power]}`;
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
        if (active !== current || download.disabled) return;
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
        if (active !== current) return;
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
        if (active !== current || !pull || !transfer?.canCancel) return;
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

    function paintFile(current, file) {
      file.ready = current.fileSources.has(file.fileId) || [...file.sources].some(id => current.peers.get(id)?.fileReceive);
      file.download.disabled = Boolean(file.intent) || !file.ready;
      if (!file.intent) file.detail.textContent = file.error || (file.ready ? '' : 'Waiting for a device with this file.');
      if (file.batch) paintFileBatch(current, file.batch);
    }

    function downloadFile(file, source) {
      source.url ??= URL.createObjectURL(source.blob);
      downloadLink(file.name, source.url);
    }

    function downloadLink(name, url) {
      const link = node('a');
      link.href = url;
      link.download = name;
      document.body.append(link);
      link.click();
      link.remove();
    }

    function discardSource(source) {
      if (source.url) URL.revokeObjectURL(source.url);
      void source.writer?.discard?.();
    }

    function queueFile(current, file, intent) {
      if (file.intent || current.fileSources.has(file.fileId)) return;
      file.intent = intent;
      file.error = '';
      file.attempted = new Set();
      file.detail.textContent = 'Waiting for a file connection…';
      paintFile(current, file);
    }

    function startFilePulls(current) {
      if (active !== current || !current.transport) return;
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
      if (!file || active !== current) return;
      file.attempted.add(source);
      file.error = message;
      if (cancelled || ![...file.sources].some(id => current.peers.get(id)?.fileReceive !== false &&
          current.peers.has(id) && !file.attempted.has(id))) {
        file.intent = undefined;
        paintFile(current, file);
      }
      startFilePulls(current);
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
          preview: file.intent !== 'batch' && current.fileTools.isImagePreview(file.mimeType, size)
        });
        if (active !== current || current.filePulls.get(source) !== pull) {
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

    function finishFile(current, peer, direction, message, { blob, writer, fileId, integrity } = {}) {
      if (direction === 'send') {
        removeUpload(current, peer);
        const next = current.fileRequests.get(peer);
        current.fileRequests.delete(peer);
        if (active === current) {
          if (next) serveFileRequest(current, peer, next);
          trimFileCache(current);
        }
        return;
      }
      const pull = current.filePulls.get(peer);
      if (active !== current || !pull || (fileId && fileId !== pull.file.fileId)) {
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

    function clearAudio(peer) {
      peer.remoteMeter?.disconnect();
      peer.remoteMeter = null;
      peer.audioLevel = 0;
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
      if (current.direct && id === current.directPeer) syncCamera(current, id, peer);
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
        peer.remoteMeter = createVoiceMeter(peer.remoteStream);
        void audio.play().catch(() => {
          if (active !== current || peer.audio !== audio) return;
          get('play').hidden = false;
          if (current.direct) get('strip-play').hidden = false;
        });
      }
    }

    function drawDirectVideo(current) {
      const peer = current.peers.get(current.directPeer);
      const activeCall = current.direct && Boolean(current.call);
      const local = activeCall ? current.camera?.stream : null;
      const remote = activeCall && peer?.call && peer.camera
        ? [peer.video, peer.pendingVideo].find(video => video?.call === peer.call && video.camera === peer.camera &&
            video.stream.getVideoTracks().some(track => track.readyState === 'live'))?.stream
        : null;
      for (const [side, stream] of [['local', local], ['remote', remote]]) {
        const video = get(`${side}-video`);
        if (video.srcObject !== (stream || null)) video.srcObject = stream || null;
        get(`${side}-video-frame`).hidden = !stream;
      }
      get('video-stage').hidden = !local && !remote;
      if (remote) get('remote-video-name').textContent = peer.name;
      const toggle = get('strip-camera');
      toggle.hidden = !activeCall;
      toggle.disabled = Boolean(current.cameraRequest);
      toggle.setAttribute('aria-pressed', String(Boolean(local)));
      toggle.title = local ? 'Turn camera off' : 'Turn camera on';
    }

    function syncCamera(current, id, peer) {
      const target = current.call && peer.call ? current.camera : undefined;
      if (target === peer.cameraTarget) return;
      peer.cameraTarget = target;
      const transport = current.transport;
      const call = current.call;
      // Remove the previous stream before adding its replacement, even during renegotiation.
      peer.cameraSync = (peer.cameraSync || Promise.resolve()).then(async () => {
        if (target !== peer.cameraTarget) return;
        if (peer.sentCamera) {
          const previous = peer.sentCamera;
          peer.sentCamera = undefined;
          await transport.removeCamera(previous.stream, id);
        }
        if (!target || target !== peer.cameraTarget || current !== active ||
            transport !== current.transport || call !== current.call || current.peers.get(id) !== peer) return;
        await transport.addCamera(target.stream, id, call, target.id);
        peer.sentCamera = target;
      }).catch(() => {
        if (target && target === peer.cameraTarget && current === active && call === current.call) {
          report('Video could not connect to your peer.');
        }
      });
    }

    function useCamera(current, stream) {
      current.camera = { stream, id: crypto.randomUUID() };
      current.videoSession = true;
      stream.getVideoTracks()[0].addEventListener('ended', () => {
        if (active === current && current.camera?.stream === stream) turnOffCamera(current);
      }, { once: true });
    }

    function turnOffCamera(current, announce = true) {
      current.cameraRequest = undefined;
      current.camera?.stream.getTracks().forEach(track => track.stop());
      current.camera = undefined;
      const peer = current.peers.get(current.directPeer);
      if (peer && current.transport) syncCamera(current, current.directPeer, peer);
      if (announce) {
        profile(current);
        drawDirectVideo(current);
      }
    }

    async function toggleCamera(current) {
      if (!current?.direct || !current.call || current.cameraRequest) return;
      if (current.camera) {
        turnOffCamera(current);
        return;
      }
      const request = {};
      current.cameraRequest = request;
      drawDirectVideo(current);
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        if (active !== current || current.cameraRequest !== request) {
          stream.getTracks().forEach(track => track.stop());
          return;
        }
        useCamera(current, stream);
        const peer = current.peers.get(current.directPeer);
        profile(current);
        if (peer) syncCamera(current, current.directPeer, peer);
      } catch {
        if (active === current && current.cameraRequest === request) report('Could not access your camera. Check browser permissions.');
      } finally {
        if (active === current && current.cameraRequest === request) {
          current.cameraRequest = undefined;
          drawDirectVideo(current);
        }
      }
    }

    function stopVoice(current, announce = true) {
      turnOffCamera(current, false);
      current.videoSession = false;
      const stream = current.stream;
      current.stream = null;
      current.call = null;
      current.callStarted = null;
      clearInterval(current.callClock);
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
      drawDirectVideo(current);
      get('mute').hidden = get('deafen').hidden = get('play').hidden = get('strip-play').hidden = true;
      if (announce && current.transport) {
        profile(current);
        drawPeople(current);
      } else {
        drawVoice(current);
      }
    }

    function createVoiceMeter(stream) {
      try {
        audioContext ??= new AudioContext();
        void audioContext.resume().catch(() => {});
        const source = audioContext.createMediaStreamSource(stream);
        const analyser = audioContext.createAnalyser();
        source.connect(analyser);
        const samples = new Float32Array(analyser.fftSize);
        return {
          read() {
            analyser.getFloatTimeDomainData(samples);
            return Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length);
          },
          disconnect() { source.disconnect(); analyser.disconnect(); }
        };
      } catch {
        return null;
      }
    }

    function meterVoice(current, stream) {
      const mic = createVoiceMeter(stream);
      let lastVoice = 0;
      const timer = setInterval(() => {
        if (current !== active || !current.stream) return;
        const level = mic?.read() || 0;
        current.audioLevel = current.muted ? 0 : Math.min(1, level * 5);
        if (level > .025) lastVoice = performance.now();
        const speaking = !current.muted && lastVoice > 0 && performance.now() - lastVoice < 350;
        get('voice-level').style.width = `${Math.round(current.audioLevel * 100)}%`;
        if (current.levelMeter) current.levelMeter.value = current.audioLevel;
        for (const peer of current.peers.values()) {
          peer.audioLevel = peer.muted ? 0 : Math.min(1, (peer.remoteMeter?.read() || 0) * 5);
          if (peer.levelMeter) peer.levelMeter.value = peer.audioLevel;
        }
        if (speaking !== current.speaking) {
          current.speaking = speaking;
          profile(current);
          drawVoice(current);
        }
      }, 120);
      current.stopMeter = () => { clearInterval(timer); mic?.disconnect(); };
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
          if (current.direct) {
            if (current.directPeer && current.directPeer !== id) return;
            current.directPeer = id;
          }
          current.peers.set(id, { name: current.names.get(id) || 'Guest' });
          greet(current, id);
          drawPeople(current);
        },
        leave(id) {
          const peer = current.peers.get(id);
          if (peer) clearAudio(peer);
          current.peers.delete(id);
          if (current.direct && current.directPeer === id) {
            const lastName = current.names.get(id) || peer?.name;
            if (lastName) current.directName = lastName;
            current.directPeer = '';
            if (current.videoSession || current.startingVoice) stopVoice(current, false);
          }
          if (current !== active) return;
          if (activeModal === 'verify' && current.verifyPeer === id) closeModal(false);
          removeUpload(current, id);
          current.fileRequests.delete(id);
          failFilePull(current, id, 'Peer disconnected.');
          for (const file of current.files.values()) paintFile(current, file);
          startFilePulls(current);
          drawPeople(current);
        },
        peerVerify(id, info) {
          const peer = current.peers.get(id);
          if (current !== active || !peer || !info) return;
          const changed = Boolean(info.tampered || (peer.verifyDigest && peer.verifyDigest !== info.digest));
          peer.verifyCode = info.code;
          peer.verifyDigest = info.digest;
          if (changed) {
            peer.verified = false;
            peer.tampered = true;
            report(`Security warning: ${peer.name}’s connection keys changed. Re-verify their code.`);
          }
          drawPeople(current);
          if (activeModal === 'verify' && current.verifyPeer === id) drawVerifyModal(current, id);
        },
        message(id, packet) {
          const peer = current.peers.get(id);
          if (current !== active || !peer || !packet) return;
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
            current.awaitingPc.connected = true;
            if (current.awaitingPc.delivered) {
              current.awaitingPc = undefined;
              showPairToast('connected');
            }
          }
          if (packet.type) handleFilePacket(current, id, packet);
          if (packet.kind === 'profile') {
            const name = typeof packet.name === 'string' && packet.name.trim().slice(0, 24) || 'Guest';
            const previousName = peer.name;
            const topicCount = current.topics.size;
            peer.name = name;
            current.names.set(id, peer.name);
            if (current.direct && id === current.directPeer) current.directName = peer.name;
            if (!current.direct) learnTopics(current, packet.topics);
            const call = typeof packet.call === 'string' && messagePattern.test(packet.call) ? packet.call : null;
            const camera = current.direct && call && typeof packet.camera === 'string' && messagePattern.test(packet.camera)
              ? packet.camera : undefined;
            const voice = call ? (voiceChannels.includes(packet.voice) ? packet.voice : voiceChannels[0]) : null;
            const speaking = Boolean(packet.speaking);
            const endedVideoCall = current.direct && current.videoSession && current.call && peer.call && !call;
            const changed = peer.call !== call || peer.camera !== camera || peer.voice !== voice || peer.muted !== Boolean(packet.muted);
            if (call !== peer.call) clearAudio(peer);
            peer.call = call;
            peer.camera = camera;
            if (camera && peer.pendingVideo?.call === call && peer.pendingVideo.camera === camera) {
              peer.video = peer.pendingVideo;
              peer.pendingVideo = undefined;
            }
            peer.voice = voice;
            peer.muted = Boolean(packet.muted);
            peer.speaking = speaking;
            if (endedVideoCall) {
              stopVoice(current);
              return;
            }
            if (current.call && camera) current.videoSession = true;
            syncVoice(current, id, peer);
            if (changed || previousName !== name || topicCount !== current.topics.size) drawPeople(current);
            else drawVoice(current);
            if (previousName !== name && activeModal === 'verify' && current.verifyPeer === id) drawVerifyModal(current, id);
          }
          if (!current.direct && packet.kind === 'channel') {
            learnTopics(current, [packet.topic]);
            drawPeople(current);
          }
          if ((packet.kind === 'text' || packet.kind === 'history') && typeof packet.id === 'string' && messagePattern.test(packet.id) &&
              typeof packet.text === 'string' && packet.text.trim() && packet.text.length <= messageLimit) {
            if (current.direct) {
              if (packet.kind === 'text' && id === current.directPeer && packet.to === current.transport?.id && typeof packet.to === 'string') {
                addMessage(current, id, packet.id, packet.text, 'direct');
              }
            } else if (packet.kind === 'text' && packet.to === current.transport?.id && typeof packet.to === 'string') {
              current.directChats.add(id);
              addMessage(current, id, packet.id, packet.text, dm(id));
            } else if (packet.to === undefined) {
              const topic = packet.topic ?? 'general';
              learnTopics(current, [topic]);
              if (current.topics.has(topic)) {
                const isHistory = packet.kind === 'history';
                let authorId = isHistory && typeof packet.author === 'string' && packet.author.trim() ? packet.author : id;
                if (isHistory && authorId === current.transport?.id) authorId = id;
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
          if (packet.kind === 'reaction' && (current.direct
              ? (id === current.directPeer && packet.to === current.transport?.id)
              : (packet.to === undefined || packet.to === current.transport?.id))) {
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
        video(id, stream, call, camera) {
          const peer = current.peers.get(id);
          if (current !== active || !current.direct || id !== current.directPeer || !peer ||
              typeof call !== 'string' || !messagePattern.test(call) ||
              typeof camera !== 'string' || !messagePattern.test(camera)) return;
          const video = { call, camera, stream };
          if (call === peer.call && camera === peer.camera) peer.video = video;
          else peer.pendingVideo = video;
          stream.getVideoTracks()[0].addEventListener('ended', () => {
            if (active === current && current.peers.get(id) === peer) drawDirectVideo(current);
          }, { once: true });
          drawDirectVideo(current);
        },
        fileReady(id, direction, ready) {
          const peer = current.peers.get(id);
          if (current !== active || !peer) return;
          if (direction === 'send') {
            if (!ready) {
              removeUpload(current, id);
              current.fileRequests.delete(id);
            }
            return;
          }
          peer.fileReceive = ready;
          if (!ready) failFilePull(current, id, 'File connection closed.');
          for (const file of current.files.values()) paintFile(current, file);
          startFilePulls(current);
        },
        fileOffer(id, size, fileId) {
          if (active === current) void acceptFilePull(current, id, size, fileId);
        },
        fileUpdate(id, direction, message) {
          const file = current.filePulls.get(id)?.file;
          if (direction === 'receive' && file) file.detail.textContent = message;
        },
        fileProgress(id, direction, bytes, total) {
          if (active !== current || total <= 0) return;
          const now = performance.now();
          if (direction === 'send') {
            const upload = current.fileUploads.get(id);
            if (!upload) return;
            const elapsed = now - upload.sampleTime;
            if (elapsed < 500 && bytes < total && upload.rate !== undefined) return;
            upload.rate = (bytes - upload.sampleBytes) / Math.max(elapsed, 1) * 1000;
            upload.sampleTime = now;
            upload.sampleBytes = bytes;
            upload.meter.value = bytes / total;
            upload.detail.textContent = `${sizeFormat.format(bytes / total * 100)}% · ${formatSize(upload.rate)}/s`;
            return;
          }
          const file = current.filePulls.get(id)?.file;
          if (!file) return;
          if (!file.meter.hidden && bytes < total && now - file.lastProgress < 80) return;
          file.lastProgress = now;
          file.meter.hidden = false;
          file.meter.value = bytes / total;
          file.detail.textContent = `${formatSize(bytes)} of ${formatSize(total)}`;
        },
        fileDone: (...args) => finishFile(current, ...args),
        error(code) {
          if (current !== active) return;
          const messages = {
            'room-full': current.direct ? 'This 1-to-1 chat already has 2 people.' : 'This room is full (8 people).',
            'decrypt-failed': 'A peer could not connect. Check that you entered the same password.',
            'password-auth-failed': 'Could not verify a peer’s room password. Make sure both people entered the same password.',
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
      get('upload-rates').replaceChildren();
      hidePairToast();
      closeModal(false);
      stopVoice(current, false);
      for (const { timer } of current.filePulls.values()) clearTimeout(timer);
      current.filePulls.clear();
      void current.transport?.close();
      current.closePreviousTransport?.();
      get('upgrade-notice').hidden = true;
      get('upgrade-join').disabled = false;
      for (const batch of current.fileBatches.values()) {
        if (batch.archive) URL.revokeObjectURL(batch.archive.url);
      }
      for (const source of current.fileSources.values()) discardSource(source);
      current.fileSources.clear();
      timeline.replaceChildren(empty);
      showReactions();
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
      inviteField.value = '';
      passwordField.value = '';
      showLobby(false);
      setMobileView('chats');
      report('');
      clearToasts();
      clearTimeout(verifyCopyTimer);
      get('invite').textContent = 'Copy invite';
      get('verify-copy').textContent = 'Copy code';
      if (resumePairing) void startPairing();
    }

    async function openRoom(create, pairingReceipt, direct = false) {
      if (active) return;
      if (typeof crypto.randomUUID !== 'function') { report('Open Relay Chat over HTTPS or localhost.'); return; }
      const password = passwordField.value;
      const parsed = create
        ? { code: crypto.randomUUID().replaceAll('-', ''), protectedRoom: Boolean(password), direct: Boolean(direct) }
        : parseInvite(inviteField.value);
      if (!parsed) {
        const state = syncInviteState({ showError: true });
        if (state.kind === 'empty') setInviteError('Paste an invite link, room code, or pairing code to join.');
        inviteField.focus();
        return;
      }
      if (parsed.protectedRoom && !password) {
        showLobby(true, true, Boolean(parsed.direct));
        report('Enter the password to join.');
        passwordField.focus();
        return;
      }
      const mode = parsed.direct ? 'direct' : 'room';
      const current = {
        code: parsed.code,
        direct: Boolean(parsed.direct),
        directPeer: '',
        directName: '',
        name: nickname() || `Guest-${crypto.randomUUID().slice(0, 4)}`,
        invite: roomInvite(parsed.code, parsed.direct, password),
        password,
        pairingReceipt,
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
        publicHistory: []
      };
      closePairing();
      active = current;
      root.dataset.roomMode = mode;
      roomView.dataset.roomMode = mode;
      get('direct-peer').hidden = !current.direct;
      get('direct-controls').hidden = !current.direct;
      placeSettings();
      get('settings-leave').textContent = current.direct ? 'Leave chat' : 'Leave room';
      showRoomSecurity(password);
      get('name').value = current.name;
      get('history').checked = false;
      get('invite-text').value = current.invite;
      get('text-view').hidden = false;
      get('voice-view').hidden = true;
      roomView.hidden = false;
      lobbyView.hidden = true;
      passwordField.value = '';
      get('call').disabled = true;
      drawPeople(current);
      if (activeModal === 'none') {
        get(narrow.matches ? (current.direct ? 'direct-settings' : 'mobile-invite') : 'open-invite').focus({ preventScroll: true });
      }
      clearTimeout(connectToastTimer);
      connectToastTimer = setTimeout(() => {
        if (active === current && !current.transport) {
          pushToast('Connecting to public relays…', { id: 'status', tone: 'loading' });
        }
      }, 260);
      current.ready = connectRoom(current);
      return current.ready;
    }

    function roomInvite(code, direct, password) {
      const url = new URL(inviteUrl);
      url.hash = new URLSearchParams({
        room: code,
        ...(direct && { mode: 'direct' }),
        ...(password && { protected: '1' })
      });
      return url.href;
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
          if (active === current && pending) pending.push(() => handler(...args));
          else if (active === current && current.transport === transport) handler(...args);
          else if (event === 'fileDone' && args[3]?.writer) discardSource(args[3]);
        }
      ]));
      transport = await connectChat({ code, password, direct: current.direct, callbacks: guardedCallbacks });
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
          const events = pending;
          pending = null;
          for (const event of events) event();
          startFilePulls(current);
          drawPeople(current);
        }
      };
    }

    async function connectRoom(current) {
      try {
        current.fileTools = await import(filesUrl);
        if (active !== current) return;
        const connection = await prepareTransport(current, current.code, current.password);
        if (active !== current) { await connection.transport.close(); return; }
        connection.activate();
        clearTimeout(connectToastTimer);
        connectToastTimer = undefined;
        dismissToast('status');
        return current;
      } catch {
        if (active !== current) return;
        const message = current.direct
          ? 'Could not start the chat. Open the tool over HTTPS and try again.'
          : 'Could not start the room. Open the tool over HTTPS and try again.';
        leave();
        report(message);
        inviteField.focus();
      }
    }

    async function upgradePassword(current, { code, password }, propose) {
      if (!current.transport || current.password || current.upgrading) return;
      current.upgrading = true;
      get('upgrade-join').disabled = true;
      pushToast('Opening a password-protected session…', { id: 'password-upgrade', tone: 'loading' });
      let connection;
      try {
        connection = await prepareTransport(current, code, password);
        if (!propose && active === current && !await connection.waitForPeer()) {
          throw new Error('No peer confirmed the password.');
        }
      } catch {
        void connection?.transport.close();
        if (active === current) {
          current.upgrading = false;
          get('upgrade-join').disabled = false;
          pushToast(propose ? 'Could not open the protected session. Try again.'
            : 'Could not join the protected session. Check the password and try again.',
          { id: 'password-upgrade', tone: 'error' });
        }
        return;
      }
      if (active !== current) { await connection.transport.close(); return; }
      const previous = current.transport;
      const invitations = propose ? await Promise.allSettled([...current.peers.keys()].map(async id =>
        previous.send({ kind: 'password-upgrade', code }, id)
      )) : [];
      if (active !== current) { await connection.transport.close(); return; }

      stopVoice(current, false);
      for (const id of current.filePulls.keys()) releaseFilePull(current, id);
      for (const file of current.files.values()) {
        if (file.intent) {
          file.intent = undefined;
          file.error = 'Transfer ended when the session changed.';
        }
      }
      get('upload-rates').replaceChildren();
      current.fileRequests.clear();
      current.fileUploads.clear();
      current.peers.clear();
      current.directPeer = '';
      current.voiceView = '';
      current.pairingReceipt = undefined;
      current.code = code;
      current.password = password;
      current.invite = roomInvite(code, current.direct, password);
      current.upgradeOffer = undefined;
      current.upgrading = false;
      get('invite-text').value = current.invite;
      get('upgrade-notice').hidden = true;
      get('upgrade-join').disabled = false;
      closeModal(false);
      showRoomSecurity(password);
      connection.activate();
      selectConversation(current, current.conversation);
      for (const file of current.files.values()) paintFile(current, file);

      // Give invitation packets already queued on the old connection time to arrive.
      const timer = setTimeout(() => current.closePreviousTransport(), propose ? 5000 : 0);
      current.closePreviousTransport = () => {
        clearTimeout(timer);
        current.closePreviousTransport = undefined;
        void previous.close();
      };
      if (invitations.some(result => result.status === 'rejected')) {
        pushToast('Password added. Some participants may need a new invite.', { id: 'password-upgrade', tone: 'warning' });
      } else {
        pushToast('Password added. Use the new invite to bring others in.', { id: 'password-upgrade', tone: 'success' });
      }
    }

    get('create').addEventListener('click', () => void openRoom(true), options);
    get('create-direct').addEventListener('click', () => void openRoom(true, undefined, true), options);
    lobby.addEventListener('submit', event => {
      event.preventDefault();
      const state = syncInviteState({ showError: true });
      if (state.kind === 'empty') {
        setInviteError('Paste an invite link, room code, or pairing code to join.');
        inviteField.focus();
        return;
      }
      if (state.kind === 'error') {
        inviteField.focus();
        return;
      }
      if (state.kind === 'pairing') {
        const controller = openScanDialog(get('join'), 'Pair with a PC');
        if (controller) void pairWithPc(inviteField.value.trim(), controller);
        return;
      }
      void openRoom(false);
    }, options);
    function openChannels(trigger) {
      if (!active) return;
      openModal('channels', trigger, 'Channels');
      get('nav').setAttribute('aria-expanded', 'true');
    }
    get('nav').addEventListener('click', event => openChannels(event.currentTarget), options);
    for (const button of root.querySelectorAll('[data-chat-tab]')) {
      button.addEventListener('click', () => {
        if (!active) return;
        const view = button.dataset.chatTab;
        if (view === 'chats') {
          if (roomView.dataset.mobileView === 'chats') {
            openChannels(button);
          } else {
            selectConversation(active, active.conversation);
          }
        } else if (view === 'voice' && active.call && roomView.dataset.mobileView !== 'call') {
          showVoice(active, active.voice);
        } else {
          setMobileView(view);
          updateCallBar(active);
        }
      }, options);
    }
    get('voice-back').addEventListener('click', () => {
      setMobileView('voice');
      if (active) updateCallBar(active);
      root.querySelector('[data-chat-tab=voice]').focus({ preventScroll: true });
    }, options);
    get('shield').addEventListener('click', event => openModal('security', event.currentTarget, active?.direct ? 'Chat security' : 'Room security'), options);
    root.dataset.roomMode = 'room';
    function placeChannelList() {
      if (narrow.matches) get('channel-panel').append(get('channel-section'));
      else get('channel-home').after(get('channel-section'));
    }
    function placeSettings() {
      const section = get('settings-section');
      const mobileRoom = narrow.matches && !active?.direct;
      const parent = get(mobileRoom ? 'drawer-scroll' : 'settings-panel');
      if (section.parentElement === parent) return;
      if (mobileRoom) parent.append(section);
      else parent.prepend(section);
    }
    placeChannelList();
    narrow.addEventListener('change', () => {
      const showSettingsPage = activeModal === 'settings' && narrow.matches && active && !active.direct;
      if (activeModal === 'channels' || showSettingsPage) closeModal(false);
      placeChannelList();
      if (!active) return;
      placeSettings();
      setMobileView(showSettingsPage ? 'settings' : active.voiceView ? 'call' : 'chats');
      if (showSettingsPage) root.querySelector('[data-chat-tab="settings"]').focus({ preventScroll: true });
      drawVoice(active);
    }, options);
    const syncViewport = () => {
      // Some mobile browsers resize only the visual viewport for the keyboard.
      if (window.visualViewport?.scale === 1) {
        root.style.setProperty('--chat-viewport-height', `${window.visualViewport.height}px`);
      }
    };
    window.addEventListener('resize', syncViewport, options);
    window.visualViewport?.addEventListener('resize', syncViewport, options);
    syncViewport();
    get('voice-current').addEventListener('click', () => {
      if (active?.voice && !active.direct) {
        showVoice(active, active.voice);
        if (narrow.matches) root.querySelector('[data-chat-tab=voice]').focus({ preventScroll: true });
      }
    }, options);
    get('strip-mute').addEventListener('click', () => toggleMute(active), options);
    get('strip-camera').addEventListener('click', () => void toggleCamera(active), options);
    get('strip-leave').addEventListener('click', () => {
      if (!active) return;
      const direct = active.direct;
      stopVoice(active);
      if (direct && !get('direct-call').disabled) get('direct-call').focus({ preventScroll: true });
    }, options);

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

    get('channel-name').addEventListener('input', event => event.currentTarget.setCustomValidity(''), options);
    get('channel-form').addEventListener('submit', event => {
      event.preventDefault();
      const current = active;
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
      if (activeModal === 'channels') {
        closeModal(false);
      }
      report('');
      selectConversation(current, `room/${topic}`);
      if (!composer.disabled) composer.focus();
      else if (narrow.matches) get('nav').focus({ preventScroll: true });
    }, options);

    function closePairing() {
      clearTimeout(pairCopyTimer);
      clearInterval(pairClock);
      pairClock = undefined;
      pairController?.abort();
      pairController = undefined;
      get('pair-copy').textContent = 'Copy';
    }

    async function startPairing() {
      if (active || directInvite || narrow.matches || pairController) return;
      const controller = new AbortController();
      pairController = controller;
      get('pair-panel').hidden = false;
      get('pair-status').textContent = 'Preparing pairing code…';
      get('pair-expiry').textContent = '';
      get('pair-token').value = '';
      get('pair-preview').hidden = true;
      get('pair-preview').removeAttribute('data-expired');
      get('pair-copy').disabled = true;
      try {
        const { newPairingCode, pairingLifetime, receiveRoomInvite } = await import(pairingUrl);
        if (controller.signal.aborted || active) return;
        const token = newPairingCode(get('pair-qr'));
        get('pair-token').value = pairingPrefix + token;
        get('pair-preview').hidden = false;
        get('pair-copy').disabled = false;
        get('pair-status').textContent = '';
        const deadline = Date.now() + pairingLifetime;
        const updateClock = () => {
          const left = deadline - Date.now();
          get('pair-expiry').textContent = left > 0 ? `Expires in ${formatCountdown(left)}` : 'Code expired';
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
        inviteField.value = invitation.url;
        passwordField.value = invitation.password;
        const { receipt } = invitation;
        const validReceipt = typeof receipt?.nonce === 'string' && messagePattern.test(receipt.nonce) &&
          typeof receipt.peerId === 'string' && receipt.peerId.length > 0 && receipt.peerId.length <= 128;
        await openRoom(false, validReceipt ? receipt : undefined);
      } catch (error) {
        if (controller.signal.aborted || active) return;
        const expired = /timed out/i.test(error?.message || '');
        const cancelled = error?.code === 'cancelled';
        const hasQr = !get('pair-preview').hidden;
        closePairing();
        get('pair-token').value = '';
        get('pair-copy').disabled = true;
        if (hasQr) {
          get('pair-preview').dataset.expired = 'true';
          get('pair-expiry').textContent = expired ? 'Code expired' : cancelled ? 'Pairing cancelled' : 'Code unavailable';
          get('pair-status').textContent = expired ? '' : cancelled ? 'Invitation cancelled on the phone.' : (error.message || 'Could not pair with the phone.');
        } else {
          get('pair-expiry').textContent = '';
          get('pair-status').textContent = error.message || 'Could not pair with the phone.';
        }
      }
    }

    get('pair-copy').addEventListener('click', async () => {
      const controller = pairController;
      const value = get('pair-token').value;
      if (!controller || !value) return;
      try {
        await navigator.clipboard.writeText(value);
        if (controller.signal.aborted) return;
        clearTimeout(pairCopyTimer);
        get('pair-copy').textContent = 'Copied!';
        pairCopyTimer = setTimeout(() => { get('pair-copy').textContent = 'Copy'; }, 2000);
      } catch {
        if (controller.signal.aborted) return;
        get('pair-token').focus();
        get('pair-token').select();
      }
    }, options);

    get('pair-refresh').addEventListener('click', () => {
      closePairing();
      void startPairing();
    }, options);

    narrow.addEventListener('change', () => {
      if (narrow.matches) closePairing();
      else void startPairing();
    }, options);

    function setScanStatus(message, allowPaste = false) {
      get('scan-status').textContent = message;
      get('scan-paste').hidden = !allowPaste;
      get('scan-footer').hidden = !message;
    }

    function stopScanner() {
      scanController?.abort();
      scanController = undefined;
      verifyScanPeer = undefined;
      cameraZoom = undefined;
      get('scan-guide').textContent = 'Point at a room invite, pairing, or verification code.';
      get('scan-preview').hidden = true;
      get('scan-zoom').hidden = true;
      setScanStatus('');
    }

    function openModal(kind, trigger, title) {
      if (activeModal === kind) return false;
      if (activeModal === 'scan') stopScanner();
      activeModal = kind;
      modalTrigger = trigger;
      get('scan-title').textContent = title;
      get('invite-panel').hidden = kind !== 'invite';
      get('security-panel').hidden = kind !== 'security';
      get('verify-panel').hidden = kind !== 'verify';
      get('channel-panel').hidden = kind !== 'channels';
      get('settings-panel').hidden = kind !== 'settings';
      get('leave-panel').hidden = kind !== 'leave';
      get('password-panel').hidden = kind !== 'password';
      scanPanel.dataset.view = kind;
      get('mobile-invite').setAttribute('aria-expanded', String(kind === 'scan'));
      if (kind !== 'verify') delete scanPanel.dataset.verifyState;
      if (kind === 'channels') get('channel-name').setCustomValidity('');
      if (scanPanel.open) get('scan-close').focus();
      else scanPanel.showModal();
      return true;
    }

    function openScanDialog(trigger, title) {
      if (!openModal('scan', trigger, title)) return;
      scanController = new AbortController();
      return scanController;
    }

    function closeModal(restoreFocus = true) {
      if (activeModal === 'none') return;
      const previous = activeModal;
      activeModal = 'none';
      if (previous === 'scan') stopScanner();
      get('invite-panel').hidden = true;
      get('security-panel').hidden = true;
      get('verify-panel').hidden = true;
      get('channel-panel').hidden = true;
      get('settings-panel').hidden = true;
      get('leave-panel').hidden = true;
      get('password-panel').hidden = true;
      get('password-panel').reset();
      delete scanPanel.dataset.verifyState;
      clearTimeout(verifyCopyTimer);
      get('verify-copy').textContent = 'Copy code';
      get('verify-qr').hidden = true;
      if (active) active.verifyPeer = undefined;
      get('nav').setAttribute('aria-expanded', 'false');
      get('mobile-invite').setAttribute('aria-expanded', 'false');
      scanPanel.close();
      if (restoreFocus) {
        const fallback = active ? get(narrow.matches ? (active.direct ? 'direct-settings' : 'nav') : 'open-invite') : inviteField;
        const focus = modalTrigger?.getClientRects().length ? modalTrigger : fallback;
        focus.focus({ preventScroll: true });
      }
      modalTrigger = undefined;
    }

    function drawVerifyModal(current, id) {
      const peer = current.peers.get(id);
      if (!peer) return;
      const { state } = peerVerifyStatus(peer);
      scanPanel.dataset.verifyState = state;
      get('scan-title').textContent = `Verify ${peer.name}`;
      get('verify-peer').textContent = peer.name;
      get('verify-warning').hidden = !peer.tampered;
      const hasCode = Boolean(peer.verifyCode && peer.verifyDigest);
      get('verify-code').textContent = hasCode ? peer.verifyCode : 'Preparing…';
      const confirm = get('verify-confirm');
      confirm.disabled = !hasCode;
      confirm.textContent = peer.verified ? 'Remove verification' : 'Mark as verified';
      confirm.classList.toggle('relay-chat-primary', !peer.verified);
      get('verify-copy').disabled = !hasCode;
      get('verify-scan').hidden = !hasCode;
      const qr = get('verify-qr');
      qr.hidden = true;
      if (hasCode) {
        const qrPayload = `relay-chat-verify:${current.code}:${peer.verifyDigest}`;
        void import(pairingUrl).then(({ drawCode }) => {
          if (active !== current || activeModal !== 'verify' || current.verifyPeer !== id) return;
          drawCode(qr, qrPayload);
          qr.hidden = false;
        }).catch(() => {});
      }
    }

    function openVerify(current, id, trigger) {
      const peer = current.peers.get(id);
      if (!peer) return;
      current.verifyPeer = id;
      clearTimeout(verifyCopyTimer);
      get('verify-copy').textContent = 'Copy code';
      if (!openModal('verify', trigger, `Verify ${peer.name}`)) return;
      drawVerifyModal(current, id);
    }

    function hidePairToast() {
      dismissToast('pairing');
    }

    function showPairToast(state) {
      const connected = state === 'connected';
      pushToast(connected ? 'PC connected' : 'Connecting PC…', {
        id: 'pairing',
        tone: connected ? 'success' : 'loading',
        duration: connected ? 2600 : 15000
      });
    }

    async function pairWithPc(value, controller) {
      get('scan-title').textContent = 'Pair with a PC';
      setScanStatus(active ? 'Contacting the PC…' : 'Opening a room…');
      let current;
      let attempt;
      try {
        const { readPairingCode, sendRoomInvite } = await import(pairingUrl);
        if (controller.signal.aborted) return;
        const token = readPairingCode(value);
        if (!token) {
          setScanStatus('Enter a valid relay-chat-pair: code from the PC.', !active);
          return;
        }
        current = active ? await active.ready : await openRoom(true);
        if (controller.signal.aborted) return;
        if (!current) {
          setScanStatus('Could not open a room. Close this window and try again.');
          return;
        }
        setScanStatus('Contacting the PC…');
        hidePairToast();
        attempt = { nonce: crypto.randomUUID(), connected: false, delivered: false };
        current.awaitingPc = attempt;
        await sendRoomInvite(token, {
          url: current.invite,
          password: current.password,
          receipt: { nonce: attempt.nonce, peerId: current.transport.id }
        }, controller.signal);
        if (controller.signal.aborted) return;
        if (inviteField.value.trim() === value) inviteField.value = '';
        attempt.delivered = true;
        if (attempt.connected) current.awaitingPc = undefined;
        closeModal();
        showPairToast(attempt.connected ? 'connected' : 'connecting');
      } catch (error) {
        if (!controller.signal.aborted) {
          setScanStatus(error.message || 'Could not contact the PC. Close this window and try a fresh code.');
        }
      } finally {
        if (attempt && !attempt.delivered && current.awaitingPc === attempt) current.awaitingPc = undefined;
      }
    }

    function handleScannedCode(rawValue, controller, readPairingCode) {
      const value = rawValue.trim();
      const parsedVerify = parseVerifyCode(value);
      if (parsedVerify) {
        if (!active) {
          get('scan-preview').hidden = true;
          setScanStatus('Join a room before verifying a peer.');
          return true;
        }
        if (parsedVerify.roomCode !== active.code) {
          get('scan-preview').hidden = true;
          setScanStatus('This verification code belongs to a different room.');
          return true;
        }
        const targetId = verifyScanPeer;
        if (targetId) {
          const peer = active.peers.get(targetId);
          if (peer && peer.verifyDigest === parsedVerify.digest) {
            peer.verified = true;
            peer.tampered = false;
            drawPeople(active);
            closeModal();
            report(`Verified ${peer.name}.`);
          } else {
            get('scan-preview').hidden = true;
            setScanStatus(`Code did not match ${peer?.name || 'this peer'}. Check for tampering or scan the right person.`);
          }
          return true;
        }
        const matched = [...active.peers.entries()].find(([, peer]) => peer.verifyDigest === parsedVerify.digest);
        if (matched) {
          const [, peer] = matched;
          peer.verified = true;
          peer.tampered = false;
          drawPeople(active);
          closeModal();
          report(`Verified ${peer.name}.`);
        } else {
          get('scan-preview').hidden = true;
          setScanStatus(active?.direct
            ? 'Verification code did not match your peer. Check for tampering.'
            : 'Verification code did not match anyone in this room. Check for tampering.');
        }
        return true;
      }
      if (readPairingCode(value, { allowBare: false })) {
        get('scan-preview').hidden = true;
        void pairWithPc(value, controller);
        return true;
      }
      const parsed = parseInvite(value);
      if (!parsed) return false;

      closeModal();
      if (active?.code === parsed.code) {
        report(active.direct ? 'You are already in this chat.' : 'You are already in this room.');
        return true;
      }
      if (active) leave(false);
      if (!parsed.protectedRoom) passwordField.value = '';
      inviteField.value = value;
      syncInviteState();
      void openRoom(false);
      return true;
    }

    async function openScanner(trigger, { verifyPeer } = {}) {
      const targetName = verifyPeer ? active?.peers.get(verifyPeer)?.name : '';
      const title = targetName ? `Verify ${targetName}` : 'Scan a code';
      const controller = openScanDialog(trigger, title);
      if (!controller) return;
      verifyScanPeer = verifyPeer;
      get('scan-guide').textContent = targetName
        ? `Point at ${targetName}’s verification QR code.`
        : 'Point at a room invite, pairing, or verification code.';
      get('scan-preview').hidden = false;
      setScanStatus('Starting camera…');
      try {
        const { scanPairingCodes, readPairingCode } = await import(pairingUrl);
        if (controller.signal.aborted) return;
        await scanPairingCodes(get('scan-video'), controller.signal, code => handleScannedCode(code, controller, readPairingCode),
          zoom => {
            cameraZoom = zoom;
            const button = get('scan-zoom');
            button.hidden = !zoom;
            if (zoom) button.textContent = `${zoom.value}×`;
            setScanStatus('');
          });
      } catch (error) {
        if (controller.signal.aborted) return;
        get('scan-preview').hidden = true;
        const message = error.name === 'NotAllowedError' ? 'Camera permission was denied.' : 'The camera is unavailable.';
        setScanStatus(active ? message + ' Check your camera settings and try again.'
          : message + ' Paste an invite or pairing code in the lobby instead.', !active);
      }
    }

    get('verify-confirm').addEventListener('click', () => {
      const current = active;
      const id = current?.verifyPeer;
      const peer = id ? current.peers.get(id) : undefined;
      if (!peer || !peer.verifyDigest) return;
      peer.verified = !peer.verified;
      if (peer.verified) peer.tampered = false;
      drawPeople(current);
      if (peer.verified) {
        closeModal();
        report(`Verified ${peer.name}.`);
      } else {
        drawVerifyModal(current, id);
      }
    }, options);
    get('verify-scan').addEventListener('click', event => {
      const id = active?.verifyPeer;
      if (!id) return;
      const trigger = modalTrigger || event.currentTarget;
      void openScanner(trigger, { verifyPeer: id });
    }, options);
    get('verify-copy').addEventListener('click', async () => {
      const current = active;
      const id = current?.verifyPeer;
      const code = id ? current.peers.get(id)?.verifyCode : '';
      if (!code) return;
      try {
        await navigator.clipboard.writeText(code);
        if (active !== current || activeModal !== 'verify' || current.verifyPeer !== id) return;
        clearTimeout(verifyCopyTimer);
        get('verify-copy').textContent = 'Copied!';
        verifyCopyTimer = setTimeout(() => { get('verify-copy').textContent = 'Copy code'; }, 2000);
      } catch {
        if (active !== current || activeModal !== 'verify' || current.verifyPeer !== id) return;
        const selection = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(get('verify-code'));
        selection?.removeAllRanges();
        selection?.addRange(range);
      }
    }, options);

    get('lobby-scan').addEventListener('click', event => void openScanner(event.currentTarget), options);
    get('scan').addEventListener('click', () => void openScanner(get('mobile-invite')), options);
    function openPassword(trigger, join = false) {
      if (!openModal('password', trigger, join ? 'Join protected session' : 'Add a password')) return;
      const panel = get('password-panel');
      panel.dataset.mode = join ? 'join' : 'create';
      get('password-instructions').textContent = join
        ? 'Enter the room password you received through a trusted channel. Messages in this tab stay visible.'
        : 'Move this chat to a new encrypted session. Messages in this tab stay visible. Share the password with participants through a separate trusted channel.';
      get('password-submit').textContent = join ? 'Join protected session' : 'Add password';
      panel.querySelector('input').focus();
    }

    for (const control of ['add-password', 'security-password', 'mobile-password']) {
      get(control).addEventListener('click', event => {
        event.preventDefault();
        if (!active?.transport || active.password || active.upgrading) return;
        const trigger = activeModal === 'security' ? modalTrigger
          : control === 'security-password' ? get('security').querySelector('summary') : event.currentTarget;
        get('security').open = false;
        openPassword(trigger);
      }, options);
    }
    get('password-panel').addEventListener('submit', event => {
      event.preventDefault();
      if (!active?.transport || active.upgrading || active.password) return;
      const password = event.currentTarget.querySelector('input').value;
      if (!password.trim()) return;
      const propose = event.currentTarget.dataset.mode !== 'join';
      const code = propose ? crypto.randomUUID().replaceAll('-', '') : active.upgradeOffer?.code;
      if (!code) return;
      closeModal();
      void upgradePassword(active, { code, password }, propose);
    }, options);
    get('upgrade-join').addEventListener('click', event => {
      if (active?.upgradeOffer) openPassword(event.currentTarget, true);
    }, options);
    get('upgrade-dismiss').addEventListener('click', () => {
      if (!active || active.upgrading) return;
      active.upgradeOffer = undefined;
      get('upgrade-notice').hidden = true;
    }, options);
    const sheetHandle = get('sheet-handle');
    let swipeStart;
    sheetHandle.addEventListener('pointerdown', event => {
      swipeStart = event.clientY;
      sheetHandle.setPointerCapture(event.pointerId);
    }, options);
    sheetHandle.addEventListener('pointerup', event => {
      if (swipeStart !== undefined && event.clientY - swipeStart >= 44) closeModal();
      swipeStart = undefined;
    }, options);
    sheetHandle.addEventListener('pointercancel', () => { swipeStart = undefined; }, options);
    scanPanel.addEventListener('click', event => {
      if (event.target !== scanPanel) return;
      const bounds = scanPanel.getBoundingClientRect();
      if (event.clientY < bounds.top || event.clientY > bounds.bottom ||
          event.clientX < bounds.left || event.clientX > bounds.right) closeModal();
    }, options);
    get('scan-close').addEventListener('click', () => closeModal(), options);
    scanPanel.addEventListener('cancel', event => {
      event.preventDefault();
      closeModal();
    }, options);
    get('scan-paste').addEventListener('click', () => {
      closeModal();
      inviteField.focus();
    }, options);
    get('scan-zoom').addEventListener('click', async event => {
      const zoom = cameraZoom;
      if (!zoom) return;
      const button = event.currentTarget;
      button.disabled = true;
      await zoom.toggle();
      if (cameraZoom === zoom) button.textContent = `${zoom.value}×`;
      button.disabled = false;
    }, options);

    function openInvite(trigger) {
      const current = active;
      if (!current) return;
      const returnFocus = activeModal === 'settings' ? modalTrigger : trigger;
      if (!openModal('invite', returnFocus, current.direct ? 'Invite to chat' : 'Room invite')) return;
      get('invite-text').value = current.invite;
      const qr = get('invite-qr');
      qr.hidden = true;
      void import(pairingUrl).then(({ drawCode }) => {
        if (active !== current || activeModal !== 'invite') return;
        drawCode(qr, current.invite);
        qr.hidden = false;
      }).catch(() => {});
    }

    get('open-invite').addEventListener('click', event => openInvite(event.currentTarget), options);
    get('mobile-invite').addEventListener('click', event => void openScanner(event.currentTarget), options);
    for (const control of ['empty-invite', 'people-invite']) {
      get(control).addEventListener('click', event => openInvite(event.currentTarget), options);
    }
    get('invite').addEventListener('click', async () => {
      const current = active;
      if (!current) return;
      const inviteTrigger = modalTrigger;
      try {
        await navigator.clipboard.writeText(current.invite);
        if (active !== current || activeModal !== 'invite' || modalTrigger !== inviteTrigger) return;
        closeModal();
        pushToast('Invite copied.', { id: 'invite-copied', tone: 'success' });
      } catch {
        if (active !== current || activeModal !== 'invite' || modalTrigger !== inviteTrigger) return;
        const field = get('invite-text');
        field.focus();
        field.select();
      }
    }, options);

    function handleLeave(event) {
      openModal('leave', event.currentTarget, active?.direct ? 'Leave chat?' : 'Leave room?');
    }
    get('confirm-leave').addEventListener('click', () => {
      closeModal(false);
      leave();
      inviteField.focus();
    }, options);
    get('cancel-leave').addEventListener('click', () => closeModal(), options);
    get('leave').addEventListener('click', handleLeave, options);
    get('drawer-leave').addEventListener('click', handleLeave, options);
    get('direct-leave').addEventListener('click', handleLeave, options);
    get('settings-leave').addEventListener('click', handleLeave, options);
    get('settings-invite').addEventListener('click', event => openInvite(event.currentTarget), options);
    get('settings-scan').addEventListener('click', event => void openScanner(event.currentTarget), options);
    for (const control of ['room-settings', 'direct-settings']) {
      get(control).addEventListener('click', event => {
        if (active) openModal('settings', event.currentTarget, active.direct ? 'Chat settings' : 'Room settings');
      }, options);
    }
    get('direct-verify').addEventListener('click', event => {
      if (active?.directPeer) openVerify(active, active.directPeer, event.currentTarget);
    }, options);
    for (const control of ['direct-call', 'direct-video']) {
      get(control).addEventListener('click', () => {
        if (active?.direct && active.directPeer && active.peers.has(active.directPeer)) {
          void joinVoice(active, voiceChannels[0], control === 'direct-video');
        }
      }, options);
    }

    get('compose').addEventListener('submit', async event => {
      event.preventDefault();
      const current = active;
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
        if (active !== current) return;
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
        if (active === current) report('Message could not be sent. Try again.');
      } finally {
        current.sending = false;
        if (current === active) updateSend(current);
      }
    }, options);

    get('attach').addEventListener('click', () => get('file').click(), options);
    get('file').addEventListener('change', event => {
      const files = Array.from(event.target.files);
      event.target.value = '';
      const current = active;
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
    }, options);

    async function joinVoice(current, selected, video = false) {
      if (!current?.transport || current.startingVoice) return;
      if (current.transport.mediaAvailable === false) {
        report('This browser does not support protected audio or video calls.');
        return;
      }
      if (current.stream && current.voice === selected) {
        stopVoice(current);
        return;
      }
      if (current.stream && current.voice !== selected) {
        current.voice = selected;
        current.call = crypto.randomUUID();
        current.callStarted = performance.now();
        profile(current);
        for (const [id, peer] of current.peers) syncVoice(current, id, peer);
        drawPeople(current);
        report('');
        return;
      }
      const request = {};
      current.startingVoice = request;
      drawVoice(current);
      drawDirectHeader(current);
      try {
        const media = await navigator.mediaDevices.getUserMedia({ audio: true, video });
        if (current !== active || current.startingVoice !== request) {
          media.getTracks().forEach(track => track.stop());
          return;
        }
        const stream = video ? new MediaStream(media.getAudioTracks()) : media;
        if (video) useCamera(current, new MediaStream(media.getVideoTracks()));
        else current.videoSession = Boolean(current.direct && current.peers.get(current.directPeer)?.camera);
        current.stream = stream;
        current.call = crypto.randomUUID();
        current.callStarted = performance.now();
        current.callClock = setInterval(() => updateCallTimer(current), 1000);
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
        if (current === active && current.startingVoice === request) {
          current.startingVoice = false;
          drawVoice(current);
          drawDirectHeader(current);
          report(video ? 'Could not access your camera or microphone. Check browser permissions.'
            : 'Could not access your microphone. Check browser permissions.');
        }
      }
    }
    get('call').addEventListener('click', () => {
      if (active) void joinVoice(active, active.voiceView || active.voice || voiceChannels[0]);
    }, options);

    get('call-leave').addEventListener('click', () => {
      if (!active) return;
      stopVoice(active);
      get('call').focus({ preventScroll: true });
    }, options);
    get('mute').addEventListener('click', () => toggleMute(active), options);

    function toggleDeafen() {
      if (!active?.stream) return;
      active.deafened = !active.deafened;
      for (const peer of active.peers.values()) if (peer.audio) peer.audio.muted = active.deafened;
      drawVoice(active);
    }

    async function enableRemoteAudio() {
      const audio = [...get('audio').querySelectorAll('audio')];
      const results = await Promise.allSettled(audio.map(element => element.play()));
      const hidden = results.every(result => result.status === 'fulfilled');
      get('play').hidden = hidden;
      get('strip-play').hidden = hidden;
    }

    get('deafen').addEventListener('click', toggleDeafen, options);
    get('strip-deafen').addEventListener('click', toggleDeafen, options);
    get('play').addEventListener('click', enableRemoteAudio, options);
    get('strip-play').addEventListener('click', enableRemoteAudio, options);

    window.addEventListener('pagehide', event => {
      hidePairToast();
      closePairing();
      closeModal();
      if (!event.persisted) leave(false);
      else if (active) stopVoice(active);
    }, options);

    window.addEventListener('pageshow', event => {
      if (event.persisted) void startPairing();
    }, options);
    if (hasInitialPair) {
      const controller = openScanDialog(get('lobby-scan'), 'Pair with a PC');
      if (controller) void pairWithPc(pairingPrefix + initialPair, controller);
    } else {
      void startPairing();
    }

    return () => {
      events.abort();
      clearToasts();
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
