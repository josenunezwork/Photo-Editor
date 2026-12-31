/**
 * What a program for a set finds beside the box's own kit. The app has cut the product out before the program starts, and
 * hands it in as files; when the box can ask the app itself (`cutOut` with passes), only `cutOut` here changes.
 * It stands in front of the program as text, as the box has no other way in.
 */
import type { Box, Own, Rgb, Size } from './types';

export const CUT = 'product.cut.png', TOLD = 'product.json', PLACED = 'placed.json', LAID = 'placed.png';

/** What the app tells the program's helpers about this photo. */
export interface ToldProduct extends Pick<Box, 'left' | 'top'> {
  /** What each channel is multiplied by, so that its light is neutral and as bright as the others'. */
  readonly light: Rgb;
  /** Why there is no product to be had, for `cutOut` to say. */
  readonly none: string | null;
  /** It lies flat and is seen from above. */
  readonly lies: boolean;
  readonly own: Omit<Own, 'box' | 'near' | 'even' | 'solid'> | null;
}

/** Enlarged more than this it is softer than the others, which one sees; the person is told and decides. The size of a set is chosen a little below it, so that no usual photo gets there; past `MOST_LARGER` the size is too large for the set, and a single photo is told to be very soft; past `NEVER_LARGER` nothing of it can be seen any more, and it is not made. */
export const SOFT = 1.8, MOST_LARGER = 3, NEVER_LARGER = 5;

export const SET_KIT = `const told__ = JSON.parse(await readText('${TOLD}')), own__ = told__.own || {}, placed__ = {}, laid__ = {}, answer__ = answer, newFile__ = newFile, given__ = files.filter((name) => !['${CUT}', '${TOLD}'].includes(name)), photos__ = files.photos.filter((name) => given__.includes(name));
const blank__ = (width, height, left, top) => ({width, height, left, top, data: new Uint8ClampedArray(width * height * 4)});
const cutOut = async () => {
  if (told__.none) throw new Error(told__.none);
  const p = {...await readPicture('${CUT}'), left: told__.left, top: told__.top};
  return own__.turn ? tilt__(p, own__.turn) : p;
};
const evenLight = (p) => (placed__.lit = true, told__.light.every((v) => v === 1) ? p : {...change(p, (r, g, b, a) => [r * told__.light[0], g * told__.light[1], b * told__.light[2], a]), left: p.left, top: p.top});
const tilt__ = (p, degrees) => {
  const a = degrees * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), w = Math.ceil(Math.abs(p.width * c) + Math.abs(p.height * s)) + 2, h = Math.ceil(Math.abs(p.width * s) + Math.abs(p.height * c)) + 2, out = blank__(w, h, p.left, p.top);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const dx = x + 0.5 - w / 2, dy = y + 0.5 - h / 2, u = dx * c + dy * s + p.width / 2 - 0.5, v = -dx * s + dy * c + p.height / 2 - 0.5, x0 = Math.floor(u), y0 = Math.floor(v), sum = [0, 0, 0, 0];
    if (x0 < -1 || y0 < -1 || x0 >= p.width || y0 >= p.height) continue;
    for (const [i, j] of [[0, 0], [1, 0], [0, 1], [1, 1]]) { const px = x0 + i, py = y0 + j; if (px < 0 || py < 0 || px >= p.width || py >= p.height) continue; const by = (i ? u - x0 : 1 - u + x0) * (j ? v - y0 : 1 - v + y0), at = (py * p.width + px) * 4, al = p.data[at + 3] * by; sum[3] += al; for (let k = 0; k < 3; k += 1) sum[k] += p.data[at + k] * al; }
    if (sum[3] > 0) { const at = (y * w + x) * 4; for (let k = 0; k < 3; k += 1) out.data[at + k] = sum[k] / sum[3]; out.data[at + 3] = sum[3]; }
  }
  return out;
};
// Its lowest edge: a few stray pixels, a thread or a tag, do not carry a thing.
const foot__ = (p) => { const least = Math.max(2, p.width * 0.03); for (let y = p.height - 1; y >= 0; y -= 1) { let on = 0; for (let x = 0; x < p.width; x += 1) if (p.data[(y * p.width + x) * 4 + 3] >= 128) on += 1; if (on >= least) return y + 1; } return p.height; };
const fit = (p, {centerX, foot, centerY, width, height}) => {
  if (!(width > 0) || !(height > 0) || !Number.isFinite(centerX) || (foot === undefined) === (centerY === undefined)) throw new Error('fit() needs centerX, width and height, and either foot or centerY.');
  const all = cut(p), by = Math.min(width / all.width, height / all.height) * (own__.size || 1), most = ${NEVER_LARGER.toString()};
  if (by > most) throw new Error('SMALL: the product has only ' + all.width + ' × ' + all.height + ' pixels and would be enlarged ' + by.toFixed(1) + ' times.');
  const now = resize(all, {width: Math.max(1, Math.round(all.width * by)), height: Math.max(1, Math.round(all.height * by)), fit: 'stretch'});
  const down = foot === undefined ? Math.round(centerY - now.height / 2) : Math.round(foot - foot__(now)), at = {...now, left: Math.round(centerX - now.width / 2), top: down, set__: true};
  placed__.width = width; placed__.height = height; placed__.by = by;
  return at;
};
const blur__ = (a, w, h, r) => { for (let n = 0; n < 3; n += 1) for (const [len, lines, step, next] of [[w, h, 1, w], [h, w, w, 1]]) { const line = new Float32Array(len); for (let l = 0; l < lines; l += 1) { let sum = 0; for (let i = -r; i <= r; i += 1) sum += i >= 0 && i < len ? a[l * next + i * step] : 0; for (let i = 0; i < len; i += 1) { line[i] = sum / (2 * r + 1); sum += (i + r + 1 < len ? a[l * next + (i + r + 1) * step] : 0) - (i - r >= 0 ? a[l * next + (i - r) * step] : 0); } for (let i = 0; i < len; i += 1) a[l * next + i * step] = line[i]; } } };
// \`flat\`: it lies and is seen from above, so its shadow comes out on all sides, a little more on one and below.
const shadow = (p, {strength = 0.35, toRight = 0.3, flat = told__.lies} = {}) => {
  // As soft and as dark for each photo of the set, whatever the size and shape of its thing.
  const S = Math.max(placed__.width || p.width, placed__.height || p.height), soft = Math.max(3, Math.round(S * (flat ? 0.012 : 0.02))), near_ = Math.max(1, Math.round(soft / 3)), room = soft * 4, low = 0.13, f = foot__(p);
  const lean = Math.round(Math.abs(toRight) * p.height * 0.35), up = flat ? 0 : Math.round(p.height * low) + room, w = p.width + room * 2 + (flat ? 0 : lean), h = flat ? p.height + room * 2 : up + room, ox = room + (!flat && toRight < 0 ? lean : 0), wide = new Float32Array(w * h), near = new Float32Array(w * h);
  if (flat) { const dx = Math.round(toRight * soft * 1.2), dy = Math.round(soft * 0.6); for (let y = 0; y < p.height; y += 1) for (let x = 0; x < p.width; x += 1) { const al = p.data[(y * p.width + x) * 4 + 3] / 255; wide[(y + room + dy) * w + x + room + dx] = al; near[(y + room) * w + x + room] = al; } }
  else for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const back = (up - y - 0.5) / low; if (back < 0) continue;
    const sy = Math.round(f - 1 - back), sx = Math.round(x - ox - toRight * back * 0.35);
    if (sy < 0 || sx < 0 || sx >= p.width) continue;
    const al = p.data[(sy * p.width + sx) * 4 + 3] / 255;
    wide[y * w + x] = al * (1 - 0.75 * back / p.height); if (back < S * 0.05) near[y * w + x] = al;
  }
  blur__(wide, w, h, soft); blur__(near, w, h, near_);
  const out = blank__(w, h, p.left - ox, flat ? p.top - room : p.top + f - up);
  for (let i = 0; i < w * h; i += 1) out.data[i * 4 + 3] = Math.round(255 * Math.min(0.8, strength * (flat ? 0.8 * wide[i] + 0.5 * near[i] : wide[i] + 0.9 * near[i])));
  return {...out, shade__: true};
};
const lower__ = (at, height) => Math.round((at || 0) + (own__.lower || 0) * height);
`;

