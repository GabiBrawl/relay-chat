import assert from 'node:assert/strict';
import test from 'node:test';
import { observePairingProgress } from '../lib/pairing-progress.mjs';

test('pairing reports remote negotiation, failure and recovery, but not unused offers or cleanup', () => {
  const connection = Object.assign(new EventTarget(), {
    remoteDescription: null, connectionState: 'new', iceConnectionState: 'new'
  });
  const controller = new AbortController();
  const messages = [];
  observePairingProgress(connection, controller.signal, message => messages.push(message));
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
  connection.iceConnectionState = 'connected';
  connection.connectionState = 'connected';
  connection.dispatchEvent(new Event('connectionstatechange'));
  assert.equal(messages.at(-1), 'Connected. Verifying device…');

  connection.connectionState = 'closed';
  connection.dispatchEvent(new Event('connectionstatechange'));
  assert.equal(messages.length, 3);
  controller.abort();
  connection.connectionState = 'failed';
  connection.dispatchEvent(new Event('connectionstatechange'));
  assert.equal(messages.length, 3);
});
