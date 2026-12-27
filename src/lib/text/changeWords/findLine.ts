import type { Point } from '@/model/types';
import {
  blurRows,
  dilateBinary,
  estimateLocalSurfaceLab,
  isGrainy,
  medianOf,
  percentileOf,
  quadBounds,
  rgbToLabInto,
} from './strokeMask';
import type { LineFindResult, PixelBox, Quad4 } from './types';

/** A color of ink in parts of the lightness of the ground it lies on: light and shade change the two alike. */
type Ink = readonly [number, number, number];

/** One connected piece of ink, in pixels of the search. */
interface GlyphComp {
  readonly id: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly cx: number;
  readonly cy: number;
  readonly w: number;
  readonly h: number;
  readonly area: number;
  /** The share of it that lies in the box drawn by hand. */
  readonly within: number;
}

interface Pieces {
  readonly comps: readonly GlyphComp[];
  readonly labels: Int32Array;
}

/** The part of a photo to search: its colors, and what the ground would be without lettering. */
interface Field {
  readonly width: number;
  readonly height: number;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly cell: number;
  readonly lab: Float32Array;
  readonly opaque: Uint8Array;
  readonly surface: Float32Array;
  /** How far each pixel stands out from the ground. */
  readonly contrast: Float32Array;
  /** The same for the 25 pixels around it together, and how much of that the ground's own grain makes. */
  readonly around: Float32Array;
  readonly grain: number;
}

interface Line {
  readonly chain: readonly GlyphComp[];
  readonly letterHeight: number;
  readonly along: Point;
  /** How many of its pieces are as high as letters, and how many of those stand on one line and end at one height. */
  readonly letters: number;
  readonly level: number;
}

const NONE: LineFindResult = { found: false, quad: null, touchedEdge: false, glyphCount: 0 };
const MAX_SEARCH_PIXELS = 900_000;
/** A box drawn by hand is searched at this height: only where its words stand is asked. */
const BOX_SEARCH_HEIGHT = 110;
const BOX_SEARCH_ZONES = 6;
const MAX_LINE_GLYPHS = 120;
/** Where strokes are looked for around a click: right there first. */
const AROUND_CLICK = [[0, 0], [-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]] as const;
/** What a line of about six letters near the click is worth. */
export const CLEARLY_WORDS = 2;
/** Below this it is chance: measured on photos, words are worth 0.5 and more, most wet streets, leaves and cloth less. */
const PERHAPS_WORDS = 0.45;
const OF_FIVE = [0.2, 0.2, 0.2];
/** L* counts from here on down to no light at all: L* + 16, a* and b* all grow with the cube root of the light. */
const BLACK = 16;

/** Box-averages an RGBA image down to `dstW × dstH` so huge 24 MP search crops stay fast and crisp. */
export function downsampleRgbaBox(
  rgba: Uint8Array | Uint8ClampedArray,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
): Uint8Array {
  const out = new Uint8Array(dstW * dstH * 4);
  const scaleX = srcW / dstW;
  const scaleY = srcH / dstH;
  for (let dy = 0; dy < dstH; dy += 1) {
    const sy0 = Math.floor(dy * scaleY);
    const sy1 = Math.max(sy0 + 1, Math.min(srcH, Math.ceil((dy + 1) * scaleY)));
    for (let dx = 0; dx < dstW; dx += 1) {
      const sx0 = Math.floor(dx * scaleX);
      const sx1 = Math.max(sx0 + 1, Math.min(srcW, Math.ceil((dx + 1) * scaleX)));
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let sy = sy0; sy < sy1; sy += 1) {
        const row = sy * srcW;
        for (let sx = sx0; sx < sx1; sx += 1) {
          const p = (row + sx) * 4;
          r += rgba[p]!; g += rgba[p + 1]!; b += rgba[p + 2]!; a += rgba[p + 3]!;
          n += 1;
        }
      }
      const dp = (dy * dstW + dx) * 4;
      const inv = 1 / Math.max(1, n);
      out[dp] = Math.round(r * inv);
      out[dp + 1] = Math.round(g * inv);
      out[dp + 2] = Math.round(b * inv);
      out[dp + 3] = Math.round(a * inv);
    }
  }
  return out;
}

