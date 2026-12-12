const baseUrl = new URL('../../', import.meta.url);

export const swUrl = new URL('./sw.js', baseUrl).href;
export const roomUrl = new URL('./room.mjs?v=sw-1', baseUrl).href;
export const filesUrl = new URL('./files.mjs?v=sw-1', baseUrl).href;
export const pairingUrl = new URL('./pairing.mjs?v=sw-1', baseUrl).href;
export const identityUrl = new URL('./lib/identity.bundle.mjs?v=sw-1', baseUrl).href;
export const inviteUrl = new URL('./', baseUrl);
export const productionUrl = new URL('https://chat.gabibrawl.dev/');
export const legacyOrigin = 'https://www.gabibrawl.dev';

export const pairingPrefix = 'relay-chat-pair:';
export const roomPattern = /^[a-f0-9]{32}$/;
export const fileIdPattern = /^[a-f0-9]{32}$/;
export const messagePattern = /^[a-f0-9-]{36}$/;
export const topicPattern = /^[a-z0-9][a-z0-9-]{0,23}$/;

export const reactions = [
  ['👍', 'Thumbs up'], ['❤️', 'Heart'], ['😂', 'Laugh'], ['🔥', 'Fire'],
  ['🎉', 'Celebrate'], ['👏', 'Applause'], ['🙌', 'High five'], ['👀', 'Eyes'],
  ['😮', 'Surprised'], ['😢', 'Sad'], ['🤔', 'Thinking'], ['💯', 'Absolutely']
];

export const messageLimit = 2000;
export const historyLimit = 60;
export const sizeFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
export const voiceChannels = ['Lounge', 'Gaming'];
export const dateLabel = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
export const riskyFileExtension = /\.(?:7z|apk|app|appimage|bat|cab|cmd|com|deb|dmg|exe|gz|iso|jar|js|msi|ps1|rar|rpm|scr|sh|tar|tgz|vbs|xpi|xz|zip|zst)$/i;
export const riskyFileType = /(?:archive|compressed|zip|tar|diskimage|executable|msdownload|android.package)/i;
export const preferences = ['chime', 'auto-images'];
