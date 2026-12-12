import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { fileArchive } from '../lib/file-archive.mjs';
import { preparePasswordSession, readOrdered, sealedFileChannel } from '../lib/password-session.mjs';
import { createSha256 } from '../lib/sha256.mjs';
import { derivePeerVerification, extractDtlsFingerprints } from '../room.mjs';

test('invites helpers parse rooms, pairing tokens, verify codes, and malformed inputs', async () => {
  globalThis.window = { location: { href: 'https://chat.gabibrawl.dev/' } };
  const invites = await import('../src/ui/invites.mjs');
  const { inviteUrl } = await import('../src/ui/constants.mjs');

  const code = '0123456789abcdef0123456789abcdef';
  const link = invites.roomInvite(code, true, true);
  assert.equal(link, `${inviteUrl.href}#room=${code}&mode=direct&protected=1`);
  assert.deepEqual(invites.parseInvite(link), { code, protectedRoom: true, direct: true });
  assert.deepEqual(invites.parseInvite(`https://chat.gabibrawl.dev/#room=${code}&mode=direct&protected=1`), { code, protectedRoom: true, direct: true });
  assert.deepEqual(invites.parseInvite(code.toUpperCase()), { code, protectedRoom: false, direct: false });

  assert.equal(invites.parsePairing(`relay-chat-pair:${code}`), code);
  assert.equal(invites.parsePairing(`https://chat.gabibrawl.dev/#pair=${code}`), code);

  const validVerify = invites.parseVerifyCode(`relay-chat-verify:${code}:${'a'.repeat(64)}`);
  assert.deepEqual(validVerify, { roomCode: code, digest: 'a'.repeat(64) });
  assert.equal(invites.parseVerifyCode('relay-chat-verify:bad'), null);

  assert.equal(invites.inspectInviteInput('https://evil.example/#room=' + code).kind, 'error');
  assert.equal(invites.inspectInviteInput('').kind, 'empty');
});

test('createSha256 matches Node crypto across empty, small, and multi-block chunked writes', () => {
  const inputs = [
    new Uint8Array(0),
    new TextEncoder().encode('relay-chat-test'),
    new Uint8Array(5000).map((_, idx) => (idx * 31 + 7) & 255)
  ];
  for (const data of inputs) {
    const hasher = createSha256();
    for (let i = 0; i < data.length; i += 17) {
      hasher.update(data.subarray(i, i + 17));
    }
    const expected = createHash('sha256').update(data).digest('hex');
    assert.equal(hasher.digestHex(), expected);
  }
});

test('fileArchive builds valid TAR/PAX blocks and deduplicates sanitized names', async () => {
  const archive = fileArchive([
    { name: 'con.txt', blob: new Blob(['one']) },
    { name: 'con.txt', blob: new Blob(['two']) },
    { name: 'café/notes?.md', blob: new Blob(['three']) }
  ]);
  assert.equal(archive.type, 'application/x-tar');
  assert.equal(archive.size % 512, 0);

  const bytes = new Uint8Array(await archive.arrayBuffer());
  // First header checksum check
  const firstHeader = bytes.subarray(0, 512);
  const storedChecksum = parseInt(new TextDecoder().decode(firstHeader.subarray(148, 154)), 8);
  const headerCopy = new Uint8Array(firstHeader);
  headerCopy.fill(32, 148, 156);
  const computedChecksum = headerCopy.reduce((sum, b) => sum + b, 0);
  assert.equal(storedChecksum, computedChecksum);

  const text = new TextDecoder().decode(bytes);
  assert.match(text, /path=_con\.txt/);
  assert.match(text, /path=_con \(2\)\.txt/);
  assert.match(text, /path=café_notes_\.md/);
});

