import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { parseSwMetadata } from '../scripts/sync-sw.mjs';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const swSource = readFileSync(join(rootDir, 'sw.js'), 'utf8');
const { appVersion, precachePaths } = parseSwMetadata(swSource);

function createSwHarness({ fetchHandler, initialCaches = {} } = {}) {
  const listeners = new Map();
  const cacheStore = new Map();
  for (const [name, entries] of Object.entries(initialCaches)) {
    cacheStore.set(name, new Map(Object.entries(entries)));
  }

  let globalProxy;
  class MockServiceWorkerGlobalScope {
    static [Symbol.hasInstance](instance) {
      return instance === globalProxy;
    }
  }

  const cachesMock = {
    async open(name) {
      let bucket = cacheStore.get(name);
      if (!bucket) {
        bucket = new Map();
        cacheStore.set(name, bucket);
      }
      return {
        async put(req, res) {
          const key = typeof req === 'string' ? req : req.url;
          bucket.set(key, res);
        },
        async match(req) {
          const key = typeof req === 'string' ? req : req.url;
          return bucket.get(key)?.clone();
        }
      };
    },
    async keys() {
      return [...cacheStore.keys()];
    },
    async delete(name) {
      return cacheStore.delete(name);
    }
  };

  let skipWaitingCalls = 0;
  let claimCalls = 0;
  const fetchedRequests = [];

  const scope = {
    ServiceWorkerGlobalScope: MockServiceWorkerGlobalScope,
    URL,
    Request,
    Response,
    Headers,
    caches: cachesMock,
    location: new URL('https://chat.gabibrawl.dev/sw.js'),
    registration: { scope: 'https://chat.gabibrawl.dev/' },
    clients: {
      async claim() {
        claimCalls += 1;
      }
    },
    async skipWaiting() {
      skipWaitingCalls += 1;
    },
    addEventListener(type, listener) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(listener);
    },
    async fetch(request) {
      fetchedRequests.push(request);
      if (fetchHandler) return fetchHandler(request);
      return new Response(`body:${request.url}`, { status: 200 });
    }
  };
  vm.createContext(scope);
  globalProxy = vm.runInContext('this', scope);
  scope.self = globalProxy;

  vm.runInContext(swSource, scope, { filename: 'sw.js' });

  async function dispatchLifecycle(type, extra = {}) {
    const waiters = [];
    const event = {
      ...extra,
      waitUntil(promise) {
        waiters.push(Promise.resolve(promise));
      }
    };
    for (const fn of listeners.get(type) || []) fn(event);
    await Promise.all(waiters);
  }

  function dispatchMessage(data, ports = [], source = null) {
    for (const fn of listeners.get('message') || []) {
      fn({ data, ports, source });
    }
  }

  async function dispatchFetch(request) {
    let responsePromise = null;
    const event = {
      request,
      respondWith(promise) {
        responsePromise = Promise.resolve(promise);
      }
    };
    for (const fn of listeners.get('fetch') || []) fn(event);
    return {
      intercepted: Boolean(responsePromise),
      response: responsePromise ? await responsePromise : null
    };
  }

  return {
    cacheStore,
    fetchedRequests,
    getSkipWaitingCalls: () => skipWaitingCalls,
    getClaimCalls: () => claimCalls,
    dispatchLifecycle,
    dispatchMessage,
    dispatchFetch
  };
}

test('install precaches all assets with cache: reload and cleans partial cache on failure', async () => {
  const okHarness = createSwHarness();
  await okHarness.dispatchLifecycle('install');

  const cache = okHarness.cacheStore.get(`relay-chat-${appVersion}`);
  assert.ok(cache, 'versioned cache created');
  assert.equal(cache.size, precachePaths.length);
  assert.equal(okHarness.fetchedRequests.every(req => req.cache === 'reload'), true);

  let count = 0;
  const failingHarness = createSwHarness({
    fetchHandler(req) {
      count += 1;
      if (count === 5) return new Response('fail', { status: 500 });
      return new Response(`ok:${req.url}`, { status: 200 });
    }
  });
  await assert.rejects(() => failingHarness.dispatchLifecycle('install'), /Precache failed/);
  assert.equal(failingHarness.cacheStore.has(`relay-chat-${appVersion}`), false);
});

