export const pairingStatus = {
  connecting: 'Device found. Trying to connect…',
  verifying: 'Connected. Verifying device…',
  failed: 'Device found, but the connection failed. Waiting for another attempt…'
};

// Preallocated offers are not evidence that another device has been found.
export function observePairingProgress(connection, signal, report) {
  let previous;
  const update = () => {
    if (signal.aborted || !connection.remoteDescription) return;
    const state = connection.connectionState;
    const ice = connection.iceConnectionState;
    if (state === 'closed' || ice === 'closed') return;
    const phase = state === 'failed' || ice === 'failed' ? 'failed'
      : state === 'connected' ? 'verifying' : 'connecting';
    if (phase === previous) return;
    previous = phase;
    report(phase);
  };
  for (const event of ['signalingstatechange', 'connectionstatechange', 'iceconnectionstatechange']) {
    connection.addEventListener(event, update, { signal });
  }
  update();
}
