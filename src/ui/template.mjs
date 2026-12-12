import { messageLimit } from './constants.mjs';
import {
  backIcon, cameraIcon, chatIcon, chevronIcon, clipIcon, closeIcon, editIcon,
  micIcon, peopleIcon, phoneIcon, refreshIcon, scanIcon, sendIcon, settingsIcon,
  shieldIcon, sidebarIcon, volumeIcon
} from './dom.mjs';

export function render() {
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
              <div class="relay-chat-pair-qr-box">
                <div class="relay-chat-pair-qr-wrap" data-chat-pair-preview hidden>
                  <canvas data-chat-pair-qr role="img" aria-label="PC pairing QR code"></canvas>
                  <button type="button" class="relay-chat-button relay-chat-icon-button relay-chat-pair-refresh" data-chat-pair-refresh aria-label="New pairing code" title="New code">${refreshIcon}</button>
                </div>
                <div class="relay-chat-pair-caption">
                  <span data-chat-pair-expiry hidden></span>
                  <span role="status" data-chat-pair-status></span>
                </div>
              </div>
              <div class="relay-chat-code-row">
                <input data-chat-pair-token readonly aria-label="Pairing code text">
                <button type="button" class="relay-chat-button" data-chat-pair-copy disabled>Copy</button>
              </div>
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
                    <button type="button" class="relay-chat-direct-verify" data-chat-direct-verify hidden>${shieldIcon}<span data-chat-direct-trust-label></span></button>
                  </div>
                </div>
              </div>
              <div class="relay-chat-room-meta">
                <p data-chat-connection role="status"></p>
                <div class="relay-chat-device-badges" data-chat-room-devices hidden aria-label="Authenticated devices"></div>
                <details class="relay-chat-security" data-chat-security>
                  <summary data-chat-security-summary>
                    <span class="sr-only">Room security. </span>
                    <span class="relay-chat-security-meter" aria-hidden="true"><i></i><i></i><i></i></span>
                    <span data-chat-security-label></span>
                  </summary>
                  <div class="relay-chat-security-details">
                    <h2>Room security</h2>
                    <p data-chat-security-detail></p>
                    <p data-chat-security-transport>WebRTC encrypts chat, files, and calls in transit and checks for tampering. Compare each person’s unique code in People to verify who is on the other end.</p>
                    <p data-chat-security-route>Messages stay in this tab. Public Nostr relays help peers connect. Chat, files, and audio go directly between devices, and peers can see each other’s IP addresses.</p>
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
            <button type="button" class="relay-chat-button relay-chat-icon-button relay-chat-mobile-shield" data-chat-shield aria-label="Room security: Anyone with the link can join" title="Anyone with the link can join" aria-haspopup="dialog">${shieldIcon}</button>
            <div class="relay-chat-actions">
              <button type="button" class="relay-chat-button relay-chat-icon-button relay-chat-desktop-only" data-chat-room-settings aria-label="Room settings" title="Settings" aria-haspopup="dialog">${settingsIcon}</button>
              <button type="button" class="relay-chat-button relay-chat-desktop-only" data-chat-open-invite aria-haspopup="dialog">Invite people</button>
              <button type="button" class="relay-chat-button relay-chat-desktop-only" data-chat-leave>Leave room</button>
              <button type="button" class="relay-chat-button relay-chat-icon-button relay-chat-desktop-only relay-chat-sidebar-toggle" data-chat-sidebar-toggle aria-controls="relay-chat-navigation" aria-expanded="true" aria-label="Hide sidebar" title="Hide sidebar">${sidebarIcon}</button>
            </div>
          </header>
          <div class="relay-chat-upgrade-notice" data-chat-upgrade-notice hidden>
            <p data-chat-upgrade-description role="status"></p>
            <button type="button" class="relay-chat-button relay-chat-primary" data-chat-upgrade-join>Join protected session</button>
            <button type="button" class="relay-chat-button" data-chat-upgrade-dismiss>Dismiss</button>
          </div>
          <div class="relay-chat-relay-notice" data-chat-relay-notice hidden>
            <p role="status" data-chat-relay-summary>Chat-only relay mode active. End-to-end encrypted text chat works over public Nostr relays; files, voice, and video require direct peer-to-peer.</p>
            <details class="relay-chat-relay-details" data-chat-relay-details>
              <summary>Why files &amp; calls are unavailable · Possible fixes</summary>
              <div class="relay-chat-relay-body">
                <p><strong>Why the rest is unavailable:</strong> Direct WebRTC could not connect between these devices, so Relay Chat switched to end-to-end encrypted chat packets over public Nostr relays. Relays only carry small text messages, whereas file transfers and voice/video streams need a direct peer-to-peer connection.</p>
                <p><strong>Possible fixes to restore full P2P (files &amp; calls):</strong></p>
                <ul>
                  <li>Put the devices on different networks (for example, mobile data on your phone and Wi-Fi on your computer) when testing on the same router or hotspot.</li>
                  <li>Allow local-network / mDNS host discovery in desktop browsers, or disable AP/client isolation and enable NAT loopback/hairpinning in your router settings.</li>
                  <li>Turn off VPNs or strict firewalls blocking peer-to-peer UDP, then stay in the chat—Relay Chat will automatically upgrade to direct P2P if a direct path opens.</li>
                  <li>For permanent direct P2P across restrictive NATs without a public direct route, self-hosting a TURN relay server would be required (Relay Chat has no central TURN server).</li>
                </ul>
              </div>
            </details>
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
                    <p class="relay-chat-password-hint" data-chat-password-hint hidden>A password adds a layer of encryption. Share it with your friends separately.</p>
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
                <p class="relay-chat-voice-relay-note" data-chat-voice-relay-note hidden>Voice and video calls require direct peer-to-peer WebRTC and are unavailable in chat-only relay mode. Expand the relay notice above to see why and possible fixes.</p>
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
                  <div class="relay-chat-channel-heading">
                    <h3>Text</h3>
                    <button type="button" class="relay-chat-button" data-chat-toggle-channel-form aria-controls="relay-chat-new-channel" aria-expanded="false" aria-label="New channel">+</button>
                  </div>
                  <div class="relay-chat-links" data-chat-channels></div>
                  <form class="relay-chat-channel-form" id="relay-chat-new-channel" data-chat-channel-form hidden>
                    <label class="sr-only" for="relay-chat-channel-name">Channel name</label>
                    <input id="relay-chat-channel-name" data-chat-channel-name maxlength="24" placeholder="New channel">
                    <button type="submit" class="relay-chat-button" aria-label="Add channel">Add</button>
                  </form>
                </section>
                <section class="relay-chat-rail-section" data-room-section="voice">
                  <h3>Voice</h3>
                  <div class="relay-chat-links" data-chat-voices></div>
                  <div class="relay-chat-voice-directory" data-chat-mobile-voices></div>
                  <p class="relay-chat-voice-relay-note" data-chat-mobile-voice-relay-note hidden>Voice calls require direct peer-to-peer WebRTC and are unavailable in chat-only relay mode. Expand the relay notice in Chats for possible fixes.</p>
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
              <div class="relay-chat-person-self" data-chat-self-row>
                <button type="button" class="relay-chat-self-edit" data-chat-self-edit>
                  <span class="relay-chat-avatar" data-chat-self-avatar aria-hidden="true"></span>
                  <span class="relay-chat-person-info">
                    <span class="relay-chat-person-name" data-chat-self-name></span>
                    <span class="relay-chat-person-sub" data-chat-self-status>You</span>
                  </span>
                  ${editIcon}
                </button>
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
              <li data-security-option="open">${shieldIcon}<div><strong>Anyone with the link can join</strong><p>The link grants access to the chat.</p></div><span class="relay-chat-security-current">Current</span></li>
              <li data-security-option="weak">${shieldIcon}<div><strong>Weak password</strong><p>Short or repetitive passwords are easier to guess.</p></div><span class="relay-chat-security-current">Current</span></li>
              <li data-security-option="strong">${shieldIcon}<div><strong>Secure password</strong><p>A strong shared password protects the extra encryption layer.</p></div><span class="relay-chat-security-current">Current</span></li>
            </ul>
            <p class="relay-chat-security-note" data-chat-security-mobile-note>Peers can see each other’s IP addresses. Messages stay in this tab.</p>
            <button type="button" class="relay-chat-button" data-chat-mobile-password hidden>Add a password</button>
          </div>
          <div class="relay-chat-verify-sheet" data-chat-verify-panel hidden>
            <p class="relay-chat-verify-warning" data-chat-verify-warning hidden>Connection keys changed. Compare this code again before trusting this person.</p>
            <p class="relay-chat-verify-note">Compare this unique code with <strong data-chat-verify-peer></strong> on a call or in person. It matches on both devices only if no one is intercepting or tampering with your connection.</p>
            <div class="relay-chat-verify-code-box">
              <span class="relay-chat-verify-code-label">Verification code</span>
              <code class="relay-chat-verify-code" data-chat-verify-code>Preparing…</code>
            </div>
            <p class="relay-chat-verify-note" data-chat-verify-device></p>
            <canvas class="relay-chat-verify-qr" data-chat-verify-qr role="img" aria-label="Peer verification QR code" hidden></canvas>
            <div class="relay-chat-verify-actions">
              <button type="button" class="relay-chat-button relay-chat-primary" data-chat-verify-confirm disabled>Mark as verified</button>
              <button type="button" class="relay-chat-button" data-chat-verify-scan>${scanIcon}<span>Scan their code</span></button>
              <button type="button" class="relay-chat-button" data-chat-verify-copy disabled>Copy code</button>
              <button type="button" class="relay-chat-button" data-chat-trust-device hidden>Remove from Trusted devices</button>
            </div>
            <p class="relay-chat-verify-note" data-chat-trust-saved role="status" hidden>Saved to Trusted devices on your home screen.</p>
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
              <section class="relay-chat-rail-section">
                <button type="button" class="relay-chat-button" data-chat-room-identity aria-haspopup="dialog">Identity &amp; backup</button>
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
          <div class="relay-chat-invite relay-chat-identity-panel" data-chat-identity-panel hidden>
            <section id="relay-chat-backup" class="relay-chat-identity-group" data-chat-identity-backup>
              <div class="relay-chat-identity-summary">
                <h3 data-chat-identity-name tabindex="-1">Guest</h3>
                <p data-chat-identity-description>You can chat without saving an identity.</p>
              </div>
              <button type="button" class="relay-chat-button relay-chat-primary" data-chat-create-passkey-identity hidden>Create identity with a passkey</button>
              <button type="button" class="relay-chat-button" data-chat-identity-restore-tab>Restore an identity</button>
              <button type="button" class="relay-chat-button relay-chat-identity-quiet" data-chat-remember-identity>Keep identity on this device</button>
              <button type="button" class="relay-chat-button relay-chat-primary" data-chat-use-saved-identity hidden>Unlock identity</button>
              <section class="relay-chat-identity-group" data-chat-saved-backup hidden aria-label="Back up saved identity">
                <div class="relay-chat-identity-tool">
                  <div><h3>Recovery words</h3><p>Restore your identity without a passkey.</p></div>
                  <button type="button" class="relay-chat-button" data-chat-reveal-seed aria-controls="relay-chat-recovery-revealed" aria-expanded="false">Reveal words</button>
                </div>
                <div class="relay-chat-identity-group" id="relay-chat-recovery-revealed" data-chat-recovery-revealed hidden>
                  <p class="relay-chat-identity-warning">Anyone with these words can use your identity. Keep them private.</p>
                  <code class="relay-chat-recovery-words" data-chat-recovery-words></code>
                  <button type="button" class="relay-chat-button relay-chat-identity-quiet" data-chat-copy-seed>Copy words</button>
                </div>
                <div class="relay-chat-identity-tool" data-chat-backup-tools hidden>
                  <div><h3>Encrypted backup</h3><p>Includes your trusted devices. Your passkey unlocks it.</p></div>
                  <div class="relay-chat-actions">
                    <button type="button" class="relay-chat-button" data-chat-copy-passkey-backup aria-label="Copy encrypted backup">Copy</button>
                    <button type="button" class="relay-chat-button" data-chat-export-passkey aria-label="Download encrypted backup">Download</button>
                  </div>
                </div>
              </section>
              <div class="relay-chat-identity-management" data-chat-manage-saved-identity hidden>
                <button type="button" class="relay-chat-button relay-chat-identity-quiet" data-chat-switch-identity>Restore another identity</button>
                <button type="button" class="relay-chat-button relay-chat-identity-quiet relay-chat-danger" data-chat-wipe-identity>Forget this device</button>
              </div>
            </section>
            <section id="relay-chat-restore" class="relay-chat-identity-group" data-chat-identity-restore hidden>
              <button type="button" class="relay-chat-identity-back" data-chat-identity-backup-tab>${backIcon} Back to identity</button>
              <div class="relay-chat-identity-group">
                <h3 data-chat-restore-heading tabindex="-1">Restore an identity</h3>
                <button type="button" class="relay-chat-button relay-chat-primary" data-chat-restore-passkey-identity hidden>Restore with a passkey</button>
                <form class="relay-chat-restore-identity" data-chat-restore-identity>
                  <label><span data-chat-restore-input-label>Recovery words or encrypted backup</span>
                    <textarea rows="3" spellcheck="false" autocapitalize="off" autocomplete="off" required></textarea>
                  </label>
                  <div class="relay-chat-actions relay-chat-identity-management">
                    <button type="submit" class="relay-chat-button" data-chat-review-restore>Review restore</button>
                    <button type="button" class="relay-chat-button relay-chat-identity-quiet" data-chat-import-passkey>Choose backup file</button>
                    <input type="file" accept=".json,application/json" data-chat-passkey-file hidden>
                  </div>
                </form>
              </div>
            </section>
            <section class="relay-chat-identity-group relay-chat-identity-warning" data-chat-identity-confirmation hidden>
              <div class="relay-chat-identity-summary" data-chat-restore-preview hidden>
                <h3 data-chat-restore-name></h3>
                <p id="relay-chat-restore-device" data-chat-restore-device></p>
              </div>
              <p id="relay-chat-identity-warning" data-chat-identity-warning role="alert"></p>
              <div class="relay-chat-actions">
                <button type="button" class="relay-chat-button relay-chat-danger" data-chat-confirm-identity-change aria-describedby="relay-chat-identity-warning">Confirm</button>
                <button type="button" class="relay-chat-button" data-chat-cancel-identity-change>Cancel</button>
              </div>
            </section>
            <p data-chat-identity-status role="status"></p>
          </div>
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
        <aside class="relay-chat-trusted-request" data-chat-trusted-request aria-labelledby="relay-chat-trusted-request-title" hidden>
          <div class="relay-chat-trusted-request-heading">
            <span class="relay-chat-avatar" data-chat-request-avatar aria-hidden="true"></span>
            <div>
              <h2 id="relay-chat-trusted-request-title">Trusted chat request</h2>
              <p data-chat-request-name role="status"></p>
            </div>
            <button type="button" class="relay-chat-request-dismiss" data-chat-request-dismiss aria-label="Dismiss request" title="Dismiss request">${closeIcon}</button>
          </div>
          <div class="relay-chat-actions">
            <button type="button" class="relay-chat-button" data-chat-request-decline>Decline</button>
            <button type="button" class="relay-chat-button relay-chat-primary" data-chat-request-accept>Accept</button>
          </div>
        </aside>
        <p class="relay-chat-status" data-chat-status role="status"></p>
        <section class="relay-chat-trusted-devices" data-chat-trusted-section aria-labelledby="relay-chat-trusted-title" hidden>
          <h2 id="relay-chat-trusted-title">Trusted devices</h2>
          <p data-chat-trusted-hint>Open a chat with someone you've already trusted.</p>
          <ul data-chat-trusted-devices></ul>
        </section>
        <section class="relay-chat-trusted-devices relay-chat-recent-rooms" data-chat-recent-section aria-labelledby="relay-chat-recent-title" hidden>
          <h2 id="relay-chat-recent-title">Recent rooms</h2>
          <ul data-chat-recent-rooms></ul>
        </section>
        <footer class="relay-chat-footer">
          <p class="relay-chat-privacy"><strong>Messages stay in this tab. Peers can see each other’s IP addresses.</strong> Public Nostr relays help peers connect. Chat, files, and audio go directly between devices.</p>
          <div class="relay-chat-identity-shortcuts">
            <button type="button" class="relay-chat-identity-link" data-chat-manage-identity aria-haspopup="dialog">Identity &amp; backup</button>
            <button type="button" class="relay-chat-identity-link relay-chat-identity-badge" data-chat-continue-identity hidden></button>
            <p class="relay-chat-identity-feedback" data-chat-identity-feedback role="status" hidden></p>
          </div>
        </footer>
      </section>`;
}
