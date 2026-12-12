import { createFilesUi } from './src/ui/files-ui.mjs';
import { createIdentityUi } from './src/ui/identity-ui.mjs';
import { createLobbyPairing } from './src/ui/lobby-pairing.mjs';
import { createMessages } from './src/ui/messages.mjs';
import { createModal } from './src/ui/modal.mjs';
import { createProtocol, dm, selectedPeer } from './src/ui/protocol.mjs';
import { createRoomUi } from './src/ui/room-ui.mjs';
import { createStorage } from './src/ui/storage.mjs';
import { createSwUpdates } from './src/ui/sw-updates.mjs';
import { render } from './src/ui/template.mjs';
import { createToasts } from './src/ui/toasts.mjs';
import { createRoomTransport } from './src/ui/transport.mjs';
import { createTrustedDevices } from './src/ui/trusted-devices.mjs';
import { createVerifyScanner } from './src/ui/verify-scanner.mjs';
import { createVoice } from './src/ui/voice.mjs';

function mount(container) {
  const root = container.querySelector('.relay-chat');
  const get = name => root.querySelector(`[data-chat-${name}]`);
  const events = new AbortController();
  const { signal } = events;
  const lobby = get('lobby');
  const lobbyView = get('lobby-view');
  const roomView = get('room');
  const timeline = get('timeline');
  const empty = get('empty');
  const composer = get('message');
  const inviteField = lobby.elements.invite;
  const passwordField = lobby.elements.password;
  const narrow = matchMedia('(width < 768px)');
  const touchReactions = matchMedia('(hover: none)');

  let active = null;
  let pageSuspended = false;
  let swUpdates;
  const getActive = () => active;
  const setActive = next => {
    active = next;
    swUpdates?.syncContext();
  };

  const toasts = createToasts({ get, getActive });
  swUpdates = createSwUpdates({ toasts, getActive, signal });
  const protocol = createProtocol({ get, getActive, report: toasts.report });
  const modal = createModal({ get, inviteField, narrow, signal, getActive });
  const storage = createStorage({
    get,
    signal,
    getSelectedIdentity: () => identityUi.getSelectedIdentity(),
    getActive
  });

  const voice = createVoice({
    root,
    get,
    roomView,
    narrow,
    signal,
    getActive,
    profile: protocol.profile,
    report: toasts.report,
    pushToast: toasts.pushToast,
    drawPeople: current => roomUi.drawPeople(current),
    drawDirectHeader: current => roomUi.drawDirectHeader(current)
  });

  const messages = createMessages({
    root,
    timeline,
    empty,
    narrow,
    touchReactions,
    signal,
    getActive,
    dm,
    broadcast: protocol.broadcast,
    noteUnread: (current, key) => roomUi.noteUnread(current, key),
    chime: voice.chime
  });

  const filesUi = createFilesUi({
    get,
    timeline,
    signal,
    getActive,
    messageRow: messages.messageRow,
    append: messages.append,
    noteUnread: (current, key) => roomUi.noteUnread(current, key),
    send: protocol.send,
    broadcast: protocol.broadcast,
    dm,
    learnTopics: protocol.learnTopics,
    selectedPeer,
    report: toasts.report,
    pushToast: toasts.pushToast
  });

  const trusted = createTrustedDevices({
    get,
    signal,
    isAborted: () => signal.aborted,
    getActive,
    getSelectedIdentity: () => identityUi.getSelectedIdentity(),
    isIdentityBusy: () => identityUi.isIdentityBusy(),
    getIdentity: () => identityUi.getIdentity(),
    getSuspended: () => pageSuspended,
    closeModal: modal.closeModal,
    openRoom: (...args) => roomTransport.openRoom(...args),
    report: toasts.report
  });

  const identityUi = createIdentityUi({
    get,
    signal,
    getActive,
    modal,
    storage,
    trusted,
    drawRecentRooms: () => lobbyPairing.drawRecentRooms(),
    drawPeople: current => roomUi.drawPeople(current),
    profile: protocol.profile,
    report: toasts.report
  });

  const roomUi = createRoomUi({
    root,
    get,
    roomView,
    timeline,
    empty,
    composer,
    inviteField,
    narrow,
    signal,
    getActive,
    modal,
    broadcast: protocol.broadcast,
    profile: protocol.profile,
    peerVerifyStatus: identityUi.peerVerifyStatus,
    showReactions: messages.showReactions,
    recordPublicHistory: messages.recordPublicHistory,
    addMessage: messages.addMessage,
    updateCallBar: voice.updateCallBar,
    drawVoice: voice.drawVoice,
    joinVoice: voice.joinVoice,
    updateIdentityOptions: identityUi.updateIdentityOptions,
    openVerify: (...args) => verifyScanner.openVerify(...args),
    leave: (...args) => roomTransport.leave(...args),
    report: toasts.report
  });

  const verifyScanner = createVerifyScanner({
    get,
    inviteField,
    passwordField,
    signal,
    getActive,
    modal,
    toasts,
    identityUi,
    isTrustedPeer: trusted.isTrustedPeer,
    peerVerifyStatus: identityUi.peerVerifyStatus,
    drawPeople: roomUi.drawPeople,
    syncInviteState: opts => lobbyPairing.syncInviteState(opts),
    openRoom: (...args) => roomTransport.openRoom(...args),
    leave: (...args) => roomTransport.leave(...args),
    upgradePassword: (...args) => roomTransport.upgradePassword(...args),
    report: toasts.report
  });

  const lobbyPairing = createLobbyPairing({
    get,
    lobby,
    lobbyView,
    inviteField,
    passwordField,
    narrow,
    signal,
    getActive,
    getSelectedIdentity: identityUi.getSelectedIdentity,
    identityChoice: identityUi.identityChoice,
    readRecentRooms: storage.readRecentRooms,
    openRoom: (...args) => roomTransport.openRoom(...args),
    openScanDialog: verifyScanner.openScanDialog,
    pairWithPc: verifyScanner.pairWithPc,
    report: toasts.report
  });

  const roomTransport = createRoomTransport({
    root,
    get,
    lobbyView,
    roomView,
    timeline,
    empty,
    composer,
    inviteField,
    passwordField,
    narrow,
    getActive,
    setActive,
    modal,
    toasts,
    storage,
    identityUi,
    trusted,
    voice,
    messages,
    filesUi,
    roomUi,
    pairing: lobbyPairing,
    verifyScanner,
    protocol
  });

  modal.setHooks({
    onStopScanner: verifyScanner.stopScanner,
    onResetChannelForm: () => roomUi.setChannelForm(false),
    onResetIdentityModal: identityUi.onResetIdentityModal,
    onResetVerifyModal: verifyScanner.onResetVerifyModal
  });

  storage.loadPreferences();
  identityUi.init();
  void swUpdates.init();

  window.addEventListener('pagehide', event => {
    pageSuspended = true;
    toasts.hidePairToast();
    lobbyPairing.closePairing();
    trusted.stopTrustedListeners();
    trusted.abortKnock();
    modal.closeModal();
    if (!event.persisted) roomTransport.leave(false);
    else if (active) voice.stopVoice(active);
  }, { signal });

  window.addEventListener('pageshow', event => {
    pageSuspended = false;
    if (event.persisted) {
      void lobbyPairing.startPairing();
      trusted.watchTrustedDevices();
    }
  }, { signal });

  lobbyPairing.startInitialFlow();

  return () => {
    events.abort();
    toasts.clearToasts({ includePersistent: true });
    lobbyPairing.closePairing();
    trusted.stopTrustedListeners();
    roomTransport.leave(false);
    voice.closeAudioContext();
  };
}

const container = document.getElementById('chat');
container.innerHTML = render();
const cleanup = mount(container);
window.addEventListener('pagehide', event => {
  if (!event.persisted) cleanup();
});
