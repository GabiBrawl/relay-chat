import { messagePattern, pairingPrefix, pairingUrl, roomPattern } from './constants.mjs';
import { button, formatCountdown, node } from './dom.mjs';
import { inspectInviteInput, parseInvite, roomInvite } from './invites.mjs';
import { savedName } from './storage.mjs';

export function createLobbyPairing({
  get,
  lobby,
  lobbyView,
  inviteField,
  passwordField,
  narrow,
  signal,
  getActive,
  getSelectedIdentity,
  identityChoice,
  readRecentRooms,
  openRoom,
  openScanDialog,
  pairWithPc,
  report
}) {
  const state = new URLSearchParams(window.location.hash.slice(1));
  let directInvite = roomPattern.test(state.get('room') || '');
  const initialPair = (state.get('pair') || '').replaceAll('-', '').toLowerCase();
  const hasInitialPair = !directInvite && roomPattern.test(initialPair);
  let pairController;
  let pairClock;
  let pairCopyTimer;
  let invitePasted = false;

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

  function closePairing() {
    clearTimeout(pairCopyTimer);
    clearInterval(pairClock);
    pairClock = undefined;
    pairController?.abort();
    pairController = undefined;
    get('pair-copy').textContent = 'Copy';
  }

  function showPairStatus(message) {
    clearInterval(pairClock);
    pairClock = undefined;
    get('pair-expiry').hidden = true;
    get('pair-status').textContent = message;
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

  async function startPairing() {
    if (getActive() || directInvite || narrow.matches || pairController) return;
    const controller = new AbortController();
    pairController = controller;
    get('pair-panel').hidden = false;
    showPairStatus('Preparing pairing code…');
    get('pair-token').value = '';
    get('pair-preview').hidden = true;
    get('pair-preview').removeAttribute('data-expired');
    get('pair-copy').disabled = true;
    try {
      const { newPairingCode, pairingLifetime, receiveRoomInvite } = await import(pairingUrl);
      if (controller.signal.aborted || getActive()) return;
      const { token, setAnimation, stopAnimation, remainingSuccessTime } = newPairingCode(get('pair-qr'));
      controller.signal.addEventListener('abort', stopAnimation, { once: true });
      get('pair-token').value = pairingPrefix + token;
      get('pair-preview').hidden = false;
      get('pair-copy').disabled = false;
      get('pair-status').textContent = '';
      get('pair-expiry').hidden = false;
      const deadline = Date.now() + pairingLifetime;
      const updateClock = () => {
        const left = deadline - Date.now();
        get('pair-expiry').textContent = left > 0 ? `Expires in ${formatCountdown(left)}` : 'Code expired';
      };
      updateClock();
      pairClock = setInterval(updateClock, 1000);
      const deviceLabel = () => {
        const selectedIdentity = getSelectedIdentity();
        return selectedIdentity ? savedName(selectedIdentity.deviceId) : `DESKTOP-${token.slice(0, 4).toUpperCase()}`;
      };
      const validateInvite = (url, password) => {
        const parsed = parseInvite(url);
        return Boolean(parsed && (!parsed.protectedRoom || password));
      };
      let choice;
      const invitation = await receiveRoomInvite(token, controller.signal, deviceLabel, validateInvite, () =>
        (choice ||= identityChoice()).identity, (message, phase) => {
          if (controller.signal.aborted || getActive()) return;
          setAnimation(phase);
          showPairStatus(message);
        });
      if (controller.signal.aborted || getActive()) return;
      setAnimation('received');
      showPairStatus('Invite received. Joining room…');
      const animationTime = remainingSuccessTime();
      if (animationTime > 0) await new Promise(resolve => setTimeout(resolve, animationTime));
      if (controller.signal.aborted || getActive()) return;
      stopAnimation();
      inviteField.value = invitation.url;
      passwordField.value = invitation.password;
      const { receipt } = invitation;
      const validReceipt = typeof receipt?.nonce === 'string' && messagePattern.test(receipt.nonce) &&
        typeof receipt.peerId === 'string' && receipt.peerId.length > 0 && receipt.peerId.length <= 128;
      await openRoom(
        false,
        validReceipt ? { ...receipt, deviceId: invitation.deviceId } : undefined,
        false,
        undefined,
        choice,
        { preferRelayFallback: Boolean(invitation.relayFallback) }
      );
    } catch (error) {
      if (controller.signal.aborted || getActive()) return;
      const expired = /timed out/i.test(error?.message || '');
      const cancelled = error?.code === 'cancelled';
      closePairing();
      get('pair-token').value = '';
      get('pair-copy').disabled = true;
      if (!get('pair-preview').hidden) {
        get('pair-preview').dataset.expired = 'true';
      }
      showPairStatus(expired ? 'Code expired' : cancelled ? 'Invitation cancelled on the phone.' : (error.message || 'Could not pair with the phone.'));
    }
  }

  function drawRecentRooms() {
    const rooms = readRecentRooms(getSelectedIdentity()?.deviceId);
    get('recent-section').hidden = !rooms.length;
    get('recent-rooms').replaceChildren(...rooms.map(room => {
      const row = node('li');
      const label = `${room.direct ? 'Chat' : 'Room'} ${room.code.slice(0, 8)}`;
      const action = button('');
      action.classList.add('relay-chat-trusted-card');
      action.setAttribute('aria-label', `Reopen ${label}`);
      action.title = room.code;
      const info = node('span', 'relay-chat-trusted-info');
      info.append(node('span', 'relay-chat-trusted-name', label));
      if (room.protectedRoom) info.append(node('span', 'relay-chat-recent-detail', 'Password required'));
      action.append(info, node('span', 'relay-chat-trusted-action', 'Reopen'));
      action.addEventListener('click', () => {
        if (getActive()) return;
        inviteField.value = roomInvite(room.code, room.direct, room.protectedRoom);
        passwordField.value = '';
        if (room.protectedRoom) {
          showLobby(true, true, room.direct);
          passwordField.focus();
        } else void openRoom(false);
      });
      row.append(action);
      return row;
    }));
  }

  inviteField.addEventListener('paste', () => {
    invitePasted = true;
  }, { signal });
  inviteField.addEventListener('input', () => {
    const wasPasted = invitePasted;
    invitePasted = false;
    report('');
    syncInviteState({ showError: wasPasted || !get('invite-error').hidden });
  }, { signal });
  inviteField.addEventListener('blur', () => {
    if (inviteField.value.trim()) syncInviteState({ showError: true });
  }, { signal });
  get('invite-clear').addEventListener('click', () => {
    inviteField.value = '';
    passwordField.value = '';
    report('');
    syncInviteState();
    inviteField.focus();
  }, { signal });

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
  }, { signal });

  get('create').addEventListener('click', () => void openRoom(true), { signal });
  get('create-direct').addEventListener('click', () => void openRoom(true, undefined, true), { signal });
  lobby.addEventListener('submit', event => {
    event.preventDefault();
    const inviteState = syncInviteState({ showError: true });
    if (inviteState.kind === 'empty') {
      setInviteError('Paste an invite link, room code, or pairing code to join.');
      inviteField.focus();
      return;
    }
    if (inviteState.kind === 'error') {
      inviteField.focus();
      return;
    }
    if (inviteState.kind === 'pairing') {
      const controller = openScanDialog(get('join'), 'Pair with a PC');
      if (controller) void pairWithPc(inviteField.value.trim(), controller);
      return;
    }
    void openRoom(false);
  }, { signal });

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
  }, { signal });

  get('pair-refresh').addEventListener('click', () => {
    closePairing();
    void startPairing();
  }, { signal });

  narrow.addEventListener('change', () => {
    if (narrow.matches) closePairing();
    else void startPairing();
  }, { signal });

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

  function startInitialFlow() {
    if (hasInitialPair) {
      const controller = openScanDialog(get('lobby-scan'), 'Pair with a PC');
      if (controller) void pairWithPc(pairingPrefix + initialPair, controller);
    } else {
      void startPairing();
    }
  }

  return {
    setInviteError,
    syncInviteState,
    showLobby,
    closePairing,
    startPairing,
    drawRecentRooms,
    startInitialFlow
  };
}
