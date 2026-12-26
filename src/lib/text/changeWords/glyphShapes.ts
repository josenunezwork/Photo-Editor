/**
 * Letters as shapes. The old letters and a font's letters are brought to the same small grid, so the nearest font is the
 * one whose alphabet explains the old letters best, and the same fit says how large they are and where they stand.
 */
const GRID = 20;
const CELLS = GRID * GRID;
/** From this share of ink on a pixel belongs to a letter: low enough that a hairline still holds one together. */
export const INK_EDGE = 0.35;
/** A letter no shape explains (two that touch, a stain) counts this much and no more. */
const LOST = 0.4;
/** What the strongest tenth of a letter measures in `ink`, with room above for noise. */
const FULL = 200;
/** Less ink than this is noise. */
const FAINT = 0.08;
const MAX_LETTERS = 40;
/** How tall a capital stands in most fonts, in parts of the font size. */
export const CAPITAL = 0.71;

export interface GlyphShape {
  /** The ink's box against the baseline, y down: pixels for a letter in the photo, parts of the font size for one in a font. */
  readonly left: number;
  readonly width: number;
  readonly height: number;
  readonly bottom: number;
  /** How much ink lies in each cell of the box: `FULL` where the letter shows the most of it, however pale that is. */
  readonly ink: Uint8Array;
  /** The share of ink that `FULL` stands for: thin soft strokes are paler than their ink even in the middle. */
  readonly cover: number;
}

/** Ink of the photo in one piece. Letters that touch are one piece too: `parts` are what it falls into where the ink is stronger. */
export interface InkShape extends GlyphShape {
  readonly parts: readonly InkShape[];
}

export interface FontLetter extends GlyphShape {
  readonly char: string;
  readonly advance: number;
}

export interface FaceFit {
  /** How much stronger the ink is than the middle of the old strokes shows it. */
  readonly strength: number;
  /** 0 when every old letter is a letter of this font. */
  readonly miss: number;
  /** The share of the old ink that this font has a letter for. */
  readonly known: number;
  readonly sizePx: number;
  /** How far below the measured baseline the letters stand. */
  readonly baselineShiftPx: number;
  /** Space added between the old letters, in parts of the font size. */
  readonly tracking: number;
  /** How much the letters still climb or fall along the measured line, in radians. */
  readonly tiltRad: number;
  readonly allCaps: boolean;
}

const steps = new Uint32Array(256);
/** How much ink the strongest tenth of a letter's pixels shows, 0 to 1. */
function strongestInk(at: (x: number, y: number) => number, x0: number, y0: number, x1: number, y1: number): number {
  steps.fill(0);
  for (let y = y0; y <= y1; y += 1) {
    for (let x = x0; x <= x1; x += 1) steps[Math.min(255, Math.max(0, Math.floor(at(x, y) * FULL)))]! += 1;
  }
  const tenth = (x1 - x0 + 1) * (y1 - y0 + 1) / 10;
  let left = tenth;
  let sum = 0;
  for (let step = 255; left > 0; step -= 1) {
    const taken = Math.min(left, steps[step]!);
    sum += taken * (step + 0.5);
    left -= taken;
  }
  return sum / (tenth * FULL);
}

/**
 * Where a stroke begins. A soft edge spreads its ink without losing any, so all of it from the foot of the edge to the
 * middle of the stroke is counted. `most` is the most ink, 0 to 1, in one column or row; `from` belongs to the letter.
 */
function strokeStart(most: (at: number) => number, from: number): number {
  let at = from;
  let here = most(at);
  let ink = here;
  for (let foot = at - 1, last = here, next = most(foot); next < last && next > FAINT; next = most(foot)) {
    ink += next;
    last = next;
    foot -= 1;
  }
  while (here < 0.97) {
    const next = most(at + 1);
    // The middle of a hairline: half of this pixel lies on the near side.
    if (next <= here) return at + 0.5 - (ink - here / 2);
    at += 1;
    here = next;
    ink += here;
  }
  return at + 1 - ink;
}

