/** Puts a thing, a cable, dust, a stain or words into a photo, so that what lies behind them is known. */
import { homedir } from 'node:os';
import { join } from 'node:path';
import { readHandPlan } from '@/lib/hand/contract';
import { LINEAR, toByteFast } from '@/lib/hand/patch';
import { playHand } from '@/lib/hand/play';
import type { HandPhoto, HandPoint } from '@/lib/hand/snapPath';
import { loadHandImage } from '../hand/io';
import { ports } from '../hand/ports';

const PHOTOS = join(homedir(), '.gimpshop-tools/film-photos');
/** 6000 by 4000 or the same number of pixels in another shape. */
const LARGE_PIXELS = 24_000_000;

/** Outlines traced by eye in pixels of the photo; the hand's edge finder lays them on the real edge. `hole` is what shows through a handle. */
const THINGS = {
  mug: { photo: 'clay-mug', outline: [[301, 320], [335, 283], [380, 268], [440, 262], [510, 260], [580, 262], [640, 272], [690, 290], [716, 312], [723, 345], [745, 366], [790, 361], [830, 367], [860, 386], [882, 418], [890, 460], [884, 515], [865, 560], [830, 603], [780, 640], [740, 665], [715, 690], [697, 708], [690, 735], [665, 765], [620, 790], [560, 803], [500, 806], [440, 800], [390, 785], [350, 757], [326, 720], [315, 660], [308, 560], [303, 440]],
    hole: [[722, 450], [745, 422], [785, 411], [820, 417], [845, 440], [852, 475], [845, 520], [820, 560], [790, 590], [750, 612], [715, 625], [711, 600], [716, 540]] },
  shoe: { photo: 'coral-shoe', outline: [[658, 1118], [672, 1080], [740, 1020], [850, 952], [955, 885], [965, 835], [1030, 775], [1130, 640], [1165, 580], [1230, 490], [1285, 464], [1340, 480], [1380, 525], [1392, 570], [1450, 572], [1520, 510], [1545, 440], [1585, 424], [1630, 440], [1668, 495], [1710, 560], [1745, 640], [1770, 710], [1815, 740], [1843, 795], [1838, 850], [1790, 905], [1700, 950], [1580, 990], [1480, 1040], [1380, 1110], [1270, 1175], [1100, 1225], [930, 1245], [790, 1232], [700, 1190], [664, 1150]] },
  bag: { photo: 'navy-backpack', outline: [[752, 190], [765, 150], [795, 108], [840, 91], [872, 103], [889, 140], [890, 203], [945, 224], [985, 280], [1000, 370], [1030, 480], [1055, 620], [1060, 780], [1052, 825], [1003, 852], [1000, 888], [940, 925], [880, 943], [820, 938], [700, 912], [560, 882], [505, 855], [492, 810], [490, 540], [508, 510], [512, 400], [530, 300], [580, 240], [660, 210]],
    hole: [[790, 188], [805, 150], [835, 113], [862, 120], [874, 150], [862, 196], [820, 192]] },
  flask: { photo: 'steel-bottle', outline: [[398, 345], [430, 327], [512, 322], [590, 326], [626, 345], [626, 425], [611, 440], [611, 510], [645, 545], [664, 600], [661, 900], [656, 1200], [640, 1235], [590, 1258], [520, 1267], [440, 1258], [385, 1230], [370, 1195], [366, 900], [361, 600], [378, 548], [412, 512], [412, 440], [398, 425]] },
  vase: { photo: 'ribbed-vase', outline: [[391, 345], [430, 326], [512, 321], [600, 326], [634, 345], [640, 440], [668, 550], [680, 680], [684, 900], [684, 1160], [670, 1235], [636, 1285], [580, 1307], [510, 1312], [440, 1306], [390, 1282], [355, 1230], [343, 1160], [343, 900], [345, 680], [360, 550], [386, 440]] },
  cup: { photo: 'cat-mug', outline: [[456, 780], [500, 735], [620, 700], [800, 690], [980, 690], [1160, 705], [1270, 735], [1325, 780], [1335, 850], [1390, 875], [1470, 885], [1570, 940], [1625, 1030], [1643, 1130], [1620, 1260], [1560, 1360], [1470, 1430], [1360, 1510], [1320, 1590], [1280, 1660], [1180, 1740], [1060, 1785], [920, 1794], [770, 1785], [620, 1740], [520, 1690], [480, 1610], [465, 1450], [460, 1100]],
    hole: [[1320, 1010], [1370, 985], [1450, 985], [1520, 1020], [1560, 1080], [1565, 1170], [1540, 1260], [1480, 1330], [1390, 1400], [1312, 1432], [1312, 1300], [1318, 1150]] },
} as const;

