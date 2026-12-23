// Compares a corrected photo with its source and names what the correction broke. It needs no mask:
// the correction may recolour and reframe, but it may neither lose an outline the source had nor
// draw one the source did not have. Shared by catalogue:fix and marketplace:batch.

export type PhotoDamageKind = 'part-gone' | 'backdrop-left' | 'pale-turned-white' | 'lettering-ragged';

/** The one answer both commands give for a photo: use it, have a person look at it, or do not use it. */
export type PhotoVerdict = 'pass' | 'look' | 'held';

export interface PhotoDamage {
  readonly kind: PhotoDamageKind;
  readonly reason: string;
  /** In source pixels. */
  readonly box: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  /** What was counted, its value, and the value from which the photo is held. */
  readonly measure: { readonly name: string; readonly value: number; readonly limit: number };
}

export interface DamageRaster { readonly width: number; readonly height: number; readonly rgba: Uint8Array | Uint8ClampedArray }

export interface PhotoDamageInput {
  readonly source: DamageRaster;
  readonly result: DamageRaster;
  /** Where a source pixel lands in the result. */
  readonly transform: { readonly scale: number; readonly translateX: number; readonly translateY: number };
  readonly background?: readonly number[];
  /** Source areas the correction moved or cleared on purpose. */
  readonly ignore?: readonly { readonly x: number; readonly y: number; readonly width: number; readonly height: number }[];
  /** Result pixels (non-zero) that hold a shadow the correction drew; `true` when it drew one somewhere. */
  readonly drawnShadow?: Uint8Array | true | null;
  /** The correction left the backdrop as it was, so only missing parts count. */
  readonly backdropKept?: boolean;
  /** The product was cut out, which drops its soft shadow on purpose: only clear outlines count as lost. */
  readonly cutOut?: boolean;
}

// Both photos are compared on the source's frame, at most this many pixels long, with a rim of repeated border pixels.
const GRID = 900, PAD = 3, RIM = PAD + 4;
/**
 * Set on 159 real product photos whose backdrop catalogue:fix whitened. Outlines are counted in grid pixels per pixel
 * of the frame's longer side, areas in thousandths of the frame. Raising one lets a damaged photo pass; the photos that
 * decided each are listed in docs/adr/0349-draft-adr-hold-a-damaged-photo-and-never-frame-one-that.md.
 */
export const PHOTO_DAMAGE_LIMITS = {
  outlineLost: 0.4, clearOutlineLost: 0.9, thinOutlineLost: 0.28, outsideFrame: 0.15, outlineDrawn: 0.3, outlineDrawnTotal: 1, lettering: 0.3, cutBackdrop: 0.05, backdropArea: 0.7, whitenedArea: 0.35, holeOutline: 0.2,
} as const;

/** Area average along one axis: destination cell `i` covers `[start + i * step, start + (i + 1) * step)`. */
function spans(count: number, start: number, step: number, size: number, clamp: boolean): { from: number; weights: number[] }[] {
  return Array.from({ length: count }, (_, i) => {
    let a = start + i * step, b = a + step;
    if (clamp) { a = Math.min(size - 1, Math.max(0, a)); b = Math.max(a + 1e-3, Math.min(size, Math.max(1e-3, b))); }
    const from = Math.floor(a), weights: number[] = [];
    for (let p = from; p < b; p++) weights.push(Math.max(0, Math.min(b, p + 1) - Math.max(a, p)));
    return { from, weights };
  });
}