/**
 * Measures the letter whose pixels reach from x0, y0 to x1, y1 in a map of ink, to parts of a pixel: small letters are only
 * a dozen pixels tall. 1 is full ink; noise may go a little above. `at` answers 0 outside the map and for ink of a neighbor.
 * The box comes back in the map's pixels. A pale letter measures as large as a strong one of the same shape.
 */
export function measureGlyph(
  at: (x: number, y: number) => number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): GlyphShape {
  const cover = strongestInk(at, x0, y0, x1, y1);
  const column = (x: number) => { let most = 0; for (let y = y0; y <= y1; y += 1) most = Math.max(most, at(x, y)); return Math.min(1, most / cover); };
  const row = (y: number) => { let most = 0; for (let x = x0; x <= x1; x += 1) most = Math.max(most, at(x, y)); return Math.min(1, most / cover); };
  const left = strokeStart(column, x0);
  const right = -strokeStart((x) => column(-1 - x), -1 - x1);
  const top = strokeStart(row, y0);
  const bottom = -strokeStart((y) => row(-1 - y), -1 - y1);

  const sums = new Float32Array(CELLS);
  const wide = GRID / (right - left);
  const tall = GRID / (bottom - top);
  for (let y = Math.floor(top); y < bottom; y += 1) {
    const from = Math.max(0, (y - top) * tall);
    const to = Math.min(GRID, (y + 1 - top) * tall);
    for (let x = Math.floor(left); x < right; x += 1) {
      const ink = at(x, y);
      if (ink === 0) continue;
      const start = Math.max(0, (x - left) * wide);
      const end = Math.min(GRID, (x + 1 - left) * wide);
      for (let r = Math.floor(from); r < to; r += 1) {
        const share = ink * (Math.min(to, r + 1) - Math.max(from, r));
        for (let c = Math.floor(start); c < end; c += 1) {
          sums[r * GRID + c]! += share * (Math.min(end, c + 1) - Math.max(start, c));
        }
      }
    }
  }
  return { left, width: right - left, height: bottom - top, bottom, cover, ink: Uint8Array.from(sums, (sum) => Math.min(255, sum * FULL / cover)) };
}

/** How unlike each old letter and each letter of the font are, whatever their size. */
function shapeMisses(old: readonly GlyphShape[], letters: readonly FontLetter[]): Float32Array {
  const misses = new Float32Array(old.length * letters.length).fill(LOST);
  for (let g = 0; g < old.length; g += 1) {
    const glyph = old[g]!;
    for (let l = 0; l < letters.length; l += 1) {
      const letter = letters[l]!;
      if (Math.abs(glyph.width / glyph.height - letter.width / letter.height) > LOST) continue;
      let sum = 0;
      for (let cell = 0; cell < CELLS; cell += 1) sum += Math.abs(glyph.ink[cell]! - letter.ink[cell]!);
      misses[g * letters.length + l] = sum / (FULL * CELLS);
    }
  }
  return misses;
}

function middle(values: number[]): number {
  values.sort((a, b) => a - b);
  return values[values.length >> 1] ?? 0;
}