export type ThingName = keyof typeof THINGS | 'sign';

/** What to put where. `at` is the middle, in shares of the photo; `share` how much of the photo the thing hides. */
export interface RemoveCase {
  readonly half: 'work' | 'count' | 'careless-work' | 'careless-count' | 'careless-new' | 'sealed' | 'careless-sealed';
  readonly photo: string;
  readonly ground: string;
  readonly at: readonly [number, number];
  readonly thing: ThingName | 'cable' | 'dust' | 'ring' | 'scratch' | 'words';
  readonly share?: number;
  readonly to?: readonly [number, number];
  readonly words?: string;
  /** Words for Ask, with the thing marked. */
  readonly ask?: string;
  readonly shadow?: boolean;
  readonly large?: boolean;
  /** What a careless mark leaves out: the shadow, a side of the thing (the handle of a cup), or the rim at its lower right. */
  readonly leaves?: 'shadow' | 'side' | 'rim';
}

/** The damaged photo beside the photo as it was, how much of every pixel the thing hides or tints, and the way along a line. */
export interface Scene {
  readonly truth: HandPhoto;
  readonly damaged: HandPhoto;
  readonly mark: Float32Array;
  /** Whether a careless mark leaves this place out. */
  readonly leftOut?: (x: number, y: number) => boolean;
  readonly box: Box;
  readonly way: readonly HandPoint[];
  /** Radius of a brush that covers the damage, for spots and lines. */
  readonly radius: number;
}
export interface Box { x0: number; y0: number; x1: number; y1: number }

/** Always the same numbers for the same seed. */
export function randomFrom(seed: number): () => number {
  let state = seed >>> 0 || 1;
  return () => { state = Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9 >>> 0; const t = Math.imul(state ^ (state >>> 13), 0x297a2d39); return ((t ^ (t >>> 16)) >>> 0) / 4294967296; };
}

/** Catmull-Rom to a larger size, with the grain a sensor of that size has: an enlarged photo alone is too smooth. */
function enlarged(photo: HandPhoto, pixels: number): HandPhoto {
  const by = Math.sqrt(pixels / (photo.width * photo.height)), width = Math.round(photo.width * by), height = Math.round(photo.height * by);
  const weights = (n: number, from: number) => {
    const at = new Int32Array(n * 4), share = new Float32Array(n * 4);
    for (let i = 0; i < n; i += 1) {
      const p = (i + 0.5) * from / n - 0.5, k = Math.floor(p), t = p - k;
      [-0.5 * t ** 3 + t * t - 0.5 * t, 1.5 * t ** 3 - 2.5 * t * t + 1, -1.5 * t ** 3 + 2 * t * t + 0.5 * t, 0.5 * t ** 3 - 0.5 * t * t].forEach((w, j) => { share[i * 4 + j] = w; at[i * 4 + j] = Math.min(from - 1, Math.max(0, k + j - 1)); });
    }
    return { at, share };
  };
  const across = weights(width, photo.width), down = weights(height, photo.height), rows = new Float32Array(width * photo.height * 3);
  for (let y = 0; y < photo.height; y += 1) for (let x = 0, to = y * width * 3; x < width; x += 1) for (let c = 0; c < 3; c += 1, to += 1) {
    let sum = 0;
    for (let j = 0; j < 4; j += 1) sum += across.share[x * 4 + j]! * photo.data[(y * photo.width + across.at[x * 4 + j]!) * 4 + c]!;
    rows[to] = sum;
  }
  const data = new Uint8ClampedArray(width * height * 4).fill(255), random = randomFrom(7);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const grain = (random() + random() + random() - 1.5) * 3.4;
    for (let c = 0; c < 3; c += 1) {
      let sum = grain;
      for (let j = 0; j < 4; j += 1) sum += down.share[y * 4 + j]! * rows[(down.at[y * 4 + j]! * width + x) * 3 + c]!;
      data[(y * width + x) * 4 + c] = sum;
    }
  }
  return { width, height, data };
}

let last: { readonly key: string; readonly photo: HandPhoto } | null = null;
function photoOf(name: string, large: boolean): HandPhoto {
  const key = `${name} ${large}`;
  if (last?.key !== key) { const photo = loadHandImage(join(PHOTOS, `${name}.jpg`)).photo; last = { key, photo: large ? enlarged(photo, LARGE_PIXELS) : photo }; }
  return last.photo;
}

