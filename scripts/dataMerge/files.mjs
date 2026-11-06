/** Bounded local files and no-replace publication; inputs are snapshotted once. */
import { open, lstat, mkdir, link, unlink, readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { constants } from 'node:fs';
import { PNG } from 'pngjs';
import CrcCalculator from 'pngjs/lib/crc.js';
import { LIMITS, requireThat } from './core.mjs';

export async function readBounded(file, cap) {
  const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
  try {
    const stat = await handle.stat(); requireThat(stat.isFile() && stat.size > 0 && stat.size <= cap, `Invalid file size/type: ${file}`);
    const bytes = Buffer.alloc(stat.size); let n = 0;
    while (n < bytes.length) { const got = await handle.read(bytes, n, bytes.length - n, n); requireThat(got.bytesRead > 0, 'Input changed during read'); n += got.bytesRead; }
    const extra = Buffer.alloc(1); requireThat((await handle.read(extra, 0, 1, bytes.length)).bytesRead === 0, 'Input grew during read');
    const after = await handle.stat(); requireThat(after.size === stat.size && after.mtimeMs === stat.mtimeMs && after.ctimeMs === stat.ctimeMs, 'Input changed during read');
    return bytes;
  } finally { await handle.close(); }
}
export async function safeDirectory(dir, create = false) {
  const resolved = path.resolve(dir); const parsed = path.parse(resolved); let at = parsed.root;
  const parts = resolved.slice(parsed.root.length).split(path.sep).filter(Boolean);
  requireThat(!create || parts.length > 0, 'Output must be a new directory, not a filesystem root');
  for (let i = 0; i < parts.length; i++) {
    at = path.join(at, parts[i]);
    if (create && i === parts.length - 1) await mkdir(at, { mode: 0o700 });
    const stat = await lstat(at); requireThat(stat.isDirectory() && !stat.isSymbolicLink(), `Directory must not be symlink: ${at}`);
  }
  return resolved;
}
export async function publish(dir, name, bytes) {
  requireThat(/^[a-z0-9][a-z0-9_.-]{0,100}$/.test(name) && !name.includes('..'), 'Unsafe output name');
  const final = path.join(dir, name), temp = path.join(dir, `.${name}.pending`);
  const handle = await open(temp, 'wx', 0o600);
  try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
  try { await link(temp, final); } finally { await unlink(temp); }
}
export async function publishJson(dir, name, value) { await publish(dir, name, Buffer.from(JSON.stringify(value, null, 2) + '\n')); }
export function decodePng(bytes) {
  requireThat(bytes.length <= LIMITS.fileBytes && bytes.length >= 33 && bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])), 'Only PNG inputs are supported');
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
  requireThat(width > 0 && height > 0 && width <= LIMITS.side && height <= LIMITS.side && width * height <= LIMITS.pixels, 'PNG dimensions exceed limits');
  requireThat(bytes[24] === 8 && [2,6].includes(bytes[25]) && bytes[28] === 0, 'PNG must be noninterlaced 8-bit RGB/RGBA');
  let at = 8, ended = false, sawData = false, dataEnded = false; const seen = new Set(), metadata = [];
  const allowed = new Set(['IHDR', 'IDAT', 'IEND', 'sRGB', 'gAMA', 'pHYs']);
  while (at + 12 <= bytes.length) {
    const len = bytes.readUInt32BE(at), type = bytes.toString('ascii', at + 4, at + 8);
    requireThat(at + 12 + len <= bytes.length && allowed.has(type), `Unsupported PNG chunk ${type}; export a plain sRGB PNG`);
    requireThat((CrcCalculator.crc32(bytes.subarray(at + 4, at + 8 + len)) >>> 0) === bytes.readUInt32BE(at + 8 + len), 'Invalid PNG chunk CRC');
    requireThat(at === 8 ? type === 'IHDR' && len === 13 : type !== 'IHDR', 'PNG must have exactly one initial IHDR');
    if (type === 'IDAT') { requireThat(!dataEnded, 'PNG IDAT chunks must be contiguous'); sawData = true; }
    else { if (sawData) dataEnded = true; requireThat(!seen.has(type), 'Duplicate PNG metadata'); seen.add(type); }
    if (type === 'sRGB') requireThat(!sawData && len === 1 && bytes[at + 8] <= 3, 'Invalid sRGB chunk');
    if (type === 'gAMA') requireThat(!sawData, 'PNG gamma must precede pixels');
    if (type === 'IEND') requireThat(sawData && len === 0, 'Invalid PNG end');
    if (type === 'gAMA') requireThat(len === 4 && bytes.readUInt32BE(at + 8) === 45455, 'Only sRGB gamma accepted');
    if (type === 'pHYs') requireThat(!sawData && len === 9 && bytes[at + 16] <= 1, 'Invalid PNG physical dimensions');
    if (['sRGB', 'gAMA', 'pHYs'].includes(type)) metadata.push(Buffer.from(bytes.subarray(at, at + len + 12)));
    at += len + 12;
    if (type === 'IEND') { ended = true; break; }
  }
  requireThat(ended && at === bytes.length, 'Invalid PNG structure');
  const decoded = PNG.sync.read(bytes, { checkCRC: true });
  requireThat(decoded.width === width && decoded.height === height, 'Decoded dimensions changed');
  return { ...decoded, metadata };
}
export function encodePng(width, height, data, metadata = []) {
  const png = PNG.sync.write({ width, height, data }, { colorType: 6, inputColorType: 6, bitDepth: 8 });
  return Buffer.concat([png.subarray(0, 33), ...metadata, png.subarray(33)]);
}
export function opaque(image) { for (let p = 3; p < image.data.length; p += 4) requireThat(image.data[p] === 255, 'Background must be opaque'); }
export const io = { readFile, readdir };
