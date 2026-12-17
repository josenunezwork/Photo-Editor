// Generated test photos: no real photograph is read or stored. Each is made once per run, as PNG bytes.
import zlib from 'node:zlib';

const CRC = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  let crc = -1;
  for (const byte of body) crc = CRC[(crc ^ byte) & 255] ^ (crc >>> 8);
  const size = Buffer.alloc(4); size.writeUInt32BE(data.length);
  const check = Buffer.alloc(4); check.writeUInt32BE((crc ^ -1) >>> 0);
  return Buffer.concat([size, body, check]);
}

/** `pixel(x, y)` returns [r, g, b, a?] in 0..255. */
function png(w, h, pixel) {
  const row = w * 4 + 1, raw = Buffer.alloc(row * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [r, g, b, a = 255] = pixel(x, y), at = y * row + 1 + x * 4;
    raw[at] = r; raw[at + 1] = g; raw[at + 2] = b; raw[at + 3] = a;
  }
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw, { level: 3 })), chunk('IEND', Buffer.alloc(0))]);
}

const noise = (x, y) => (x * 7 + y * 13) % 5;
/** A patterned object with soft edges in the middle: what Ask calls the product. 0 outside, 1 inside. */
function product(w, h, x, y, tilt = 0) {
  const dx = x - w / 2, dy = y - h / 2, c = Math.cos(tilt), s = Math.sin(tilt);
  const u = Math.abs(dx * c + dy * s) / (w * 0.3), v = Math.abs(dy * c - dx * s) / (h * 0.33);
  return Math.max(0, Math.min(1, (1 - (u ** 6 + v ** 6) ** (1 / 6)) * w * 0.05));
}
const pattern = (x, y) => { const s = (((x >> 4) + (y >> 4)) % 3) * 25, n = noise(x, y); return [50 + s + n, 80 + s / 2 + n, 130 + s + n]; };
const mix = (a, b, t) => a.map((v, k) => Math.round(v * (1 - t) + b[k] * t));
const plain = (w, h) => png(w, h, (x, y) => mix([226, 226, 228], pattern(x, y), product(w, h, x, y)));
/**
 * A white cabinet of six panels on pure white: faces of 246 inside a faint one-pixel line, panels with faint bevels and
 * a dark lock. Its faces are close to the background, which a mask grown from the photo's edge once took for it.
 */
const cabinet = (x, y) => {
  if (x < 230 || x >= 670 || y < 90 || y >= 510) return [255, 255, 255];
  const u = x - 230, v = y - 90, rim = u === 0 || u === 439 || v === 0 || v === 419;
  const lock = Math.abs(x - 450) < 9 && Math.abs(y - 300) < 14;
  const level = lock ? 95 : rim ? 228 : u % 147 === 4 || v % 210 === 4 ? 253 : u % 147 === 142 || v % 210 === 205 ? 232 : 245 + (noise(x, y) >> 1);
  return [level, level, level];
};

const MAKE = {
  plain: () => plain(900, 600),
  textured: () => png(900, 600, (x, y) => { const n = ((x * 31 + y * 17) ^ (x * y)) & 31; return mix([120 + n + (x / 900) * 60, 96 + n, 70 + n + (y / 600) * 40], pattern(x, y), product(900, 600, x, y)); }),
  tilted: () => png(900, 600, (x, y) => { const edge = y > 420 + (x - 450) * 0.05; return mix(edge ? [140, 110, 84] : [214, 218, 224], pattern(x, y), product(900, 600, x, y, 0.05)); }),
  transparent: () => png(800, 600, (x, y) => [...pattern(x, y), Math.round(255 * product(800, 600, x, y))]),
  large: () => plain(2300, 1500),
  /** The plain photo; `AskPage.addMask` gives it a masked layer after it opens. */
  masked: () => plain(900, 600),
  /** The plain photo at about 12 MP, for `ask.mjs --photo huge`. */
  huge: () => plain(4240, 2830),
  /** A product on pure white, which a look asked for alone must leave white. Only known sequences use it. */
  white: () => png(900, 600, (x, y) => mix([255, 255, 255], pattern(x, y), product(900, 600, x, y))),
  /** A white product on pure white; a look kept to it changes all of it, never some of its faces. */
  cabinet: () => png(900, 600, cabinet),
};
/** Where the product lies, a little inside its edges, on photos whose product a look must change whole. */
export const PRODUCT_BOXES = { cabinet: { x: 240, y: 100, w: 420, h: 400 } };
export const PHOTO_NAMES = Object.keys(MAKE);
const made = new Map();
export function photo(name) {
  if (!MAKE[name]) throw new Error(`Unknown photo "${name}". One of: ${PHOTO_NAMES.join(', ')}.`);
  if (!made.has(name)) made.set(name, MAKE[name]());
  return made.get(name);
}
