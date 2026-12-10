import { identityUrl } from './constants.mjs';
import { downloadLink } from './dom.mjs';
import { identityLabel, saveNickname, savedName } from './storage.mjs';

export function createIdentityUi({
  get,
  signal,
  getActive,
  modal,
  storage,
  trusted,
  drawRecentRooms,
  drawPeople,
  profile,
  report
}) {
  let selectedIdentity;
  let savedDeviceId;
  let guestIdentity;
  let identityBusy = false;
  let identityView = 'backup';
  let identityChange;
  let pendingNewPasskey;
  let identityDialogRevision = 0;
  let identityMetadataRevision = 0;
  let identityFeedbackTimer;
  let passkeyTools;
  let passkeysSupported = false;
  let loadingPasskey = false;
  let localPasskey;
  let unlockedPasskey = false;
  let updatingPeerTrust = false;

  function getSelectedIdentity() { return selectedIdentity; }
  function isIdentityBusy() { return identityBusy; }
  function isUpdatingPeerTrust() { return updatingPeerTrust; }

  function getAnonymousIdentity() {
    guestIdentity ??= import(identityUrl).then(async tools => {
      const fallback = async () => ({ identity: await tools.loadIdentity(false) });
      let timer;
      try {
        return await Promise.race([
          tools.createAnonymousIdentity().catch(fallback),
          new Promise(resolve => { timer = setTimeout(() => resolve(fallback()), 400); })
        ]);
      } finally {
        clearTimeout(timer);
      }
    }).catch(error => {
      guestIdentity = undefined;
      throw error;
    });
    return guestIdentity;
  }

  function identityChoice() {
    return selectedIdentity && !identityBusy
      ? { persistent: true, identity: Promise.resolve(selectedIdentity), deviceId: selectedIdentity.deviceId }
      : { persistent: false, identity: getAnonymousIdentity().then(session => session.identity) };
  }

  function getIdentity() {
    return identityChoice().identity;
  }

  function peerVerifyStatus(peer) {
    if (peer.tampered) return { state: 'tampered', label: 'Key changed' };
    if (trusted.isTrustedPeer(getActive(), peer)) return { state: 'trusted', label: 'Trusted device' };
    if (peer.verified) return { state: 'verified', label: 'Verified in chat' };
    return { state: 'unverified', label: 'Unverified' };
  }

  function hideRecoveryWords() {
    get('recovery-words').textContent = '';
    get('recovery-revealed').hidden = true;
    const reveal = get('reveal-seed');
    reveal.textContent = 'Reveal words';
    reveal.setAttribute('aria-expanded', 'false');
  }

  function updateIdentityOptions() {
    const active = getActive();
    const connected = Boolean(active);
    const hasBackup = selectedIdentity && (!active || active.persistent);
    const canExport = hasBackup && localPasskey && unlockedPasskey;
    const canContinue = savedDeviceId && (!localPasskey || passkeysSupported);
    const footer = get('continue-identity');
    footer.hidden = !savedDeviceId;
    footer.textContent = savedDeviceId
      ? `${selectedIdentity ? 'Saved as' : 'Continue as'} ${savedName(savedDeviceId)}`
      : '';
    footer.title = savedDeviceId ? `Device ID ${savedDeviceId}` : '';
    footer.disabled = identityBusy || Boolean(selectedIdentity) || !canContinue;
    get('identity-name').textContent = savedDeviceId ? savedName(savedDeviceId) : 'Guest';
    get('identity-name').title = savedDeviceId ? `Device ID ${savedDeviceId}` : '';
    let description = connected ? 'You can keep this guest identity for future chats.' : 'You can chat without saving an identity.';
    if (hasBackup) {
      description = connected ? 'You’re using this identity in this chat.' : 'Your identity is ready to use in chats.';
    } else if (savedDeviceId) {
      if (connected) description = 'You’re chatting as a guest. Leave this chat to use your saved identity.';
      else if (canContinue) description = 'Unlock your saved identity to use it in chats and access its backups.';
      else description = 'This browser can’t unlock your passkey. You can use your recovery words.';
    }
    get('identity-description').textContent = description;
    const needsRecovery = savedDeviceId && !hasBackup && !canContinue;
    const openRestore = get('identity-restore-tab');
    openRestore.hidden = connected || Boolean(savedDeviceId && !needsRecovery);
    openRestore.textContent = needsRecovery ? 'Recover identity' : 'Restore an identity';
    openRestore.classList.toggle('relay-chat-primary', !passkeysSupported);
    const remember = get('remember-identity');
    remember.hidden = Boolean(savedDeviceId);
    remember.classList.toggle('relay-chat-primary', connected || !passkeysSupported);
    remember.classList.toggle('relay-chat-identity-quiet', !connected && passkeysSupported);
    const createPasskeyIdentity = get('create-passkey-identity');
    createPasskeyIdentity.hidden = Boolean(connected || savedDeviceId || hasBackup || !passkeysSupported);
    createPasskeyIdentity.textContent = pendingNewPasskey ? 'Finish creating passkey identity' : 'Create identity with a passkey';
    get('use-saved-identity').hidden = Boolean(connected || !canContinue || hasBackup);
    get('use-saved-identity').textContent = localPasskey ? 'Unlock with passkey' : 'Use saved identity';
    get('saved-backup').hidden = !hasBackup;
    get('trusted-section').hidden = !selectedIdentity;
    get('manage-saved-identity').hidden = !savedDeviceId || connected;
    get('switch-identity').hidden = Boolean(needsRecovery);
    get('backup-tools').hidden = !canExport;
    get('restore-passkey-identity').hidden = !passkeysSupported;
    get('import-passkey').hidden = !passkeysSupported;
    get('restore-input-label').textContent = passkeysSupported ? 'Recovery words or encrypted backup' : '12 recovery words';
    get('identity-confirmation').hidden = !identityChange || connected;
    get('identity-backup').hidden = identityView !== 'backup' || Boolean(identityChange);
    get('identity-restore').hidden = identityView !== 'restore' || Boolean(identityChange);
    for (const control of ['use-saved-identity', 'remember-identity', 'create-passkey-identity', 'wipe-identity',
      'export-passkey', 'import-passkey', 'restore-passkey-identity', 'copy-passkey-backup',
      'identity-backup-tab', 'identity-restore-tab', 'switch-identity',
      'reveal-seed', 'review-restore', 'confirm-identity-change']) {
      get(control).disabled = identityBusy;
    }
    createPasskeyIdentity.disabled = identityBusy || loadingPasskey;
    get('remember-identity').disabled = identityBusy || loadingPasskey;
  }

  async function checkPasskeyCapabilities() {
    try {
      passkeyTools ??= await import(identityUrl);
      passkeysSupported = await passkeyTools.detectPasskeys();
      updateIdentityOptions();
    } catch {}
  }

  async function refreshPasskey() {
    const revision = ++identityMetadataRevision;
    loadingPasskey = true;
    updateIdentityOptions();
    try {
      passkeyTools ??= await import(identityUrl);
      const [deviceId, backup] = await Promise.all([passkeyTools.savedIdentityId(), passkeyTools.savedPasskey()]);
      if (revision !== identityMetadataRevision) return;
      savedDeviceId = deviceId;
      localPasskey = backup;
    } catch {
      // Storage is optional for anonymous chat.
    } finally {
      if (revision === identityMetadataRevision) {
        loadingPasskey = false;
        updateIdentityOptions();
      }
    }
  }

  function showIdentityView(view) {
    if (identityView !== view) {
      identityDialogRevision++;
      get('restore-identity').reset();
    }
    identityView = view;
    identityChange = undefined;
    hideRecoveryWords();
    get('identity-status').textContent = '';
    updateIdentityOptions();
  }

  function passkeyStatus(message) {
    if (modal.getActiveModal() === 'identity') get('identity-status').textContent = message;
    else if (!getActive()) {
      const feedback = get('identity-feedback');
      clearTimeout(identityFeedbackTimer);
      feedback.textContent = message;
      feedback.hidden = !message;
      if (message) identityFeedbackTimer = setTimeout(() => {
        feedback.hidden = true;
        feedback.textContent = '';
      }, 6000);
    }
  }

  function identityOperation(operation, onSuccess) {
    if (identityBusy) return;
    identityBusy = true;
    updateIdentityOptions();
    // Call immediately so WebAuthn can use the initiating click. Chat does not wait on this promise.
    const request = operation();
    void request.then(onSuccess).catch(error => {
      passkeyStatus(error?.name === 'NotAllowedError'
        ? identityView === 'restore' ? 'Passkey prompt closed. Try again, or enter recovery words or a backup.'
          : 'Passkey request cancelled or unavailable. You can still chat.'
        : error?.message || 'Could not use the saved identity. You can still chat.');
    }).finally(() => {
      identityBusy = false;
      updateIdentityOptions();
      void refreshPasskey();
      void trusted.refreshTrustedDevices();
    });
  }

  function useIdentity(identity, backup) {
    identityMetadataRevision++;
    loadingPasskey = false;
    const changed = selectedIdentity?.deviceId !== identity.deviceId;
    selectedIdentity = identity;
    savedDeviceId = identity.deviceId;
    localPasskey = backup;
    unlockedPasskey = Boolean(backup);
    drawRecentRooms();
    pendingNewPasskey = identityChange = undefined;
    if (changed) {
      trusted.stopTrustedListeners();
      trusted.resetDevices();
      if (!getActive()) storage.loadPreferences();
    }
    hideRecoveryWords();
    get('restore-identity').reset();
    passkeyStatus('');
    if (modal.getActiveModal() === 'identity') {
      updateIdentityOptions();
      get('identity-name').focus();
    }
  }

  function stageIdentityChange(change) {
    if (getActive()) return;
    identityChange = change;
    const forget = change.kind === 'forget';
    const targetId = change.session?.identity.deviceId || change.backup?.deviceId || change.deviceId;
    const unlocksSameIdentity = change.session && localPasskey &&
      change.session.backup.credentialId === localPasskey.credentialId &&
      change.session.backup.salt === localPasskey.salt && targetId === savedDeviceId;
    const replaces = Boolean(savedDeviceId && !unlocksSameIdentity);
    get('restore-preview').hidden = forget;
    if (targetId) {
      const name = targetId === savedDeviceId ? savedName(targetId) : identityLabel(targetId);
      get('restore-name').textContent = name;
      const device = get('restore-device');
      device.textContent = `Device ID ${targetId.slice(0, 8)}`;
      device.title = targetId;
    }
    get('identity-warning').textContent = forget
      ? 'Forget this device? This removes the saved identity and trusted devices from this browser. You can still restore the identity later.'
      : unlocksSameIdentity ? 'Unlock this identity and keep your saved trusted devices.'
      : replaces ? `This replaces the identity and trusted devices saved here for ${savedName(savedDeviceId)}.`
        : 'Save this identity in this browser?';
    const confirm = get('confirm-identity-change');
    confirm.textContent = forget ? 'Forget this device' : unlocksSameIdentity ? 'Unlock identity'
      : change.backup ? 'Unlock and restore' : 'Restore identity';
    confirm.setAttribute('aria-describedby', targetId ? 'relay-chat-restore-device relay-chat-identity-warning' : 'relay-chat-identity-warning');
    confirm.classList.toggle('relay-chat-danger', forget || replaces);
    confirm.classList.toggle('relay-chat-primary', !forget && !replaces);
    get('identity-status').textContent = '';
    updateIdentityOptions();
    get('cancel-identity-change').focus();
  }

  function requestPasskeyRestore() {
    if (getActive() || !passkeyTools || !passkeysSupported) return;
    const revision = identityDialogRevision;
    identityOperation(() => passkeyTools.findPasskeyIdentity(), session => {
      if (revision === identityDialogRevision && identityView === 'restore' && modal.getActiveModal() === 'identity') {
        stageIdentityChange({ kind: 'passkey', session });
      }
    });
  }

  function continueSavedIdentity() {
    if (getActive() || !savedDeviceId || selectedIdentity || !passkeyTools) return;
    const backup = localPasskey;
    if (backup && !passkeysSupported) return;
    identityOperation(() => backup ? passkeyTools.unlockWithPasskey(backup) : passkeyTools.loadSavedIdentity(),
      identity => useIdentity(identity, backup));
  }

  async function updatePeerTrust(current, id, trust, onDrawVerifyModal) {
    const peer = current?.peers.get(id);
    if (!current?.persistent || !peer || updatingPeerTrust) return;
    const digest = peer.verifyDigest;
    updatingPeerTrust = true;
    onDrawVerifyModal?.(current, id);
    try {
      const [self, tools] = await Promise.all([current.identity, import(identityUrl)]);
      await tools.setTrustedDevice(self.deviceId, peer.identity, peer.name, trust);
      await trusted.refreshTrustedDevices();
      if (trust && digest === peer.verifyDigest) {
        peer.verified = true;
        peer.tampered = false;
      }
    } catch {
      if (getActive() === current) report(trust ? 'Could not save this device. Try again.' : 'Could not remove this trusted device.');
    } finally {
      updatingPeerTrust = false;
      if (getActive() === current) {
        drawPeople(current);
        if (current.verifyPeer === id && modal.getActiveModal() === 'verify') onDrawVerifyModal?.(current, id);
      }
    }
  }

  function onResetIdentityModal() {
    identityDialogRevision++;
    identityChange = undefined;
    get('passkey-file').value = '';
    hideRecoveryWords();
    get('restore-identity').reset();
    get('identity-status').textContent = '';
    updateIdentityOptions();
  }

  for (const control of ['identity-restore-tab', 'switch-identity']) {
    get(control).addEventListener('click', () => {
      showIdentityView('restore');
      get('restore-heading').focus();
      requestPasskeyRestore();
    }, { signal });
  }
  get('identity-backup-tab').addEventListener('click', () => {
    showIdentityView('backup');
    get('identity-name').focus();
  }, { signal });

  for (const control of ['manage-identity', 'room-identity']) {
    get(control).addEventListener('click', event => {
      const trigger = modal.getActiveModal() === 'settings' ? modal.getTrigger() : event.currentTarget;
      if (!modal.openModal('identity', trigger, 'Identity & backup')) return;
      showIdentityView('backup');
      void refreshPasskey();
    }, { signal });
  }

  get('reveal-seed').addEventListener('click', async event => {
    if (!selectedIdentity || identityBusy) return;
    const control = event.currentTarget;
    if (!get('recovery-revealed').hidden) {
      hideRecoveryWords();
      return;
    }
    const revision = identityDialogRevision;
    control.disabled = true;
    try {
      const words = await passkeyTools.backupIdentity(selectedIdentity.deviceId);
      if (revision !== identityDialogRevision || identityView !== 'backup') return;
      get('recovery-words').textContent = words;
      get('recovery-revealed').hidden = false;
      control.textContent = 'Hide words';
      control.setAttribute('aria-expanded', 'true');
    } catch {
      if (revision === identityDialogRevision) passkeyStatus('Could not load recovery words.');
    } finally {
      if (revision === identityDialogRevision) control.disabled = identityBusy;
    }
  }, { signal });

  get('copy-seed').addEventListener('click', async () => {
    const output = get('recovery-words');
    const revision = identityDialogRevision;
    if (get('recovery-revealed').hidden || !selectedIdentity) return;
    try {
      await navigator.clipboard.writeText(output.textContent);
      if (revision === identityDialogRevision) passkeyStatus('Recovery words copied.');
    } catch {
      if (revision !== identityDialogRevision) return;
      const range = document.createRange();
      range.selectNodeContents(output);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    }
  }, { signal });

  get('create-passkey-identity').addEventListener('click', () => {
    if (getActive() || loadingPasskey || savedDeviceId || selectedIdentity || !passkeysSupported || !passkeyTools) return;
    identityOperation(() => passkeyTools.createPasskeyIdentity(pendingNewPasskey), result => {
      if (result.pending) {
        pendingNewPasskey = result.pending;
        passkeyStatus('Your provider needs another confirmation. Select Finish creating passkey identity.');
        return;
      }
      useIdentity(result.identity, result.backup);
      passkeyStatus('Identity created. Restore it with this passkey or your 12 recovery words.');
    });
  }, { signal });

  get('remember-identity').addEventListener('click', () => {
    if (savedDeviceId || selectedIdentity) return;
    const current = getActive();
    identityOperation(async () => {
      const [guest, tools] = await Promise.all([getAnonymousIdentity(), import(identityUrl)]);
      return guest.phrase ? tools.rememberIdentity(guest.phrase) : tools.loadIdentity(true);
    }, async identity => {
      useIdentity(identity);
      if (current && getActive() === current && (await current.identity).deviceId === identity.deviceId) {
        current.persistent = true;
        current.deviceId = identity.deviceId;
        storage.rememberRecentRoom(current);
        if (current.customName) {
          saveNickname(current.name);
        } else {
          current.name = savedName(identity.deviceId);
          get('name').value = current.name;
        }
        profile(current);
        drawPeople(current);
      } else if (current && getActive() === current) {
        passkeyStatus('This chat is still anonymous. The saved identity is available for future chats.');
      }
      updateIdentityOptions();
    });
  }, { signal });

  get('continue-identity').addEventListener('click', continueSavedIdentity, { signal });
  get('use-saved-identity').addEventListener('click', continueSavedIdentity, { signal });
  get('restore-passkey-identity').addEventListener('click', requestPasskeyRestore, { signal });

  get('export-passkey').addEventListener('click', async () => {
    if (!selectedIdentity || !unlockedPasskey || identityBusy) return;
    try {
      const backup = await passkeyTools.savedPasskey();
      if (!backup) return;
      const url = URL.createObjectURL(new Blob([JSON.stringify(backup)], { type: 'application/json' }));
      downloadLink(`relay-chat-${backup.deviceId.slice(0, 8)}.passkey.json`, url);
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      passkeyStatus('Encrypted backup downloaded.');
    } catch {
      passkeyStatus('Could not download the encrypted backup.');
    }
  }, { signal });

  get('copy-passkey-backup').addEventListener('click', async () => {
    if (!selectedIdentity || !unlockedPasskey || identityBusy) return;
    try {
      const backup = await passkeyTools.savedPasskey();
      if (!backup) return;
      await navigator.clipboard.writeText(JSON.stringify(backup));
      passkeyStatus('Encrypted backup copied. Paste it into a secure note in your password manager.');
    } catch {
      passkeyStatus('Could not copy the backup. Try downloading it.');
    }
  }, { signal });

  get('import-passkey').addEventListener('click', () => get('passkey-file').click(), { signal });
  get('passkey-file').addEventListener('change', async event => {
    const input = event.currentTarget;
    const [file] = input.files;
    input.value = '';
    if (!file || getActive() || identityBusy || !passkeyTools) return;
    const revision = identityDialogRevision;
    try {
      if (file.size > passkeyTools.maxBackupBytes) throw new Error('This passkey backup is too large.');
      const backup = passkeyTools.parsePasskeyBackup(await file.text());
      if (revision === identityDialogRevision && identityView === 'restore' && modal.getActiveModal() === 'identity') {
        stageIdentityChange({ kind: 'passkey', backup });
      }
    } catch (error) {
      if (revision === identityDialogRevision) passkeyStatus(error.message);
    }
  }, { signal });

  get('restore-identity').addEventListener('submit', event => {
    event.preventDefault();
    if (getActive() || identityBusy || !passkeyTools) return;
    const field = event.currentTarget.querySelector('textarea');
    const value = field.value.trim();
    const revision = identityDialogRevision;
    identityOperation(async () => {
      if (value.startsWith('{') && passkeysSupported) return {
        kind: 'passkey', backup: passkeyTools.parsePasskeyBackup(value)
      };
      return { kind: 'words', ...await passkeyTools.previewRecoveryWords(value) };
    }, change => {
      if (revision === identityDialogRevision && identityView === 'restore' && modal.getActiveModal() === 'identity') {
        field.value = '';
        stageIdentityChange(change);
      }
    });
  }, { signal });

  get('wipe-identity').addEventListener('click', () => {
    if (savedDeviceId && !identityBusy) stageIdentityChange({ kind: 'forget' });
  }, { signal });

  get('cancel-identity-change').addEventListener('click', () => {
    const forget = identityChange?.kind === 'forget';
    showIdentityView(identityView);
    get(forget ? 'wipe-identity' : 'restore-heading').focus();
  }, { signal });

  get('confirm-identity-change').addEventListener('click', () => {
    const change = identityChange;
    if (!change || getActive() || identityBusy || !passkeyTools) return;
    if (change.kind === 'forget') {
      const previousId = savedDeviceId;
      identityOperation(() => passkeyTools.wipeIdentity(), () => {
        identityMetadataRevision++;
        loadingPasskey = false;
        selectedIdentity = savedDeviceId = localPasskey = pendingNewPasskey = identityChange = undefined;
        unlockedPasskey = false;
        guestIdentity = undefined;
        void getAnonymousIdentity().catch(() => {});
        trusted.stopTrustedListeners();
        trusted.clearInvitations();
        storage.clearIdentityData(previousId);
        drawRecentRooms();
        if (!getActive()) storage.loadPreferences();
        passkeyStatus('Saved identity removed from this browser.');
        if (modal.getActiveModal() === 'identity') {
          updateIdentityOptions();
          get('identity-name').focus();
        }
      });
    } else if (change.session) {
      identityOperation(() => passkeyTools.savePasskeyIdentity(change.session, true),
        ({ identity, backup }) => {
          showIdentityView('backup');
          useIdentity(identity, backup);
          passkeyStatus('Identity restored.');
        });
    } else {
      const backup = change.backup;
      identityOperation(() => backup ? passkeyTools.unlockWithPasskey(backup, true) : passkeyTools.restoreIdentity(change.phrase),
        identity => {
          showIdentityView('backup');
          useIdentity(identity, backup);
          passkeyStatus('Identity restored.');
        });
    }
  }, { signal });

  function init() {
    updateIdentityOptions();
    void getAnonymousIdentity().catch(() => {});
    void checkPasskeyCapabilities();
    void refreshPasskey();
    void trusted.refreshTrustedDevices();
  }

  return {
    getSelectedIdentity,
    isIdentityBusy,
    isUpdatingPeerTrust,
    getAnonymousIdentity,
    identityChoice,
    getIdentity,
    peerVerifyStatus,
    updateIdentityOptions,
    updatePeerTrust,
    onResetIdentityModal,
    init
  };
}
