import { inviteUrl, legacyOrigin, pairingPrefix, productionUrl, roomPattern } from './constants.mjs';

export function isAppUrl(url) {
  const isChatPage = [inviteUrl, productionUrl].some(app =>
    url.origin === app.origin && (url.pathname === app.pathname || url.pathname === `${app.pathname}index.html`));
  const isLegacyPage = url.origin === legacyOrigin && (
    ['/tool-pages/relay-chat/', '/tool-pages/relay-chat/index.html'].includes(url.pathname) ||
    (['/', '/index.html'].includes(url.pathname) && url.searchParams.get('tools') === 'relay-chat')
  );
  return isChatPage || isLegacyPage;
}

export function parsePairing(value) {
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

export function parseInvite(value) {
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

export function inspectInviteInput(value) {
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

export function parseVerifyCode(value) {
  const match = /^relay-chat-verify:([a-f0-9]{32}):([a-f0-9]{64})$/i.exec(value.trim());
  return match ? { roomCode: match[1].toLowerCase(), digest: match[2].toLowerCase() } : null;
}

export function roomInvite(code, direct, password) {
  const url = new URL(inviteUrl);
  url.hash = new URLSearchParams({
    room: code,
    ...(direct && { mode: 'direct' }),
    ...(password && { protected: '1' })
  });
  return url.href;
}