/** `cellSize` is how finely the ground is read, in pixels of the search: it has to be wider than the strokes. */
function readField(rgba: Uint8Array | Uint8ClampedArray, crop: PixelBox, scale: number, cellSize?: number): Field | null {
  if (crop.w < 12 || crop.h < 12 || rgba.length !== crop.w * crop.h * 4) return null;
  const width = scale < 1 ? Math.max(12, Math.round(crop.w * scale)) : crop.w;
  const height = scale < 1 ? Math.max(12, Math.round(crop.h * scale)) : crop.h;
  const pixels = scale < 1 ? downsampleRgbaBox(rgba, crop.w, crop.h, width, height) : rgba;
  const count = width * height;

  const lab = new Float32Array(count * 3);
  const opaque = new Uint8Array(count);
  for (let i = 0; i < count; i += 1) {
    const p = i * 4;
    if (pixels[p + 3]! >= 128) opaque[i] = 1;
    rgbToLabInto(pixels[p]!, pixels[p + 1]!, pixels[p + 2]!, lab, i * 3);
  }
  const cell = cellSize ?? Math.max(12, Math.min(36, Math.round(Math.min(width, height) / 9)));
  const surface = estimateLocalSurfaceLab(lab, width, height, opaque, cell);

  const contrast = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    const o = i * 3;
    if (opaque[i]) contrast[i] = Math.hypot(lab[o]! - surface[o]!, lab[o + 1]! - surface[o + 1]!, lab[o + 2]! - surface[o + 2]!);
  }
  const around = blurRows(blurRows(contrast, width, height, OF_FIVE), height, width, OF_FIVE);
  const step = Math.max(1, Math.floor(count / 20_000));
  const grain = medianOf(Array.from({ length: Math.ceil(count / step) }, (_, n) => around[n * step]!));
  return { width, height, scaleX: width / crop.w, scaleY: height / crop.h, cell, lab, opaque, surface, contrast, around, grain };
}

/** Whether a stroke may lie here: it stands out, its neighbors look like it, and the ground's grain does not do as much. */
function mayBeStroke({ width, height, lab, opaque, contrast, around, grain }: Field, x: number, y: number): boolean {
  if (x < 1 || y < 1 || x >= width - 1 || y >= height - 1) return false;
  const i = y * width + x;
  if (!opaque[i] || contrast[i]! < 14 || around[i]! < grain * 2) return false;
  const o = i * 3;
  let alike = 0;
  for (const near of [i - 1, i + 1, i - width, i + width]) {
    const n = near * 3;
    if (Math.hypot(lab[n]! - lab[o]!, lab[n + 1]! - lab[o + 1]!, lab[n + 2]! - lab[o + 2]!) < 16) alike += 1;
  }
  return alike >= 2;
}

/** The ink around a pixel of a stroke, from the pixels near it that agree with it. */
function inkAt({ width, height, lab, opaque, surface, contrast }: Field, seed: number): Ink {
  const sx = seed % width;
  const sy = (seed - sx) / width;
  const at = seed * 3;
  let sl = 0, sa = 0, sb = 0, n = 0;
  for (let y = Math.max(0, sy - 14); y <= Math.min(height - 1, sy + 14); y += 1) {
    for (let x = Math.max(0, sx - 14); x <= Math.min(width - 1, sx + 14); x += 1) {
      const i = y * width + x;
      const o = i * 3;
      if (!opaque[i] || contrast[i]! < 12 || Math.hypot(lab[o]! - lab[at]!, lab[o + 1]! - lab[at + 1]!, lab[o + 2]! - lab[at + 2]!) > 18) continue;
      const light = surface[o]! + BLACK;
      sl += (lab[o]! + BLACK) / light; sa += lab[o + 1]! / light; sb += lab[o + 2]! / light; n += 1;
    }
  }
  return [sl / n, sa / n, sb / n];
}

/** How many rows the connected piece of `mask` around `start` spans. */
function pieceHeight(mask: Uint8Array, width: number, height: number, start: number): number {
  const seen = new Uint8Array(mask.length);
  const queue = [start];
  let top = height, bottom = -1;
  while (queue.length > 0) {
    const at = queue.pop()!;
    if (seen[at] || !mask[at]) continue;
    seen[at] = 1;
    const x = at % width, y = (at - x) / width;
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
    if (x > 0) queue.push(at - 1);
    if (x < width - 1) queue.push(at + 1);
    if (y > 0) queue.push(at - width);
    if (y < height - 1) queue.push(at + width);
  }
  return Math.max(0, bottom - top + 1);
}

