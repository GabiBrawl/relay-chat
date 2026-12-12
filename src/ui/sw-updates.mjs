import { swUrl } from './constants.mjs';

const defaultCheckIntervalMs = 15 * 60 * 1000;
const defaultMinCheckGapMs = 60 * 1000;
const versionQueryTimeoutMs = 1000;
const updateToastId = 'app-update';

export function queryWorkerVersion(worker, timeoutMs = versionQueryTimeoutMs) {
  if (!worker || typeof MessageChannel !== 'function') return Promise.resolve('');
  return new Promise(resolve => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => {
      channel.port1.onmessage = null;
      resolve('');
    }, timeoutMs);
    channel.port1.onmessage = ({ data }) => {
      clearTimeout(timer);
      channel.port1.onmessage = null;
      resolve(typeof data?.version === 'string' ? data.version : '');
    };
    try {
      worker.postMessage({ type: 'GET_VERSION' }, [channel.port2]);
    } catch {
      clearTimeout(timer);
      resolve('');
    }
  });
}

export function createSwUpdates({
  toasts,
  getActive,
  signal,
  serviceWorker = globalThis.navigator?.serviceWorker,
  reload = () => window.location.reload(),
  checkIntervalMs = defaultCheckIntervalMs,
  minCheckGapMs = defaultMinCheckGapMs
}) {
  let registration;
  let pendingWorker;
  let pendingVersion = '';
  let dismissedVersion = '';
  let hadController = Boolean(serviceWorker?.controller);
  let refreshRequested = false;
  let applyingUpdate = false;
  let controllerUpdatedElsewhere = false;
  let checking = false;
  let lastCheckAt = 0;
  let reloaded = false;

  function reloadPage() {
    if (reloaded) return;
    reloaded = true;
    reload();
  }

  function updateMessage() {
    if (controllerUpdatedElsewhere) {
      return getActive()
        ? 'Relay Chat updated in another tab. Refreshing will leave this chat.'
        : 'Relay Chat updated in another tab. Refresh to use the new version.';
    }
    return getActive()
      ? 'A new version is available. Refreshing will leave this chat.'
      : 'A new version of Relay Chat is available.';
  }

  function showUpdateToast({ busy = applyingUpdate } = {}) {
    if (!pendingWorker && !controllerUpdatedElsewhere) return;
    if (pendingVersion && dismissedVersion === pendingVersion) return;
    toasts.pushToast(updateMessage(), {
      id: updateToastId,
      tone: 'info',
      duration: 0,
      persistent: true,
      actionLabel: busy ? 'Updating…' : 'Refresh',
      actionDisabled: busy,
      onAction: () => { void applyUpdate(); },
      onDismiss: () => {
        dismissedVersion = pendingVersion || 'external';
      }
    });
  }

  function syncContext() {
    if (!pendingWorker && !controllerUpdatedElsewhere) return;
    if (pendingVersion && dismissedVersion === pendingVersion) return;
    showUpdateToast();
  }

  async function notifyWaiting(worker) {
    if (!worker || signal.aborted) return;
    const version = (await queryWorkerVersion(worker)) || worker.scriptURL || 'pending';
    if (signal.aborted) return;
    pendingWorker = worker;
    pendingVersion = version;
    controllerUpdatedElsewhere = false;
    if (dismissedVersion === version) return;
    showUpdateToast();
  }

  async function applyUpdate() {
    if (applyingUpdate) return;
    applyingUpdate = true;
    showUpdateToast({ busy: true });

    const target = registration?.waiting || pendingWorker;
    if (controllerUpdatedElsewhere && !target) {
      reloadPage();
      return;
    }
    if (!target) {
      reloadPage();
      return;
    }

    refreshRequested = true;
    const fallbackTimer = setTimeout(() => {
      if (refreshRequested) reloadPage();
    }, 4000);
    signal.addEventListener('abort', () => clearTimeout(fallbackTimer), { once: true });

    target.addEventListener('statechange', () => {
      if (target.state !== 'redundant' || !refreshRequested) return;
      clearTimeout(fallbackTimer);
      if (registration?.waiting && registration.waiting !== target) {
        pendingWorker = registration.waiting;
        registration.waiting.postMessage({ type: 'SKIP_WAITING' });
        return;
      }
      applyingUpdate = false;
      refreshRequested = false;
      pendingWorker = undefined;
      toasts.dismissToast(updateToastId);
    }, { once: true, signal });

    try {
      target.postMessage({ type: 'SKIP_WAITING' });
    } catch {
      clearTimeout(fallbackTimer);
      reloadPage();
    }
  }

  async function checkForUpdate({ force = false } = {}) {
    if (!registration || signal.aborted || applyingUpdate) return;
    if (globalThis.navigator?.onLine === false) return;
    const now = Date.now();
    if (!force && now - lastCheckAt < minCheckGapMs) return;
    if (checking) return;
    checking = true;
    lastCheckAt = now;
    try {
      await registration.update();
    } catch {
      // Ignore offline or transient network failures while checking for updates.
    } finally {
      checking = false;
    }
  }

  function watchInstalling(worker) {
    if (!worker) return;
    const onStateChange = () => {
      if (worker.state === 'installed' && hadController) {
        void notifyWaiting(registration?.waiting || worker);
      }
    };
    worker.addEventListener('statechange', onStateChange, { signal });
    onStateChange();
  }

  async function init() {
    if (!serviceWorker || typeof serviceWorker.register !== 'function' || signal.aborted) return null;

    serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController) {
        hadController = true;
        return;
      }
      if (refreshRequested) {
        reloadPage();
        return;
      }
      controllerUpdatedElsewhere = true;
      pendingWorker = undefined;
      pendingVersion = 'external';
      dismissedVersion = '';
      showUpdateToast({ busy: false });
    }, { signal });

    try {
      registration = await serviceWorker.register(swUrl, {
        scope: new URL('./', swUrl).href,
        updateViaCache: 'none'
      });
    } catch {
      return null;
    }

    if (signal.aborted) return registration;
    lastCheckAt = Date.now();

    if (registration.waiting && hadController) {
      void notifyWaiting(registration.waiting);
    }
    if (registration.installing) {
      watchInstalling(registration.installing);
    }

    registration.addEventListener('updatefound', () => {
      watchInstalling(registration.installing);
    }, { signal });

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') void checkForUpdate();
      }, { signal });
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', () => { void checkForUpdate(); }, { signal });
      window.addEventListener('online', () => { void checkForUpdate({ force: true }); }, { signal });
    }

    if (checkIntervalMs > 0) {
      const interval = setInterval(() => {
        if (typeof document === 'undefined' || document.visibilityState === 'visible') {
          void checkForUpdate();
        }
      }, checkIntervalMs);
      signal.addEventListener('abort', () => clearInterval(interval), { once: true });
    }

    return registration;
  }

  return {
    init,
    checkForUpdate,
    syncContext,
    applyUpdate
  };
}
