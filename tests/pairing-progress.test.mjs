import assert from 'node:assert/strict';
import test from 'node:test';
import { observePairingProgress, pairingStatus } from '../lib/pairing-progress.mjs';

test('pairing reports remote negotiation, failure and recovery, but not unused offers or cleanup', () => {
  const connection = Object.assign(new EventTarget(), {
    remoteDescription: null, connectionState: 'new', iceConnectionState: 'new'
  });
  const controller = new AbortController();
  const messages = [];
  const phases = [];
  let failCount = 0;
  observePairingProgress(connection, controller.signal, phase => {
    messages.push(pairingStatus[phase]);
    phases.push(phase);
  }, () => {
    failCount += 1;
  });
  connection.dispatchEvent(new Event('signalingstatechange'));
  assert.deepEqual(messages, []);

  connection.remoteDescription = { type: 'offer' };
  connection.dispatchEvent(new Event('signalingstatechange'));
  assert.deepEqual(messages, ['Device found. Trying to connect…']);
  connection.connectionState = 'connecting';
  connection.dispatchEvent(new Event('connectionstatechange'));
  assert.equal(messages.length, 1);

  connection.iceConnectionState = 'failed';
  connection.dispatchEvent(new Event('iceconnectionstatechange'));
  assert.match(messages.at(-1), /connection failed/);
  assert.equal(failCount, 1);
  connection.iceConnectionState = 'connected';
  connection.connectionState = 'connected';
  connection.dispatchEvent(new Event('connectionstatechange'));
  assert.equal(messages.at(-1), 'Connected. Verifying device…');

  connection.connectionState = 'failed';
  connection.iceConnectionState = 'failed';
  connection.dispatchEvent(new Event('connectionstatechange'));
  assert.equal(failCount, 1);

  connection.connectionState = 'closed';
  connection.dispatchEvent(new Event('connectionstatechange'));
  assert.equal(messages.length, 4);
  controller.abort();
  connection.connectionState = 'connected';
  connection.dispatchEvent(new Event('connectionstatechange'));
  assert.equal(messages.length, 4);
  assert.deepEqual(phases, ['connecting', 'failed', 'verifying', 'failed']);
});
