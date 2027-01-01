import { dilate, erode, labelComponents } from '@/lib/marketplace/morphology';

export interface LogoRaster { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray }

/** How far to each side of a stroke the ground is read, and in which directions. */
export const STROKE_REACH = [4, 7] as const, DIRECTIONS = [[1, 0], [0, 1], [1, 1], [1, -1]] as const;
/** What comes this near the outline is at the product's edge. */
export const AT_OUTLINE = 10;
/** So many letters make a row, this high on the photo as it is read, and no larger than this at the size where their strokes are thin. */
const LETTERS = 4, LETTER_LEAST = 10, LETTER_MOST = 150, LETTER_WIDEST = 70;
/** What stands out this much is read as a stroke, and this much as lettering. */
const LETTER_FAINT = 12, LETTER_INK = 30, SAME_COLOR = 24, GROUND_BY = 60;
/** Lettering with a shadow of its own stands out this much at least, each letter of this same color, with so many letters off the product's body. */
const SHADOWED_INK = 50, SHADOWED_SAME = 10, OFF_THE_BODY = 2;
/** A letter's own soft shadow leaves at least half of the ground's light. */
const DIMMEST = 0.5;
/** Dark strokes on the product are read from this step on. */
const DARK_FAINT = 8;
/** The share of a row that stands on one line, is of one ink where it runs from the ground onto the product, and is evenly apart. */
const ON_ONE_LINE = 0.7, IN_ONE_INK = 0.5, SPACED = 0.8;

export const middle = (values: readonly number[]): number => values.slice().sort((a, b) => a - b)[values.length >> 1]!;
export const largest = (color: readonly number[]): number => Math.max(Math.abs(color[0]!), Math.abs(color[1]!), Math.abs(color[2]!));

interface Letter { readonly at: number[]; x0: number; y0: number; x1: number; y1: number; readonly ink: number[]; readonly color: number[]; readonly size: number; readonly x: number; readonly y: number }

/** Thin pieces of one shade against what is on both sides of them, darker or lighter, whatever lies under them. */
function letterPieces({ width: w, height: h, data }: LogoRaster, least: number): Letter[][] {
  const sides = [new Uint8Array(w * h), new Uint8Array(w * h)] as const, over = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    let best = 0, lighter = 0, one = 0, other = 0;
    for (const reach of STROKE_REACH) for (const [dx, dy] of DIRECTIONS) {
      const sx = dx * reach, sy = dy * reach;
      if (x < sx || x + sx >= w || y < Math.abs(sy) || y + Math.abs(sy) >= h) continue;
      const a = i + sy * w + sx, b = i - sy * w - sx;
      for (let c = 0; c < 3; c++) {
        const v = data[i * 4 + c]!, p = v - data[a * 4 + c]!, q = v - data[b * 4 + c]!, height = p * q > 0 ? Math.min(Math.abs(p), Math.abs(q)) : 0;
        if (height > best) { best = height; lighter = p > 0 ? 1 : 0; one = a; other = b; }
      }
    }
    if (best <= least) continue;
    sides[lighter as 0 | 1][i] = 1;
    for (let c = 0; c < 3; c++) over[i * 3 + c] = data[i * 4 + c]! - (data[one * 4 + c]! + data[other * 4 + c]!) / 2;
  }
  return sides.map(side => {
    const { labels } = labelComponents(side, w, h, 8), pieces = new Map<number, number[]>();
    for (let i = 0; i < side.length; i++) if (side[i]) { const piece = pieces.get(labels[i]!); if (piece) piece.push(i); else pieces.set(labels[i]!, [i]); }
    const found: Letter[] = [];
    for (const at of pieces.values()) {
      let x0 = w, y0 = h, x1 = 0, y1 = 0;
      for (const i of at) { const x = i % w, y = (i - x) / w; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
      const size = Math.max(x1 - x0, y1 - y0) + 1, narrow = Math.min(x1 - x0, y1 - y0) + 1;
      if (at.length < 8 || size < 6 || size > LETTER_WIDEST || size >= 9 * narrow) continue;
      found.push({ at, x0, y0, x1, y1, ink: [0, 1, 2].map(c => middle(at.map(i => over[i * 3 + c]!))), color: [0, 1, 2].map(c => middle(at.map(i => data[i * 4 + c]!))), size, x: (x0 + x1) / 2, y: (y0 + y1) / 2 });
    }
    return found;
  });
}

/** One ink: the same step from what lies beside it, or, where that changes from the ground to the product, the same color. */
const sameInk = (p: Pick<Letter, 'ink' | 'color'>, q: Pick<Letter, 'ink' | 'color'>, part: number): boolean => {
  const strong = Math.max(largest(p.ink), largest(q.ink));
  return p.ink.every((v, c) => Math.abs(v - q.ink[c]!) <= Math.max(6, strong * part)) || p.color.every((v, c) => Math.abs(v - q.color[c]!) <= SAME_COLOR);
};

