export const pairingStatus = {
  connecting: 'Device found. Trying to connect…',
  verifying: 'Connected. Verifying device…',
  failed: 'Device found, but the connection failed. Waiting for another attempt…'
};

// Preallocated offers are not evidence that another device has been found.
export function observePairingProgress(connection, signal, report, onFailed) {
  let previous;
  let failedNotified = false;
  const update = () => {
    if (signal.aborted || !connection.remoteDescription) return;
    const state = connection.connectionState;
    const ice = connection.iceConnectionState;
    if (state === 'closed' || ice === 'closed') return;
    const failed = state === 'failed' || ice === 'failed';
    const phase = failed ? 'failed'
      : state === 'connected' ? 'verifying' : 'connecting';
    if (phase !== previous) {
      previous = phase;
      report?.(phase);
    }
    if (failed && !failedNotified) {
      failedNotified = true;
      onFailed?.();
    }
  };
  for (const event of ['signalingstatechange', 'connectionstatechange', 'iceconnectionstatechange']) {
    connection.addEventListener(event, update, { signal });
  }
  update();
}