interface Cutout { readonly width: number; readonly height: number; /** Linear light times cover, and the cover. */ readonly data: Float32Array; readonly solid: number }
const cutouts = new Map<string, Cutout>();

async function selected(photo: HandPhoto, path: readonly (readonly number[])[]): Promise<Float32Array> {
  const read = readHandPlan({ strokes: [{ tool: 'select', area: true, hold: 'edge', path }] }, photo);
  if ('wrong' in read) throw new Error(read.wrong);
  const { works } = await playHand(photo, read.plan, ports), patch = works[0]?.patch;
  if (!patch) throw new Error('The outline found nothing.');
  const cover = new Float32Array(photo.width * photo.height);
  for (let y = 0; y < patch.rect.h; y += 1) for (let x = 0; x < patch.rect.w; x += 1) cover[(y + patch.rect.y) * photo.width + x + patch.rect.x] = patch.data[(y * patch.rect.w + x) * 4 + 3]! / 255;
  return cover;
}

function sign(): Cutout {
  const width = 640, height = 420, data = new Float32Array(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const rim = Math.min(x, y, width - 1 - x, height - 1 - y), isLine = y > 90 && y < height - 90 && Math.floor((y - 90) / 40) % 2 === 0 && x > 80 && x < (y < 200 ? 560 : 430);
    data.set([...(rim < 16 ? [0.02, 0.02, 0.025] : isLine ? [0.03, 0.03, 0.035] : [0.72, 0.7, 0.64]), 1], (y * width + x) * 4);
  }
  return { width, height, data, solid: 1 };
}

async function cutoutOf(name: ThingName): Promise<Cutout> {
  const known = cutouts.get(name);
  if (known) return known;
  if (name === 'sign') { const made = sign(); cutouts.set(name, made); return made; }
  const from = THINGS[name], photo = loadHandImage(join(PHOTOS, `${from.photo}.jpg`)).photo, cover = await selected(photo, from.outline);
  if ('hole' in from) { const hole = await selected(photo, from.hole); for (let p = 0; p < cover.length; p += 1) cover[p] = cover[p]! * (1 - hole[p]!); }
  let x0 = photo.width, y0 = photo.height, x1 = 0, y1 = 0;
  for (let p = 0; p < cover.length; p += 1) if (cover[p]! > 0.02) { const x = p % photo.width, y = Math.floor(p / photo.width); x0 = Math.min(x0, x); x1 = Math.max(x1, x + 1); y0 = Math.min(y0, y); y1 = Math.max(y1, y + 1); }
  const width = x1 - x0, height = y1 - y0, data = new Float32Array(width * height * 4);
  let solid = 0;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    // Half a pixel of the old ground is cut off with the rim.
    const p = (y + y0) * photo.width + x + x0, a = Math.max(0, Math.min(1, cover[p]! * 1.5 - 0.5)), to = (y * width + x) * 4;
    for (let c = 0; c < 3; c += 1) data[to + c] = LINEAR[photo.data[p * 4 + c]!]! * a;
    data[to + 3] = a; solid += a;
  }
  const made = { width, height, data, solid: solid / (width * height) };
  cutouts.set(name, made);
  return made;
}

/** The mean of the cut-out under one pixel of the photo, `by` pixels of it wide. */
function sample({ width, height, data }: Cutout, x: number, y: number, by: number, out: Float32Array): void {
  out.fill(0);
  const n = Math.max(1, Math.ceil(by));
  for (let v = 0; v < n; v += 1) for (let u = 0; u < n; u += 1) {
    const sx = x + ((u + 0.5) / n) * by - 0.5, sy = y + ((v + 0.5) / n) * by - 0.5, i = Math.floor(sx), j = Math.floor(sy), s = sx - i, t = sy - j;
    for (const [dx, dy, w] of [[0, 0, (1 - s) * (1 - t)], [1, 0, s * (1 - t)], [0, 1, (1 - s) * t], [1, 1, s * t]] as const) {
      const cx = i + dx, cy = j + dy;
      if (cx < 0 || cy < 0 || cx >= width || cy >= height) continue;
      for (let c = 0; c < 4; c += 1) out[c] = out[c]! + w * data[(cy * width + cx) * 4 + c]! / (n * n);
    }
  }
}