/** The pieces of this ink all over the field; `seed` is a pixel of it. With a box, those outside it are left out. */
function piecesOf({ width, height, lab, opaque, surface, cell }: Field, [inkL, inkA, inkB]: Ink, seed: number, box?: PixelBox): Pieces {
  const count = width * height;
  const segment = (ground: Float32Array) => {
    const mask = new Uint8Array(count);
    for (let i = 0; i < count; i += 1) {
      if (!opaque[i]) continue;
      const off = i * 3;
      const light = ground[off]! + BLACK;
      const kl = Math.min(100 + BLACK, inkL * light) - light;
      const ka = inkA * light - ground[off + 1]!;
      const kb = inkB * light - ground[off + 2]!;
      const span2 = kl * kl + ka * ka + kb * kb;
      if (span2 < 144) continue;
      const span = Math.sqrt(span2);
      const pl = lab[off]! - ground[off]!;
      const pa = lab[off + 1]! - ground[off + 1]!;
      const pb = lab[off + 2]! - ground[off + 2]!;
      const t = (pl * kl + pa * ka + pb * kb) / span2;
      if (t < 0.46) continue;
      const perp = Math.hypot(pl - t * kl, pa - t * ka, pb - t * kb);
      if (perp <= Math.max(13, 0.38 * span)) mask[i] = 1;
    }
    return mask;
  };

  let mask = segment(surface);
  // The ground once more without what looks like ink, so that thick letters stay clean, and as fine as the letters are
  // small: a bright streak behind one end of the line would hide the letter there otherwise.
  const dil = dilateBinary(mask, width, height, 2);
  const bg = new Uint8Array(count);
  let bgN = 0;
  for (let i = 0; i < count; i += 1) {
    if (opaque[i] && !dil[i]) { bg[i] = 1; bgN += 1; }
  }
  if (bgN > count * 0.25) {
    mask = segment(estimateLocalSurfaceLab(lab, width, height, bg, Math.min(cell, Math.max(8, Math.round(pieceHeight(mask, width, height, seed) * 0.6)))));
  }

  const labels = new Int32Array(count);
  const stack = new Int32Array(count);
  const comps: GlyphComp[] = [];
  let nextId = 1;
  for (let start = 0; start < count; start += 1) {
    if (!mask[start] || labels[start] !== 0) continue;
    const id = nextId++;
    let top = 0;
    labels[start] = id;
    stack[top++] = start;
    let x0 = width, y0 = height, x1 = -1, y1 = -1;
    let sumX = 0, sumY = 0, area = 0, inBox = 0;
    while (top > 0) {
      const idx = stack[--top]!;
      const px = idx % width;
      const py = (idx - px) / width;
      area += 1;
      sumX += px;
      sumY += py;
      if (!box || (px >= box.x && py >= box.y && px < box.x + box.w && py < box.y + box.h)) inBox += 1;
      if (px < x0) x0 = px;
      if (px > x1) x1 = px;
      if (py < y0) y0 = py;
      if (py > y1) y1 = py;
      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = py + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx += 1) {
          if (dx === 0 && dy === 0) continue;
          const nx = px + dx;
          if (nx < 0 || nx >= width) continue;
          const next = ny * width + nx;
          if (mask[next] && labels[next] === 0) {
            labels[next] = id;
            stack[top++] = next;
          }
        }
      }
    }
    const w = x1 - x0 + 1;
    const h = y1 - y0 + 1;
    // Drop noise specks and full-crop background slabs while letting tall headline letters survive.
    if (area < 5 || inBox * 2 < area || (w > width * 0.88 && h > height * 0.65) || h > height * 0.92) continue;
    comps.push({ id, x0, y0, x1, y1, cx: sumX / area, cy: sumY / area, w, h, area, within: inBox / area });
  }
  return { comps, labels };
}

const gapBetween = (a: GlyphComp, b: GlyphComp): number => (
  Math.hypot(Math.max(0, a.x0 - b.x1, b.x0 - a.x1), Math.max(0, a.y0 - b.y1, b.y0 - a.y1))
);

// How far down a letter's foot and head lie on a line of this slope. A turned letter touches its box below with the end that
// lies lower, and above with the other.
const footOf = (c: GlyphComp, slope: number): number => c.y1 - slope * (slope > 0 ? c.x1 : c.x0);
const headOf = (c: GlyphComp, slope: number): number => c.y0 - slope * (slope > 0 ? c.x0 : c.x1);

