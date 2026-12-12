import { entropyToMnemonic, validateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english';
import { p256 } from '@noble/curves/p256';
import { createPasskey, discoverPasskeyIdentity, getPasskeyKey, getPasskeySecrets, openPasskeyBackup, sealPasskeyBackup } from './passkey';
import type { Credential, PasskeyBackup } from './passkey';
export { detectPasskeys, maxBackupBytes, parsePasskeyBackup } from './passkey';

const encode = new TextEncoder();
const decode = new TextDecoder();
const context = 'relay-chat/identity/v1';
const database = 'relay-chat-identity';
const storeName = 'session';
const curve = 'P-256';
const keyPattern = /^04[0-9a-f]{128}$/;

export type PublicIdentity = { publicKey: string; encryptionKey: string; deviceId: string };
export type Identity = PublicIdentity & { signingKey: CryptoKey; agreementKey: CryptoKey };
export type TrustedDevice = {
  peerPublicKey: string;
  peerEncryptionKey: string;
  peerDeviceId: string;
  label: string;
  pairedAt: number;
};
type SavedIdentity = {
  identity: Identity;
  seed: { key: CryptoKey; iv: Uint8Array; ciphertext: ArrayBuffer };
};
type LinkedIdentity = { passkey: PasskeyBackup };
type IdentityRecord = SavedIdentity | LinkedIdentity;
type RecoveryData = { phrase: string; devices: TrustedDevice[] };
type UnlockedIdentity = { backup: PasskeyBackup; key: CryptoKey; identity: Identity; data: RecoveryData };
let unlocked: UnlockedIdentity | undefined;

function lockedError() {
  const error = new Error('Continue with your passkey or restore your 12 recovery words to unlock this identity.');
  error.name = 'PasskeyLockedError';
  return error;
}

function sameLink(first: PasskeyBackup, second: PasskeyBackup): boolean {
  return first.credentialId === second.credentialId && first.salt === second.salt &&
    first.deviceId === second.deviceId && first.origin === second.origin;
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

function unhex(value: string): Uint8Array {
  return Uint8Array.from(value.match(/../g) || [], byte => parseInt(byte, 16));
}

function b64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export async function deviceId(publicKey: string): Promise<string> {
  if (!keyPattern.test(publicKey)) throw new Error('Invalid public key.');
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', unhex(publicKey))));
}

export function importPublicKey(publicKey: string, name: 'ECDSA' | 'ECDH') {
  if (!keyPattern.test(publicKey)) throw new Error('Invalid public key.');
  return crypto.subtle.importKey('raw', unhex(publicKey), { name, namedCurve: curve }, true,
    name === 'ECDSA' ? ['verify'] : []);
}

export function normalizePhrase(value: string): string {
  const phrase = value.normalize('NFKD').trim().toLowerCase().split(/\s+/).join(' ');
  if (phrase.split(' ').length !== 12 || !validateMnemonic(phrase, wordlist)) {
    throw new Error('Enter all 12 English recovery words in order. Check the spelling and checksum.');
  }
  return phrase;
}

function newPhrase(): string {
  return entropyToMnemonic(crypto.getRandomValues(new Uint8Array(16)), wordlist);
}

async function deriveIdentity(phrase: string): Promise<Identity> {
  const password = await crypto.subtle.importKey('raw', encode.encode(phrase), 'PBKDF2', false, ['deriveBits']);
  const master = new Uint8Array(await crypto.subtle.deriveBits({
    name: 'PBKDF2', salt: encode.encode(context), iterations: 200000, hash: 'SHA-256'
  }, password, 256));
  const root = await crypto.subtle.importKey('raw', master, 'HKDF', false, ['deriveBits']);
  master.fill(0);

  async function keyPair(name: 'ECDSA' | 'ECDH', purpose: string) {
    const bytes = new Uint8Array(await crypto.subtle.deriveBits({
      name: 'HKDF', salt: encode.encode(context), info: encode.encode(purpose), hash: 'SHA-256'
    }, root, 384));
    // Reduce 384 uniform bits to a nonzero P-256 scalar with negligible bias.
    const order = p256.CURVE.n;
    const scalar = (BigInt('0x' + hex(bytes)) % (order - 1n)) + 1n;
    bytes.fill(0);
    const secret = unhex(scalar.toString(16).padStart(64, '0'));
    const publicBytes = p256.getPublicKey(secret, false);
    const privateKey = await crypto.subtle.importKey('jwk', {
      kty: 'EC', crv: curve, x: b64url(publicBytes.subarray(1, 33)), y: b64url(publicBytes.subarray(33)),
      d: b64url(secret)
    }, { name, namedCurve: curve }, false, name === 'ECDSA' ? ['sign'] : ['deriveBits']);
    secret.fill(0);
    return { privateKey, publicKey: hex(publicBytes) };
  }

  const [signing, agreement] = await Promise.all([keyPair('ECDSA', 'sign'), keyPair('ECDH', 'agree')]);
  return {
    publicKey: signing.publicKey, encryptionKey: agreement.publicKey, deviceId: await deviceId(signing.publicKey),
    signingKey: signing.privateKey, agreementKey: agreement.privateKey
  };
}

function openDatabase(create: boolean): Promise<IDBDatabase | undefined> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(database, 1);
    let absent = false;
    request.onupgradeneeded = () => {
      if (create) request.result.createObjectStore(storeName);
      else { absent = true; request.transaction?.abort(); }
    };
    request.onerror = () => absent ? resolve(undefined) : reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

async function transaction<T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest | undefined): Promise<T | undefined> {
  const db = await openDatabase(mode === 'readwrite');
  if (!db) return;
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      const request = operation(tx.objectStore(storeName));
      tx.oncomplete = () => resolve(request?.result);
      tx.onabort = () => reject(tx.error || new Error('Browser storage operation was cancelled.'));
    });
  } finally {
    db.close();
  }
}

