import { colorRegionQuery } from './colorRegionQuery';
import type { ResolvedMatte } from './layerProgramTypes';

// Synthetic scene: a textured light-grey product with panel seams and dark door numbers on a white sweep, saturated
// italic lettering with a soft drop shadow printed across it and past both sides, the class that came back with the
// whole product filled white. No photo is read.
export const W = 400, H = 400;
export const PRODUCT = { x0: 110, y0: 120, x1: 290, y1: 300 };
export type Rgb = readonly [number, number, number];
export const COLOURS: Readonly<Record<string, Rgb>> = { red: [222, 62, 52], blue: [38, 84, 218], green: [36, 168, 64] };

// Arbitrary 5x7 glyph bitmaps (bold, letter-like) cycled across the caption.
const GLYPHS: readonly (readonly number[])[] = [
  [0b01110, 0b10001, 0b10000, 0b10000, 0b10000, 0b10001, 0b01110],
  [0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b01110],
  [0b01111, 0b10000, 0b10000, 0b01110, 0b00001, 0b00001, 0b11110],
  [0b11111, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100],
  [0b01110, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b01110],
  [0b10001, 0b11011, 0b10101, 0b10101, 0b10001, 0b10001, 0b10001],
];
const DIGIT: readonly number[] = [0b00100, 0b01100, 0b00100, 0b00100, 0b00100, 0b00100, 0b01110];

export interface Scene {
  readonly clean: Uint8Array;
  readonly marked: Uint8Array;
  readonly product: Uint8Array;
  readonly ink: Uint8Array;
  readonly numbers: Uint8Array;
  /** Drop-shadow strength 0..1 per pixel. */
  readonly shade: Float32Array;
  /** Matte margin that takes in the shadow (offset plus blur plus one). */
  readonly margin: number;
  readonly extent: { x0: number; y0: number; x1: number; y1: number };
  readonly seed: { x: number; y: number };
}

function noise(x: number, y: number): number {
  const v = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return v - Math.floor(v);
}

