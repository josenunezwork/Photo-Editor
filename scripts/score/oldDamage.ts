/**
 * Damages a good photo the way years damage a print: soft ends, changing width, grain on everything. Runs in the page of
 * `old.ts`. `was` is the answer, `cover` says where the damage lies (0 to 255). Sizes are pixels of a print 2500 long.
 */
import type { OldBox, OldCase } from './oldCases';

export interface Print { readonly width: number; readonly height: number; readonly data: Uint8ClampedArray }
export interface DamagedPrint { readonly was: Print; readonly photo: Print; readonly cover: Uint8Array }
interface Spot { readonly x: number; readonly y: number }
type Color = readonly [number, number, number];

const PAPER: Color = [238, 233, 222];
const TO_LINEAR = Float32Array.from({ length: 256 }, (_, v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
const toByte = (v: number): number => { const c = Math.min(1, Math.max(0, v)); return 255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055); };
const smooth = (v: number): number => { const t = Math.min(1, Math.max(0, v)); return t * t * (3 - 2 * t); };

/** Always the same numbers for the same case. */
function randomFrom(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Soft waves of about `size` pixels between -1 and 1. */
function waves(random: () => number, size: number): (x: number, y: number) => number {
  const N = 64, grid = Float32Array.from({ length: N * N }, () => random() * 2 - 1);
  const layer = (x: number, y: number): number => {
    const i = Math.floor(x), j = Math.floor(y), u = smooth(x - i), v = smooth(y - j), at = (a: number, b: number) => grid[(((j + b) % N + N) % N) * N + ((i + a) % N + N) % N]!;
    return (at(0, 0) * (1 - u) + at(1, 0) * u) * (1 - v) + (at(0, 1) * (1 - u) + at(1, 1) * u) * v;
  };
  return (x, y) => (layer(x / size, y / size) * 2 + layer(x / size * 2.7 + 9, y / size * 2.7 + 5) + layer(x / size * 7.1 + 31, y / size * 7.1 + 17) * 0.5) / 2.6;
}

export function damagePrint(good: Print, one: OldCase): DamagedPrint {
  const { width, height } = good, long = Math.max(width, height), unit = long / 2500, random = randomFrom(one.seed), between = (a: number, b: number) => a + (b - a) * random();
  const was: Print = { width, height, data: new Uint8ClampedArray(good.data) }, cover = new Uint8Array(width * height);
  if (one.mono) for (let at = 0; at < was.data.length; at += 4) was.data.fill(0.2126 * was.data[at]! + 0.7152 * was.data[at + 1]! + 0.0722 * was.data[at + 2]!, at, at + 3);
  // The caption or the wire belongs to the photo: it is there before and has to be there after.
  if (one.own === 'caption') {
    const canvas = new OffscreenCanvas(width, height), pen = canvas.getContext('2d')!;
    pen.font = `italic ${String(Math.round(66 * unit))}px "Snell Roundhand", "Bradley Hand", cursive`; pen.fillStyle = '#f4f1e8';
    pen.rotate(-0.02); pen.fillText('Summer 1961, our first home', width * 0.08, height * 0.93);
    const ink = pen.getImageData(0, 0, width, height).data;
    for (let at = 0; at < ink.length; at += 4) if (ink[at + 3]) for (let c = 0; c < 3; c += 1) was.data[at + c] = was.data[at + c]! + (ink[at + c]! - was.data[at + c]!) * ink[at + 3]! / 255 * 0.92;
  }
  const noise = Float32Array.from({ length: 65536 }, () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random()));
  let turn = 0;
  const grain = (): number => { turn = (turn + 7919) & 65535; return noise[turn]!; };

  const paint = (to: Print, x: number, y: number, color: Color, share: number, isDamage: boolean): void => {
    if (x < 0 || y < 0 || x >= width || y >= height || share <= 0) return;
    const at = y * width + x, rough = grain() * 5;
    for (let c = 0; c < 3; c += 1) to.data[at * 4 + c] = to.data[at * 4 + c]! + (color[c]! + rough - to.data[at * 4 + c]!) * share;
    if (isDamage) cover[at] = Math.max(cover[at]!, Math.round(share * 255));
  };
  /** A point about every pixel on a curve through the places. */
  const curve = (places: readonly Spot[]): Spot[] => {
    const out: Spot[] = [];
    for (let i = 0; i + 1 < places.length; i += 1) {
      const [a, b, c, d] = [places[Math.max(0, i - 1)]!, places[i]!, places[i + 1]!, places[Math.min(places.length - 1, i + 2)]!], steps = Math.max(1, Math.ceil(Math.hypot(c.x - b.x, c.y - b.y)));
      const on = (k: 'x' | 'y', t: number) => 0.5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t * t + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t ** 3);
      for (let s = 0; s < steps; s += 1) out.push({ x: on('x', s / steps), y: on('y', s / steps) });
    }
    return out;
  };
  /** Calls `each` once for every pixel within `reach` of the way: signed distance to it and the index of the nearest point. */
  const along = (way: readonly Spot[], reach: number, each: (x: number, y: number, far: number, index: number) => void): void => {
    const near = new Map<number, number>(), far2 = (at: number, i: number) => (at % width - way[i]!.x) ** 2 + (Math.floor(at / width) - way[i]!.y) ** 2;
    for (let i = 0; i < way.length; i += reach > 12 ? 3 : 1) {
      const p = way[i]!;
      for (let y = Math.max(0, Math.floor(p.y - reach)); y <= Math.min(height - 1, p.y + reach); y += 1) for (let x = Math.max(0, Math.floor(p.x - reach)); x <= Math.min(width - 1, p.x + reach); x += 1) {
        const at = y * width + x, old = near.get(at);
        if (old === undefined || far2(at, i) < far2(at, old)) near.set(at, i);
      }
    }
    for (const [at, i] of near) {
      const a = way[Math.max(0, i - 2)]!, b = way[Math.min(way.length - 1, i + 2)]!, x = at % width, y = Math.floor(at / width), length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const side = ((x - way[i]!.x) * -(b.y - a.y) + (y - way[i]!.y) * (b.x - a.x)) / length, far = Math.sqrt(far2(at, i));
      if (far <= reach) each(x, y, side < 0 ? -far : far, i);
    }
  };
  /** Paper showing through: thin at the ends, never the same width, here and there not down to the paper. */
  const scratch = (to: Print, places: readonly Spot[], widest: number, strength: number, rim: number): void => {
    const way = curve(places), swell = waves(random, 90 * unit), skip = waves(random, 38 * unit), half = widest * unit / 2;
    along(way, half * 2.6 + 1.5, (x, y, side, i) => {
      const share = i / way.length, ends = smooth(Math.min(share, 1 - share) / 0.12), own = Math.max(0.35, half * (0.35 + 0.65 * ends) * (1 + 0.45 * swell(i, 0))), far = Math.abs(side);
      if (rim && far > own * 0.7) paint(to, x, y, [40, 34, 28], rim * ends * Math.exp(-(((far - own * 1.35) / (own * 0.6)) ** 2)), true);
      paint(to, x, y, PAPER, Math.min(1, Math.max(0, own + 0.6 - far)) * strength * (0.3 + 0.7 * ends) * Math.min(1, Math.max(0.12, 0.85 + 0.9 * skip(i, 50))), true);
    });
  };
  const inside = ([x0, y0, x1, y1]: OldBox): Spot => ({ x: between(x0, x1) * width, y: between(y0, y1) * height });
  const lineThrough = (middle: Spot, angle: number, length: number, bend: number): Spot[] => [-0.5, -0.17, 0.17, 0.5].map((k) => {
    const off = between(-bend, bend) * length;
    return { x: middle.x + Math.cos(angle) * k * length - Math.sin(angle) * off, y: middle.y + Math.sin(angle) * k * length + Math.cos(angle) * off };
  });
  const anywhere = (): Spot => inside([0.05, 0.05, 0.95, 0.95]);

  if (one.own === 'wire') {
    const way = curve([{ x: -5, y: height * 0.13 }, { x: width * 0.4, y: height * 0.21 }, { x: width + 5, y: height * 0.16 }]), half = 2.4 * unit;
    along(way, half + 1.5, (x, y, side) => paint(was, x, y, side < 0 ? [232, 232, 230] : [176, 178, 180], Math.min(1, Math.max(0, half + 0.5 - Math.abs(side))), false));
  }
  const photo: Print = { width, height, data: new Uint8ClampedArray(was.data) };

  /** The second hand draws curved, broken, soft and dark lines as well, as wide as chance has it. `paint` keeps the truth for both. */
  const chance = (part: number): boolean => random() < part;
  const inkOf = (): Color => { const isLight = chance(0.72), base = isLight ? between(205, 254) : between(8, 80); return isLight ? [base, base - between(0, 12), base - between(0, 45)] : [base + between(0, 14), base + between(0, 8), base]; };
  const wander = (from: Spot, angle: number, length: number, turning: number): Spot[] => {
    const bends = waves(random, length * between(0.15, 0.6)), way: Spot[] = [];
    let { x, y } = from, heading = angle;
    for (let i = 0; i < Math.max(4, length); i += 1) { heading += (turning * 3 * bends(i, 0)) / length; x += Math.cos(heading); y += Math.sin(heading); way.push({ x, y }); }
    return way;
  };
  interface Stroke { readonly half: number; readonly uneven: number; readonly color: Color; readonly strength: number; readonly isSoft: boolean; readonly isBroken: boolean; readonly taper: number }
  const stroke = (way: readonly Spot[], { half, uneven, color, strength, isSoft, isBroken, taper }: Stroke): void => {
    const swell = waves(random, between(20, 200) * unit), gaps = waves(random, between(12, 70) * unit), bias = between(-0.05, 0.45);
    along(way, half * (1 + uneven) * (isSoft ? 2.2 : 1) + 1.5, (x, y, side, i) => {
      const share = i / way.length, ends = taper ? Math.min(1, Math.min(share, 1 - share) / taper) : 1, own = Math.max(0.3, half * Math.min(2, Math.max(0.2, 1 + uneven * swell(i, 0))) * ends), far = Math.abs(side);
      const shape = isSoft ? Math.exp(-((far / (own * 0.9 + 0.3)) ** 2)) : Math.min(1, Math.max(0, own + 0.5 - far)), there = isBroken ? smooth((gaps(i, 0) + bias) / 0.2) : 1;
      paint(photo, x, y, color, shape * strength * there * Math.min(1, 0.4 + ends), true);
    });
  };
  const secondScratch = (isFine: boolean, given?: { readonly way: readonly Spot[]; readonly color: Color }): void => {
    const wide = (isFine ? between(0.9, 3.6) : between(3.6, 16)) * unit, turning = [0.1, 0.1, 0.1, 0.1, 0.4, 0.4, 0.4, 1.2, 1.2, 2.5][Math.floor(random() * 10)]!;
    const way = given?.way ?? wander(anywhere(), between(0, 2 * Math.PI), Math.exp(between(Math.log(isFine ? 0.04 : 0.15), Math.log(0.7))) * long, turning), color = given?.color ?? inkOf(), uneven = between(0.1, 0.7);
    if (!isFine && color[0] > 150 && chance(0.6)) stroke(way, { half: (wide / 2) * between(1.4, 2.2), uneven, color: [45, 38, 30], strength: between(0.15, 0.5), isSoft: true, isBroken: false, taper: 0.1 });
    stroke(way, { half: wide / 2, uneven, color, strength: between(0.4, 1), isSoft: chance(0.4), isBroken: chance(0.45), taper: [0, 0.05, 0.2, 0.5][Math.floor(random() * 4)]! });
  };
  const secondScratches = (count: number, isFine: boolean): void => {
    // Scuffs that run side by side, then single ones.
    if (isFine && chance(0.35)) {
      const way = wander(anywhere(), between(0, 6.3), between(0.05, 0.4) * long, 0.3), color = inkOf(), lean = between(0, 6.3);
      for (let i = 0; i < Math.floor(between(2, 9)); i += 1) {
        const cut = Math.floor(between(0, way.length / 2)), off = between(-1, 1) * 0.03 * long;
        secondScratch(true, { color, way: way.slice(cut, cut + Math.max(20, Math.floor(way.length * between(0.3, 1)))).map(({ x, y }) => ({ x: x + Math.cos(lean) * off, y: y + Math.sin(lean) * off })) });
      }
    }
    for (let i = 0; i < count; i += 1) secondScratch(isFine);
  };
  const secondDust = (count: number): void => {
    for (let i = 0; i < count; i += 1) {
      const at = anywhere(), color = inkOf(), strength = between(0.4, 1);
      if (chance(0.25)) { stroke(wander(at, between(0, 6.3), between(0.006, 0.03) * long, 4), { half: between(0.5, 1.2) * unit, uneven: 0.1, color, strength, isSoft: false, isBroken: false, taper: 0.1 }); continue; }
      const r = between(1, 9) * unit, flat = between(0.5, 1), angle = between(0, 3), soft = between(0.2, 1), lump = waves(random, r);
      for (let y = Math.floor(at.y - 2 * r); y <= at.y + 2 * r; y += 1) for (let x = Math.floor(at.x - 2 * r); x <= at.x + 2 * r; x += 1) {
        const u = (x - at.x) * Math.cos(angle) + (y - at.y) * Math.sin(angle), v = (y - at.y) * Math.cos(angle) - (x - at.x) * Math.sin(angle);
        paint(photo, x, y, color, smooth((1.15 + 0.35 * lump(x, y) - Math.hypot(u, v / flat) / r) / soft) * strength, true);
      }
    }
  };

  const fineScratches = (count: number): void => {
    if (one.hand === 2) { secondScratches(Math.ceil(count * 0.6), true); return; }
    const lean = between(1.1, 2);
    for (let i = 0; i < count; i += 1) scratch(photo, lineThrough(anywhere(), i % 3 ? lean + between(-0.12, 0.12) : between(0, Math.PI), between(0.1, 0.42) * long, 0.03), between(1.4, 3), between(0.45, 0.9), 0);
  };
  const dust = (count: number): void => {
    if (one.hand === 2) { secondDust(Math.ceil(count * 0.6)); return; }
    for (let i = 0; i < count; i += 1) {
      const at = anywhere(), r = between(1.5, 5) * unit, flat = between(0.5, 1), angle = between(0, 3), isDark = random() < 0.35, lump = waves(random, r);
      if (i % 9 === 8) { scratch(photo, lineThrough(at, angle, between(0.012, 0.03) * long, 0.16), 1.8, 0.8, 0); continue; }
      for (let y = Math.floor(at.y - 2 * r); y <= at.y + 2 * r; y += 1) for (let x = Math.floor(at.x - 2 * r); x <= at.x + 2 * r; x += 1) {
        const u = (x - at.x) * Math.cos(angle) + (y - at.y) * Math.sin(angle), v = (y - at.y) * Math.cos(angle) - (x - at.x) * Math.sin(angle);
        paint(photo, x, y, isDark ? [52, 44, 36] : PAPER, smooth((1.15 + 0.35 * lump(x, y) - Math.hypot(u, v / flat) / r) / 0.4) * 0.9, true);
      }
    }
  };
  const deepScratches = (): void => {
    if (one.hand === 2) { secondScratches(3, false); return; }
    const turnBy = between(0.5, 1.1) * (random() < 0.5 ? 1 : -1);
    scratch(photo, lineThrough(inside(one.through), Math.PI / 2 + turnBy, between(0.4, 0.6) * long, 0.04), between(8, 12), 0.96, 0.4);
    scratch(photo, lineThrough(anywhere(), between(0, Math.PI), between(0.3, 0.55) * long, 0.03), between(6, 10), 0.94, 0.35);
    scratch(photo, lineThrough(anywhere(), between(-0.3, 0.3), between(0.25, 0.4) * long, 0.02), between(5, 8), 0.9, 0.3);
  };
  /** Runs from edge to edge: a light side, the crack with paper broken out of it, a dark side. */
  const fold = (): void => {
    const isDown = random() < 0.5, at = between(0.32, 0.68), slant = between(-0.05, 0.05), wobble = waves(random, 130 * unit), chips = waves(random, 22 * unit), swell = waves(random, 160 * unit);
    const size = isDown ? height : width, room = isDown ? width : height;
    const way = Array.from({ length: Math.ceil(size) + 1 }, (_, i): Spot => { const off = room * (at + slant * (i / size - 0.5)) + wobble(i, 0) * 5 * unit; return isDown ? { x: off, y: i } : { x: i, y: off }; });
    const wide = 34 * unit;
    along(way, wide * 1.5, (x, y, side, i) => {
      const deep = 0.75 + 0.25 * swell(i, 0), far = Math.abs(side), index = (y * width + x) * 4, light = side < 0 ? 1 + 0.16 * deep * Math.exp(-((far / (wide * 0.45)) ** 2)) : 1 - 0.42 * deep * Math.exp(-((far / (wide * 0.55)) ** 2));
      for (let c = 0; c < 3; c += 1) photo.data[index + c] = photo.data[index + c]! * light;
      if (Math.abs(light - 1) > 0.02) cover[y * width + x] = Math.max(cover[y * width + x]!, 90);
      const crack = Math.max(0.5, unit * (2.1 + 1.1 * swell(i, 40) + 7 * Math.max(0, chips(i, side < 0 ? 0 : 60) - 0.38)));
      paint(photo, x, y, PAPER, Math.min(1, Math.max(0, crack + 0.6 - far)) * 0.95, true);
    });
  };
  /** Dried water: paler or browner inside, its dirt in a dark rim that is sharp outside and soft inside. */
  const waterStain = (): void => {
    const count = random() < 0.5 ? 1 : 2;
    for (let i = 0; i < count; i += 1) {
      const middle = anywhere(), radius = between(0.09, 0.17) * long, shape = waves(random, radius * 1.1), inner: Color = [0.95, 0.88, 0.74], rim: Color = [0.8, 0.66, 0.46];
      for (let y = Math.max(0, Math.floor(middle.y - 1.6 * radius)); y < Math.min(height, middle.y + 1.6 * radius); y += 1) for (let x = Math.max(0, Math.floor(middle.x - 1.6 * radius)); x < Math.min(width, middle.x + 1.6 * radius); x += 1) {
        const deep = (1 + 0.32 * shape(x, y) - Math.hypot(x - middle.x, y - middle.y) / radius) * radius / unit;
        if (deep < -2) continue;
        const share = smooth((deep + 2) / 4), edge = share * Math.exp(-Math.max(0, deep) / 9), index = y * width + x;
        for (let c = 0; c < 3; c += 1) photo.data[index * 4 + c] = photo.data[index * 4 + c]! * (1 - share * (1 - inner[c]!)) * (1 - edge * (1 - rim[c]!));
        cover[index] = Math.max(cover[index]!, Math.round(255 * Math.min(1, share * 0.4 + edge)));
      }
    }
  };
  /** Dyes gone and paper yellowed, on one side more than on the other. */
  const fade = (): void => {
    const drift = waves(random, long * 0.5), angle = between(0, Math.PI * 2), power: Color = one.mono ? [0.78, 0.78, 0.78] : [0.7, 0.82, 0.8], gain: Color = [0.92, 0.84, 0.66], veil: Color = [0.04, 0.032, 0.022];
    const faded = [0, 1, 2].map((c) => TO_LINEAR.map((v) => v ** power[c]! * gain[c]! + veil[c]!));
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4, share = Math.min(1, Math.max(0.45, 0.75 + 0.3 * (Math.cos(angle) * (x / width - 0.5) + Math.sin(angle) * (y / height - 0.5)) * 2 + 0.1 * drift(x, y)));
      for (let c = 0; c < 3; c += 1) { const v = photo.data[at + c]!; photo.data[at + c] = toByte(TO_LINEAR[v]! * (1 - share) + faded[c]![v]! * share); }
    }
  };
  const tear = (): void => {
    const isLeft = random() < 0.5, isTop = random() < 0.5, across = between(0.13, 0.22) * long, down = between(0.12, 0.2) * long, rough = waves(random, 34 * unit), big = waves(random, 150 * unit);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      const u = isLeft ? x : width - 1 - x, v = isTop ? y : height - 1 - y, gone = (1 - u / across - v / down) * Math.min(across, down) * 0.7 / unit + 9 * rough(x, y) + 16 * big(x, y);
      // White fibers of the paper stand along the tear; behind it is the lid of the scanner.
      if (gone > -9) paint(photo, x, y, gone > 0 ? [250, 250, 250] : PAPER, smooth((gone + 9) / 3), true);
    }
  };
  const addGrain = (to: Print, strength: number): void => {
    const rows = [new Float32Array(width + 2), new Float32Array(width + 2)];
    for (let y = 0; y < height; y += 1) {
      const row = rows[y % 2]!, last = rows[(y + 1) % 2]!;
      for (let x = 0; x < width + 2; x += 1) row[x] = grain();
      for (let x = 0; x < width; x += 1) { const at = (y * width + x) * 4, v = (row[x]! + row[x + 1]! + last[x]! + last[x + 1]!) / 2 * strength; for (let c = 0; c < 3; c += 1) to.data[at + c] = to.data[at + c]! + v; }
    }
  };

  switch (one.kind) {
    case 'fine scratches': fineScratches(11); dust(70); break;
    case 'deep scratches': deepScratches(); break;
    case 'fold': fold(); break;
    case 'water stain': waterStain(); break;
    case 'faded': fade(); break;
    case 'torn': tear(); break;
    // Film grain belongs to the photo: scratches go, the grain stays.
    case 'grain': addGrain(was, 11); photo.data.set(was.data); fineScratches(6); dust(25); break;
    case 'mixed': fineScratches(5); dust(45); if (one.seed % 2) fold(); else deepScratches(); if (one.seed % 3) waterStain(); fade(); break;
    case 'album page': return { ...onAlbumPage(was, random, grain), was };
    case 'nothing wrong': break;
  }
  return { was, photo, cover };
}

