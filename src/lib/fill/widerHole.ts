/**
 * A hole made wider by what a careless mark left out of the thing in it: a handle, the edge of a sole, its shadow. All
 * of that is told in cells of some pixels each. The hole gets a smooth outline from them, and what is added to it is filled
 * at full strength, whatever the soft edge of the selection.
 */
import { holesOf } from './contentAwareFill';
import type { HoleView } from './holeView';
import { shadowBeside } from './shadowBeside';
import { FILL_HOLE, FILL_KNOWN, type TextureFillImage } from './textureFill';

/** The hole's longer side in cells, for its shadow. A smaller mark than that many pixels is none that a shadow is told of. */
const CELLS = 64, LEAST_LONG = 40;
/** The shadow is told from so much around the hole, in shares of its length. */
const AROUND = 0.8;
/** A mark that fills so much of its own box is a rectangle, and meant as it is. */
const RECTANGLE = 0.97;
/** The hole's own cells within so many of what is added hang together with it. */
const JOINED = 2;

type Size = Pick<TextureFillImage, 'width' | 'height'>;

export const isRectangle = (state: Uint8Array, width: number): boolean => {
  const box = holesOf(state, null, width).get(0);
  return !!box && box.pixels >= RECTANGLE * (box.x1 - box.x0) * (box.y1 - box.y0);
};

/** `cells` with those beside them that show any of the hole: else a thin line of the photo stays between the two. */
function joined({ width, height }: Size, state: Uint8Array, view: HoleView, cells: Uint8Array, across: number): Uint8Array {
  const down = cells.length / across, out = cells.slice(), third = [1 / 6, 1 / 2, 5 / 6];
  const at = (i: number, start: number, length: number, n: number, most: number): number => Math.min(most - 1, Math.max(0, Math.floor(start + (i * length) / n)));
  const showsHole = (i: number, j: number): boolean => third.some((v) => third.some((u) => state[at(j + v, view.y, view.h, down, height) * width + at(i + u, view.x, view.w, across, width)] === FILL_HOLE));
  for (let q = 0; q < cells.length; q += 1) if (cells[q]) {
    const i = q % across, j = Math.floor(q / across);
    for (let v = Math.max(0, j - JOINED); v <= Math.min(down - 1, j + JOINED); v += 1) for (let u = Math.max(0, i - JOINED); u <= Math.min(across - 1, i + JOINED); u += 1) if (!out[v * across + u] && showsHole(u, v)) out[v * across + u] = 1;
  }
  return out;
}

/** Makes the known pixels under `cells` (`across` to a row, over `view`) a part of the hole: changes `state`. Between the middles of the cells, so that the outline is no staircase. */
export function takeCells({ width, height }: Size, state: Uint8Array, view: HoleView, cells: Uint8Array, across: number): void {
  const down = cells.length / across, wide = joined({ width, height }, state, view, cells, across);
  for (let y = Math.max(0, Math.floor(view.y)); y < Math.min(height, view.y + view.h); y += 1) {
    const v = ((y + 0.5 - view.y) * down) / view.h - 0.5, j = Math.floor(v), t = v - j, over = Math.min(down - 1, Math.max(0, j)) * across, under = Math.min(down - 1, Math.max(0, j + 1)) * across;
    for (let x = Math.max(0, Math.floor(view.x)); x < Math.min(width, view.x + view.w); x += 1) {
      const u = ((x + 0.5 - view.x) * across) / view.w - 0.5, i = Math.floor(u), i0 = Math.min(across - 1, Math.max(0, i)), i1 = Math.min(across - 1, Math.max(0, i + 1)), a = wide[over + i0]!, b = wide[over + i1]!, c = wide[under + i0]!, d = wide[under + i1]!;
      if (a + b + c + d === 0) continue;
      const s = u - i, p = y * width + x;
      if (state[p] === FILL_KNOWN && (a * (1 - s) + b * s) * (1 - t) + (c * (1 - s) + d * s) * t >= 0.5) state[p] = FILL_HOLE;
    }
  }
}

