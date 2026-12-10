const encode = new TextEncoder();
const decode = new TextDecoder('utf-8', { fatal: true });
const purpose = 'relay-chat/passkey-backup/v1';
const recoverySalt = encode.encode('relay-chat/passkey-recovery/v1!!');
const recoveryHandle = encode.encode('relay-chat/prf/v1:');
export const maxBackupBytes = 1024 * 1024;
const base64Pattern = /^[A-Za-z0-9_-]+$/;
const devicePattern = /^[a-f0-9]{64}$/;

export type Credential = { credentialId: string; salt: string };
export type PasskeyBackup = Credential & {
  version: 1;
  origin: string;
  deviceId: string;
  iv: string;
  wrappedSeed: string;
};
type Header = Omit<PasskeyBackup, 'iv' | 'wrappedSeed'>;
type ExtensionResults = {
  prf?: { enabled?: boolean; results?: { first?: ArrayBuffer | ArrayBufferView } };
};

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function fromBase64(value: string): Uint8Array {
  if (!base64Pattern.test(value)) throw new Error('Invalid passkey backup encoding.');
  const bytes = Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), char => char.charCodeAt(0));
  if (toBase64(bytes) !== value) throw new Error('Invalid passkey backup encoding.');
  return bytes;
}

function random(size: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(size));
}

export function passkeysAvailable(): boolean {
  return isSecureContext && typeof PublicKeyCredential === 'function' &&
    typeof navigator.credentials?.create === 'function' && typeof navigator.credentials?.get === 'function';
}

export async function detectPasskeys(): Promise<boolean> {
  if (!passkeysAvailable()) return false;
  const api = PublicKeyCredential as typeof PublicKeyCredential & {
    getClientCapabilities?: () => Promise<Record<string, boolean>>;
  };
  try {
    const capabilities = await api.getClientCapabilities?.();
    return capabilities?.['extension:prf'] !== false;
  } catch {
    return true;
  }
}

function firstResult(extensions: ExtensionResults): Uint8Array | undefined {
  const value = extensions.prf?.results?.first;
  const bytes = ArrayBuffer.isView(value)
    ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
    : value instanceof ArrayBuffer ? new Uint8Array(value) : undefined;
  return bytes?.byteLength === 32 ? bytes : undefined;
}

