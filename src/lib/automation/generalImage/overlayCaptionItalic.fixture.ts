/**
 * A synthetic product with a caption printed over it the way shop photos carry one: italic, translucent lettering
 * with a light outline and a soft drop shadow, crossing a light panel with seams, a dark open recess and door numbers.
 * Every layer is drawn from its own coverage, so a test can measure what a matte covers and what a fill leaves.
 */

export const IW = 480;
export const IH = 400;

export type ItalicScene = Readonly<{
  /** The photo as delivered (RGBA). */
  marked: Uint8Array;
  /** The same photo without the caption (RGBA): the truth a removal should reach. */
  clean: Uint8Array;
  /** Per-pixel coverage, 0..255, of the lettering's colour body, its light outline and its drop shadow. */
  body: Uint8Array;
  outline: Uint8Array;
  shadow: Uint8Array;
  /** 1 where the product shows its dark recess, 1 on the product, 1 on the printed door numbers. */
  recess: Uint8Array;
  product: Uint8Array;
  numbers: Uint8Array;
  /** The caption's extent (the box a planner would draw). */
  extent: Readonly<{ x: number; y: number; width: number; height: number }>;
}>;

export type ItalicOptions = Readonly<{
  ink?: readonly [number, number, number];
  /** Ink opacity over the surface; below 1 the surface shows through. */
  opacity?: number;
  /** Bitmap cell size in pixels (stroke width). */
  cell?: number;
  outline?: boolean;
  shadow?: boolean;
}>;

