import { preferences, roomPattern } from './constants.mjs';

export function nickname() {
  try { return localStorage.getItem('relay-chat-name')?.trim().slice(0, 24) || ''; } catch { return ''; }
}

export function saveNickname(name) {
  try { localStorage.setItem('relay-chat-name', name); } catch {}
}

export function deviceBadge(id) { return `id:${id.slice(0, 8)}`; }

export function identityLabel(id) { return `Relay-${id.slice(0, 4)}`; }

export function savedName(id) { return nickname() || identityLabel(id); }

export function recentRoomStorageKey(owner) { return `relay-chat-recent-rooms/${owner}`; }

export function createStorage({ get, signal, getSelectedIdentity, getActive }) {
  const recentRooms = new Map();

  function loadPreferences() {
    const selectedIdentity = getSelectedIdentity();
    for (const key of preferences) {
      const field = get(key);
      field.checked = field.defaultChecked;
      if (!selectedIdentity) continue;
      try {
        const saved = localStorage.getItem(`relay-chat-${key}`);
        if (saved !== null) field.checked = saved === 'true';
      } catch {}
    }
  }

  for (const key of preferences) {
    get(key).addEventListener('change', event => {
      if (!getActive()?.persistent) return;
      try { localStorage.setItem(`relay-chat-${key}`, String(event.currentTarget.checked)); } catch {}
    }, { signal });
  }

  function readRecentRooms(owner) {
    if (recentRooms.has(owner)) return recentRooms.get(owner);
    let rooms = [];
    if (owner) {
      try {
        const stored = JSON.parse(localStorage.getItem(recentRoomStorageKey(owner)) || '[]');
        if (Array.isArray(stored)) rooms = stored.filter(room => room && typeof room.code === 'string' &&
          roomPattern.test(room.code) && typeof room.direct === 'boolean' && typeof room.protectedRoom === 'boolean').slice(0, 8);
      } catch {}
    }
    recentRooms.set(owner, rooms);
    return rooms;
  }

  function rememberRecentRoom(current, previousCode = current.code) {
    if (current.trusted) return;
    const owner = current.persistent ? current.deviceId : undefined;
    const room = { code: current.code, direct: current.direct, protectedRoom: Boolean(current.password) };
    const rooms = [room, ...readRecentRooms(owner).filter(item => item.code !== current.code && item.code !== previousCode)].slice(0, 8);
    recentRooms.set(owner, rooms);
    if (owner) {
      try { localStorage.setItem(recentRoomStorageKey(owner), JSON.stringify(rooms)); } catch {}
    }
  }

  function clearIdentityData(previousId) {
    try {
      for (const key of ['name', ...preferences]) localStorage.removeItem(`relay-chat-${key}`);
      localStorage.removeItem(recentRoomStorageKey(previousId));
    } catch {}
    recentRooms.delete(previousId);
  }

  return { loadPreferences, readRecentRooms, rememberRecentRoom, clearIdentityData };
}
