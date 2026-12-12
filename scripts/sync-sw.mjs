import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const swPath = join(rootDir, 'sw.js');

const queryVersionTargets = [
  'index.html',
  'terms.html',
  'privacy.html',
  'reporting.html',
  'src/ui/constants.mjs',
  'src/crypto/auth.mjs',
  'room.mjs',
  'pairing.mjs',
  'files.mjs',
  'lib/transfer.mjs',
  'lib/storage-worker.mjs',
  'lib/password-session.mjs',
  'lib/sealed-media.mjs',
  'lib/relay-fallback.mjs'
];

function sortedFiles(dir, extension) {
  return readdirSync(join(rootDir, dir), { withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.endsWith(extension))
    .map(entry => `./${dir}/${entry.name}`)
    .sort();
}

export function buildManifest(assetVersion) {
  const suffix = `?v=${assetVersion}`;
  const uiModules = sortedFiles('src/ui', '.mjs');
  const libModules = sortedFiles('lib', '.mjs').map(path => `${path}${suffix}`);
  const precachePaths = [
    './index.html',
    './favicon.png',
    `./style.css${suffix}`,
    `./lib/qr/qrcodegen.js${suffix}`,
    `./lib/qr/jsQR.js${suffix}`,
    `./app.js${suffix}`,
    `./room.mjs${suffix}`,
    `./files.mjs${suffix}`,
    `./pairing.mjs${suffix}`,
    `./src/crypto/auth.mjs${suffix}`,
    ...uiModules,
    ...libModules
  ];

  const hash = createHash('sha256');
  hash.update(`asset:${assetVersion}\0`);
  for (const spec of precachePaths) {
    const clean = spec.split('?')[0].replace(/^\.\//, '');
    const bytes = readFileSync(join(rootDir, clean));
    hash.update(spec);
    hash.update('\0');
    hash.update(bytes);
    hash.update('\0');
  }
  const appVersion = `rc-${hash.digest('hex').slice(0, 12)}`;
  return { appVersion, assetVersion, precachePaths };
}

export function parseSwMetadata(source = readFileSync(swPath, 'utf8')) {
  const appVersion = source.match(/^const APP_VERSION = '([^']+)';/m)?.[1] || '';
  const assetVersion = source.match(/^const ASSET_VERSION = '([^']+)';/m)?.[1] || '';
  const listMatch = source.match(/^const PRECACHE_PATHS = \[([\s\S]*?)\];/m);
  const precachePaths = listMatch
    ? [...listMatch[1].matchAll(/'([^']+)'/g)].map(match => match[1])
    : [];
  return { appVersion, assetVersion, precachePaths };
}

function updateQueryVersions(nextVersion) {
  if (!/^[a-z0-9][a-z0-9._-]{0,31}$/i.test(nextVersion)) {
    throw new Error(`Invalid asset version "${nextVersion}".`);
  }
  for (const relPath of queryVersionTargets) {
    const fullPath = join(rootDir, relPath);
    const current = readFileSync(fullPath, 'utf8');
    const updated = current.replace(/\?v=[a-z0-9._-]+/gi, `?v=${nextVersion}`);
    if (updated !== current) writeFileSync(fullPath, updated);
  }
}

export function syncSw({ checkOnly = false, bumpQuery = '' } = {}) {
  if (bumpQuery && !checkOnly) updateQueryVersions(bumpQuery);

  const currentSw = readFileSync(swPath, 'utf8');
  const currentMeta = parseSwMetadata(currentSw);
  const assetVersion = bumpQuery || currentMeta.assetVersion;
  if (!assetVersion) throw new Error('Could not read ASSET_VERSION from sw.js.');

  const expected = buildManifest(assetVersion);
  const expectedArray = `const PRECACHE_PATHS = [\n${expected.precachePaths.map(p => `  '${p}'`).join(',\n')}\n];`;

  let nextSw = currentSw
    .replace(/^const APP_VERSION = '[^']+';/m, `const APP_VERSION = '${expected.appVersion}';`)
    .replace(/^const ASSET_VERSION = '[^']+';/m, `const ASSET_VERSION = '${expected.assetVersion}';`)
    .replace(/^const PRECACHE_PATHS = \[[\s\S]*?\];/m, expectedArray);

  const inSync = nextSw === currentSw;
  if (checkOnly) return { inSync, expected, currentMeta };
  if (!inSync) writeFileSync(swPath, nextSw);
  return { inSync, expected, currentMeta };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const checkOnly = args.includes('--check');
  const bumpIndex = args.indexOf('--bump-query');
  const bumpQuery = bumpIndex >= 0 ? args[bumpIndex + 1] : '';
  const result = syncSw({ checkOnly, bumpQuery });
  if (checkOnly && !result.inSync) {
    console.error(`sw.js is out of date (expected ${result.expected.appVersion}, got ${result.currentMeta.appVersion}). Run: node scripts/sync-sw.mjs`);
    process.exit(1);
  }
  console.log(result.inSync ? `sw.js is in sync (${result.expected.appVersion}).` : `Updated sw.js (${result.expected.appVersion}).`);
}
