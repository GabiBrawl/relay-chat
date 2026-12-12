import { identityUrl, pairingUrl } from './constants.mjs';
import { button, node } from './dom.mjs';

export function createTrustedDevices({
  get,
  signal,
  isAborted,
  getActive,
  getSelectedIdentity,
  isIdentityBusy,
  getIdentity,
  getSuspended,
  closeModal,
  openRoom,
  report
}) {
  const trustedListeners = new Map();
  const trustedInvitations = new Map();
  let savedDevices = [];
  let trustedDayTimer;
  let trustedKnock;
  let outgoingTrustedRequest;

  function isTrustedPeer(current, peer) {
    return current?.persistent && savedDevices.some(device => device.peerDeviceId === peer.identity.deviceId);
  }

  function nextTrustedRequest() {
    return savedDevices.find(device => trustedInvitations.get(device.peerDeviceId)?.dismissed === false);
  }

  function drawTrustedRequest() {
    const request = get('trusted-request');
    const device = nextTrustedRequest();
    request.hidden = !device || Boolean(getActive());
    if (request.hidden) return;
    get('request-avatar').textContent = (Array.from(device.label)[0] || '?').toUpperCase();
    get('request-name').textContent = device.label;
  }

  function stopTrustedListeners() {
    clearTimeout(trustedDayTimer);
    for (const listener of trustedListeners.values()) listener.controller.abort();
    trustedListeners.clear();
  }

  function drawTrustedDevices() {
    const list = get('trusted-devices');
    const devices = savedDevices;
    const focusedDevice = list.contains(document.activeElement) && document.activeElement.dataset.peer;
    let focus;
    get('trusted-hint').textContent = devices.length
      ? 'Start a chat when the other person has Relay Chat open on their home screen.'
      : 'To add someone, compare verification codes in a chat and choose Verify and save.';
    list.hidden = !devices.length;
    list.replaceChildren(...devices.map(device => {
      const row = node('li');
      const incoming = trustedInvitations.has(device.peerDeviceId);
      const outgoing = outgoingTrustedRequest?.peerDeviceId === device.peerDeviceId ? outgoingTrustedRequest : null;
      const connect = button('');
      connect.classList.add('relay-chat-trusted-card');
      connect.dataset.peer = device.peerDeviceId;
      connect.title = `Device ID ${device.peerDeviceId}`;
      const info = node('span', 'relay-chat-trusted-info');
      info.append(node('span', 'relay-chat-trusted-name', device.label));
      if (incoming || outgoing) info.append(node('span', 'relay-chat-trusted-pending',
        incoming ? 'Incoming request' : outgoing.delivered ? 'Request sent' : 'Sending request…'));
      connect.setAttribute('aria-label', incoming ? `Join ${device.label}` : outgoing
        ? `Cancel request to ${device.label}` : `Chat with ${device.label}`);
      connect.append(info, node('span', 'relay-chat-trusted-action', incoming ? 'Join chat' : outgoing ? 'Cancel' : 'Chat'));
      if (incoming) connect.dataset.incoming = '';
      if (device.peerDeviceId === focusedDevice) focus = connect;
      connect.addEventListener('click', () => {
        if (outgoing) trustedKnock?.abort();
        else void connectTrustedDevice(device);
      });
      row.append(connect);
      return row;
    }));
    focus?.focus({ preventScroll: true });
    drawTrustedRequest();
  }

  function watchTrustedDevices() {
    if (getActive() || isIdentityBusy() || !getSelectedIdentity() || !savedDevices.length || getSuspended() || isAborted()) {
      stopTrustedListeners();
      return;
    }
    const today = new Date();
    const rollover = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + 1) - today.getTime();
    clearTimeout(trustedDayTimer);
    trustedDayTimer = setTimeout(() => {
      trustedInvitations.clear();
      stopTrustedListeners();
      drawTrustedDevices();
      watchTrustedDevices();
    }, rollover + 100);
    for (const device of savedDevices) {
      const { peerDeviceId } = device;
      if (trustedListeners.has(peerDeviceId)) continue;
      const controller = new AbortController();
      let resolveChannel;
      let rejectChannel;
      const channel = new Promise((resolve, reject) => {
        resolveChannel = resolve;
        rejectChannel = reject;
      });
      void channel.catch(() => {});
      const listener = { controller, channel, done: undefined };
      listener.done = (async () => {
        let request;
        let failed = false;
        try {
          const [tools, pairing, identity] = await Promise.all([import(identityUrl), import(pairingUrl), getIdentity()]);
          if (controller.signal.aborted || getActive()) {
            rejectChannel(controller.signal.reason || new Error('Trusted listener closed.'));
            return;
          }
          const address = await tools.dailyRoom(identity, device, today);
          if (controller.signal.aborted || getActive()) {
            rejectChannel(controller.signal.reason || new Error('Trusted listener closed.'));
            return;
          }
          const trustedChannel = pairing.openTrustedChannel(address, controller.signal, () => identity, rollover + 100, {
            onInvite(room, respond) {
              if (controller.signal.aborted || getActive()) return;
              request = { room, respond, dismissed: false };
              trustedInvitations.set(peerDeviceId, request);
              drawTrustedDevices();
            },
            onCancel(code) {
              if (request && request.room.code === code && trustedInvitations.get(peerDeviceId) === request) {
                request = null;
                trustedInvitations.delete(peerDeviceId);
                drawTrustedDevices();
              }
            }
          });
          resolveChannel(trustedChannel);
          await trustedChannel.done;
        } catch (error) {
          failed = true;
          rejectChannel(error);
          if (!controller.signal.aborted) setTimeout(watchTrustedDevices, 3000);
        } finally {
          if (trustedListeners.get(peerDeviceId) === listener) trustedListeners.delete(peerDeviceId);
          if (request && trustedInvitations.get(peerDeviceId) === request) {
            trustedInvitations.delete(peerDeviceId);
            drawTrustedDevices();
          }
          if (!failed && !controller.signal.aborted && !getActive()) watchTrustedDevices();
        }
      })();
      trustedListeners.set(peerDeviceId, listener);
    }
  }

  async function connectTrustedDevice(device) {
    const owner = getSelectedIdentity();
    if (getActive() || isIdentityBusy() || !owner) return;
    const invitation = trustedInvitations.get(device.peerDeviceId);
    if (trustedKnock) {
      if (!invitation) return;
      trustedKnock.abort();
    }
    const controller = new AbortController();
    trustedKnock = controller;
    const request = invitation ? null : { peerDeviceId: device.peerDeviceId, delivered: false };
    outgoingTrustedRequest = request;
    drawTrustedDevices();
    try {
      if (getActive() || controller.signal.aborted || getSelectedIdentity() !== owner || isIdentityBusy()) return;
      trustedInvitations.delete(device.peerDeviceId);
      if (invitation) {
        drawTrustedDevices();
        await invitation.respond('accepted');
      }
      let room = invitation?.room;
      if (request && !controller.signal.aborted) {
        watchTrustedDevices();
        const listener = trustedListeners.get(device.peerDeviceId);
        if (!listener) throw new Error('Could not reach device.');
        const channel = await listener.channel;
        if (controller.signal.aborted) return;
        const result = await channel.knock(controller.signal, () => {
          request.delivered = true;
          drawTrustedDevices();
        });
        if (result?.declined) {
          report(`${device.label} declined the chat request.`);
          return;
        }
        room = result?.room;
      }
      if (!room || getActive() || controller.signal.aborted || getSelectedIdentity() !== owner || isIdentityBusy()) return;
      closeModal(false);
      await openRoom(false, undefined, true, { ...room, label: device.label }, undefined, {
        preferRelayFallback: Boolean(room.relayFallback)
      });
    } catch {
      if (!controller.signal.aborted) report(request?.delivered ? 'The chat request expired.'
        : request ? `Could not reach ${device.label}. Ask them to open Relay Chat with their identity unlocked.`
          : 'Could not accept the chat request. Ask them to send a new one.');
    } finally {
      if (trustedKnock === controller) {
        trustedKnock = undefined;
        outgoingTrustedRequest = null;
        drawTrustedDevices();
        watchTrustedDevices();
      }
    }
  }

  async function refreshTrustedDevices() {
    const owner = getSelectedIdentity();
    let devices = [];
    try {
      if (owner) devices = await (await import(identityUrl)).trustedDevices();
    } catch {}
    if (owner !== getSelectedIdentity()) return;
    savedDevices = devices;
    drawTrustedDevices();
    watchTrustedDevices();
  }

  for (const action of ['accept', 'decline', 'dismiss']) {
    get(`request-${action}`).addEventListener('click', () => {
      const device = nextTrustedRequest();
      if (!device || getActive() || isIdentityBusy()) return;
      if (action === 'accept') {
        void connectTrustedDevice(device);
        return;
      }
      const request = trustedInvitations.get(device.peerDeviceId);
      if (action === 'dismiss') request.dismissed = true;
      else {
        trustedInvitations.delete(device.peerDeviceId);
        void request.respond('declined').catch(() => report('Could not send the decline.'));
      }
      drawTrustedDevices();
      const nextControl = nextTrustedRequest() ? get('request-accept')
        : [...get('trusted-devices').querySelectorAll('button')].find(button => button.dataset.peer === device.peerDeviceId);
      nextControl?.focus({ preventScroll: true });
    }, { signal });
  }

  function resetDevices() {
    trustedInvitations.clear();
    savedDevices = [];
    drawTrustedDevices();
  }

  function clearInvitations() {
    trustedInvitations.clear();
  }

  function abortKnock() {
    trustedKnock?.abort();
  }

  return {
    isTrustedPeer,
    refreshTrustedDevices,
    drawTrustedDevices,
    drawTrustedRequest,
    stopTrustedListeners,
    watchTrustedDevices,
    resetDevices,
    clearInvitations,
    abortKnock
  };
}
