const blockSize = 512;
const encoder = new TextEncoder();
const maxTarSize = 0o77777777777;
const windowsDevice = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i;

function entryName(name, used) {
  let base = name.normalize('NFC').replace(/[\x00-\x1f\x7f/\\:*?"<>|]/g, '_').replace(/[. ]+$/, '') || 'file';
  if (windowsDevice.test(base)) base = '_' + base;
  const extensionStart = base.lastIndexOf('.');
  const extension = extensionStart > 0 && encoder.encode(base.slice(extensionStart)).length <= 32
    ? base.slice(extensionStart)
    : '';
  const stem = base.slice(0, base.length - extension.length);
  for (let index = 1; ; index++) {
    const suffix = index === 1 ? extension : ` (${index})${extension}`;
    const limit = 255 - encoder.encode(suffix).length;
    const nameBytes = new Uint8Array(limit);
    const { written } = encoder.encodeInto(stem, nameBytes);
    const candidate = new TextDecoder().decode(nameBytes.subarray(0, written)) + suffix;
    const key = candidate.toLowerCase();
    if (used.has(key)) continue;
    used.add(key);
    return candidate;
  }
}

function header(name, size, type) {
  const bytes = new Uint8Array(blockSize);
  const put = (offset, value) => bytes.set(encoder.encode(value), offset);
  put(0, name);
  put(100, '0000644');
  put(108, '0000000');
  put(116, '0000000');
  put(124, size.toString(8).padStart(11, '0'));
  put(136, '00000000000');
  bytes.fill(32, 148, 156);
  put(156, type);
  put(257, 'ustar\0' + '00');
  put(148, bytes.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, '0') + '\0');
  return bytes;
}

function pax(key, value) {
  const record = ` ${key}=${value}\n`;
  const length = encoder.encode(record).length;
  let total = length + 1;
  while (total !== length + String(total).length) total = length + String(total).length;
  return encoder.encode(total + record);
}

function padding(size) {
  return new Uint8Array((blockSize - size % blockSize) % blockSize);
}

export function fileArchive(files) {
  const parts = [];
  const used = new Set();
  for (const [index, { name, blob }] of files.entries()) {
    const path = pax('path', entryName(name, used));
    const large = blob.size > maxTarSize;
    const size = large ? pax('size', blob.size) : new Uint8Array();
    const metadataLength = path.length + size.length;
    const id = index + 1;
    // PAX preserves Unicode names and sizes beyond the ustar header limits.
    parts.push(header(`PaxHeaders/${id}`, metadataLength, 'x'), path, size, padding(metadataLength));
    parts.push(header(`file-${id}`, large ? 0 : blob.size, '0'), blob, padding(blob.size));
  }
  parts.push(new Uint8Array(2 * blockSize));
  return new Blob(parts, { type: 'application/x-tar' });
}