/** The slope along which the most letters stand on one line and end at one height, and how many do. */
function slopeOf(letters: readonly GlyphComp[], height: number): { readonly slope: number; readonly level: number } {
  const together = 2 * (height * 0.07 + 1);
  const most = (ends: number[]): number => {
    ends.sort((a, b) => a - b);
    let first = 0;
    return ends.reduce((best, end, last) => {
      while (end - ends[first]! > together) first += 1;
      return Math.max(best, last - first + 1);
    }, 0);
  };
  const agreeing = (slope: number): number => (
    2 * most(letters.map((c) => footOf(c, slope))) + most(letters.map((c) => headOf(c, slope)))
  );
  const some = letters.filter((_, i) => i % Math.ceil(letters.length / 16) === 0);
  let best = 0;
  let score = agreeing(0);
  for (const a of some) {
    for (const b of some) {
      const far = b.cx - a.cx;
      if (far < height * 0.6) continue;
      for (const slope of [(b.y1 - a.y1) / far, (b.y0 - a.y0) / far]) {
        if (Math.abs(slope) > 0.9) continue;
        const next = agreeing(slope);
        if (next > score || (next === score && Math.abs(slope) < Math.abs(best))) { best = slope; score = next; }
      }
    }
  }
  return { slope: best, level: score / 3 };
}

/** Chains the pieces that stand in one line with `first`, at any angle up to 42 degrees. `anyGap` also takes words far apart. */
function lineThrough(comps: readonly GlyphComp[], first: GlyphComp, anyGap: boolean): Line {
  const chain: GlyphComp[] = [first];
  let refH = Math.max(8, first.h);
  let dirX = 1;
  let dirY = 0;

  // The first few letters may differ in height or hang below the line: those around them help to say where it goes.
  const around = comps.filter((c) => (
    c.h >= refH * 0.4 && c.h <= refH * 2.2 && Math.abs(c.cx - first.cx) < refH * 4 && Math.abs(c.cy - first.cy) < refH * 1.1
  ));
  const updateLineModel = () => {
    const major = chain.filter((c) => c.h >= refH * 0.42);
    const { slope } = slopeOf(major.length > 4 ? major : [...new Set([...major, ...around])], refH);
    const len = Math.hypot(1, slope);
    dirX = 1 / len;
    dirY = slope / len;
    // From where most reach up to, down to where most stand: a thin letter comes in bits, none as high as the letter. Never far
    // below the first one: grain taken for letters would let in ever smaller grain.
    const feet = major.map((c) => footOf(c, slope)).sort((a, b) => b - a);
    const heads = major.map((c) => headOf(c, slope)).sort((a, b) => a - b);
    refH = Math.max(8, first.h * 0.45, (percentileOf(feet, 0.2) - percentileOf(heads, 0.2)) * dirX);
  };

  // Pre-filter candidates by size compatibility with the clicked glyph so busy wood/fabric grain never blows up chaining.
  const isSmall = (c: GlyphComp) => Math.max(c.w, c.h) < refH * 0.35;
  const small = comps.filter(isSmall).length;
  const grainy = isGrainy(small, comps.length - small);
  const isMark = (c: GlyphComp) => c.h < refH * 0.4 && c.w < refH * 1.1;
  const pool = comps.filter((c) => (
    c.id !== first.id && !(grainy && isSmall(c)) && (isMark(c) || (c.h >= refH * 0.3 && c.h <= refH * 3.5 && c.w <= refH * 6.5))
  ));

  // From letter to letter, and again from the start as long as the line grows: with more letters it is known better where it goes.
  const remaining = new Set<GlyphComp>(pool);
  for (let grown = 0; grown < chain.length && chain.length < MAX_LINE_GLYPHS;) {
    grown = chain.length;
    for (let q = 0; q < chain.length && chain.length < MAX_LINE_GLYPHS; q += 1) {
      if (q === 0 || q === 1 || q === 3 || q === 7 || q % 8 === 0) updateLineModel();
      const existing = chain[q]!;
      const normX = -dirY;
      const normY = dirX;
      const major = chain.filter((c) => c.h >= refH * 0.42);
      const lineV = medianOf((major.length ? major : chain).map((c) => c.cx * normX + c.cy * normY));
      const maxGap = anyGap ? Infinity : Math.max(16, refH * 1.85);
      const maxPerp = Math.max(8, refH * 0.72);

      for (const cand of remaining) {
        if (chain.length >= MAX_LINE_GLYPHS) break;
        const mark = isMark(cand);
        if (!mark && (cand.h < refH * 0.34 || cand.h > refH * 2.35)) continue;

        const off = Math.abs(cand.cx * normX + cand.cy * normY - lineV);
        if (off > (mark ? refH * 0.85 : maxPerp)) continue;

        // A dot or a dash at half height parts two words, and stands free between them.
        if (gapBetween(cand, existing) <= (!mark ? maxGap : off < refH * 0.3 ? refH * 1.1 : refH * 0.48)) {
          chain.push(cand);
          remaining.delete(cand);
        }
      }
    }
  }
  updateLineModel();
  const letters = chain.filter((c) => c.h >= refH * 0.42);
  return { chain, letterHeight: refH, along: { x: dirX, y: dirY }, letters: letters.length, level: slopeOf(letters, refH).level };
}

