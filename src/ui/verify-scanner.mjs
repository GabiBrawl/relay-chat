import { pairingUrl } from './constants.mjs';
import { parseInvite, parseVerifyCode } from './invites.mjs';

export function createVerifyScanner({
  get,
  inviteField,
  passwordField,
  signal,
  getActive,
  modal,
  toasts,
  identityUi,
  isTrustedPeer,
  peerVerifyStatus,
  drawPeople,
  syncInviteState,
  openRoom,
  leave,
  upgradePassword,
  report
}) {
  let verifyCopyTimer;
  let scanController;
  let verifyScanPeer;
  let cameraZoom;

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

  function onResetVerifyModal() {
    clearTimeout(verifyCopyTimer);
    get('verify-copy').textContent = 'Copy code';
    get('verify-qr').hidden = true;
  }

  function openScanDialog(trigger, title) {
    if (!modal.openModal('scan', trigger, title)) return;
    scanController = new AbortController();
    return scanController;
  }

  function drawVerifyModal(current, id) {
    const peer = current.peers.get(id);
    if (!peer) return;
    const { state } = peerVerifyStatus(peer);
    modal.setVerifyState(state);
    get('scan-title').textContent = `Verify ${peer.name}`;
    get('verify-peer').textContent = peer.name;
    const device = get('verify-device');
    device.textContent = `Device ID ${peer.identity.deviceId.slice(0, 8)}`;
    device.title = peer.identity.deviceId;
    get('verify-warning').hidden = !peer.tampered;
    const hasCode = Boolean(peer.verifyCode && peer.verifyDigest);
    const trusted = isTrustedPeer(current, peer);
    const canSave = current.persistent && !trusted;
    get('verify-code').textContent = hasCode ? peer.verifyCode : 'Preparing…';
    const confirm = get('verify-confirm');
    confirm.disabled = !hasCode || identityUi.isUpdatingPeerTrust();
    confirm.textContent = canSave ? peer.verified ? 'Save to Trusted devices' : 'Verify and save'
      : peer.verified ? 'Remove verification' : 'Mark as verified';
    confirm.classList.toggle('relay-chat-primary', canSave || !peer.verified);
    get('verify-copy').disabled = !hasCode;
    const trust = get('trust-device');
    trust.hidden = !trusted;
    trust.disabled = identityUi.isUpdatingPeerTrust();
    get('trust-saved').hidden = !trusted;
    get('verify-scan').hidden = !hasCode;
    const qr = get('verify-qr');
    qr.hidden = true;
    if (hasCode) {
      const qrPayload = `relay-chat-verify:${current.code}:${peer.verifyDigest}`;
      void import(pairingUrl).then(({ drawCode }) => {
        if (getActive() !== current || modal.getActiveModal() !== 'verify' || current.verifyPeer !== id) return;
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
    if (!modal.openModal('verify', trigger, `Verify ${peer.name}`)) return;
    drawVerifyModal(current, id);
  }

  async function pairWithPc(value, controller) {
    get('scan-title').textContent = 'Pair with a PC';
    setScanStatus(getActive() ? 'Contacting the PC…' : 'Opening a room…');
    let current;
    let attempt;
    try {
      const { readPairingCode, sendRoomInvite } = await import(pairingUrl);
      if (controller.signal.aborted) return;
      const token = readPairingCode(value);
      if (!token) {
        setScanStatus('Enter a valid relay-chat-pair: code from the PC.', !getActive());
        return;
      }
      const ready = getActive()?.ready || openRoom(true);
      current = getActive();
      if (!current || current.trusted) {
        setScanStatus('Could not open a room. Close this window and try again.');
        return;
      }
      setScanStatus('Contacting the PC…');
      toasts.hidePairToast();
      attempt = { nonce: crypto.randomUUID(), delivered: false };
      current.awaitingPc = attempt;
      const device = await sendRoomInvite(token, async () => {
        if (!await ready || getActive() !== current || !current.transport) {
          throw new Error('Could not open a room. Close this window and try again.');
        }
        return {
          url: current.invite,
          password: current.password,
          receipt: { nonce: attempt.nonce, peerId: current.transport.id }
        };
      }, controller.signal, () => current.identity, message => {
        if (!controller.signal.aborted) setScanStatus(message);
      });
      if (controller.signal.aborted) return;
      if (device?.relayFallback) current.preferRelay?.();
      if (inviteField.value.trim() === value) inviteField.value = '';
      attempt.delivered = true;
      attempt.deviceId = device.deviceId;
      const connected = attempt.connectedDevice === device.deviceId;
      if (connected) current.awaitingPc = undefined;
      modal.closeModal();
      toasts.showPairToast(connected ? 'connected' : 'connecting');
    } catch (error) {
      if (!controller.signal.aborted) {
        setScanStatus(error.message || 'Could not contact the PC. Close this window and try a fresh code.');
      }
    } finally {
      if (attempt && !attempt.delivered && current?.awaitingPc === attempt) current.awaitingPc = undefined;
    }
  }

  function finishScannedVerification(current, id, peer) {
    peer.verified = true;
    peer.tampered = false;
    drawPeople(current);
    if (current.persistent && !isTrustedPeer(current, peer)) {
      openVerify(current, id, modal.getTrigger());
      get('verify-confirm').focus();
    } else {
      modal.closeModal();
      report(`Verified ${peer.name}.`);
    }
  }

  function handleScannedCode(rawValue, controller, readPairingCode) {
    const value = rawValue.trim();
    const parsedVerify = parseVerifyCode(value);
    const active = getActive();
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
          finishScannedVerification(active, targetId, peer);
        } else {
          get('scan-preview').hidden = true;
          setScanStatus(`Code did not match ${peer?.name || 'this peer'}. Check for tampering or scan the right person.`);
        }
        return true;
      }
      const matched = [...active.peers.entries()].find(([, peer]) => peer.verifyDigest === parsedVerify.digest);
      if (matched) {
        finishScannedVerification(active, ...matched);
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

    modal.closeModal();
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
    const active = getActive();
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
          const zoomBtn = get('scan-zoom');
          zoomBtn.hidden = !zoom;
          if (zoom) zoomBtn.textContent = `${zoom.value}×`;
          setScanStatus('');
        });
    } catch (error) {
      if (controller.signal.aborted) return;
      get('scan-preview').hidden = true;
      const message = error.name === 'NotAllowedError' ? 'Camera permission was denied.' : 'The camera is unavailable.';
      setScanStatus(getActive() ? message + ' Check your camera settings and try again.'
        : message + ' Paste an invite or pairing code in the lobby instead.', !getActive());
    }
  }

  function openPassword(trigger, join = false) {
    if (!modal.openModal('password', trigger, join ? 'Join protected session' : 'Add a password')) return;
    const panel = get('password-panel');
    panel.dataset.mode = join ? 'join' : 'create';
    get('password-instructions').textContent = join
      ? 'Enter the room password you received through a trusted channel. Messages in this tab stay visible.'
      : 'Move this chat to a new encrypted session. Messages in this tab stay visible. Share the password with participants through a separate trusted channel.';
    get('password-submit').textContent = join ? 'Join protected session' : 'Add password';
    panel.querySelector('input').focus();
  }

  function openInvite(trigger) {
    const current = getActive();
    if (!current) return;
    const returnFocus = modal.getActiveModal() === 'settings' ? modal.getTrigger() : trigger;
    if (!modal.openModal('invite', returnFocus, current.direct ? 'Invite to chat' : 'Room invite')) return;
    get('invite-text').value = current.invite;
    const qr = get('invite-qr');
    qr.hidden = true;
    void import(pairingUrl).then(({ drawCode }) => {
      if (getActive() !== current || modal.getActiveModal() !== 'invite') return;
      drawCode(qr, current.invite);
      qr.hidden = false;
    }).catch(() => {});
  }

  get('verify-confirm').addEventListener('click', () => {
    const current = getActive();
    const id = current?.verifyPeer;
    const peer = id ? current.peers.get(id) : undefined;
    if (!peer || !peer.verifyDigest || identityUi.isUpdatingPeerTrust()) return;
    if (current.persistent && !isTrustedPeer(current, peer)) {
      void identityUi.updatePeerTrust(current, id, true, drawVerifyModal);
      return;
    }
    peer.verified = !peer.verified;
    if (peer.verified) peer.tampered = false;
    drawPeople(current);
    if (peer.verified) {
      modal.closeModal();
      report(`Verified ${peer.name}.`);
    } else {
      drawVerifyModal(current, id);
    }
  }, { signal });

  get('trust-device').addEventListener('click', () => {
    const active = getActive();
    void identityUi.updatePeerTrust(active, active?.verifyPeer, false, drawVerifyModal);
  }, { signal });

  get('verify-scan').addEventListener('click', event => {
    const id = getActive()?.verifyPeer;
    if (!id) return;
    const trigger = modal.getTrigger() || event.currentTarget;
    void openScanner(trigger, { verifyPeer: id });
  }, { signal });

  get('verify-copy').addEventListener('click', async () => {
    const current = getActive();
    const id = current?.verifyPeer;
    const code = id ? current.peers.get(id)?.verifyCode : '';
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      if (getActive() !== current || modal.getActiveModal() !== 'verify' || current.verifyPeer !== id) return;
      clearTimeout(verifyCopyTimer);
      get('verify-copy').textContent = 'Copied!';
      verifyCopyTimer = setTimeout(() => { get('verify-copy').textContent = 'Copy code'; }, 2000);
    } catch {
      if (getActive() !== current || modal.getActiveModal() !== 'verify' || current.verifyPeer !== id) return;
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(get('verify-code'));
      selection?.removeAllRanges();
      selection?.addRange(range);
    }
  }, { signal });

  get('scan-zoom').addEventListener('click', async event => {
    const zoom = cameraZoom;
    if (!zoom) return;
    const zoomBtn = event.currentTarget;
    zoomBtn.disabled = true;
    await zoom.toggle();
    if (cameraZoom === zoom) zoomBtn.textContent = `${zoom.value}×`;
    zoomBtn.disabled = false;
  }, { signal });

  get('lobby-scan').addEventListener('click', event => void openScanner(event.currentTarget), { signal });
  get('scan').addEventListener('click', () => void openScanner(get('mobile-invite')), { signal });
  get('mobile-invite').addEventListener('click', event => void openScanner(event.currentTarget), { signal });
  get('settings-scan').addEventListener('click', event => void openScanner(event.currentTarget), { signal });

  for (const control of ['open-invite', 'empty-invite', 'people-invite', 'settings-invite']) {
    get(control).addEventListener('click', event => openInvite(event.currentTarget), { signal });
  }

  get('invite').addEventListener('click', async () => {
    const current = getActive();
    if (!current) return;
    const inviteTrigger = modal.getTrigger();
    try {
      await navigator.clipboard.writeText(current.invite);
      if (getActive() !== current || modal.getActiveModal() !== 'invite' || modal.getTrigger() !== inviteTrigger) return;
      modal.closeModal();
      toasts.pushToast('Invite copied.', { id: 'invite-copied', tone: 'success' });
    } catch {
      if (getActive() !== current || modal.getActiveModal() !== 'invite' || modal.getTrigger() !== inviteTrigger) return;
      const field = get('invite-text');
      field.focus();
      field.select();
    }
  }, { signal });

  for (const control of ['add-password', 'security-password', 'mobile-password']) {
    get(control).addEventListener('click', event => {
      event.preventDefault();
      const active = getActive();
      if (!active?.transport || active.password || active.upgrading) return;
      const trigger = modal.getActiveModal() === 'security' ? modal.getTrigger()
        : control === 'security-password' ? get('security').querySelector('summary') : event.currentTarget;
      get('security').open = false;
      openPassword(trigger);
    }, { signal });
  }

  get('password-panel').addEventListener('submit', event => {
    event.preventDefault();
    const active = getActive();
    if (!active?.transport || active.upgrading || active.password) return;
    const password = event.currentTarget.querySelector('input').value;
    if (!password.trim()) return;
    const propose = event.currentTarget.dataset.mode !== 'join';
    const code = propose ? crypto.randomUUID().replaceAll('-', '') : active.upgradeOffer?.code;
    if (!code) return;
    modal.closeModal();
    void upgradePassword(active, { code, password }, propose);
  }, { signal });

  get('upgrade-join').addEventListener('click', event => {
    if (getActive()?.upgradeOffer) openPassword(event.currentTarget, true);
  }, { signal });

  get('upgrade-dismiss').addEventListener('click', () => {
    const active = getActive();
    if (!active || active.upgrading) return;
    active.upgradeOffer = undefined;
    get('upgrade-notice').hidden = true;
  }, { signal });

  return {
    stopScanner,
    onResetVerifyModal,
    openScanDialog,
    drawVerifyModal,
    openVerify,
    pairWithPc
  };
}