function sample(raster: DamageRaster, xs: ReturnType<typeof spans>, ys: ReturnType<typeof spans>, outside: readonly number[]): Float32Array {
  const w = xs.length, h = ys.length, out = new Float32Array(w * h * 3), rows = new Map<number, Float32Array>();
  const row = (y: number) => {
    let line = rows.get(y);
    if (line) return line;
    line = new Float32Array(w * 3);
    for (let i = 0; i < w; i++) {
      const { from, weights } = xs[i]!;
      let total = 0, r = 0, g = 0, b = 0;
      for (let k = 0; k < weights.length; k++) {
        const x = from + k, weight = weights[k]!;
        total += weight;
        if (x < 0 || y < 0 || x >= raster.width || y >= raster.height) { r += outside[0]! * weight; g += outside[1]! * weight; b += outside[2]! * weight; continue; }
        const p = (y * raster.width + x) * 4, a = raster.rgba[p + 3]! / 255;
        r += (raster.rgba[p]! * a + outside[0]! * (1 - a)) * weight;
        g += (raster.rgba[p + 1]! * a + outside[1]! * (1 - a)) * weight;
        b += (raster.rgba[p + 2]! * a + outside[2]! * (1 - a)) * weight;
      }
      line[i * 3] = r / total; line[i * 3 + 1] = g / total; line[i * 3 + 2] = b / total;
    }
    rows.set(y, line);
    return line;
  };
  for (let j = 0; j < h; j++) {
    const { from, weights } = ys[j]!;
    let total = 0;
    for (const key of rows.keys()) if (key < from) rows.delete(key);
    for (let k = 0; k < weights.length; k++) {
      const line = row(from + k), weight = weights[k]!, base = j * w * 3;
      total += weight;
      for (let i = 0; i < line.length; i++) out[base + i]! += line[i]! * weight;
    }
    for (let i = 0, base = j * w * 3; i < w * 3; i++) out[base + i]! /= total;
  }
  return out;
}

export function soften(image: Float32Array, w: number, h: number): Float32Array {
  const out = image.slice();
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) for (let c = 0; c < 3; c++) {
    const p = (y * w + x) * 3 + c;
    let sum = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) sum += image[p + (dy * w + dx) * 3]!;
    out[p] = sum / 9;
  }
  return out;
}

/** Largest channel step across two pixels, in either direction. */
export function edges(image: Float32Array, w: number, h: number): Float32Array {
  const out = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const p = y * w + x;
    let best = 0;
    for (let c = 0; c < 3; c++) best = Math.max(best,
      Math.abs(image[(p + 1) * 3 + c]! - image[(p - 1) * 3 + c]!), Math.abs(image[(p + w) * 3 + c]! - image[(p - w) * 3 + c]!));
    out[p] = best;
  }
  return out;
}

export function spread(mask: Uint8Array, w: number, h: number, r: number, keepAll = false): Uint8Array {
  const pass = (from: Uint8Array, step: number, length: number, lines: number, lineStep: number) => {
    const out = new Uint8Array(from.length);
    for (let l = 0; l < lines; l++) {
      let count = 0;
      for (let i = -r; i < length; i++) {
        if (i + r < length) count += from[l * lineStep + (i + r) * step]!;
        if (i - r - 1 >= 0) count -= from[l * lineStep + (i - r - 1) * step]!;
        if (i >= 0) out[l * lineStep + i * step] = keepAll ? +(count === 2 * r + 1) : +(count > 0);
      }
    }
    return out;
  };
  return pass(pass(mask, 1, w, h, w), w, h, w, 1);
}

export interface Group { x0: number; y0: number; x1: number; y1: number; count: number }
/** Joins marked pixels that `joined` connects; the largest group first. */
export function groups(mask: Uint8Array, joined: Uint8Array, w: number, h: number): Group[] {
  const seen = new Uint8Array(w * h), queue = new Int32Array(w * h), list: Group[] = [];
  for (let s = 0; s < joined.length; s++) {
    if (!joined[s] || seen[s]) continue;
    const g: Group = { x0: w, y0: h, x1: 0, y1: 0, count: 0 };
    let head = 0, tail = 0;
    queue[tail++] = s; seen[s] = 1;
    while (head < tail) {
      const i = queue[head++]!, x = i % w, y = (i - x) / w;
      if (mask[i]) { g.count++; g.x0 = Math.min(g.x0, x); g.x1 = Math.max(g.x1, x); g.y0 = Math.min(g.y0, y); g.y1 = Math.max(g.y1, y); }
      const visit = (j: number) => { if (joined[j] && !seen[j]) { seen[j] = 1; queue[tail++] = j; } };
      if (x > 0) visit(i - 1); if (x < w - 1) visit(i + 1); if (y > 0) visit(i - w); if (y < h - 1) visit(i + w);
    }
    list.push(g);
  }
  return list.sort((a, b) => b.count - a.count);
}