async function passkeySecrets(bytes: Uint8Array, salt: Uint8Array, credentialId: string, recoverable: boolean) {
  let root: CryptoKey;
  try {
    root = await crypto.subtle.importKey('raw', bytes, 'HKDF', false, ['deriveKey', 'deriveBits']);
  } finally {
    bytes.fill(0);
  }
  const params = (domain: string) => ({
    name: 'HKDF', hash: 'SHA-256', salt, info: encode.encode(JSON.stringify([domain, location.origin, credentialId]))
  });
  const key = await crypto.subtle.deriveKey(params(purpose), root, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const entropy = recoverable
    ? new Uint8Array(await crypto.subtle.deriveBits(params('relay-chat/passkey-identity/v1'), root, 128))
    : undefined;
  return { key, entropy };
}

export async function createPasskey(): Promise<{ credential: Credential; key?: CryptoKey; entropy?: Uint8Array }> {
  const salt = recoverySalt;
  const prf = { eval: { first: salt } };
  const userId = random(32);
  userId.set(recoveryHandle);
  const label = 'Relay Chat passkey identity';
  const result = await navigator.credentials.create({ publicKey: {
    challenge: random(32),
    rp: { name: 'Relay Chat' },
    user: { id: userId, name: label, displayName: label },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    attestation: 'none',
    extensions: { prf } as AuthenticationExtensionsClientInputs
  } }) as PublicKeyCredential | null;
  if (!result) throw new DOMException('Passkey creation was cancelled.', 'NotAllowedError');
  const extensions = result.getClientExtensionResults() as ExtensionResults;
  const first = firstResult(extensions);
  if (!first && extensions.prf?.enabled !== true) {
    throw new DOMException('This passkey provider does not support PRF. You can still use your recovery words.', 'NotSupportedError');
  }
  const credentialId = toBase64(new Uint8Array(result.rawId));
  const credential = { credentialId, salt: toBase64(salt) };
  return { credential, ...(first && await passkeySecrets(first, salt, credentialId, true)) };
}

async function requestPasskey(extensions: AuthenticationExtensionsClientInputs, credentialId?: string) {
  const result = await navigator.credentials.get({ publicKey: {
    challenge: random(32),
    ...(credentialId && { allowCredentials: [{ type: 'public-key', id: fromBase64(credentialId) }] }),
    userVerification: 'required',
    extensions
  } }) as PublicKeyCredential | null;
  if (!result) throw new DOMException('Passkey unlock was cancelled.', 'NotAllowedError');
  const selected = toBase64(new Uint8Array(result.rawId));
  if (credentialId && selected !== credentialId) throw new Error('This passkey does not match the backup.');
  return {
    selected, userHandle: (result.response as AuthenticatorAssertionResponse | undefined)?.userHandle,
    extensions: result.getClientExtensionResults() as ExtensionResults
  };
}

export async function getPasskeySecrets(credential: Credential, recoverable = false) {
  const { credentialId } = credential;
  const salt = fromBase64(credential.salt);
  const { extensions } = await requestPasskey({ prf: { eval: { first: salt } } } as AuthenticationExtensionsClientInputs, credentialId);
  const first = firstResult(extensions);
  if (!first) {
    throw new DOMException('This passkey did not return a PRF result. Try its original provider or use your recovery words.', 'NotSupportedError');
  }
  return passkeySecrets(first, salt, credentialId, recoverable);
}

export async function getPasskeyKey(credential: Credential): Promise<CryptoKey> {
  return (await getPasskeySecrets(credential)).key;
}

export async function discoverPasskeyIdentity() {
  const { selected, userHandle, extensions } = await requestPasskey({
    prf: { eval: { first: recoverySalt } }
  } as AuthenticationExtensionsClientInputs);
  const handle = userHandle && new Uint8Array(userHandle);
  const first = firstResult(extensions);
  if (handle?.length !== 32 || !recoveryHandle.every((byte, index) => byte === handle[index])) {
    first?.fill(0);
    throw new Error('This passkey cannot restore an identity on its own. Use your recovery words or encrypted backup.');
  }
  if (!first) throw new Error('This password manager did not provide the PRF result needed to restore this identity.');
  const credential = { credentialId: selected, salt: toBase64(recoverySalt) };
  return { credential, ...await passkeySecrets(first, recoverySalt, selected, true) };
}

function additionalData(header: Header): Uint8Array {
  return encode.encode(JSON.stringify([purpose, header.version, header.origin, header.deviceId, header.credentialId, header.salt]));
}

export function parsePasskeyBackup(text: string): PasskeyBackup {
  if (text.length > maxBackupBytes) throw new Error('This passkey backup is too large.');
  let record;
  try { record = JSON.parse(text); } catch { throw new Error('Select a Relay Chat passkey backup file.'); }
  if (!record || record.version !== 1 || typeof record.origin !== 'string' ||
      typeof record.deviceId !== 'string' || !devicePattern.test(record.deviceId) ||
      !['credentialId', 'salt', 'iv', 'wrappedSeed'].every(field => typeof record[field] === 'string')) {
    throw new Error('Select a Relay Chat passkey backup file.');
  }
  if (record.origin !== location.origin) throw new Error('Open this backup on the same Relay Chat address where you linked the passkey.');
  if (record.credentialId.length > 4096 || fromBase64(record.credentialId).byteLength === 0 ||
      fromBase64(record.salt).byteLength !== 32 || fromBase64(record.iv).byteLength !== 12 ||
      fromBase64(record.wrappedSeed).byteLength <= 16) throw new Error('This passkey backup is damaged.');
  return {
    version: 1, origin: record.origin, deviceId: record.deviceId, credentialId: record.credentialId,
    salt: record.salt, iv: record.iv, wrappedSeed: record.wrappedSeed
  };
}

export async function sealPasskeyBackup(key: CryptoKey, header: Header, data: unknown): Promise<PasskeyBackup> {
  const iv = random(12);
  const plaintext = encode.encode(JSON.stringify(data));
  try {
    const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: additionalData(header) }, key, plaintext);
    return { ...header, iv: toBase64(iv), wrappedSeed: toBase64(new Uint8Array(ciphertext)) };
  } finally {
    plaintext.fill(0);
  }
}

export async function openPasskeyBackup(key: CryptoKey, backup: PasskeyBackup): Promise<unknown> {
  let plaintext: Uint8Array;
  try {
    plaintext = new Uint8Array(await crypto.subtle.decrypt({
      name: 'AES-GCM', iv: fromBase64(backup.iv), additionalData: additionalData(backup)
    }, key, fromBase64(backup.wrappedSeed)));
  } catch {
    throw new Error('This passkey could not unlock the backup. Try the linked passkey or use your recovery words.');
  }
  try { return JSON.parse(decode.decode(plaintext)); } finally { plaintext.fill(0); }
}
