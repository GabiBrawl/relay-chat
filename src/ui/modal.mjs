export function createModal({ get, inviteField, narrow, signal, getActive }) {
  const scanPanel = get('scan-panel');
  const hooks = {};
  let activeModal = 'none';
  let modalTrigger;

  function setHooks(nextHooks) {
    Object.assign(hooks, nextHooks);
  }

  function getActiveModal() {
    return activeModal;
  }

  function getTrigger() {
    return modalTrigger;
  }

  function setVerifyState(state) {
    scanPanel.dataset.verifyState = state;
  }

  function openModal(kind, trigger, title) {
    if (activeModal === kind) return false;
    if (activeModal === 'scan') hooks.onStopScanner?.();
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
    get('identity-panel').hidden = kind !== 'identity';
    scanPanel.dataset.view = kind;
    get('mobile-invite').setAttribute('aria-expanded', String(kind === 'scan'));
    if (kind !== 'verify') delete scanPanel.dataset.verifyState;
    if (kind === 'channels') get('channel-name').setCustomValidity('');
    if (scanPanel.open) get('scan-close').focus();
    else scanPanel.showModal();
    return true;
  }

  function closeModal(restoreFocus = true) {
    if (activeModal === 'none') return;
    const previous = activeModal;
    activeModal = 'none';
    if (previous === 'scan') hooks.onStopScanner?.();
    if (previous === 'channels') hooks.onResetChannelForm?.();
    get('invite-panel').hidden = true;
    get('security-panel').hidden = true;
    get('verify-panel').hidden = true;
    get('channel-panel').hidden = true;
    get('settings-panel').hidden = true;
    get('leave-panel').hidden = true;
    get('password-panel').hidden = true;
    get('password-panel').reset();
    get('identity-panel').hidden = true;
    if (previous === 'identity') hooks.onResetIdentityModal?.();
    delete scanPanel.dataset.verifyState;
    hooks.onResetVerifyModal?.();
    const current = getActive();
    if (current) current.verifyPeer = undefined;
    get('nav').setAttribute('aria-expanded', 'false');
    get('mobile-invite').setAttribute('aria-expanded', 'false');
    scanPanel.close();
    if (restoreFocus) {
      const active = getActive();
      const fallback = active ? get(narrow.matches ? (active.direct ? 'direct-settings' : 'nav') : 'open-invite') : inviteField;
      const focus = modalTrigger?.getClientRects().length ? modalTrigger : fallback;
      focus.focus({ preventScroll: true });
    }
    modalTrigger = undefined;
  }

  const sheetHandle = get('sheet-handle');
  let swipeStart;
  sheetHandle.addEventListener('pointerdown', event => {
    swipeStart = event.clientY;
    sheetHandle.setPointerCapture(event.pointerId);
  }, { signal });
  sheetHandle.addEventListener('pointerup', event => {
    if (swipeStart !== undefined && event.clientY - swipeStart >= 44) closeModal();
    swipeStart = undefined;
  }, { signal });
  sheetHandle.addEventListener('pointercancel', () => { swipeStart = undefined; }, { signal });

  scanPanel.addEventListener('click', event => {
    if (event.target !== scanPanel) return;
    const bounds = scanPanel.getBoundingClientRect();
    if (event.clientY < bounds.top || event.clientY > bounds.bottom ||
        event.clientX < bounds.left || event.clientX > bounds.right) closeModal();
  }, { signal });
  get('scan-close').addEventListener('click', () => closeModal(), { signal });
  scanPanel.addEventListener('cancel', event => {
    event.preventDefault();
    closeModal();
  }, { signal });
  get('scan-paste').addEventListener('click', () => {
    closeModal();
    inviteField.focus();
  }, { signal });

  return {
    setHooks,
    getActiveModal,
    getTrigger,
    setVerifyState,
    openModal,
    closeModal
  };
}