/** Local colour of the source's own backdrop: medians of source pixels the result shows as background, spread across the frame. */
export function backdropOf(source: Float32Array, cleared: Uint8Array, w: number, h: number): (x: number, y: number, c: number) => number {
  const n = 16, cell = new Float32Array(n * n * 3).fill(-1);
  for (let gy = 0; gy < n; gy++) for (let gx = 0; gx < n; gx++) {
    const x0 = Math.floor(gx * w / n), x1 = Math.floor((gx + 1) * w / n), y0 = Math.floor(gy * h / n), y1 = Math.floor((gy + 1) * h / n);
    const at: number[] = [];
    for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) if (cleared[y * w + x]) at.push((y * w + x) * 3);
    if (at.length < Math.max(6, (x1 - x0) * (y1 - y0) * 0.03)) continue;
    for (let c = 0; c < 3; c++) cell[(gy * n + gx) * 3 + c] = at.map(p => source[p + c]!).sort((a, b) => a - b)[at.length >> 1]!;
  }
  for (let round = 0; round < n * 2 && cell.includes(-1); round++) {
    const next = cell.slice();
    for (let i = 0; i < n * n; i++) if (cell[i * 3] === -1) {
      const x = i % n, near = [x > 0 ? i - 1 : -1, x < n - 1 ? i + 1 : -1, i - n, i + n].filter(j => j >= 0 && j < n * n && cell[j * 3] !== -1);
      if (near.length) for (let c = 0; c < 3; c++) next[i * 3 + c] = near.reduce((sum, j) => sum + cell[j * 3 + c]!, 0) / near.length;
    }
    cell.set(next);
  }
  return (x, y, c) => {
    const u = Math.max(0, Math.min(n - 1, (x + 0.5) * n / w - 0.5)), v = Math.max(0, Math.min(n - 1, (y + 0.5) * n / h - 0.5));
    const i = Math.floor(u), j = Math.floor(v), i1 = Math.min(n - 1, i + 1), j1 = Math.min(n - 1, j + 1), fx = u - i, fy = v - j;
    return (cell[(j * n + i) * 3 + c]! * (1 - fx) + cell[(j * n + i1) * 3 + c]! * fx) * (1 - fy)
      + (cell[(j1 * n + i) * 3 + c]! * (1 - fx) + cell[(j1 * n + i1) * 3 + c]! * fx) * fy;
  };
}

