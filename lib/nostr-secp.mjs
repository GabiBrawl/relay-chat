// Minimal BIP-340 Schnorr signing & verification over secp256k1 for Nostr relay envelopes.
const P = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEFFFFFC2Fn;
const N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141n;
const GX = 0x79BE667EF9DCBBAC55A06295CE870B07029BFCDB2DCE28D959F2815B16F81798n;
const GY = 0x483ADA7726A3C4655DA4FBFC0E1108A8FD17B448A68554199C47D08FFB10D4B8n;
const ZERO = { x: 0n, y: 1n, z: 0n };
const G = { x: GX, y: GY, z: 1n };

const encode = new TextEncoder();
const tagPrefixes = new Map();

function mod(value, modulus = P) {
  const result = value % modulus;
  return result >= 0n ? result : result + modulus;
}

function modPow(base, exp, modulus) {
  let result = 1n;
  let b = mod(base, modulus);
  let e = exp;
  while (e > 0n) {
    if (e & 1n) result = mod(result * b, modulus);
    b = mod(b * b, modulus);
    e >>= 1n;
  }
  return result;
}

function modInv(value, modulus = P) {
  return modPow(value, modulus - 2n, modulus);
}

function pointDouble(a) {
  if (a.z === 0n || a.y === 0n) return ZERO;
  const y2 = mod(a.y * a.y);
  const s = mod(4n * a.x * y2);
  const m = mod(3n * a.x * a.x);
  const x = mod(m * m - 2n * s);
  const y = mod(m * (s - x) - 8n * y2 * y2);
  const z = mod(2n * a.y * a.z);
  return { x, y, z };
}

function pointAdd(a, b) {
  if (a.z === 0n) return b;
  if (b.z === 0n) return a;
  const z1z1 = mod(a.z * a.z);
  const z2z2 = mod(b.z * b.z);
  const u1 = mod(a.x * z2z2);
  const u2 = mod(b.x * z1z1);
  const s1 = mod(a.y * b.z * z2z2);
  const s2 = mod(b.y * a.z * z1z1);
  if (u1 === u2) return s1 === s2 ? pointDouble(a) : ZERO;
  const h = mod(u2 - u1);
  const r = mod(s2 - s1);
  const h2 = mod(h * h);
  const h3 = mod(h * h2);
  const u1h2 = mod(u1 * h2);
  const x = mod(r * r - h3 - 2n * u1h2);
  const y = mod(r * (u1h2 - x) - s1 * h3);
  const z = mod(h * a.z * b.z);
  return { x, y, z };
}

function pointMul(scalar, base = G) {
  let acc = ZERO;
  let cur = base;
  let k = scalar;
  while (k > 0n) {
    if (k & 1n) acc = pointAdd(acc, cur);
    cur = pointDouble(cur);
    k >>= 1n;
  }
  return acc;
}

function toAffine(point) {
  if (point.z === 0n) return null;
  const zInv = modInv(point.z, P);
  const zInv2 = mod(zInv * zInv, P);
  return { x: mod(point.x * zInv2, P), y: mod(point.y * zInv * zInv2, P) };
}

function liftX(x) {
  if (x >= P) return null;
  const y2 = mod(modPow(x, 3n, P) + 7n, P);
  const y = modPow(y2, (P + 1n) >> 2n, P);
  if (mod(y * y, P) !== y2) return null;
  return { x, y: (y & 1n) === 0n ? y : P - y, z: 1n };
}

export function bytesToHex(bytes) {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

export function hexToBytes(hex) {
  if (typeof hex !== 'string' || hex.length % 2 !== 0 || !/^[0-9a-f]*$/i.test(hex)) {
    throw new Error('Invalid hex string.');
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function bytesToBigInt(bytes) {
  let n = 0n;
  for (const byte of bytes) n = (n << 8n) | BigInt(byte);
  return n;
}

function bigIntToBytes32(n) {
  const out = new Uint8Array(32);
  let v = n;
  for (let i = 31; i >= 0; i--) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
}

async function taggedHash(tag, ...chunks) {
  let prefix = tagPrefixes.get(tag);
  if (!prefix) {
    const tagHash = new Uint8Array(await crypto.subtle.digest('SHA-256', encode.encode(tag)));
    prefix = new Uint8Array(64);
    prefix.set(tagHash, 0);
    prefix.set(tagHash, 32);
    tagPrefixes.set(tag, prefix);
  }
  const total = prefix.byteLength + chunks.reduce((sum, part) => sum + part.byteLength, 0);
  const buf = new Uint8Array(total);
  buf.set(prefix, 0);
  let offset = prefix.byteLength;
  for (const part of chunks) {
    buf.set(part, offset);
    offset += part.byteLength;
  }
  return new Uint8Array(await crypto.subtle.digest('SHA-256', buf));
}

export function generateNostrKeypair() {
  while (true) {
    const secretKey = crypto.getRandomValues(new Uint8Array(32));
    const d = bytesToBigInt(secretKey);
    if (d === 0n || d >= N) continue;
    const pub = toAffine(pointMul(d));
    if (pub) return { secretKey, pubkey: bytesToHex(bigIntToBytes32(pub.x)) };
  }
}

export async function signNostrHash(hash32, secretKey32, auxRand32) {
  const d0 = bytesToBigInt(secretKey32);
  if (d0 <= 0n || d0 >= N || hash32.byteLength !== 32) throw new Error('Invalid Nostr signing inputs.');
  const pub = toAffine(pointMul(d0));
  if (!pub) throw new Error('Invalid Nostr key.');
  const d = (pub.y & 1n) === 0n ? d0 : N - d0;
  const pk = bigIntToBytes32(pub.x);
  const aux = auxRand32 || crypto.getRandomValues(new Uint8Array(32));
  const t = d ^ bytesToBigInt(await taggedHash('BIP0340/aux', aux));
  const rand = await taggedHash('BIP0340/nonce', bigIntToBytes32(t), pk, hash32);
  const k0 = mod(bytesToBigInt(rand), N);
  if (k0 === 0n) throw new Error('Nostr nonce is zero.');
  const rPoint = toAffine(pointMul(k0));
  const k = (rPoint.y & 1n) === 0n ? k0 : N - k0;
  const rBytes = bigIntToBytes32(rPoint.x);
  const e = mod(bytesToBigInt(await taggedHash('BIP0340/challenge', rBytes, pk, hash32)), N);
  const sig = new Uint8Array(64);
  sig.set(rBytes, 0);
  sig.set(bigIntToBytes32(mod(k + e * d, N)), 32);
  return sig;
}

export async function verifyNostrSignature(sig64, hash32, pubkey32) {
  if (sig64.byteLength !== 64 || hash32.byteLength !== 32 || pubkey32.byteLength !== 32) return false;
  const Ppoint = liftX(bytesToBigInt(pubkey32));
  const r = bytesToBigInt(sig64.subarray(0, 32));
  const s = bytesToBigInt(sig64.subarray(32, 64));
  if (!Ppoint || r >= P || s >= N) return false;
  const e = mod(bytesToBigInt(await taggedHash('BIP0340/challenge', sig64.subarray(0, 32), pubkey32, hash32)), N);
  const negE = e === 0n ? 0n : N - e;
  const R = toAffine(pointAdd(pointMul(s, G), pointMul(negE, Ppoint)));
  return Boolean(R && (R.y & 1n) === 0n && R.x === r);
}