/** `surface` sets the product's grey level (212 by default); `seams` draws its panel seams. */
export function makeScene(colour: Rgb, cell: number, surface = 212, seams = true): Scene {
  const clean = new Uint8Array(W * H * 4).fill(255);
  const product = new Uint8Array(W * H);
  const numbers = new Uint8Array(W * H);
  for (let y = PRODUCT.y0; y < PRODUCT.y1; y++) for (let x = PRODUCT.x0; x < PRODUCT.x1; x++) {
    const i = y * W + x;
    product[i] = 255;
    const seam = seams && ((y - PRODUCT.y0) % 45 < 2 || x === 200 || x === 201);
    const v = seam ? surface - 62 : Math.round(surface + 14 * (noise(x, y) - 0.5));
    clean.set([v, v, v + 2, 255], i * 4);
  }
  // Door numbers belong to the product: dark, unsaturated, small.
  for (let d = 0; d < 3; d++) {
    const ox = 130 + d * 60, oy = 140;
    for (let r = 0; r < 7; r++) for (let c = 0; c < 5; c++) if (DIGIT[r]! & (1 << (4 - c))) {
      for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
        const i = (oy + r * 2 + dy) * W + ox + c * 2 + dx;
        numbers[i] = 255;
        clean.set([40, 40, 42, 255], i * 4);
      }
    }
  }
  const marked = clean.slice();
  const ink = new Uint8Array(W * H);
  const shadow = new Float32Array(W * H);
  // A caption of a few lines, centred on the product and wider than it.
  const glyphW = 5 * cell, glyphH = 7 * cell, advance = glyphW + cell, lineStep = glyphH + 2 * cell;
  const perLine = Math.max(1, Math.floor((W - 60) / advance));
  const lines = cell <= 6 ? 4 : 2;
  const left = Math.floor((W - perLine * advance + cell) / 2);
  const top = Math.round((PRODUCT.y0 + PRODUCT.y1 - lines * lineStep + 2 * cell) / 2);
  let x0 = W, y0 = H, x1 = 0, y1 = 0;
  for (let line = 0; line < lines; line++) for (let g = 0; g < perLine; g++) {
    const glyph = GLYPHS[(line * perLine + g) % GLYPHS.length]!;
    for (let r = 0; r < 7; r++) for (let c = 0; c < 5; c++) if (glyph[r]! & (1 << (4 - c))) {
      for (let dy = 0; dy < cell; dy++) for (let dx = 0; dx < cell; dx++) {
        const yy = top + line * lineStep + r * cell + dy;
        const xx = left + g * advance + c * cell + dx + Math.round((glyphH - (r * cell + dy)) * 0.2); // italic shear
        if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
        ink[yy * W + xx] = 255;
        x0 = Math.min(x0, xx); y0 = Math.min(y0, yy); x1 = Math.max(x1, xx + 1); y1 = Math.max(y1, yy + 1);
      }
    }
  }
  // Soft shadow scaled with the type, as captions are set: offset a quarter of a cell, box-blurred, darkening by up to 35%.
  const off = Math.max(1, Math.round(cell / 4)), blur = Math.max(1, Math.round(cell / 6));
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let sum = 0, n = 0;
    for (let dy = -blur; dy <= blur; dy++) for (let dx = -blur; dx <= blur; dx++) {
      const sx = x - off + dx, sy = y - off + dy;
      if (sx >= 0 && sy >= 0 && sx < W && sy < H) { sum += ink[sy * W + sx]! / 255; n++; }
    }
    shadow[y * W + x] = n ? sum / n : 0;
  }
  for (let i = 0; i < W * H; i++) {
    const p = i * 4;
    if (ink[i]) { marked.set([colour[0], colour[1], colour[2], 255], p); continue; }
    const k = 1 - 0.35 * shadow[i]!;
    for (let c = 0; c < 3; c++) marked[p + c] = Math.round(marked[p + c]! * k);
  }
  // The planner's colour-region seed: the first ink pixel whose 3x3 neighbourhood is all ink.
  let seed = { x: 0, y: 0 };
  for (let i = W + 1; i < W * (H - 1); i++) {
    if ([-W - 1, -W, -W + 1, -1, 0, 1, W - 1, W, W + 1].every(d => ink[i + d])) { seed = { x: i % W, y: Math.floor(i / W) }; break; }
  }
  return { clean, marked, product, ink, numbers, shade: shadow, margin: off + blur + 1, extent: { x0, y0, x1, y1 }, seed };
}

export function fullMatte(alpha: Uint8Array): ResolvedMatte {
  return { roi: { x: 0, y: 0, width: W, height: H }, alpha, band: new Uint8Array(W * H), reliable: true };
}

export function boxAlpha(box: { x0: number; y0: number; x1: number; y1: number }, pad = 0): Uint8Array {
  const alpha = new Uint8Array(W * H);
  for (let y = Math.max(0, box.y0 - pad); y < Math.min(H, box.y1 + pad); y++) {
    for (let x = Math.max(0, box.x0 - pad); x < Math.min(W, box.x1 + pad); x++) alpha[y * W + x] = 255;
  }
  return alpha;
}

export function dilate(mask: Uint8Array, radius: number): Uint8Array {
  const out = new Uint8Array(mask.length);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!mask[y * W + x]) continue;
    for (let dy = -radius; dy <= radius; dy++) for (let dx = -radius; dx <= radius; dx++) {
      const yy = y + dy, xx = x + dx;
      if (xx >= 0 && yy >= 0 && xx < W && yy < H) out[yy * W + xx] = 255;
    }
  }
  return out;
}