async function savePhrase(phrase: string, replace: boolean, useExisting = true): Promise<Identity> {
  const [identity, key] = await Promise.all([
    deriveIdentity(phrase), crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
  ]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encode.encode(identity.deviceId) }, key, encode.encode(phrase));
  const record: SavedIdentity = { identity, seed: { key, iv, ciphertext } };
  if (replace) {
    await transaction('readwrite', store => { store.clear(); return store.put(record, 'identity'); });
    unlocked = undefined;
    return identity;
  }
  try {
    await transaction('readwrite', store => store.add(record, 'identity'));
    return identity;
  } catch (error) {
    if (!(error instanceof DOMException) || error.name !== 'ConstraintError') throw error;
    if (!useExisting) throw new Error('This browser already has a saved identity.');
    const saved = await readIdentity();
    if (!saved) throw error;
    return identityFromRecord(saved);
  }
}

function readIdentity() {
  return transaction<IdentityRecord>('readonly', store => store.get('identity'));
}

function identityFromRecord(saved: IdentityRecord): Identity {
  if ('identity' in saved) return saved.identity;
  if (unlocked && sameLink(unlocked.backup, saved.passkey)) return unlocked.identity;
  throw lockedError();
}

export async function loadIdentity(persistent: boolean): Promise<Identity> {
  if (!persistent) {
    const [signing, agreement] = await Promise.all([
      crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: curve }, false, ['sign', 'verify']),
      crypto.subtle.generateKey({ name: 'ECDH', namedCurve: curve }, false, ['deriveBits'])
    ]);
    const [signingBytes, agreementBytes] = await Promise.all([
      crypto.subtle.exportKey('raw', signing.publicKey), crypto.subtle.exportKey('raw', agreement.publicKey)
    ]);
    const publicKey = hex(new Uint8Array(signingBytes));
    return {
      publicKey, deviceId: await deviceId(publicKey), encryptionKey: hex(new Uint8Array(agreementBytes)),
      signingKey: signing.privateKey, agreementKey: agreement.privateKey
    };
  }
  const saved = await readIdentity();
  return saved ? identityFromRecord(saved) : savePhrase(newPhrase(), false);
}

export async function createAnonymousIdentity(): Promise<{ identity: Identity; phrase: string }> {
  const phrase = newPhrase();
  return { identity: await deriveIdentity(phrase), phrase };
}

export async function rememberIdentity(phrase: string): Promise<Identity> {
  return savePhrase(normalizePhrase(phrase), false, false);
}

export async function savedIdentityId(): Promise<string | undefined> {
  const saved = await readIdentity();
  return saved && ('passkey' in saved ? saved.passkey.deviceId : saved.identity.deviceId);
}