/** The print as a scanner sees it: a little askew, with a white border or without, and the rough page of the album around it. */
function onAlbumPage(was: Print, random: () => number, grain: () => number): { readonly photo: Print; readonly cover: Uint8Array } {
  const { width, height } = was, turn = (0.025 + 0.06 * random()) * (random() < 0.5 ? 1 : -1), size = 0.76 + 0.08 * random(), page = [[38, 36, 35], [196, 186, 165], [92, 78, 62]][Math.floor(random() * 3)]!;
  const source = new OffscreenCanvas(width, height), canvas = new OffscreenCanvas(width, height), pen = canvas.getContext('2d')!, long = Math.max(width, height);
  source.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(was.data), width, height), 0, 0);
  pen.fillStyle = `rgb(${page.join()})`; pen.fillRect(0, 0, width, height);
  pen.translate(width / 2, height / 2); pen.rotate(turn); pen.scale(size, size); pen.imageSmoothingQuality = 'high';
  pen.shadowColor = 'rgba(0,0,0,0.5)'; pen.shadowBlur = long * 0.006; pen.shadowOffsetY = long * 0.002;
  pen.drawImage(source, -width / 2, -height / 2);
  const data = pen.getImageData(0, 0, width, height).data, half = { x: width * size / 2, y: height * size / 2 };
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const u = x - width / 2, v = y - height / 2;
    if (Math.abs(u * Math.cos(turn) + v * Math.sin(turn)) < half.x && Math.abs(v * Math.cos(turn) - u * Math.sin(turn)) < half.y) continue;
    const at = (y * width + x) * 4, rough = grain() * 4 + 3 * Math.sin((x * 1.3 + y * 0.4) / long * 900);
    for (let c = 0; c < 3; c += 1) data[at + c] = data[at + c]! + rough;
  }
  return { photo: { width, height, data }, cover: new Uint8Array(width * height) };
}
