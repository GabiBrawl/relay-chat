# Relay Chat

[Relay Chat](https://chat.gabibrawl.dev/) is a browser-based peer-to-peer app for invite-only text rooms, file sharing, and voice channels. Invites can be shared by link or QR code, and rooms can use a password.

Public Nostr relays help peers connect. Messages, files, and voice travel directly between devices over WebRTC. Peers can see each other's IP addresses. Messages stay in the open tab, with optional history sharing for newcomers.

## Password encryption prototype

On this branch, create a room or direct chat with a password to use the prototype. Both participants need this build. Share the password separately from the invite, through a trusted channel. The **Add a password** flow sends connected participants the new session code and prompts them to enter the password themselves.

Password rooms use CPace with explicit key confirmation and separate AES-GCM keys for chat, file transfers, and encoded audio and video. Calls require browser support for WebRTC encoded transforms. An unsupported browser can still exchange protected messages and files. Earlier builds use a different rendezvous namespace for password rooms.

This prototype has not undergone independent security review. It does not conceal connection metadata such as peer IP addresses and the timing or sizes of packets. The dependency versions and licenses are listed in [CPACE-LICENSES.txt](lib/CPACE-LICENSES.txt).

## Run locally

Run `python -m http.server 8000 --bind 127.0.0.1` from the repository root and open http://127.0.0.1:8000/. Use HTTPS or localhost for browser media and secure-context APIs.

## Deploy

GitHub Pages publishes the root of `main`. The custom domain is set in `CNAME`, and the DNS record for `chat.gabibrawl.dev` points to `gabibrawl.github.io`.

Relay Chat moved here from [the portfolio](https://github.com/gabibrawl/portfolio/tree/95b462b67aa2a0911953e7bfa51c2b7ff13d02d6/tools/relay-chat). The `lib/` directory contains the transfer, storage, signaling, and QR dependencies used by the app. Third-party notices are in [lib/RELAY-LICENSES.txt](lib/RELAY-LICENSES.txt) and [lib/qr/JSQR-LICENSE.txt](lib/qr/JSQR-LICENSE.txt). See [LICENSE](LICENSE) for this project's license.