test('extractDtlsFingerprints and derivePeerVerification produce symmetric SAS codes', async () => {
  const sdpA = 'v=0\r\na=fingerprint:SHA-256 AA:BB:CC\r\na=fingerprint:sha-256 aa:bb:cc\r\n';
  const sdpB = 'v=0\r\na=fingerprint:SHA-256 11:22:33\r\n';
  const fpA = extractDtlsFingerprints(sdpA);
  const fpB = extractDtlsFingerprints(sdpB);
  assert.deepEqual(fpA, ['sha-256 aa:bb:cc']);

  const sas1 = await derivePeerVerification('room123', 'peer-a', fpA, 'peer-b', fpB);
  const sas2 = await derivePeerVerification('room123', 'peer-b', fpB, 'peer-a', fpA);
  assert.ok(sas1 && /^\d{4} \d{4} \d{4} \d{4}$/.test(sas1.code));
  assert.equal(sas1.code, sas2.code);
  assert.equal(sas1.digest, sas2.digest);
});

test('CPace password session authenticates two peers and seals chat & file frames', async () => {
  const roomCode = 'f'.repeat(32);
  const [sessionA, sessionB] = await Promise.all([
    preparePasswordSession(roomCode, 'correct horse battery staple'),
    preparePasswordSession(roomCode, 'correct horse battery staple')
  ]);

  function makeChannelPair() {
    const a = new EventTarget();
    const b = new EventTarget();
    a.readyState = 'open';
    b.readyState = 'open';
    const deliver = (target, data) => {
      const event = new Event('message');
      event.data = data instanceof Uint8Array
        ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)
        : data;
      queueMicrotask(() => target.dispatchEvent(event));
      return Promise.resolve();
    };
    return {
      a,
      b,
      writeA: data => deliver(b, data),
      writeB: data => deliver(a, data)
    };
  }

  const control = makeChannelPair();
  const acA = new AbortController();
  const acB = new AbortController();

  const receivedA = [];
  const receivedB = [];

  const readyA = new Promise((resolve, reject) => {
    sessionA.connect(
      control.a,
      'peer-1',
      'peer-2',
      acA.signal,
      sealed => resolve(sealed),
      packet => receivedA.push(packet),
      (verified, reason) => { if (!verified) reject(new Error(reason)); },
      control.writeA
    );
  });
  const readyB = new Promise((resolve, reject) => {
    sessionB.connect(
      control.b,
      'peer-2',
      'peer-1',
      acB.signal,
      sealed => resolve(sealed),
      packet => receivedB.push(packet),
      (verified, reason) => { if (!verified) reject(new Error(reason)); },
      control.writeB
    );
  });

  const [sealedA, sealedB] = await Promise.all([readyA, readyB]);
  await sealedA.send({ kind: 'text', text: 'hello from A' });
  await sealedB.send({ kind: 'text', text: 'hello from B' });
  await new Promise(r => setTimeout(r, 20));

  assert.deepEqual(receivedB, [{ kind: 'text', text: 'hello from A' }]);
  assert.deepEqual(receivedA, [{ kind: 'text', text: 'hello from B' }]);

  // Also verify sealedFileChannel direction-bound keys (A sends on id 64, B receives on id 64)
  const filePair = makeChannelPair();
  const fileSenderA = sealedFileChannel(sealedA, 64);
  const fileReceiverB = sealedFileChannel(sealedB, 64);
  const receivedFileFrames = [];
  const fileDone = new Promise((resolve, reject) => {
    readOrdered(filePair.b, async data => {
      receivedFileFrames.push(await fileReceiverB.open(data));
      if (receivedFileFrames.length === 2) resolve();
    }, () => reject(new Error('ordered channel error')), acB.signal);
  });

  filePair.writeA(await fileSenderA.seal('{"type":"offer","name":"demo.txt"}'));
  filePair.writeA(await fileSenderA.seal(new Uint8Array([1, 2, 3, 4])));
  await fileDone;

  assert.equal(receivedFileFrames[0], '{"type":"offer","name":"demo.txt"}');
  assert.deepEqual(new Uint8Array(receivedFileFrames[1]), new Uint8Array([1, 2, 3, 4]));

  acA.abort();
  acB.abort();
  sessionA.close();
  sessionB.close();
});