const ramp = (v: number): number => { const t = Math.min(1, Math.max(0, v)); return t * t * (3 - 2 * t); };

async function withThing(truth: HandPhoto, one: RemoveCase): Promise<Scene> {
  const { width, height } = truth, thing = await cutoutOf(one.thing as ThingName), data = truth.data.slice(), mark = new Float32Array(width * height);
  const by = Math.sqrt((one.share ?? 0.02) * width * height / (thing.width * thing.height * thing.solid)), w = thing.width * by, h = thing.height * by;
  const left = one.at[0] * width - w / 2, top = one.at[1] * height - h / 2, foot = top + h * 0.97, reach = one.shadow ? w * 0.75 : one.thing === 'sign' ? w * 0.05 : 0;
  let light = 0, seen = 0;
  for (let y = Math.max(0, Math.floor(top)); y < Math.min(height, top + h); y += 7) for (let x = Math.max(0, Math.floor(left)); x < Math.min(width, left + w); x += 7) { light += LINEAR[data[(y * width + x) * 4 + 1]!]!; seen += 1; }
  // A thing in a dark room is dark too.
  const gain = Math.min(1.2, Math.max(0.3, (light / Math.max(1, seen) / 0.35) ** 0.5));
  const box: Box = { x0: Math.max(0, Math.floor(left - reach)), y0: Math.max(0, Math.floor(top)), x1: Math.min(width, Math.ceil(left + w + reach)), y1: Math.min(height, Math.ceil(top + h + Math.max(4, reach * 0.35))) };
  const px = new Float32Array(4), solid = (x: number, y: number): boolean => { sample(thing, (x - left) / by, (y - top) / by, 1 / by, px); return px[3]! > 0.5; };
  const leftOut = (x: number, y: number): boolean => !solid(x, y) || (one.leaves === 'side' ? x > left + 0.84 * w : one.leaves === 'rim' && !solid(x + 0.09 * w, y + 0.09 * w));
  for (let y = box.y0; y < box.y1; y += 1) for (let x = box.x0; x < box.x1; x += 1) {
    let dark = 0;
    if (one.shadow) {
      // Light from the upper left: a soft pool to the right of the foot, and a dark line where it touches the ground.
      const u = (x - (left + w * 0.66)) / (w * 0.72), v = (y - foot) / (h * 0.09 + w * 0.05);
      const v2 = (y - foot) / Math.max(3, h * 0.025), u2 = (x - (left + w * 0.45)) / (w * 0.42);
      dark = Math.max(0.42 * ramp(1.05 - Math.hypot(u, v)), 0.6 * ramp(1 - Math.hypot(u2, v2)));
    } else if (one.thing === 'sign') {
      const outside = Math.max(left + reach * 0.4 - x, x - (left + w + reach * 0.4), top + reach * 0.4 - y, y - (top + h + reach * 0.4));
      dark = 0.35 * ramp(1 - outside / (reach * 0.6));
    }
    sample(thing, (x - left) / by, (y - top) / by, 1 / by, px);
    const a = px[3]!, p = y * width + x;
    if (a <= 0 && dark <= 0.004) continue;
    for (let c = 0; c < 3; c += 1) data[p * 4 + c] = toByteFast(LINEAR[truth.data[p * 4 + c]!]! * (1 - dark) * (1 - a) + px[c]! * gain);
    mark[p] = Math.max(a, dark);
  }
  return { truth, damaged: { width, height, data }, mark, ...(one.leaves ? { leftOut } : {}), box, way: [], radius: 0 };
}