export async function loadSavedIdentity(): Promise<Identity> {
  const saved = await readIdentity();
  if (!saved) throw new Error('This browser has no saved identity.');
  return identityFromRecord(saved);
}

export async function backupIdentity(expectedId: string): Promise<string> {
  const saved = await readIdentity();
  if (!saved || identityFromRecord(saved).deviceId !== expectedId) throw new Error('The saved identity changed. Reopen Relay Chat.');
  if ('passkey' in saved) return (await recoveryData(saved.passkey, unlocked!.key)).phrase;
  const { key, iv, ciphertext } = saved.seed;
  const phrase = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: encode.encode(expectedId) }, key, ciphertext);
  return decode.decode(phrase);
}

export function restoreIdentity(phrase: string): Promise<Identity> {
  return savePhrase(normalizePhrase(phrase), true);
}

export async function previewRecoveryWords(value: string) {
  const phrase = normalizePhrase(value);
  const { deviceId } = await deriveIdentity(phrase);
  return { phrase, deviceId };
}

export function wipeIdentity(): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(database);
    request.onsuccess = () => { unlocked = undefined; resolve(); };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Close other Relay Chat tabs and try again.'));
  });
}

async function savedRecords(): Promise<(TrustedDevice | IdentityRecord)[]> {
  return await transaction<(TrustedDevice | IdentityRecord)[]>('readonly', store => store.getAll()) || [];
}

function legacyDevices(items: (TrustedDevice | IdentityRecord)[]): TrustedDevice[] {
  return items.filter((item): item is TrustedDevice => 'peerDeviceId' in item);
}

function validTrustedDevice(value: unknown): value is TrustedDevice {
  if (!value || typeof value !== 'object') return false;
  const record = value as TrustedDevice;
  return typeof record.peerPublicKey === 'string' && keyPattern.test(record.peerPublicKey) &&
    typeof record.peerEncryptionKey === 'string' && keyPattern.test(record.peerEncryptionKey) &&
    typeof record.peerDeviceId === 'string' && /^[a-f0-9]{64}$/.test(record.peerDeviceId) &&
    typeof record.label === 'string' && record.label.length <= 40 &&
    Number.isSafeInteger(record.pairedAt) && record.pairedAt > 0;
}

async function recoveryData(backup: PasskeyBackup, key: CryptoKey): Promise<RecoveryData> {
  if (unlocked?.backup.wrappedSeed === backup.wrappedSeed && unlocked.key === key) return unlocked.data;
  const data = await openPasskeyBackup(key, backup) as Partial<RecoveryData> | null;
  if (!data || typeof data.phrase !== 'string' || !Array.isArray(data.devices) || !data.devices.every(validTrustedDevice)) {
    throw new Error('This passkey backup is damaged.');
  }
  return { phrase: normalizePhrase(data.phrase), devices: data.devices };
}

export async function savedPasskey(): Promise<PasskeyBackup | undefined> {
  const record = await readIdentity();
  return record && 'passkey' in record ? record.passkey : undefined;
}

export function lockPasskey(): void {
  unlocked = undefined;
}

async function preparePasskeyIdentity(credential: Credential, key: CryptoKey, entropy: Uint8Array): Promise<UnlockedIdentity> {
  let phrase: string;
  try {
    phrase = entropyToMnemonic(entropy, wordlist);
  } finally {
    entropy.fill(0);
  }
  const identity = await deriveIdentity(phrase);
  const data = { phrase, devices: [] };
  const backup = await sealPasskeyBackup(key, {
    version: 1, origin: location.origin, deviceId: identity.deviceId, ...credential
  }, data);
  return { backup, key, identity, data };
}

export async function savePasskeyIdentity(session: UnlockedIdentity, replace: boolean) {
  const record: LinkedIdentity = { passkey: session.backup };
  let existing: PasskeyBackup | undefined;
  await transaction('readwrite', store => {
    if (!replace) return store.add(record, 'identity');
    const read = store.get('identity') as IDBRequest<IdentityRecord | undefined>;
    read.onsuccess = () => {
      const current = read.result;
      if (current && 'passkey' in current && sameLink(current.passkey, session.backup)) {
        existing = current.passkey;
        return;
      }
      store.clear();
      store.put(record, 'identity');
    };
    return read;
  });
  unlocked = existing ? { ...session, backup: existing, data: await recoveryData(existing, session.key) } : session;
  return { identity: session.identity, backup: unlocked.backup };
}