/** The marked pixels that reach the photo's border: a white blotch inside a product says nothing about the backdrop. */
function fromBorder(mask: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(mask.length), queue = new Int32Array(mask.length);
  let head = 0, tail = 0;
  const visit = (i: number) => { if (mask[i] && !out[i]) { out[i] = 1; queue[tail++] = i; } };
  for (let x = 0; x < w; x++) { visit(x); visit((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { visit(y * w); visit(y * w + w - 1); }
  while (head < tail) {
    const i = queue[head++]!, x = i % w;
    if (x > 0) visit(i - 1);
    if (x < w - 1) visit(i + 1);
    if (i >= w) visit(i - w);
    if (i < w * (h - 1)) visit(i + w);
  }
  return out;
}

/**
 * White holes a cutout tore inside the product: an opening such as a handle has an outline in the source, a torn pale
 * label has not. Counts, per hole, the rim pixels whose step is new.
 */
function holeWithoutOutline(cleared: Uint8Array, open: Uint8Array, edgeBefore: Float32Array, edgeAfter: Float32Array, skip: Uint8Array, w: number, h: number): { value: number; group: Group | undefined } {
  const holes = Uint8Array.from(cleared, (v, i) => +(v === 1 && !open[i] && !skip[i]));
  let value = 0, worst: Group | undefined;
  const around = spread(holes, w, h, 2), fresh = Uint8Array.from(around, (v, i) => +(v === 1 && !holes[i] && edgeAfter[i]! >= 12 && edgeBefore[i]! <= 0.4 * edgeAfter[i]!));
  for (const group of groups(fresh, around, w, h)) if (group.count / Math.max(w, h) > value) { value = group.count / Math.max(w, h); worst = group; }
  return { value, group: worst };
}

/** A strip along the frame's border that fades into cleared backdrop; product that runs out of the frame does not. */
function fadesOut(g: Group, off: Float32Array, w: number): boolean {
  const step = g.x1 - g.x0 >= g.y1 - g.y0 ? 1 : w;
  return [[g.y0 * w + g.x0, -step], [g.y1 * w + g.x1, step]].some(([start, by]) => {
    for (let k = 1; k <= 40; k++) {
      const value = off[start! + k * by!];
      if (value === undefined || value > 12) return false;
      if (value <= 3) return true;
    }
    return false;
  });
}

/** Damage to the product is named before what is left of the backdrop. */
const SEVERITY: readonly PhotoDamageKind[] = ['part-gone', 'pale-turned-white', 'lettering-ragged', 'backdrop-left'];

/** What the correction broke, the product first; empty when nothing was found. */
export function findPhotoDamage(input: PhotoDamageInput): PhotoDamage[] {
  const { source, result, transform: { scale, translateX, translateY } } = input;
  const background = input.background ?? [255, 255, 255];
  const shrink = Math.min(1, scale, GRID / Math.max(source.width, source.height));
  const w = Math.max(8, Math.round(source.width * shrink)) + 2 * PAD, h = Math.max(8, Math.round(source.height * shrink)) + 2 * PAD;
  const n = w * h, long = Math.max(w, h), sx = source.width / (w - 2 * PAD), sy = source.height / (h - 2 * PAD);
  const before = soften(sample(source, spans(w, -PAD * sx, sx, source.width, true), spans(h, -PAD * sy, sy, source.height, true), background), w, h);
  const after = soften(sample(result, spans(w, -PAD * sx * scale + translateX, sx * scale, result.width, false),
    spans(h, -PAD * sy * scale + translateY, sy * scale, result.height, false), background), w, h);
  const edgeBefore = edges(before, w, h), edgeAfter = edges(after, w, h);
  const atX = (x: number) => (x - PAD + 0.5) * sx * scale + translateX, atY = (y: number) => (y - PAD + 0.5) * sy * scale + translateY;
  const outsideX = Uint8Array.from({ length: w }, (_, x) => +(atX(x) < 0 || atX(x) >= result.width));
  const outsideY = Uint8Array.from({ length: h }, (_, y) => +(atY(y) < 0 || atY(y) >= result.height));

  const skip = new Uint8Array(n);
  for (const box of input.ignore ?? []) for (let y = Math.max(0, Math.floor(box.y / sy)); y < Math.min(h, Math.ceil((box.y + box.height) / sy) + 2 * PAD); y++)
    skip.fill(1, y * w + Math.max(0, Math.floor(box.x / sx)), y * w + Math.min(w, Math.ceil((box.x + box.width) / sx) + 2 * PAD));
  const shadow = input.drawnShadow;
  if (shadow && shadow !== true) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!outsideX[x] && !outsideY[y] && shadow[Math.floor(atY(y)) * result.width + Math.floor(atX(x))]) skip[y * w + x] = 1;
  }
  const off = new Float32Array(n), cleared = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    off[i] = Math.max(Math.abs(after[i * 3]! - background[0]!), Math.abs(after[i * 3 + 1]! - background[1]!), Math.abs(after[i * 3 + 2]! - background[2]!));
    cleared[i] = +(off[i]! <= 3);
  }
  const open = fromBorder(cleared, w, h), backdrop = backdropOf(before, open, w, h);
  const besideOutline = spread(Uint8Array.from(edgeBefore, v => +(v >= 22)), w, h, 3);
  // A smooth tint in the backdrop is not a part of the product; a pale part has an outline of its own.
  const nearOutline = spread(Uint8Array.from(edgeBefore, v => +(v >= 8)), w, h, 4);
  /** How far the source already was from the new backdrop's color: white lettering that stays white lost nothing. */
  const fromOutput = (p: number) => Math.max(Math.abs(before[p * 3]! - background[0]!), Math.abs(before[p * 3 + 1]! - background[1]!), Math.abs(before[p * 3 + 2]! - background[2]!));
  const masks = { lost: new Uint8Array(n), thin: new Uint8Array(n), outside: new Uint8Array(n), drawn: new Uint8Array(n), ragged: new Uint8Array(n), cut: new Uint8Array(n), left: new Uint8Array(n), whitened: new Uint8Array(n) };
  const faintest = input.cutOut ? 12 : 5, notShadow = new Uint8Array(n);
  /** A step that is over within five grid pixels on both sides. A white lid on white has one; a soft shadow has not. */
  const isThin = (p: number) => [1, w].some(step => edgeBefore[p - 5 * step]! <= 0.35 * edgeBefore[p]! && edgeBefore[p + 5 * step]! <= 0.35 * edgeBefore[p]!);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const p = y * w + x;
    if (skip[p]) continue;
    const rim = x < RIM || y < RIM || x >= w - RIM || y >= h - RIM;
    const was = edgeBefore[p]!, is = edgeAfter[p]!;
    const b0 = backdrop(x, y, 0), b1 = backdrop(x, y, 1), b2 = backdrop(x, y, 2), palest = Math.min(b0, b1, b2);
    const d0 = before[p * 3]! - b0, d1 = before[p * 3 + 1]! - b1, d2 = before[p * 3 + 2]! - b2;
    const distance = Math.max(Math.abs(d0), Math.abs(d1), Math.abs(d2));
    // A shadow darkens every channel of the backdrop by the same share; a pale product is lighter or has a tint.
    const r0 = before[p * 3]! / Math.max(1, b0), r1 = before[p * 3 + 1]! / Math.max(1, b1), r2 = before[p * 3 + 2]! / Math.max(1, b2);
    if (distance > 6 && (Math.max(r0, r1, r2) > 1.02 || Math.max(r0, r1, r2) - Math.min(r0, r1, r2) > 0.025)) notShadow[p] = 1;
    // The repeated border pixels end in a step the source never had, so outlines are not compared there.
    if (!rim) {
      if (outsideX[x] || outsideY[y]) { if (was >= 8) masks.outside[p] = 1; }
      else if (was >= faintest && is <= 0.3 * was) masks.lost[p] = 1;
      if (input.cutOut && was >= 5 && is <= 0.3 * was && cleared[p] && isThin(p)) masks.thin[p] = 1;
      if (is >= 9 && was <= 0.3 * is) {
        // Resampling shifts an outline by a pixel; beside one, only a step on open backdrop is new.
        if (!besideOutline[p]) masks.drawn[p] = 1;
        else if (is >= 14 && palest <= 247 && distance <= 14) masks.ragged[p] = 1;
      }
    } else if (off[p]! >= 8 && ((x === PAD && !outsideX[0]) || (y === PAD && !outsideY[0]) || (x === w - PAD - 1 && !outsideX[w - 1]) || (y === h - PAD - 1 && !outsideY[h - 1]))) {
      const q0 = after[p * 3]! / 255, q1 = after[p * 3 + 1]! / 255, q2 = after[p * 3 + 2]! / 255;
      if (Math.min(q0, q1, q2) >= 0.6 && Math.max(q0, q1, q2) - Math.min(q0, q1, q2) <= 0.06) masks.cut[p] = 1;
    }
    if (distance <= 5 && palest <= 247 && off[p]! >= 7) masks.left[p] = 1;
    if (off[p]! <= 3 && nearOutline[p] && fromOutput(p) >= 6 && Math.max(d0, d1, d2) - Math.min(d0, d1, d2) >= 7) masks.whitened[p] = 1;
  }

  const found: PhotoDamage[] = [];
  const boxOf = (g: Group) => {
    const x = Math.max(0, Math.floor((g.x0 - PAD) * sx)), y = Math.max(0, Math.floor((g.y0 - PAD) * sy));
    return { x, y, width: Math.min(source.width, Math.ceil((g.x1 + 1 - PAD) * sx)) - x, height: Math.min(source.height, Math.ceil((g.y1 + 1 - PAD) * sy)) - y };
  };
  const add = (kind: PhotoDamageKind, reason: string, name: keyof typeof PHOTO_DAMAGE_LIMITS, value: number, group: Group | undefined) => {
    if (group && value >= PHOTO_DAMAGE_LIMITS[name]) found.push({ kind, reason, box: boxOf(group), measure: { name, value: Math.round(value * 100) / 100, limit: PHOTO_DAMAGE_LIMITS[name] } });
  };
  const outline = (mask: Uint8Array) => { const list = groups(mask, spread(mask, w, h, 3), w, h); return { group: list[0], value: (list[0]?.count ?? 0) / long }; };
  const area = (mask: Uint8Array, reach: number) => {
    const solid = spread(mask, w, h, 1, true), group = groups(solid, spread(solid, w, h, reach), w, h)[0];
    return { group, value: (group?.count ?? 0) * 1000 / n };
  };
  if (input.cutOut) {
    const hole = holeWithoutOutline(cleared, open, edgeBefore, edgeAfter, skip, w, h);
    add('pale-turned-white', 'A white hole inside the product has edges the source does not have', 'holeOutline', hole.value, hole.group);
  }
  const outside = outline(masks.outside), lost = outline(masks.lost), thin = outline(masks.thin), ragged = outline(masks.ragged), drawn = outline(masks.drawn), cut = outline(masks.cut);
  add('part-gone', 'A line of text or another part of the source fell outside the new frame', 'outsideFrame', outside.value, outside.group);
  add('part-gone', 'An outline, a line of text or another part of the source is gone', input.cutOut ? 'clearOutlineLost' : 'outlineLost', lost.value, lost.group);
  if (!found.some(item => item.measure.name === 'clearOutlineLost')) add('part-gone', 'A pale part of the source, such as a white lid on white, is gone', 'thinOutlineLost', thin.value, thin.group);
  if (input.backdropKept) return found;
  const left = area(masks.left, 2), whitened = area(masks.whitened, 1);
  add('backdrop-left', 'Patches of the old backdrop are left beside, between or behind the product', 'backdropArea', left.value, left.group);
  if (drawn.group && shadow !== true) {
    const g = drawn.group, large = drawn.value >= PHOTO_DAMAGE_LIMITS.outlineDrawn, total = masks.drawn.reduce((sum, v) => sum + v, 0) / long;
    let product = 0, bare = 0;
    const around = spread(masks.drawn, w, h, 3);
    // Many small new edges: the edges themselves say where they are, on the product or on the backdrop.
    if (!large) masks.drawn.forEach((v, p) => { if (v && notShadow[p]) product++; else if (v) bare++; });
    else for (let y = g.y0; y <= g.y1; y++) for (let x = g.x0; x <= g.x1; x++) {
      const p = y * w + x;
      if (around[p] && off[p]! <= 14) { if (notShadow[p]) product++; else bare++; }
    }
    const [kind, reason] = product > bare
      ? ['pale-turned-white', 'Pale parts of the product turned white in blotches'] as const
      : ['backdrop-left', 'A patch with a hard edge that the source does not have'] as const;
    if (large) add(kind, reason, 'outlineDrawn', drawn.value, g);
    else add(kind, reason, 'outlineDrawnTotal', total, g);
  }
  if (cut.group && shadow !== true && fadesOut(cut.group, off, w)) add('backdrop-left', 'The old backdrop or shadow ends in a straight line where the source photo ended', 'cutBackdrop', cut.value, cut.group);
  add('pale-turned-white', 'Pale colored parts of the product turned white', 'whitenedArea', whitened.value, whitened.group);
  if (shadow !== true) add('lettering-ragged', 'Lettering or another fine outline got ragged', 'lettering', ragged.value, ragged.group);
  return found.sort((a, b) => SEVERITY.indexOf(a.kind) - SEVERITY.indexOf(b.kind));
}