/** The repair-turn colour-region route: stroke colour sampled on a glyph, limited to the caption, then a shadow margin. */
export function glyphMatte(scene: Scene, margin: number): Uint8Array {
  const within = boxAlpha(scene.extent, 2);
  const result = colorRegionQuery({
    image: { data: scene.marked, width: W, height: H },
    sampleBox: { x: scene.seed.x - 1, y: scene.seed.y - 1, width: 3, height: 3 },
    toleranceDe: 18, within, minThicknessPx: 1,
  });
  return dilate(result.matte, margin);
}

/**
 * Stand-in for a local fill (LaMa, ring fill): harmonic fill from the matte boundary, which takes the surround's tone
 * like the live fill did. It is not LaMa; it shows what a surround-driven fill does with each matte.
 */
export function surroundFill(image: Uint8Array, alpha: Uint8Array): Uint8Array {
  const out = image.slice();
  const idx: number[] = [];
  for (let i = 0; i < alpha.length; i++) if (alpha[i]) idx.push(i);
  for (const i of idx) out.set([128, 128, 128], i * 4);
  for (let iter = 0; iter < 400; iter++) {
    for (const i of idx) {
      const x = i % W, y = (i - x) / W;
      for (let c = 0; c < 3; c++) {
        let s = 0, n = 0;
        if (x > 0) { s += out[(i - 1) * 4 + c]!; n++; }
        if (x < W - 1) { s += out[(i + 1) * 4 + c]!; n++; }
        if (y > 0) { s += out[(i - W) * 4 + c]!; n++; }
        if (y < H - 1) { s += out[(i + W) * 4 + c]!; n++; }
        out[i * 4 + c] = Math.round(s / n);
      }
    }
  }
  return out;
}

/**
 * Share of the product the caption never touched (no ink, no shadow) still within 16 levels of the clean product: the
 * subject area a removal must keep.
 */
export function productRetained(scene: Scene, result: Uint8Array): number {
  let kept = 0, total = 0;
  for (let i = 0; i < W * H; i++) {
    if (!scene.product[i] || scene.ink[i] || scene.shade[i]! > 0.01) continue;
    total++;
    const p = i * 4;
    if (Math.abs(result[p]! - scene.clean[p]!) <= 16 && Math.abs(result[p + 1]! - scene.clean[p + 1]!) <= 16
      && Math.abs(result[p + 2]! - scene.clean[p + 2]!) <= 16) kept++;
  }
  return kept / total;
}

/** Share of overlaid ink pixels whose result is within 24 levels of what the clean photo holds there. */
export function inkRemoved(scene: Scene, result: Uint8Array): number {
  let gone = 0, total = 0;
  for (let i = 0; i < W * H; i++) {
    if (!scene.ink[i]) continue;
    total++;
    const p = i * 4;
    if (Math.max(Math.abs(result[p]! - scene.clean[p]!), Math.abs(result[p + 1]! - scene.clean[p + 1]!),
      Math.abs(result[p + 2]! - scene.clean[p + 2]!)) <= 24) gone++;
  }
  return gone / total;
}

/** Share of overlaid ink pixels that no longer carry colour (the product is neutral grey). */
export function inkColourGone(scene: Scene, result: Uint8Array): number {
  let gone = 0, total = 0;
  for (let i = 0; i < W * H; i++) {
    if (!scene.ink[i]) continue;
    total++;
    const p = i * 4;
    if (Math.max(result[p]!, result[p + 1]!, result[p + 2]!) - Math.min(result[p]!, result[p + 1]!, result[p + 2]!) < 24) gone++;
  }
  return gone / total;
}

/** Door-number pixels the written matte left alone that still match the clean product. */
export function numbersKept(scene: Scene, result: Uint8Array, written: Uint8Array): number {
  let kept = 0, total = 0;
  for (let i = 0; i < W * H; i++) {
    if (!scene.numbers[i] || scene.ink[i] || written[i]) continue;
    total++;
    if (Math.abs(result[i * 4]! - scene.clean[i * 4]!) <= 16) kept++;
  }
  return total ? kept / total : 1;
}
