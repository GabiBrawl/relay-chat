// Preallocated offers are not evidence that another device has been found.
export function observePairingProgress(connection, signal, report) {
  let previous;
  const update = () => {
    if (signal.aborted || !connection.remoteDescription) return;
    const state = connection.connectionState;
    const ice = connection.iceConnectionState;
    if (state === 'closed' || ice === 'closed') return;
    const message = state === 'failed' || ice === 'failed'
      ? 'Device found, but the connection failed. Waiting for another attempt…'
      : state === 'connected'
        ? 'Connected. Verifying device…'
        : 'Device found. Trying to connect…';
    if (message === previous) return;
    previous = message;
    report(message);
  };
  for (const event of ['signalingstatechange', 'connectionstatechange', 'iceconnectionstatechange']) {
    connection.addEventListener(event, update, { signal });
  }
  update();
}
