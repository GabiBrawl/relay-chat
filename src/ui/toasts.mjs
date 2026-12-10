import { button, closeIcon, node, toastAlertIcon, toastInfoIcon, toastSuccessIcon } from './dom.mjs';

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

export function createToasts({ get, getActive }) {
  const status = get('status');
  const activeToasts = new Map();
  let connectToastTimer;
  let toastSequence = 0;

  function dismissToast(id, { userDismissed = false } = {}) {
    const entry = activeToasts.get(id);
    if (!entry) return;
    clearTimeout(entry.timer);
    activeToasts.delete(id);
    if (userDismissed) entry.onDismiss?.();
    const { element } = entry;
    if (!element.isConnected) return;
    element.dataset.closing = 'true';
    element.dataset.open = 'false';
    const cleanup = () => element.remove();
    element.addEventListener('transitionend', cleanup, { once: true });
    setTimeout(cleanup, 260);
  }

  function clearConnectTimer() {
    clearTimeout(connectToastTimer);
    connectToastTimer = undefined;
  }

  function scheduleConnectToast(current) {
    clearConnectTimer();
    connectToastTimer = setTimeout(() => {
      if (getActive() === current && !current.transport) {
        pushToast('Connecting to public relays…', { id: 'status', tone: 'loading' });
      }
    }, 260);
  }

  function clearToasts({ includePersistent = false } = {}) {
    clearConnectTimer();
    for (const [id, entry] of [...activeToasts.entries()]) {
      if (includePersistent || !entry.persistent) dismissToast(id);
    }
  }

  function configureAction(entry, actionLabel, onAction, actionDisabled) {
    entry.onAction = onAction;
    if (!actionLabel || !onAction) {
      entry.action.hidden = true;
      entry.action.disabled = false;
      entry.action.textContent = '';
      entry.element.dataset.hasAction = 'false';
      return;
    }
    entry.action.hidden = false;
    entry.action.disabled = Boolean(actionDisabled);
    entry.action.textContent = actionLabel;
    entry.element.dataset.hasAction = 'true';
  }

  function pushToast(message, {
    id,
    tone = 'info',
    duration,
    actionLabel = '',
    onAction,
    actionDisabled = false,
    onDismiss,
    persistent = false
  } = {}) {
    if (!message) {
      if (id) dismissToast(id);
      return;
    }
    const key = id || `toast-${++toastSequence}`;
    const existing = activeToasts.get(key);
    const life = duration ?? (tone === 'loading' ? 0 : tone === 'warning' || tone === 'error' ? 5500 : 3200);
    if (existing) {
      clearTimeout(existing.timer);
      existing.persistent = Boolean(persistent);
      existing.onDismiss = onDismiss;
      existing.element.dataset.tone = tone;
      existing.element.setAttribute('role', tone === 'warning' || tone === 'error' ? 'alert' : 'status');
      existing.icon.innerHTML = toastVisual(tone);
      existing.text.textContent = message;
      configureAction(existing, actionLabel, onAction, actionDisabled);
      existing.timer = life > 0 ? setTimeout(() => dismissToast(key), life) : undefined;
      return;
    }
    while (activeToasts.size >= 3) {
      const oldest = [...activeToasts.entries()].find(([, item]) => !item.persistent && item.element.dataset.tone !== 'loading')?.[0]
        ?? [...activeToasts.entries()].find(([, item]) => !item.persistent)?.[0]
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
    const actions = node('div', 'relay-chat-toast-actions');
    const action = button('');
    action.className = 'relay-chat-button relay-chat-primary relay-chat-toast-action';
    action.hidden = true;
    const close = button('');
    close.className = 'relay-chat-toast-close';
    close.innerHTML = closeIcon;
    close.setAttribute('aria-label', 'Dismiss notification');
    close.addEventListener('click', () => dismissToast(key, { userDismissed: true }));
    actions.append(action, close);
    element.append(icon, text, actions);
    get('toasts').append(element);
    requestAnimationFrame(() => {
      if (activeToasts.get(key)?.element === element) element.dataset.open = 'true';
    });
    const timer = life > 0 ? setTimeout(() => dismissToast(key), life) : undefined;
    const entry = { element, icon, text, action, timer, persistent: Boolean(persistent), onAction, onDismiss };
    action.addEventListener('click', () => entry.onAction?.());
    configureAction(entry, actionLabel, onAction, actionDisabled);
    activeToasts.set(key, entry);
  }

  function report(message, tone) {
    clearConnectTimer();
    if (!getActive()) {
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

  return {
    dismissToast,
    clearConnectTimer,
    scheduleConnectToast,
    clearToasts,
    pushToast,
    report,
    hidePairToast,
    showPairToast
  };
}
