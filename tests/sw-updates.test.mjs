import assert from 'node:assert/strict';
import test from 'node:test';
import { createSwUpdates } from '../src/ui/sw-updates.mjs';

function createFakeToasts() {
  const entries = new Map();
  return {
    entries,
    pushToast(message, options = {}) {
      entries.set(options.id || `t-${entries.size}`, { message, ...options });
    },
    dismissToast(id, { userDismissed = false } = {}) {
      const entry = entries.get(id);
      if (!entry) return;
      entries.delete(id);
      if (userDismissed) entry.onDismiss?.();
    }
  };
}

function createEmitter() {
  const target = new EventTarget();
  return {
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    dispatch(type, extra = {}) {
      const event = new Event(type);
      Object.assign(event, extra);
      target.dispatchEvent(event);
    }
  };
}

function createFakeWorker(version, initialState = 'installed') {
  const emitter = createEmitter();
  const messages = [];
  return {
    scriptURL: 'https://chat.gabibrawl.dev/sw.js',
    state: initialState,
    messages,
    addEventListener: emitter.addEventListener,
    setState(next) {
      this.state = next;
      emitter.dispatch('statechange');
    },
    postMessage(data, ports = []) {
      messages.push(data);
      if (data?.type === 'GET_VERSION' && ports[0]) {
        ports[0].postMessage({ type: 'VERSION', version });
      }
    }
  };
}

test('first-time SW install + clients.claim() does not prompt or reload', async () => {
  const toasts = createFakeToasts();
  const swEmitter = createEmitter();
  const regEmitter = createEmitter();
  let reloads = 0;

  const installing = createFakeWorker('rc-v1', 'installing');
  const registration = {
    installing,
    waiting: null,
    addEventListener: regEmitter.addEventListener,
    async update() {}
  };
  const serviceWorker = {
    controller: null,
    addEventListener: swEmitter.addEventListener,
    async register() { return registration; }
  };

  const controller = new AbortController();
  const updates = createSwUpdates({
    toasts,
    getActive: () => null,
    signal: controller.signal,
    serviceWorker,
    reload: () => { reloads += 1; },
    checkIntervalMs: 0
  });

  await updates.init();
  installing.setState('installed');
  installing.setState('activated');
  serviceWorker.controller = installing;
  swEmitter.dispatch('controllerchange');

  assert.equal(toasts.entries.size, 0);
  assert.equal(reloads, 0);
  controller.abort();
});

test('waiting SW notifies user, adapts to active room context, respects dismissal per version, and refreshes on click', async () => {
  const toasts = createFakeToasts();
  const swEmitter = createEmitter();
  const regEmitter = createEmitter();
  let reloads = 0;
  let activeRoom = { code: 'a'.repeat(32) };

  const v1 = createFakeWorker('rc-v1', 'activated');
  const v2 = createFakeWorker('rc-v2', 'installed');
  const registration = {
    installing: null,
    waiting: v2,
    addEventListener: regEmitter.addEventListener,
    async update() {}
  };
  const serviceWorker = {
    controller: v1,
    addEventListener: swEmitter.addEventListener,
    async register() { return registration; }
  };

  const controller = new AbortController();
  const updates = createSwUpdates({
    toasts,
    getActive: () => activeRoom,
    signal: controller.signal,
    serviceWorker,
    reload: () => { reloads += 1; },
    checkIntervalMs: 0
  });

  await updates.init();
  await new Promise(r => setTimeout(r, 10));

  let toast = toasts.entries.get('app-update');
  assert.ok(toast);
  assert.match(toast.message, /Refreshing will leave this chat/);
  assert.equal(toast.actionLabel, 'Refresh');
  assert.equal(toast.persistent, true);

  // Leave room -> message updates for lobby
  activeRoom = null;
  updates.syncContext();
  toast = toasts.entries.get('app-update');
  assert.equal(toast.message, 'A new version of Relay Chat is available.');

  // User dismisses rc-v2 -> re-checking rc-v2 stays quiet
  toasts.dismissToast('app-update', { userDismissed: true });
  assert.equal(toasts.entries.has('app-update'), false);
  regEmitter.dispatch('updatefound');
  registration.installing = v2;
  await new Promise(r => setTimeout(r, 10));
  assert.equal(toasts.entries.has('app-update'), false);

  // Newer rc-v3 arrives -> notifies again!
  const v3 = createFakeWorker('rc-v3', 'installing');
  registration.installing = v3;
  registration.waiting = null;
  regEmitter.dispatch('updatefound');
  registration.waiting = v3;
  v3.setState('installed');
  await new Promise(r => setTimeout(r, 10));

  toast = toasts.entries.get('app-update');
  assert.ok(toast);
  assert.equal(toast.actionLabel, 'Refresh');

  // Clicking Refresh triggers SKIP_WAITING and reloads on controllerchange
  toast.onAction();
  assert.equal(toasts.entries.get('app-update').actionLabel, 'Updating…');
  assert.equal(toasts.entries.get('app-update').actionDisabled, true);
  assert.deepEqual(v3.messages.at(-1), { type: 'SKIP_WAITING' });
  assert.equal(reloads, 0);

  serviceWorker.controller = v3;
  swEmitter.dispatch('controllerchange');
  assert.equal(reloads, 1);

  controller.abort();
});

test('external tab refresh triggers non-destructive prompt instead of forced reload', async () => {
  const toasts = createFakeToasts();
  const swEmitter = createEmitter();
  const regEmitter = createEmitter();
  let reloads = 0;
  let updateCalls = 0;

  const v1 = createFakeWorker('rc-v1', 'activated');
  const registration = {
    installing: null,
    waiting: null,
    addEventListener: regEmitter.addEventListener,
    async update() { updateCalls += 1; }
  };
  const serviceWorker = {
    controller: v1,
    addEventListener: swEmitter.addEventListener,
    async register(url, opts) {
      assert.equal(opts.updateViaCache, 'none');
      return registration;
    }
  };

  const controller = new AbortController();
  const updates = createSwUpdates({
    toasts,
    getActive: () => ({ code: 'b'.repeat(32) }),
    signal: controller.signal,
    serviceWorker,
    reload: () => { reloads += 1; },
    checkIntervalMs: 0,
    minCheckGapMs: 0
  });

  await updates.init();
  await updates.checkForUpdate({ force: true });
  assert.equal(updateCalls, 1);

  // Another tab triggered SKIP_WAITING -> controllerchange happens without local Refresh click
  swEmitter.dispatch('controllerchange');
  assert.equal(reloads, 0);
  const toast = toasts.entries.get('app-update');
  assert.ok(toast);
  assert.match(toast.message, /updated in another tab/i);

  toast.onAction();
  assert.equal(reloads, 1);
  controller.abort();
});