/** Sets the old letters in one font: the size and baseline at which its letters explain them best. */
export function fitFace(shapes: readonly InkShape[], letters: readonly FontLetter[]): FaceFit | null {
  // Every piece of ink, whole and taken apart; `inside` lists the places of a piece's parts, which come after it.
  const pieces: InkShape[] = [];
  const inside: number[][] = [];
  const add = (shape: InkShape): number => {
    const place = pieces.push(shape) - 1;
    inside.push([]);
    inside[place] = shape.parts.map(add);
    return place;
  };
  const line = [...shapes].sort((a, b) => a.left - b.left).slice(0, MAX_LETTERS).map(add);
  if (line.length === 0 || letters.length === 0) return null;
  const weights = pieces.map((piece) => piece.width * piece.height);
  const weigh = (places: readonly number[]) => places.reduce((sum, place) => sum + weights[place]!, 0);
  const tallest = Math.max(...line.map((place) => pieces[place]!.height));
  const misses = shapeMisses(pieces, letters);

  const read = (size: number, shift: number) => {
    const least = new Float32Array(pieces.length).fill(LOST);
    const picks = pieces.map((piece, p) => {
      let pick: FontLetter | null = null;
      for (let l = 0; l < letters.length; l += 1) {
        const letter = letters[l]!;
        const shape = misses[p * letters.length + l]!;
        if (shape >= least[p]!) continue;
        const miss = shape + (Math.abs(piece.width - size * letter.width) + Math.abs(piece.height - size * letter.height)
          + Math.abs(piece.bottom - shift - size * letter.bottom)) / tallest;
        if (miss < least[p]!) { least[p] = miss; pick = letter; }
      }
      return pick;
    });
    // Letters that touch are read one by one where that explains them better.
    const apart = new Uint8Array(pieces.length);
    const missOf = (places: readonly number[]) => places.reduce((sum, place) => sum + least[place]! * weights[place]!, 0) / weigh(places);
    for (let p = pieces.length - 1; p >= 0; p -= 1) {
      if (inside[p]!.length === 0) continue;
      const miss = missOf(inside[p]!);
      if (miss < least[p]!) { least[p] = miss; apart[p] = 1; }
    }
    return { miss: missOf(line), size, shift, picks, apart };
  };

  // Every large piece that looks like a letter, taken for each of those it looks most like, proposes a size and a baseline.
  let best = read(tallest / CAPITAL, 0);
  const proposals = pieces.flatMap((piece, p) => {
    const nearest = Array.from(letters, (_, l) => l)
      .sort((a, b) => misses[p * letters.length + a]! - misses[p * letters.length + b]!).slice(0, 3);
    return [{ piece, nearest, say: weights[p]! * (LOST - misses[p * letters.length + nearest[0]!]!) }];
  }).filter(({ say }) => say > 0).sort((a, b) => b.say - a.say).slice(0, 10);
  for (const { piece, nearest } of proposals) {
    for (const l of nearest) {
      const size = piece.height / letters[l]!.height;
      const next = read(size, piece.bottom - size * letters[l]!.bottom);
      if (next.miss < best.miss) best = next;
    }
  }
  /** The old letters one by one, as the best reading takes them. */
  const settle = () => {
    const taken: { readonly glyph: InkShape; readonly letter: FontLetter | null; readonly weight: number }[] = [];
    const take = (place: number): void => {
      if (best.apart[place]) inside[place]!.forEach(take);
      else taken.push({ glyph: pieces[place]!, letter: best.picks[place]!, weight: weights[place]! });
    };
    line.forEach(take);
    return taken.sort((a, b) => a.glyph.left - b.glyph.left);
  };
  const pairs = settle().flatMap(({ glyph, letter }) => (letter ? [{ glyph, letter }] : []));
  if (pairs.length > 0) {
    const size = middle(pairs.map(({ glyph, letter }) => glyph.height / letter.height));
    const next = read(size, middle(pairs.map(({ glyph, letter }) => glyph.bottom - size * letter.bottom)));
    if (next.miss < best.miss) best = next;
  }

  const { miss, size, shift } = best;
  const old = settle();
  const gaps: number[] = [];
  const slopes: number[] = [];
  const cased: string[] = [];
  let strength = 0;
  let known = 0;
  let total = 0;
  old.forEach(({ glyph, letter, weight }, at) => {
    total += weight;
    if (!letter) return;
    known += weight;
    strength += glyph.cover / letter.cover * weight;
    if (letter.char.toLowerCase() !== letter.char.toUpperCase()) cased.push(letter.char);
    const before = old[at - 1];
    if (before?.letter) gaps.push((glyph.left - before.glyph.left) / size - (before.letter.advance - before.letter.left + letter.left));
    for (const other of old.slice(0, at)) {
      const along = glyph.left - other.glyph.left;
      if (other.letter && along > tallest) slopes.push((glyph.bottom - other.glyph.bottom - size * (letter.bottom - other.letter.bottom)) / along);
    }
  });
  return {
    miss,
    known: known / total,
    strength: known > 0 ? strength / known : 1,
    sizePx: size,
    baselineShiftPx: shift,
    tracking: gaps.length >= 2 ? middle(gaps) : 0,
    tiltRad: slopes.length >= 3 ? Math.atan(middle(slopes)) : 0,
    allCaps: cased.length >= 2 && cased.every((char) => char === char.toUpperCase()),
  };
}