/** How far a line reaches along its own direction (u) and across it (v). */
function reachOf({ chain, along }: Line): { readonly minU: number; readonly maxU: number; readonly minV: number; readonly maxV: number } {
  const corners = chain.flatMap((c) => [[c.x0, c.y0], [c.x1 + 1, c.y0], [c.x1 + 1, c.y1 + 1], [c.x0, c.y1 + 1]] as const);
  const us = corners.map(([x, y]) => x * along.x + y * along.y);
  const vs = corners.map(([x, y]) => y * along.x - x * along.y);
  return { minU: Math.min(...us), maxU: Math.max(...us), minV: Math.min(...vs), maxV: Math.max(...vs) };
}

/** The box around a line, turned as the line is, with a little room, in document pixels. */
function boxAround({ width, height, scaleX, scaleY }: Field, line: Line, crop: PixelBox): LineFindResult {
  const { chain, letterHeight, along } = line;
  const { minU, maxU, minV, maxV } = reachOf(line);
  // A word space can land right at the crop border, so signal `touchedEdge` whenever another word
  // could still sit within chaining distance past the crop boundary.
  const reachX = Math.max(6, Math.min(Math.round(width * 0.2), Math.round(letterHeight * 1.45)));
  const reachY = Math.max(4, Math.min(Math.round(height * 0.2), Math.round(letterHeight * 0.45)));
  const touchedEdge = chain.some((c) => c.x0 <= reachX || c.x1 >= width - 1 - reachX || c.y0 <= reachY || c.y1 >= height - 1 - reachY);

  const lineH = Math.max(10, maxV - minV);
  const padU = Math.max(8, Math.round(lineH * 0.28));
  const padV = Math.max(6, Math.round(lineH * 0.22));
  const toDoc = (u: number, v: number): Point => ({
    x: crop.x + (u * along.x - v * along.y) / scaleX,
    y: crop.y + (u * along.y + v * along.x) / scaleY,
  });
  const quad: Quad4 = [
    toDoc(minU - padU, minV - padV), toDoc(maxU + padU, minV - padV), toDoc(maxU + padU, maxV + padV), toDoc(minU - padU, maxV + padV),
  ];
  return { found: true, quad, touchedEdge, glyphCount: chain.length };
}

/** How much lettering a line holds. Letters are hardly wider than high, and a box drawn by hand holds them whole. */
const lettering = ({ chain }: Line): number => (
  chain.reduce((sum, c) => (c.within > 0.9 ? sum + Math.min(c.w, c.h * 1.2) * c.h : sum), 0)
);

/**
 * The line worth the most. Clicks beside a letter and boxes that take in the edge of the label show other things than words as
 * well: in each of the `places`, the darker and the lighter color that stand out the most, `near` it, are tried as ink, until
 * a line is worth `enough`.
 */
function bestLine(
  field: Field,
  places: readonly PixelBox[],
  near: (x: number, y: number) => number,
  worthOf: (line: Line, seen: Point) => number,
  enough: number,
  box?: PixelBox,
): { readonly line: Line; readonly worth: number } | null {
  const { width, height, lab, surface, contrast } = field;
  const inks: Array<{ readonly ink: Ink; readonly pieces: Pieces; readonly seen: Set<number> }> = [];
  let best: { readonly line: Line; readonly worth: number } | null = null;
  for (const place of places) {
    for (const darker of [true, false]) {
      let seed = -1;
      let strongest = 0;
      for (let y = Math.max(0, Math.ceil(place.y)); y < Math.min(height, place.y + place.h); y += 1) {
        for (let x = Math.max(0, Math.ceil(place.x)); x < Math.min(width, place.x + place.w); x += 1) {
          const i = y * width + x;
          const strength = contrast[i]! * near(x, y);
          if (strength <= strongest || (lab[i * 3]! < surface[i * 3]!) !== darker || !mayBeStroke(field, x, y)) continue;
          strongest = strength;
          seed = i;
        }
      }
      if (seed < 0) continue;
      const ink = inkAt(field, seed);
      let known = inks.find((one) => Math.hypot(one.ink[0] - ink[0], one.ink[1] - ink[1], one.ink[2] - ink[2]) < 0.12);
      if (!known) {
        known = { ink, pieces: piecesOf(field, ink, seed, box), seen: new Set() };
        inks.push(known);
      }
      const { pieces, seen } = known;
      const first = pieces.comps.find((c) => c.id === pieces.labels[seed]);
      if (!first || seen.has(first.id)) continue;
      const line = lineThrough(pieces.comps, first, !!box);
      for (const { id } of line.chain) seen.add(id);
      const worth = worthOf(line, { x: seed % width, y: Math.floor(seed / width) });
      if (worth > (best?.worth ?? 0)) best = { line, worth };
      if (worth >= enough) return best;
    }
  }
  return best;
}

