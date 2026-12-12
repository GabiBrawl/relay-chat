import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import {
  bytesToHex, generateNostrKeypair, hexToBytes, signNostrHash, verifyNostrSignature
} from '../lib/nostr-secp.mjs';

test('signNostrHash matches official BIP-340 test vectors', async () => {
  // BIP-0340 vectors 0 and 1 (odd and even Y parity cases)
  const vectors = [
    {
      sk: '0000000000000000000000000000000000000000000000000000000000000003',
      pk: 'f9308a019258c31049344f85f89d5229b531c845836f99b08601f113bce036f9',
      aux: '0000000000000000000000000000000000000000000000000000000000000000',
      msg: '0000000000000000000000000000000000000000000000000000000000000000',
      sig: 'e907831f80848d1069a5371b402410364bdf1c5f8307b0084c55f1ce2dca821525f66a4a85ea8b71e482a74f382d2ce5ebeee8fdb2172f477df4900d310536c0'
    },
    {
      sk: 'b7e151628aed2a6abf7158809cf4f3c762e7160f38b4da56a784d9045190cfef',
      pk: 'dff1d77f2a671c5f36183726db2341be58feae1da2deced843240f7b502ba659',
      aux: '0000000000000000000000000000000000000000000000000000000000000001',
      msg: '243f6a8885a308d313198a2e03707344a4093822299f31d0082efa98ec4e6c89',
      sig: '6896bd60eeae296db48a229ff71dfe071bde413e6d43f917dc8dcf8c78de33418906d11ac976abccb20b091292bff4ea897efcb639ea871cfa95f6de339e4b0a'
    }
  ];

  for (const vector of vectors) {
    const sig = await signNostrHash(hexToBytes(vector.msg), hexToBytes(vector.sk), hexToBytes(vector.aux));
    assert.equal(bytesToHex(sig), vector.sig);
    assert.equal(await verifyNostrSignature(sig, hexToBytes(vector.msg), hexToBytes(vector.pk)), true);
  }
});

test('generateNostrKeypair produces working keys for Nostr event signing', async () => {
  const kp = generateNostrKeypair();
  const payload = createHash('sha256').update('relay-chat-nostr-envelope').digest();
  const sig = await signNostrHash(payload, kp.secretKey);
  assert.equal(await verifyNostrSignature(sig, payload, hexToBytes(kp.pubkey)), true);
  assert.equal(await verifyNostrSignature(sig, createHash('sha256').update('tampered').digest(), hexToBytes(kp.pubkey)), false);
});