/** Draws strokes given as points: `paint` says what a pixel becomes at a distance from the line, in shares of its half width. */
function withLines(truth: HandPhoto, lines: readonly (readonly HandPoint[])[], half: number, paint: (linear: number, c: number, off: number) => number, hides: (off: number) => number, soft = 1): Scene {
  const { width, height } = truth, data = truth.data.slice(), mark = new Float32Array(width * height), far = half + soft, box: Box = { x0: width, y0: height, x1: 0, y1: 0 };
  const near = new Map<number, number>();
  for (const line of lines) for (let k = 0; k < Math.max(1, line.length - 1); k += 1) {
    const a = line[k]!, b = line[k + 1] ?? a, dx = b.x - a.x, dy = b.y - a.y, long = dx * dx + dy * dy || 1;
    for (let y = Math.max(0, Math.floor(Math.min(a.y, b.y) - far)); y <= Math.min(height - 1, Math.max(a.y, b.y) + far); y += 1) for (let x = Math.max(0, Math.floor(Math.min(a.x, b.x) - far)); x <= Math.min(width - 1, Math.max(a.x, b.x) + far); x += 1) {
      const t = Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / long)), off = Math.hypot(x - a.x - t * dx, y - a.y - t * dy), p = y * width + x;
      if (off < far && off < (near.get(p) ?? Infinity)) near.set(p, off);
    }
  }
  for (const [p, off] of near) {
    const a = ramp((far - off) / (2 * soft)) * hides(off / half), x = p % width, y = Math.floor(p / width);
    if (a <= 0.004) continue;
    for (let c = 0; c < 3; c += 1) { const old = LINEAR[truth.data[p * 4 + c]!]!; data[p * 4 + c] = toByteFast(old * (1 - a) + paint(old, c, off / half) * a); }
    mark[p] = a;
    box.x0 = Math.min(box.x0, x); box.x1 = Math.max(box.x1, x + 1); box.y0 = Math.min(box.y0, y); box.y1 = Math.max(box.y1, y + 1);
  }
  return { truth, damaged: { width, height, data }, mark, box, way: lines[0] ?? [], radius: far };
}

/** Straight strokes for the letters and figures that are used, on a grid of 4 by 6. */
const LETTERS: Readonly<Record<string, string>> = {
  A: '06 20 46|13 33', C: '41 30 10 01 05 16 36 45', D: '00 06 26 45 41 20 00', E: '40 00 06 46|03 33', F: '40 00 06|03 33', I: '20 26', L: '00 06 46', N: '06 00 46 40',
  O: '10 01 05 16 36 45 41 30 10', P: '06 00 30 41 42 33 03', R: '06 00 30 41 42 33 03|23 46', S: '41 30 10 01 02 13 33 44 45 36 16 05', T: '00 40|20 26', Y: '00 23 40|23 26',
  0: '10 01 05 16 36 45 41 30 10', 1: '11 20 26', 2: '01 10 30 41 42 06 46', 6: '40 10 01 05 16 36 45 44 33 03', 8: '10 01 02 13 04 05 16 36 45 44 33 42 41 30 10|13 33', 9: '43 13 02 01 10 30 41 45 36 06',
};

function writing(words: string, x: number, y: number, tall: number): HandPoint[][] {
  const lines: HandPoint[][] = [];
  [...words].forEach((letter, n) => { for (const line of LETTERS[letter]?.split('|') ?? []) lines.push(line.split(' ').map((p) => ({ x: x + (n * 6 + Number(p[0])) * tall / 6, y: y + Number(p[1]) * tall / 6 }))); });
  return lines;
}

export async function sceneOf(one: RemoveCase, seed: number): Promise<Scene> {
  const truth = photoOf(one.photo, one.large ?? false), { width, height } = truth, random = randomFrom(seed * 977 + 13), unit = Math.max(width, height) / 2400;
  const x = one.at[0] * width, y = one.at[1] * height, [tx, ty] = [(one.to?.[0] ?? 0) * width, (one.to?.[1] ?? 0) * height];
  switch (one.thing) {
    case 'cable': {
      const sag = Math.hypot(tx - x, ty - y) * 0.06, isPale = seed % 2 === 0, half = (2 + random() * 3) * unit;
      const line = Array.from({ length: 41 }, (_, k) => { const t = k / 40; return { x: x + (tx - x) * t, y: y + (ty - y) * t + sag * 4 * t * (1 - t) }; });
      return withLines(truth, [line], half, (_, c, off) => (isPale ? [0.62, 0.6, 0.55][c]! : 0.02) * (1.15 - 0.5 * off * off), () => 1);
    }
    case 'scratch': {
      const line = Array.from({ length: 13 }, (_, k) => ({ x: x + (tx - x) * k / 12 + (random() - 0.5) * 6 * unit, y: y + (ty - y) * k / 12 + (random() - 0.5) * 6 * unit }));
      return withLines(truth, [line], 1.4 * unit, () => 0.8, () => 0.85);
    }
    case 'ring': {
      const r = 0.055 * width, line = Array.from({ length: 49 }, (_, k) => ({ x: x + r * Math.cos(k / 24 * Math.PI), y: y + r * Math.sin(k / 24 * Math.PI) }));
      return withLines(truth, [line], 8 * unit, (old, c) => old * [0.66, 0.5, 0.33][c]!, (off) => 0.65 + 0.35 * Math.min(1, off), 2 * unit);
    }
    case 'dust': {
      const isPale = seed % 2 === 0, half = (3 + random() * 4) * unit;
      const spots = Array.from({ length: 6 }, () => [{ x: x + (random() - 0.5) * 0.22 * width, y: y + (random() - 0.5) * 0.2 * height }]);
      const scene = withLines(truth, spots, half, () => (isPale ? 0.85 : 0.03), () => 0.9, 1.5 * unit);
      return { ...scene, way: spots.map(([spot]) => spot!) };
    }
    case 'words': {
      const tall = (one.share ?? 0.05) * height, words = one.words ?? 'SALE', isDate = /^\d/u.test(words), color = isDate ? [0.95, 0.35, 0.05] : seed % 2 === 0 ? [0.03, 0.03, 0.04] : [0.55, 0.05, 0.04];
      return withLines(truth, writing(words, x - (words.length * 6 - 2) * tall / 12, y - tall / 2, tall), tall * (isDate ? 0.05 : 0.075), (_, c) => color[c]!, () => 0.96);
    }
    default: return withThing(truth, one);
  }
}