interface Shade { readonly view: HoleView; readonly across: number; readonly cells: Uint8Array; readonly missing: Float32Array }
/** The shadow beside the hole that the mark left out. `foot`: as of `shadowBeside`. */
function shadeOf(image: TextureFillImage, state: Uint8Array, foot?: number): Shade | null {
  const { width, height, data } = image, box = holesOf(state, null, width).get(0), long = box ? Math.max(box.x1 - box.x0, box.y1 - box.y0) : 0;
  if (!box || long < LEAST_LONG) return null;
  const f = Math.max(1, long / CELLS), x0 = Math.max(0, box.x0 - AROUND * long), y0 = Math.max(0, box.y0 - AROUND * long);
  const w = Math.floor((Math.min(width, box.x1 + AROUND * long) - x0) / f), h = Math.floor((Math.min(height, box.y1 + AROUND * long) - y0) / f), n = Math.min(4, Math.ceil(f));
  const rgba = new Float32Array(w * h * 4), hole = new Uint8Array(w * h), closed = new Uint8Array(w * h), all = n ** 2, columns = Int32Array.from({ length: w * n }, (_, k) => Math.floor(x0 + (Math.floor(k / n) + (k % n + 0.5) / n) * f));
  for (let y = 0; y < h; y += 1) {
    const rows = Array.from({ length: n }, (_, v) => Math.floor(y0 + (y + (v + 0.5) / n) * f) * width);
    for (let x = 0, q = y * w; x < w; x += 1, q += 1) {
      let r = 0, g = 0, b = 0, inside = 0, other = 0;
      for (let v = 0; v < n; v += 1) for (let u = 0; u < n; u += 1) {
        const p = rows[v]! + columns[x * n + u]!, role = state[p];
        r += data[p * 4]!; g += data[p * 4 + 1]!; b += data[p * 4 + 2]!;
        if (role === FILL_HOLE) inside += 1; else if (role !== FILL_KNOWN) other += 1;
      }
      rgba[q * 4] = r / all; rgba[q * 4 + 1] = g / all; rgba[q * 4 + 2] = b / all;
      hole[q] = Number(2 * inside >= all); closed[q] = Number(other > 0);
    }
  }
  const missing = new Float32Array(w * h * 3), cells = shadowBeside(rgba, w, h, hole, closed, foot, missing);
  return cells && { view: { x: x0, y: y0, w: w * f, h: h * f }, across: w, cells, missing };
}

/** Takes that shadow into the hole: changes `state`. Whether there was one. */
export function takeShadow(image: TextureFillImage, state: Uint8Array, foot?: number): boolean {
  const shade = shadeOf(image, state, foot);
  if (shade) takeCells(image, state, shade.view, shade.cells, shade.across);
  return shade !== null;
}

/** Light is counted as in `shadowBeside`: a share of it, of what a screen shows to this power. */
const SCREEN = 2.2;
/** Gives that shadow its light back instead, so that boards and edges in it stay the photo's own: changes `image`. Whether there was one. */
export function lightShadow({ data, height, width }: TextureFillImage, state: Uint8Array, foot?: number): boolean {
  const shade = shadeOf({ data, height, width }, state, foot);
  if (!shade) return false;
  const { across, missing, view } = shade, down = missing.length / 3 / across, isDark = Uint8Array.from({ length: down * across }, (_, q) => Number(missing[q * 3]! > 0 || missing[q * 3 + 1]! > 0 || missing[q * 3 + 2]! > 0));
  for (let y = Math.max(0, Math.floor(view.y)); y < Math.min(height, view.y + view.h); y += 1) {
    const v = ((y + 0.5 - view.y) * down) / view.h - 0.5, j = Math.floor(v), t = v - j, over = Math.min(down - 1, Math.max(0, j)) * across, under = Math.min(down - 1, Math.max(0, j + 1)) * across;
    for (let x = Math.max(0, Math.floor(view.x)); x < Math.min(width, view.x + view.w); x += 1) {
      const u = ((x + 0.5 - view.x) * across) / view.w - 0.5, i = Math.floor(u), i0 = Math.min(across - 1, Math.max(0, i)), i1 = Math.min(across - 1, Math.max(0, i + 1)), s = u - i, p = y * width + x;
      if (!(isDark[over + i0]! | isDark[over + i1]! | isDark[under + i0]! | isDark[under + i1]!) || state[p] !== FILL_KNOWN) continue;
      for (let c = 0; c < 3; c += 1) { const by = (missing[(over + i0) * 3 + c]! * (1 - s) + missing[(over + i1) * 3 + c]! * s) * (1 - t) + (missing[(under + i0) * 3 + c]! * (1 - s) + missing[(under + i1) * 3 + c]! * s) * t; if (by > 0) data[p * 4 + c] = Math.min(255, Math.round(data[p * 4 + c]! * Math.exp(by / SCREEN))); }
    }
  }
  return true;
}