/** 5x7 bitmaps; italic comes from shearing them when drawn. */
const GLYPHS: Readonly<Record<string, readonly string[]>> = {
  C: ['.###.', '#...#', '#....', '#....', '#....', '#...#', '.###.'],
  U: ['#...#', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  S: ['.####', '#....', '#....', '.###.', '....#', '....#', '####.'],
  T: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..'],
  O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  M: ['#...#', '##.##', '#.#.#', '#.#.#', '#...#', '#...#', '#...#'],
  W: ['#...#', '#...#', '#...#', '#.#.#', '#.#.#', '##.##', '#...#'],
  I: ['.###.', '..#..', '..#..', '..#..', '..#..', '..#..', '.###.'],
  H: ['#...#', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
};
const LINES = ['CUSTOM', 'WITH'];
const SHEAR = 0.25;
const PRODUCT = { x0: 40, y0: 70, x1: 440, y1: 350 };
const RECESS = { x0: 250, x1: 300, y0: 110, y1: 330 };
const SAMPLES = 4;

function hash(x: number, y: number): number {
  let h = (x * 374761393 + y * 668265263) | 0;
  h = (h ^ (h >>> 13)) * 1274126177;
  return ((h ^ (h >>> 16)) >>> 0) / 0xffffffff;
}

/** Whether a sub-pixel point lies inside the sheared caption. */
function inCaption(px: number, py: number, cell: number, originX: number, originY: number): boolean {
  const lineHeight = 9 * cell;
  for (let line = 0; line < LINES.length; line++) {
    const top = originY + line * lineHeight;
    const local = py - top;
    if (local < 0 || local >= 7 * cell) continue;
    // Italic: rows higher up are pushed right.
    const sx = px - SHEAR * (7 * cell - local);
    const text = LINES[line]!;
    const left = originX + line * cell;
    const index = Math.floor((sx - left) / (6 * cell));
    if (index < 0 || index >= text.length) continue;
    const col = Math.floor((sx - left - index * 6 * cell) / cell);
    const row = Math.floor(local / cell);
    if (col < 0 || col > 4) continue;
    if (GLYPHS[text[index]!]![row]![col] === '#') return true;
  }
  return false;
}

function coverage(cell: number, originX: number, originY: number, dx = 0, dy = 0): Uint8Array {
  const out = new Uint8Array(IW * IH);
  for (let y = 0; y < IH; y++) for (let x = 0; x < IW; x++) {
    let hits = 0;
    for (let sy = 0; sy < SAMPLES; sy++) for (let sx = 0; sx < SAMPLES; sx++) {
      if (inCaption(x - dx + (sx + 0.5) / SAMPLES, y - dy + (sy + 0.5) / SAMPLES, cell, originX, originY)) hits++;
    }
    out[y * IW + x] = Math.round(hits * 255 / (SAMPLES * SAMPLES));
  }
  return out;
}

function blurDilate(alpha: Uint8Array, radius: number, blur: number): Uint8Array {
  const grown = new Float32Array(IW * IH);
  for (let y = 0; y < IH; y++) for (let x = 0; x < IW; x++) {
    let best = 0;
    for (let dy = -radius; dy <= radius; dy++) for (let dx = -radius; dx <= radius; dx++) {
      const yy = y + dy, xx = x + dx;
      if (yy >= 0 && xx >= 0 && yy < IH && xx < IW && dx * dx + dy * dy <= radius * radius) best = Math.max(best, alpha[yy * IW + xx]!);
    }
    grown[y * IW + x] = best;
  }
  if (!blur) return Uint8Array.from(grown, value => Math.round(value));
  const out = new Uint8Array(IW * IH);
  for (let y = 0; y < IH; y++) for (let x = 0; x < IW; x++) {
    let sum = 0, n = 0;
    for (let dy = -blur; dy <= blur; dy++) for (let dx = -blur; dx <= blur; dx++) {
      const yy = y + dy, xx = x + dx;
      if (yy >= 0 && xx >= 0 && yy < IH && xx < IW) { sum += grown[yy * IW + xx]!; n++; }
    }
    out[y * IW + x] = Math.round(sum / n);
  }
  return out;
}

/** The product's own pixels: light panel with grain, horizontal seams, a dark recess with a shelf, two door numbers. */
function cleanPhoto(): Pick<ItalicScene, 'clean' | 'recess' | 'product' | 'numbers'> {
  const clean = new Uint8Array(IW * IH * 4);
  const recess = new Uint8Array(IW * IH), product = new Uint8Array(IW * IH), numbers = new Uint8Array(IW * IH);
  for (let y = 0; y < IH; y++) for (let x = 0; x < IW; x++) {
    const i = y * IW + x;
    let v = 248;
    const onProduct = x >= PRODUCT.x0 && x < PRODUCT.x1 && y >= PRODUCT.y0 && y < PRODUCT.y1;
    if (onProduct) {
      product[i] = 1;
      v = 214 + Math.round((hash(x, y) - 0.5) * 8);
      if ((y - PRODUCT.y0) % 70 < 2 || x === RECESS.x0 - 2 || x === RECESS.x1 + 1) v = 150;
      if (x >= RECESS.x0 && x < RECESS.x1 && y >= RECESS.y0 && y < RECESS.y1) {
        recess[i] = 1;
        v = 42 + Math.round((hash(x, y) - 0.5) * 8) + ((y - RECESS.y0) % 55 < 3 ? 60 : 0);
      }
      // Door numbers: a dark block digit per door, never part of the caption.
      for (const [nx, ny] of [[120, 300], [370, 300]] as const) {
        if (x >= nx && x < nx + 10 && y >= ny && y < ny + 16 && !(x >= nx + 3 && x < nx + 7 && y >= ny + 3 && y < ny + 13)) {
          numbers[i] = 1;
          v = 30;
        }
      }
    }
    clean.set([v, v + 1, v + 3, 255], i * 4);
  }
  return { clean, recess, product, numbers };
}

export function makeItalicScene(options: ItalicOptions = {}): ItalicScene {
  const ink = options.ink ?? [226, 112, 98];
  const opacity = options.opacity ?? 0.8;
  const cell = options.cell ?? 7;
  const originX = 70, originY = 120;
  const { clean, recess, product, numbers } = cleanPhoto();
  const body = coverage(cell, originX, originY);
  const outline = options.outline === false ? new Uint8Array(IW * IH)
    : Uint8Array.from(blurDilate(body, 2, 0), (value, i) => Math.max(0, value - body[i]!));
  const shadow = options.shadow === false ? new Uint8Array(IW * IH)
    : Uint8Array.from(blurDilate(coverage(cell, originX, originY, 4, 4), 1, 3), (value, i) => Math.max(0, value - Math.max(body[i]!, outline[i]!)));
  const marked = clean.slice();
  for (let i = 0; i < IW * IH; i++) {
    const p = i * 4;
    for (let c = 0; c < 3; c++) {
      let v = clean[p + c]!;
      v *= 1 - 0.45 * shadow[i]! / 255;
      v += (255 - v) * 0.7 * outline[i]! / 255;
      v += (ink[c]! - v) * opacity * body[i]! / 255;
      marked[p + c] = Math.max(0, Math.min(255, Math.round(v)));
    }
  }
  let x0 = IW, y0 = IH, x1 = 0, y1 = 0;
  for (let i = 0; i < IW * IH; i++) {
    if (!body[i] && !outline[i] && !shadow[i]) continue;
    const x = i % IW, y = (i - x) / IW;
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  return { marked, clean, body, outline, shadow, recess, product, numbers,
    extent: { x: x0 - 6, y: y0 - 6, width: x1 - x0 + 13, height: y1 - y0 + 13 } };
}

/** The caption's visible footprint: any pixel the body, outline or shadow changed by more than `minDelta`. */
export function visibleFootprint(scene: ItalicScene, minDelta = 6): Uint8Array {
  const out = new Uint8Array(IW * IH);
  for (let i = 0; i < IW * IH; i++) {
    const p = i * 4;
    const delta = Math.max(Math.abs(scene.marked[p]! - scene.clean[p]!), Math.abs(scene.marked[p + 1]! - scene.clean[p + 1]!),
      Math.abs(scene.marked[p + 2]! - scene.clean[p + 2]!));
    if (delta > minDelta) out[i] = 1;
  }
  return out;
}

/** Share of `region` pixels where `result` is within `tolerance` (max channel) of the clean photo. */
export function restoredShare(scene: ItalicScene, result: Uint8Array, region: Uint8Array, tolerance = 14): number {
  let n = 0, ok = 0;
  for (let i = 0; i < IW * IH; i++) {
    if (!region[i]) continue;
    n++;
    const p = i * 4;
    if (Math.abs(result[p]! - scene.clean[p]!) <= tolerance && Math.abs(result[p + 1]! - scene.clean[p + 1]!) <= tolerance
      && Math.abs(result[p + 2]! - scene.clean[p + 2]!) <= tolerance) ok++;
  }
  return n ? ok / n : 1;
}