/** What a person marks: the thing with all of its shadow that shows, a little wider, by an unsteady hand. */
export function roughMark({ mark, leftOut, box, way, radius, truth: { width, height } }: Scene, seed: number): { readonly hole: Uint8Array; readonly box: Box } {
  const long = Math.max(box.x1 - box.x0, box.y1 - box.y0), f = Math.max(1, way.length ? radius / 3 : long / 200), margin = (way.length ? radius + 4 : Math.max(6, 0.035 * long)) / f, random = randomFrom(seed + 99);
  const pad = Math.ceil(2 * margin) + 2, w = Math.ceil((box.x1 - box.x0) / f) + 2 * pad, h = Math.ceil((box.y1 - box.y0) / f) + 2 * pad;
  const seen = new Uint8Array(w * h);
  for (let y = box.y0; y < box.y1; y += 1) for (let x = box.x0; x < box.x1; x += 1) if (mark[y * width + x]! > 0.07 && !leftOut?.(x, y)) seen[(Math.floor((y - box.y0) / f) + pad) * w + Math.floor((x - box.x0) / f) + pad] = 1;
  const waves = Array.from({ length: 6 }, () => [(random() - 0.5) * 0.12, (random() - 0.5) * 0.12, random() * 6.3] as const), near = new Float32Array(w * h).fill(Infinity), reach = Math.ceil(1.8 * margin);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) if (seen[y * w + x] && !(seen[y * w + x - 1] && seen[y * w + x + 1] && seen[(y - 1) * w + x] && seen[(y + 1) * w + x])) {
    for (let v = -reach; v <= reach; v += 1) for (let u = -reach; u <= reach; u += 1) { const q = (y + v) * w + x + u; if (q >= 0 && q < near.length && x + u >= 0 && x + u < w) near[q] = Math.min(near[q]!, Math.hypot(u, v)); }
  }
  const depth = (x: number, y: number): number => {
    const p = Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x));
    let wobble = 0;
    for (const [a, b, c] of waves) wobble += Math.sin(a * x + b * y + c) / 6;
    return seen[p] ? 3 : Math.min(3, Math.max(-3, margin * (1.1 + 0.9 * wobble) - near[p]!));
  };
  const hole = new Uint8Array(width * height), out: Box = { x0: width, y0: height, x1: 0, y1: 0 };
  for (let y = Math.max(0, Math.floor(box.y0 - pad * f)); y < Math.min(height, box.y1 + pad * f); y += 1) for (let x = Math.max(0, Math.floor(box.x0 - pad * f)); x < Math.min(width, box.x1 + pad * f); x += 1) {
    const u = (x + 0.5 - box.x0) / f + pad - 0.5, v = (y + 0.5 - box.y0) / f + pad - 0.5, i = Math.floor(u), j = Math.floor(v), s = u - i, t = v - j;
    if ((depth(i, j) * (1 - s) + depth(i + 1, j) * s) * (1 - t) + (depth(i, j + 1) * (1 - s) + depth(i + 1, j + 1) * s) * t <= 0) continue;
    hole[y * width + x] = 1;
    out.x0 = Math.min(out.x0, x); out.x1 = Math.max(out.x1, x + 1); out.y0 = Math.min(out.y0, y); out.y1 = Math.max(out.y1, y + 1);
  }
  return { hole, box: out };
}