/** A doc of the kit lets nobody change it, so the program gets one that passes everything on. */
const WATCH = `{ const files = Object.freeze(Object.assign(given__, {photos: Object.freeze(photos__)})), newFile = (size) => {
  const doc = newFile__(size), add = (p, how = {}) => {
    const left = Math.round(how.left ?? p.left ?? 0), top = Math.round(how.top ?? p.top ?? 0), y = p.set__ || p.shade__ ? lower__(top, size.height) : top;
    if (p.set__) { Object.assign(placed__, {left, top: y, right: left + p.width, bottom: y + p.height}); laid__.p = p; }
    return doc.add({width: p.width, height: p.height, left, top: y, data: p.data}, {name: how.name || 'Layer', left, top: y});
  };
  return new Proxy(doc, {get: (of, what) => { if (what === 'add') return add; const one = Reflect.get(of, what, of); return typeof one === 'function' ? one.bind(of) : one; }, set: (of, what, to) => Reflect.set(of, what, to, of)});
}, answer = (said) => { if (laid__.p) savePicture({...laid__.p, left: 0, top: 0}, '${LAID}'); saveFile(JSON.stringify(placed__), '${PLACED}'); answer__(said); };
`;
/**
 * The program after the helpers. Everything the program lays into its picture goes through here, so that the app knows
 * where the product lies, and a photo's own small change moves product and shadow together.
 */
export function wrapped(program: string): string {
  return `${SET_KIT}${WATCH}{\n${program}\n}}`;
}
/** Lines that stand before the program's own, for the line of an error. */
export const LINES_BEFORE = wrapped('').split('\n').length - 2;

export const isEnlargedTooMuch = (why: string): boolean => why.includes('SMALL:');
export const sizeOf = ({ height, width }: Size): string => `${width.toString()} by ${height.toString()}`;