/** Letters standing side by side, each no further from the next than letters are, and of like size and ink. */
function letterRows(pieces: readonly Letter[]): Letter[][] {
  const sorted = pieces.slice().sort((a, b) => a.x - b.x), leads = sorted.map((_, k) => k);
  const lead = (k: number): number => { while (leads[k] !== k) { leads[k] = leads[leads[k]!]!; k = leads[k]!; } return k; };
  for (let a = 0; a < sorted.length; a++) for (let b = a + 1; b < sorted.length && sorted[b]!.x - sorted[a]!.x <= 1.7 * LETTER_WIDEST; b++) {
    const p = sorted[a]!, q = sorted[b]!, big = Math.max(p.size, q.size);
    if (Math.hypot(p.x - q.x, p.y - q.y) <= 1.7 * big && Math.min(p.size, q.size) >= big * 0.4
      && sameInk(p, q, 0.4)) leads[lead(a)] = lead(b);
  }
  const rows = new Map<number, Letter[]>();
  sorted.forEach((p, k) => { const row = rows.get(lead(k)); if (row) row.push(p); else rows.set(lead(k), [p]); });
  return [...rows.values()].filter(row => row.length >= LETTERS);
}

/** Letters stand on one line, or hang from one, evenly apart, in one ink. Folds, seams, laces, fur and specks do some of it, never all. */
function isLettering(row: readonly Letter[], w: number): boolean {
  const lead = { ink: [0, 1, 2].map(c => middle(row.map(p => p.ink[c]!))), color: [0, 1, 2].map(c => middle(row.map(p => p.color[c]!))) };
  if (largest(lead.ink) < LETTER_INK || row.filter(p => sameInk(p, lead, 0.25)).length < row.length * IN_ONE_INK) return false;
  const mx = row.reduce((sum, p) => sum + p.x, 0) / row.length, my = row.reduce((sum, p) => sum + p.y, 0) / row.length;
  let xx = 0, yy = 0, xy = 0;
  for (const p of row) { xx += (p.x - mx) ** 2; yy += (p.y - my) ** 2; xy += (p.x - mx) * (p.y - my); }
  const turn = Math.atan2(2 * xy, xx - yy) / 2, cos = Math.cos(turn), sin = Math.sin(turn);
  const size = middle(row.map(p => p.size)), along = row.map(p => (p.x - mx) * cos + (p.y - my) * sin).sort((a, b) => a - b);
  if (along.at(-1)! - along[0]! < size * 2.5 || Math.sqrt(row.reduce((sum, p) => sum + ((p.y - my) * cos - (p.x - mx) * sin) ** 2, 0) / row.length) > size * 0.25) return false;
  const ends = row.map(p => {
    let low = Infinity, high = -Infinity;
    for (const i of p.at) { const x = i % w, across = ((i - x) / w - my) * cos - (x - mx) * sin; low = Math.min(low, across); high = Math.max(high, across); }
    return [low, high] as const;
  });
  const low = middle(ends.map(e => e[0])), high = middle(ends.map(e => e[1])), room = Math.max(1.5, (high - low) * 0.14);
  const lined = ends.filter(e => (Math.abs(e[0] - low) <= room || Math.abs(e[1] - high) <= room) && e[1] - e[0] >= (high - low) * 0.55 && e[1] - e[0] <= (high - low) * 1.9).length;
  const tall = middle(row.map(p => (p.x1 - p.x0 + 1) * Math.abs(sin) + (p.y1 - p.y0 + 1) * Math.abs(cos)));
  const spaced = along.slice(1).filter((v, k) => v - along[k]! >= tall * 0.15 && v - along[k]! <= tall * 2).length;
  // Beads, studs and teeth are all alike. Letters are not.
  const mean = row.reduce((sum, p) => sum + p.at.length, 0) / row.length, varied = Math.sqrt(row.reduce((sum, p) => sum + (p.at.length - mean) ** 2, 0) / row.length) >= mean * 0.05;
  return lined >= row.length * ON_ONE_LINE && spaced >= (row.length - 1) * SPACED && varied;
}

/** Each row, without the pieces that are not of its color. */
const ofOneColor = (rows: readonly Letter[][]): Letter[][] => rows.map(row => {
  const color = [0, 1, 2].map(c => middle(row.map(p => p.color[c]!)));
  return row.filter(p => p.color.every((v, c) => Math.abs(v - color[c]!) <= SHADOWED_SAME));
}).filter(row => row.length >= LETTERS);

/** Rows of strong letters in one color, without the scraps of shadow and product that lie between them. Under such a name is its shadow, not the ground. */
const shadowedRows = (pieces: readonly Letter[]): Letter[][] => ofOneColor(letterRows(pieces.filter(p => largest(p.ink) >= SHADOWED_INK)));

