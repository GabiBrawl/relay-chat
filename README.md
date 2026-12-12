# Relay Chat

[Relay Chat](https://chat.gabibrawl.dev/) is a browser-based peer-to-peer app for invite-only text rooms, file sharing, and voice channels. Invites can be shared by link or QR code, and rooms can use a password.

Public Nostr relays help peers connect. Messages, files, and voice travel directly between devices over WebRTC, and peers can see each other's IP addresses. If direct WebRTC is blocked or fails to connect, Relay Chat can fall back to chat-only relay mode, forwarding end-to-end encrypted text packets over public Nostr relays (file transfers and voice/video calls remain direct P2P only). Messages stay in the open tab, with optional history sharing for newcomers.

## Device identity

Relay Chat starts anonymously with a fresh identity in memory. Open **Identity & backup** and choose **Create identity with a passkey** to save an identity for future chats. **Keep identity on this device** keeps the current identity on this browser. Messages and drafts stay in the current tab. **Forget this device** removes the saved identity and trusted devices after confirmation.

Invite links and QR pairing use the same flow. Before the room accepts messages or file transfers, the devices sign fresh challenges bound to that room and their WebRTC connections. The Device ID identifies the key that signed the challenge. Compare the verification codes before trusting a device you haven’t verified. Both devices need an identity-capable build.

Compare the codes in a peer's verification panel, then choose **Verify and save**. If you scanned their verification code, choose **Save to Trusted devices**. After you both save each other and unlock your identities, use **Trusted devices** on the home screen. Tap **Chat** next to their name. They can accept with **Join chat** from the same list. Both people need Relay Chat open on the home screen with their identities unlocked. The list shows incoming requests even if the pop-up is dismissed. When you accept, the devices use a new room code and a random 256-bit password sent over the authenticated WebRTC pairing channel. Restoring an identity keeps the same Device ID, so other devices can still recognize it.

**Recent rooms** keeps up to eight regular rooms and invite-link chats. Guest history stays in the current tab. A saved identity keeps its recent rooms in this browser. Reopening a protected room asks for its password. Trusted-device chats start fresh from **Trusted devices**.

Choose **Restore an identity** to open the passkey prompt on the same Relay Chat address. This requires WebAuthn PRF support and a provider that syncs its PRF secret. **Recovery words** reveals the 12 English BIP-39 words that recreate the exact same keys and Device ID. Dismiss the passkey prompt to enter those words. Anyone with the words can act as that identity.

To carry over trusted devices too, copy or download an **Encrypted backup**. On the other browser, dismiss the passkey prompt to paste the backup or choose the file, then unlock it with the original passkey on the same Relay Chat address.

The static site serves the bundled identity module. Its source is `src/crypto/identity.ts`. Build it with esbuild 0.25.12 in browser ESM mode using the dependency versions in [IDENTITY-LICENSES.txt](lib/IDENTITY-LICENSES.txt).

## Password encryption prototype

Create a room or direct chat with a password to use the prototype. Both participants need a compatible build. Share the password separately from the invite, through a trusted channel. The **Add a password** flow sends connected participants the new session code and prompts them to enter the password themselves.

Password rooms use CPace with explicit key confirmation and separate AES-GCM keys for chat, file transfers, and encoded audio and video. Calls require browser support for WebRTC encoded transforms. An unsupported browser can still exchange protected messages and files. Earlier builds use a different rendezvous namespace for password rooms.

This prototype has not undergone independent security review. It does not conceal connection metadata such as peer IP addresses and the timing or sizes of packets. The dependency versions and licenses are listed in [CPACE-LICENSES.txt](lib/CPACE-LICENSES.txt).

## Run locally

Run `python -m http.server 8000 --bind 127.0.0.1` from the repository root and open http://127.0.0.1:8000/. Use HTTPS or localhost for browser media and secure-context APIs.

Run `node --test tests/*.test.mjs` to run the test suite. When modifying cached app files (`index.html`, `style.css`, `app.js`, `*.mjs`, or `lib/`), run `node scripts/sync-sw.mjs` (or `--bump-query <tag>` to rotate `?v=` query strings as well) so `sw.js` picks up the new version hash.

## Service worker & updates

[sw.js](sw.js) precaches the app shell and ES modules atomically per version (`APP_VERSION`), checks for updates with `updateViaCache: 'none'`, and waits to activate until the user clicks **Refresh** in the update notification so active chats and module imports are never mixed across deploys.

## Deploy

GitHub Pages publishes the root of `main`. The custom domain is set in `CNAME`, and the DNS record for `chat.gabibrawl.dev` points to `gabibrawl.github.io`.

Relay Chat moved here from [the portfolio](https://github.com/gabibrawl/portfolio/tree/95b462b67aa2a0911953e7bfa51c2b7ff13d02d6/tools/relay-chat). The `lib/` directory contains the transfer, storage, signaling, and QR dependencies used by the app. Third-party notices are in [lib/RELAY-LICENSES.txt](lib/RELAY-LICENSES.txt) and [lib/qr/JSQR-LICENSE.txt](lib/qr/JSQR-LICENSE.txt). See [LICENSE](LICENSE) for this project's license.
