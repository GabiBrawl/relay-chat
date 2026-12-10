import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { parseSwMetadata, syncSw } from '../scripts/sync-sw.mjs';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const baseOrigin = 'https://chat.gabibrawl.dev/';

function toCanonical(ref, fromFile) {
  const base = new URL(fromFile, baseOrigin);
  const resolved = new URL(ref, base);
  assert.equal(resolved.origin, new URL(baseOrigin).origin, `Unexpected cross-origin module reference ${ref} in ${fromFile}`);
  return resolved.pathname + resolved.search;
}

test('sw.js parses cleanly as a classic Service Worker script', () => {
  const source = readFileSync(join(rootDir, 'sw.js'), 'utf8');
  assert.doesNotThrow(() => new vm.Script(source, { filename: 'sw.js' }));
});

test('sw.js manifest and hash are in sync with runtime files', () => {
  const result = syncSw({ checkOnly: true });
  assert.equal(
    result.inSync,
    true,
    `sw.js manifest is out of sync (expected ${result.expected.appVersion}, got ${result.currentMeta.appVersion}). Run: node scripts/sync-sw.mjs`
  );
});

test('all HTML, module, and worker references match precache with consistent ?v=', () => {
  const { assetVersion, precachePaths } = parseSwMetadata();
  const precacheSet = new Set(precachePaths.map(path => toCanonical(path, 'index.html')));
  const seenByCleanPath = new Map();

  function record(ref, fromFile) {
    const full = toCanonical(ref, fromFile);
    const clean = full.split('?')[0];
    const previous = seenByCleanPath.get(clean);
    if (previous) {
      assert.equal(full, previous, `Conflicting specifiers for ${clean}: ${previous} vs ${full} (from ${fromFile})`);
    } else {
      seenByCleanPath.set(clean, full);
    }
    assert.equal(precacheSet.has(full), true, `Missing ${full} (referenced in ${fromFile}) from sw.js PRECACHE_PATHS`);
    if (full.includes('?')) {
      assert.equal(full.endsWith(`?v=${assetVersion}`), true, `Expected ?v=${assetVersion} on ${full} in ${fromFile}`);
    }
  }

  const html = readFileSync(join(rootDir, 'index.html'), 'utf8');
  for (const match of html.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)="([^"]+)"/g)) {
    const ref = match[1];
    if (ref.startsWith('https://')) continue;
    record(ref, 'index.html');
  }

  const constantsSource = readFileSync(join(rootDir, 'src/ui/constants.mjs'), 'utf8');
  for (const match of constantsSource.matchAll(/export const \w+Url = new URL\('([^']+)', baseUrl\)\.href;/g)) {
    const ref = match[1];
    if (ref === './sw.js') continue;
    record(ref, 'index.html');
  }

  const runtimeJsFiles = precachePaths
    .map(p => p.split('?')[0].replace(/^\.\//, ''))
    .filter(p => (p.endsWith('.js') || p.endsWith('.mjs')) && !p.endsWith('.bundle.mjs') && !p.startsWith('lib/qr/'));

  for (const relPath of runtimeJsFiles) {
    const source = readFileSync(join(rootDir, relPath), 'utf8');
    for (const match of source.matchAll(/^(?:import|export)\b[\s\S]*?\bfrom\s+['"]([^'"]+)['"]/gm)) {
      record(match[1], relPath);
    }
    for (const match of source.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)) {
      record(match[1], relPath);
    }
    for (const match of source.matchAll(/new Worker\(\s*new URL\(\s*['"]([^'"]+)['"]\s*,\s*import\.meta\.url\s*\)/g)) {
      record(match[1], relPath);
    }
  }
});
