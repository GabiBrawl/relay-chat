import { sizeFormat } from './constants.mjs';

const tabIcon = path => `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
const toastIcon = path => `<svg width="16" height="16" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="square" aria-hidden="true"><path d="${path}"/></svg>`;

export const scanIcon = `<svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true"><path d="M2 6V2h4M12 2h4v4M16 12v4h-4M6 16H2v-4" stroke="currentColor" stroke-width="1.8"/><rect x="6" y="6" width="2.2" height="2.2" fill="currentColor"/><rect x="9.8" y="6" width="2.2" height="2.2" fill="currentColor"/><rect x="6" y="9.8" width="2.2" height="2.2" fill="currentColor"/><rect x="9.8" y="9.8" width="2.2" height="2.2" fill="currentColor"/></svg>`;
export const clipIcon = `<svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true"><path d="M12.8 5.2L6.9 11.1a1.75 1.75 0 0 0 2.48 2.48l6.2-6.2a3.2 3.2 0 1 0-4.53-4.53L4.5 9.4a4.65 4.65 0 0 0 6.58 6.58l5.1-5.1" stroke="currentColor" stroke-width="1.5" stroke-linecap="square"/></svg>`;
export const micIcon = `<svg width="17" height="17" viewBox="0 0 18 18" fill="none" aria-hidden="true"><rect x="6.25" y="2" width="5.5" height="9" rx="2.75" stroke="currentColor" stroke-width="1.6"/><path d="M3.5 8.5a5.5 5.5 0 0 0 11 0M9 14v2.5M6.5 16.5h5" stroke="currentColor" stroke-width="1.6"/></svg>`;
export const micMutedIcon = `<svg width="17" height="17" viewBox="0 0 18 18" fill="none" aria-hidden="true"><rect x="6.25" y="2" width="5.5" height="9" rx="2.75" stroke="currentColor" stroke-width="1.6"/><path d="M3.5 8.5a5.5 5.5 0 0 0 11 0M9 14v2.5M6.5 16.5h5M2.5 2.5l13 13" stroke="currentColor" stroke-width="1.6"/></svg>`;
export const refreshIcon = `<svg width="20" height="20" viewBox="0 0 18 18" fill="none" aria-hidden="true"><path d="M14.5 9a5.5 5.5 0 1 1-1.6-3.9M9.7 5.1h3.2V1.9" stroke="currentColor" stroke-width="1.7" stroke-linecap="square"/></svg>`;

export const chatIcon = tabIcon('M3 4h18v13H9l-6 4z');
export const peopleIcon = tabIcon('M15 21v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2m18 0v-2a4 4 0 0 0-3-4M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0zm4-4a4 4 0 0 1 0 8');
export const settingsIcon = tabIcon('M3 6h7m4 0h7M3 12h13m4 0h1M3 18h3m4 0h11m-7-12a2 2 0 1 1-4 0 2 2 0 0 1 4 0zm6 6a2 2 0 1 1-4 0 2 2 0 0 1 4 0zm-10 6a2 2 0 1 1-4 0 2 2 0 0 1 4 0z');
export const sidebarIcon = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="3" y="5" width="18" height="14" stroke="currentColor" stroke-width="1.7"/><path d="M14 5v14" stroke="currentColor" stroke-width="1.7"/><path class="relay-chat-sidebar-fill" d="M15 6h5v12h-5z" fill="currentColor"/></svg>`;
export const editIcon = tabIcon('m14 6 4 4M5 19l4-.8L20 7.3 16.7 4 5.8 15z');
export const shieldIcon = tabIcon('M12 3 4.5 6v5.5c0 4.4 3 7.8 7.5 9.5 4.5-1.7 7.5-5.1 7.5-9.5V6z');

export const chevronIcon = tabIcon('m6 9 6 6 6-6');
export const backIcon = tabIcon('m15 6-6 6 6 6');
export const closeIcon = tabIcon('m6 6 12 12M18 6 6 18');
export const sendIcon = tabIcon('M12 19V5m-6 6 6-6 6 6');
export const cameraIcon = tabIcon('M3 6h12v12H3zM15 10l6-3v10l-6-3');
export const phoneIcon = tabIcon('M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 2 .7 2.8a2 2 0 0 1-.4 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7A2 2 0 0 1 22 16.9z');
export const volumeIcon = tabIcon('M11 5 6 9H2v6h4l5 4zM15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14');
export const volumeMutedIcon = tabIcon('M11 5 6 9H2v6h4l5 4zM22 9l-6 6M16 9l6 6');

export const fileIcon = tabIcon('M6 3h8l4 4v14H6zM14 3v5h4');
export const downloadIcon = tabIcon('M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5');
export const toastSuccessIcon = toastIcon('M3.8 9.4 7.2 12.8 14.2 5.4');
export const toastAlertIcon = toastIcon('M9 4.5v5.2M9 12.9v.6');
export const toastInfoIcon = toastIcon('M9 7.8v5.5M9 4.7v.6');

export function node(tag, className = '', value = '') {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.textContent = value;
  return element;
}

export function button(label) {
  const element = node('button', 'relay-chat-button', label);
  element.type = 'button';
  return element;
}

export function formatCountdown(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export function formatClock(timestamp) {
  const date = timestamp ? new Date(timestamp) : new Date();
  return {
    label: date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false }),
    iso: date.toISOString()
  };
}

export function formatSize(size) {
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  const power = size ? Math.min(units.length - 1, Math.floor(Math.log(size) / Math.log(1024))) : 0;
  return `${sizeFormat.format(size / 1024 ** power)} ${units[power]}`;
}

export function downloadLink(name, url) {
  const link = node('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
}

export function setRelayBlocked(buttonNode, blocked, unavailable, blockedTitle, defaultTitle) {
  if (!buttonNode) return;
  if (unavailable) {
    buttonNode.disabled = true;
    buttonNode.removeAttribute('aria-disabled');
    delete buttonNode.dataset.relayBlocked;
    if (defaultTitle) buttonNode.title = defaultTitle;
    return;
  }
  buttonNode.disabled = false;
  if (blocked) {
    buttonNode.setAttribute('aria-disabled', 'true');
    buttonNode.dataset.relayBlocked = 'true';
    if (blockedTitle) buttonNode.title = blockedTitle;
  } else {
    buttonNode.removeAttribute('aria-disabled');
    delete buttonNode.dataset.relayBlocked;
    if (defaultTitle) buttonNode.title = defaultTitle;
  }
}