/** Finds the line of words at a click: the box around it, turned as the line is. */
export function findTextLineAtPoint(rgba: Uint8Array | Uint8ClampedArray, cropRect: PixelBox, clickDoc: Point): LineFindResult {
  const fine = Math.min(1, Math.sqrt(MAX_SEARCH_PIXELS / (cropRect.w * cropRect.h)));
  let best = NONE;
  let most = 0;
  // From afar as well: near by, the ground cannot be told from the inside of a thick stroke.
  for (const [scale, cell] of [[fine, undefined], [fine * 0.4, 36]] as const) {
    const field = readField(rgba, cropRect, scale, cell);
    if (!field) continue;
    const x = (clickDoc.x - cropRect.x) * field.scaleX;
    const y = (clickDoc.y - cropRect.y) * field.scaleY;
    const third = Math.min(56, Math.max(18, Math.min(field.width, field.height) * 0.12)) * 2 / 3;
    const places = AROUND_CLICK.map(([right, down]) => ({ x: x + (right - 0.5) * third, y: y + (down - 0.5) * third, w: third, h: third }));
    const found = bestLine(field, places, (px, py) => 1 / (1 + Math.hypot(px - x, py - y) * 0.14), (line, seen) => {
      const { minU, maxU, minV, maxV } = reachOf(line);
      const u = x * line.along.x + y * line.along.y;
      const v = y * line.along.x - x * line.along.y;
      const beside = Math.hypot(Math.max(0, minU - u, u - maxU), Math.max(0, minV - v, v - maxV)) / line.letterHeight;
      const far = Math.hypot(seen.x - x, seen.y - y) / third;
      // Any two things stand on one line. More than a few letters prove no more, and grain comes in long rows.
      const level = Math.max(0.1, Math.min(line.level, 8) - 2) * line.level / Math.max(1, line.letters);
      return level / (1 + far * far) * (beside < 0.25 ? 1 : 0.1 / (1 + beside));
    }, CLEARLY_WORDS);
    if (!found || found.worth <= most) continue;
    best = { ...boxAround(field, found.line, cropRect), worth: found.worth };
    most = found.worth;
    if (most >= CLEARLY_WORDS) break;
  }
  return most >= PERHAPS_WORDS ? best : NONE;
}

/** Finds the words in a box drawn by hand. */
export function findTextLineInBox(rgba: Uint8Array | Uint8ClampedArray, cropRect: PixelBox, drawn: Quad4): LineFindResult {
  const bounds = quadBounds(drawn);
  const scale = Math.min(1, BOX_SEARCH_HEIGHT / bounds.h, Math.sqrt(MAX_SEARCH_PIXELS / (cropRect.w * cropRect.h)));
  const field = readField(rgba, cropRect, scale, Math.max(12, Math.min(40, Math.round(bounds.h * scale * 0.4))));
  if (!field) return NONE;
  const { scaleX, scaleY } = field;
  const box: PixelBox = { x: (bounds.x - cropRect.x) * scaleX, y: (bounds.y - cropRect.y) * scaleY, w: bounds.w * scaleX, h: bounds.h * scaleY };
  const zones = Array.from({ length: BOX_SEARCH_ZONES }, (_, n) => ({ ...box, x: box.x + box.w * n / BOX_SEARCH_ZONES, w: box.w / BOX_SEARCH_ZONES }));
  const found = bestLine(field, zones, (_, y) => 1 - Math.abs((y - box.y) / box.h - 0.5), lettering, Infinity, box);
  return found ? boxAround(field, found.line, cropRect) : NONE;
}