export async function createPasskeyIdentity(pending?: Credential) {
  const result = pending ? { credential: pending, ...await getPasskeySecrets(pending, true) } : await createPasskey();
  if (!result.key || !result.entropy) return { pending: result.credential };
  const session = await preparePasskeyIdentity(result.credential, result.key, result.entropy);
  return savePasskeyIdentity(session, false);
}

export async function findPasskeyIdentity() {
  const { credential, key, entropy } = await discoverPasskeyIdentity();
  if (!entropy) throw new Error('Could not recover this passkey identity.');
  return preparePasskeyIdentity(credential, key, entropy);
}

export async function unlockWithPasskey(backup: PasskeyBackup, imported = false): Promise<Identity> {
  if (backup.origin !== location.origin) throw new Error('Open the passkey backup on its original Relay Chat address.');
  const key = await getPasskeyKey(backup);
  const current = imported ? backup : await savedPasskey();
  if (!current || !sameLink(current, backup)) throw new Error('The saved passkey changed. Try again.');
  const data = await recoveryData(current, key);
  const identity = await deriveIdentity(data.phrase);
  if (identity.deviceId !== current.deviceId) throw new Error('This backup contains a different device identity.');
  if (imported) {
    await transaction('readwrite', store => {
      store.clear();
      return store.put({ passkey: current } satisfies LinkedIdentity, 'identity');
    });
  }
  unlocked = { backup: current, key, identity, data };
  return identity;
}

export async function trustedDevices(): Promise<TrustedDevice[]> {
  const items = await savedRecords();
  const record = items.find((item): item is LinkedIdentity => 'passkey' in item);
  if (!record) return legacyDevices(items);
  if (!unlocked || !sameLink(unlocked.backup, record.passkey)) return [];
  return (await recoveryData(record.passkey, unlocked.key)).devices;
}

export async function setTrustedDevice(owner: string, peer: PublicIdentity, label: string, trust: boolean): Promise<void> {
  const backup = await savedPasskey();
  const pin = {
    peerPublicKey: peer.publicKey, peerEncryptionKey: peer.encryptionKey, peerDeviceId: peer.deviceId,
    label: label.slice(0, 40), pairedAt: Date.now()
  } satisfies TrustedDevice;
  if (backup) {
    const session = unlocked;
    if (!session || backup.deviceId !== owner || !sameLink(session.backup, backup)) throw lockedError();
    const previous = await recoveryData(backup, session.key);
    const devices = previous.devices.filter(device => device.peerDeviceId !== peer.deviceId);
    if (trust) devices.push(pin);
    const data = { phrase: previous.phrase, devices };
    const updated = await sealPasskeyBackup(session.key, backup, data);
    await transaction('readwrite', store => {
      const current = store.get('identity');
      current.onsuccess = () => {
        if (current.result?.passkey?.wrappedSeed !== backup.wrappedSeed) { store.transaction.abort(); return; }
        store.put({ passkey: updated } satisfies LinkedIdentity, 'identity');
      };
      return current;
    });
    if (unlocked === session) unlocked = { ...session, backup: updated, data };
    return;
  }
  await transaction('readwrite', store => {
    const current = store.get('identity');
    current.onsuccess = () => {
      if (current.result?.identity?.deviceId !== owner) { store.transaction.abort(); return; }
      const key = `trusted/${peer.deviceId}`;
      if (!trust) store.delete(key);
      else store.put(pin, key);
    };
    return current;
  });
}

export async function dailyRoom(identity: Identity, peer: TrustedDevice, date = new Date()) {
  const address = encode.encode(JSON.stringify([[identity.publicKey, peer.peerPublicKey].sort(), date.toISOString().slice(0, 10)]));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', address));
  const publicKey = await importPublicKey(peer.peerEncryptionKey, 'ECDH');
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: publicKey }, identity.agreementKey, 256));
  try {
    const key = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveBits']);
    const password = await crypto.subtle.deriveBits({
      name: 'HKDF', salt: digest, info: encode.encode(context + '/trusted-room'), hash: 'SHA-256'
    }, key, 256);
    return { code: hex(digest).slice(0, 32), password: hex(new Uint8Array(password)), expectedDevice: peer.peerDeviceId };
  } finally {
    shared.fill(0);
  }
}