test('activate removes old relay-chat-* caches, preserves unrelated caches, and claims clients', async () => {
  const harness = createSwHarness({
    initialCaches: {
      'relay-chat-old': { 'https://chat.gabibrawl.dev/index.html': new Response('old') },
      [`relay-chat-${appVersion}`]: { 'https://chat.gabibrawl.dev/index.html': new Response('new') },
      'other-site-cache': { 'https://chat.gabibrawl.dev/other': new Response('keep') }
    }
  });

  await harness.dispatchLifecycle('activate');
  assert.equal(harness.cacheStore.has('relay-chat-old'), false);
  assert.equal(harness.cacheStore.has(`relay-chat-${appVersion}`), true);
  assert.equal(harness.cacheStore.has('other-site-cache'), true);
  assert.equal(harness.getClaimCalls(), 1);
});

test('message handler handles SKIP_WAITING and GET_VERSION', () => {
  const harness = createSwHarness();
  const replies = [];
  harness.dispatchMessage({ type: 'GET_VERSION' }, [{ postMessage: msg => replies.push(msg) }]);
  assert.deepStrictEqual(structuredClone(replies), [{ type: 'VERSION', version: appVersion }]);

  const sourceReplies = [];
  harness.dispatchMessage({ type: 'GET_VERSION' }, [], { postMessage: msg => sourceReplies.push(msg) });
  assert.deepStrictEqual(structuredClone(sourceReplies), [{ type: 'VERSION', version: appVersion }]);

  harness.dispatchMessage({ type: 'SKIP_WAITING' });
  assert.equal(harness.getSkipWaitingCalls(), 1);
});

test('fetch handler serves precached shell & assets and bypasses sw.js, cross-origin, and non-GET requests', async () => {
  const harness = createSwHarness();
  await harness.dispatchLifecycle('install');
  harness.fetchedRequests.length = 0;

  // Navigation to root, query root, and index.html serves cached index.html
  for (const url of [
    'https://chat.gabibrawl.dev/',
    'https://chat.gabibrawl.dev/?tools=relay-chat',
    'https://chat.gabibrawl.dev/index.html'
  ]) {
    const res = await harness.dispatchFetch({ url, method: 'GET', mode: 'navigate', cache: 'default' });
    assert.equal(res.intercepted, true, `expected navigation ${url} to be intercepted`);
    assert.equal(await res.response.text(), 'body:https://chat.gabibrawl.dev/index.html');
  }

  // Navigation to unknown HTML path is not hijacked
  const unknownNav = await harness.dispatchFetch({
    url: 'https://chat.gabibrawl.dev/missing.html',
    method: 'GET',
    mode: 'navigate',
    cache: 'default'
  });
  assert.equal(unknownNav.intercepted, false);

  // Precached asset hits cache without calling network fetch
  const moduleRes = await harness.dispatchFetch({
    url: 'https://chat.gabibrawl.dev/src/ui/sw-updates.mjs',
    method: 'GET',
    mode: 'cors',
    cache: 'default'
  });
  assert.equal(moduleRes.intercepted, true);
  assert.equal(await moduleRes.response.text(), 'body:https://chat.gabibrawl.dev/src/ui/sw-updates.mjs');
  assert.equal(harness.fetchedRequests.length, 0);

  // sw.js, cross-origin, POST, blob, and uncached files pass through untouched
  for (const req of [
    { url: 'https://chat.gabibrawl.dev/sw.js', method: 'GET', mode: 'same-origin', cache: 'default' },
    { url: 'https://fonts.googleapis.com/css2?family=Special+Gothic+Expanded+One', method: 'GET', mode: 'cors', cache: 'default' },
    { url: 'https://chat.gabibrawl.dev/README.md', method: 'GET', mode: 'cors', cache: 'default' },
    { url: 'https://chat.gabibrawl.dev/index.html', method: 'POST', mode: 'cors', cache: 'default' },
    { url: 'blob:https://chat.gabibrawl.dev/1234', method: 'GET', mode: 'same-origin', cache: 'default' }
  ]) {
    const pass = await harness.dispatchFetch(req);
    assert.equal(pass.intercepted, false, `expected ${req.method} ${req.url} not to be intercepted`);
  }
});