/** Half as wide and high, so that a large letter has thin strokes too. */
function halved({ width: w, height: h, data }: LogoRaster): LogoRaster {
  const width = w >> 1, height = h >> 1, out = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) for (let c = 0; c < 4; c++) {
    const p = (y * w + x) * 8 + c;
    out[(y * width + x) * 4 + c] = (data[p]! + data[p + 4]! + data[p + w * 4]! + data[p + w * 4 + 4]!) / 4;
  }
  return { width, height, data: out };
}

/** The mean color of the ground around a letter, or null where none is near. */
function groundBy({ width: w, height: h, data }: LogoRaster, inside: Uint8Array, p: Letter, scale: number): number[] | null {
  const sum = [0, 0, 0];
  let n = 0;
  for (let y = Math.max(0, p.y0 * scale - GROUND_BY); y <= Math.min(h - 1, p.y1 * scale + GROUND_BY); y += 2) for (let x = Math.max(0, p.x0 * scale - GROUND_BY); x <= Math.min(w - 1, p.x1 * scale + GROUND_BY); x += 2) {
    const i = y * w + x;
    if (inside[i]) continue;
    n++;
    for (let c = 0; c < 3; c++) sum[c]! += data[i * 4 + c]!;
  }
  return n < 50 ? null : sum.map(v => v / n);
}

/** Whether the ground lies under a letter, bare or in the letter's own shadow, which dims all its colors alike. Under the dots of a pierced seat or a dial lies the product. */
const isOnDimmedGround = (p: Letter, ground: readonly number[] | null): boolean => {
  if (!ground) return false;
  const under = p.color.map((v, c) => v - p.ink[c]!), dim = Math.min(1, Math.max(DIMMEST, under.reduce((sum, v, c) => sum + v * ground[c]!, 0) / ground.reduce((sum, v) => sum + v * v, 1)));
  return under.every((v, c) => Math.abs(v - ground[c]! * dim) <= SAME_COLOR);
};

/**
 * Lettering that comes to the product and stands on the ground with at least one letter, also where the outline took that ground
 * in: a part of it hardly wider than the writing, of the color of the ground beside it. A name printed on the product has the product under it.
 * A name on its own shadow is looked for too, by two letters with the ground under that shadow. Where another shadow was let go, its ground is not asked.
 */
export function hasLetteringOverEdge(raster: LogoRaster, inside: Uint8Array, shadeLetGo: boolean): boolean {
  const { width: w, height: h } = raster, touched = dilate(inside, w, h, AT_OUTLINE);
  let read = raster;
  for (const scale of [1, 2, 4]) {
    if (scale > 1) read = halved(read);
    for (const pieces of letterPieces(read, LETTER_FAINT)) for (const [row, shadowed] of [...letterRows(pieces).map(row => [row, false] as const), ...shadowedRows(pieces).map(row => [row, true] as const)]) {
      const size = middle(row.map(p => p.size));
      if (size < LETTER_LEAST || size * scale > LETTER_MOST || !isLettering(row, read.width)) continue;
      const onPhoto = (i: number) => { const x = i % read.width; return (i - x) / read.width * scale * w + x * scale; };
      if (!row.some(p => p.at.some(i => touched[onPhoto(i)]))) continue;
      const wide = Math.max(AT_OUTLINE, 2 * size * scale), body = dilate(erode(inside, w, h, wide), w, h, wide);
      const off = row.filter(p => p.at.filter(i => { const at = onPhoto(i); return !inside[at] || !body[at]; }).length * 2 >= p.at.length);
      if (shadowed && off.length >= OFF_THE_BODY && (shadeLetGo || off.filter(p => isOnDimmedGround(p, groundBy(raster, inside, p, scale))).length >= OFF_THE_BODY)) return true;
      if (!shadowed && off.some(p => {
        const ground = groundBy(raster, inside, p, scale);
        return ground !== null && p.color.every((v, c) => Math.abs(v - p.ink[c]! - ground[c]!) <= SAME_COLOR);
      })) return true;
    }
  }
  return false;
}

/** A row of letters anywhere, also on the product. Gloss makes light specks in a row, so light ones must read as lettering. Dark ones need not. */
export function hasRowOfLetters(raster: LogoRaster): boolean {
  let read = raster;
  for (const scale of [1, 2, 4]) {
    if (scale > 1) read = halved(read);
    const fits = (row: readonly Letter[], least: number) => { const size = middle(row.map(p => p.size)); return size >= least && size * scale <= LETTER_MOST; };
    const light = letterPieces(read, LETTER_FAINT)[1]!, dark = letterPieces(read, DARK_FAINT)[0]!;
    if ([12, 20, 30, 50].some(least => ofOneColor(letterRows(light.filter(p => largest(p.ink) >= least))).some(row => fits(row, LETTER_LEAST) && isLettering(row, read.width)))) return true;
    if (ofOneColor(letterRows(dark.filter(p => largest(p.ink) >= SHADOWED_INK))).some(row => fits(row, LETTER_LEAST))) return true;
  }
  return false;
}
