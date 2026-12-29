/** What a model is shown: small pictures with a ruler in pixels of the whole frame, outlines of masks, and the places that changed. */
import { blank, boxOf, cut, isEmpty, scaled, wider, whole, within } from './picture';
import { stepsTo } from './maskReport';
import type { Box, Pixels } from './types';

/** Digits of three by five dots, a row in each figure. */
const DIGITS = ['75557', '26227', '71747', '71717', '55711', '74717', '74757', '71222', '75757', '75717'] as const, DOT = 2, BAND = 16;
const INK = [20, 20, 20, 255], MARK = [255, 0, 200, 255];

function digits(on: Pixels, text: string, left: number, top: number): void {
  [...text].forEach((digit, n) => { [...DIGITS[Number(digit)]!].forEach((row, y) => { for (let x = 0; x < 3; x += 1) if (Number(row) & (4 >> x)) for (let k = 0; k < DOT * DOT; k += 1) { const px = left + (n * 4 + x) * DOT + k % DOT, py = top + y * DOT + Math.floor(k / DOT); if (px < on.width && py < on.height) on.data.set(INK, (py * on.width + px) * 4); } }); });
}

/** Light squares where a picture is clear, as everywhere in the app. */
function onSquares(from: Pixels): Pixels {
  const out = blank(from.width, from.height);
  for (let p = 0; p < from.width * from.height; p += 1) {
    const x = p % from.width, y = (p - x) / from.width, ground = (Math.floor(x / 10) + Math.floor(y / 10)) % 2 ? 214 : 240, a = from.data[p * 4 + 3]! / 255;
    for (let c = 0; c < 3; c += 1) out.data[p * 4 + c] = from.data[p * 4 + c]! * a + ground * (1 - a);
    out.data[p * 4 + 3] = 255;
  }
  return out;
}

/** The part `box` of a picture, `edge` long at most, with numbers along its top and left side: pixels of the whole frame. */
export function ruled(from: Pixels, box: Box = whole(from), edge = 1000): Pixels {
  const small = onSquares(scaled(cut(from, box), edge, 3)), by = small.width / (box.right - box.left), out = blank(small.width + BAND * 2, small.height + BAND);
  out.data.fill(255);
  for (let y = 0; y < small.height; y += 1) out.data.set(small.data.subarray(y * small.width * 4, (y + 1) * small.width * 4), ((y + BAND) * out.width + BAND * 2) * 4);
  const step = [10, 20, 50, 100, 200, 500, 1000, 2000].find((one) => one * by >= 70) ?? 5000;
  for (let v = Math.ceil(box.left / step) * step; v < box.right; v += step) { const x = Math.round((v - box.left) * by) + BAND * 2; for (let y = BAND - 5; y < BAND + 5; y += 1) out.data.set(INK, (y * out.width + x) * 4); digits(out, v.toString(), Math.min(x + 2, out.width - v.toString().length * 4 * DOT), 0); }
  for (let v = Math.ceil(box.top / step) * step; v < box.bottom; v += step) { const y = Math.round((v - box.top) * by) + BAND; for (let x = BAND * 2 - 5; x < BAND * 2 + 5; x += 1) out.data.set(INK, (y * out.width + x) * 4); digits(out, v.toString(), 0, Math.min(y + 2, out.height - 5 * DOT)); }
  return out;
}

/** The picture with the outline of a mask on it; what the mask leaves out is paler. */
export function outlined(from: Pixels, cover: Uint8Array): Pixels {
  const out = { ...from, data: new Uint8ClampedArray(from.data) }, thick = Math.max(2, Math.round(Math.max(from.width, from.height) / 500));
  const far = stepsTo((p) => cover[p]! >= 128, from.width, from.height, thick + 1);
  for (let p = 0; p < cover.length; p += 1) {
    if (far[p]! >= 1 && far[p]! <= thick) out.data.set(MARK, p * 4);
    else if (far[p]! > thick) for (let c = 0; c < 3; c += 1) out.data[p * 4 + c] = out.data[p * 4 + c]! * 0.55 + 255 * 0.45;
  }
  return out;
}

/** Boxes around what `is` marks, those that lie near each other as one, the largest first. */
export function places(is: Uint8Array, width: number, most: number): Box[] {
  const height = is.length / width, cell = Math.max(8, Math.round(Math.max(width, height) / 48)), w = Math.ceil(width / cell), h = Math.ceil(height / cell), on = new Uint8Array(w * h);
  for (let p = 0; p < is.length; p += 1) if (is[p]) on[Math.floor(Math.floor(p / width) / cell) * w + Math.floor(p % width / cell)] = 1;
  const found: { box: Box; cells: number }[] = [];
  for (let start = 0; start < on.length; start += 1) {
    if (on[start] !== 1) continue;
    const front = [start], mine = new Uint8Array(on.length);
    let cells = 0;
    on[start] = 2;
    while (front.length) {
      const p = front.pop()!, x = p % w, y = (p - x) / w;
      mine[p] = 1; cells += 1;
      for (let v = Math.max(0, y - 2); v <= Math.min(h - 1, y + 2); v += 1) for (let u = Math.max(0, x - 2); u <= Math.min(w - 1, x + 2); u += 1) if (on[v * w + u] === 1) { on[v * w + u] = 2; front.push(v * w + u); }
    }
    const { bottom, left, right, top } = boxOf(mine, w, 1)!;
    found.push({ box: within({ left: left * cell, top: top * cell, right: right * cell, bottom: bottom * cell }, { width, height }), cells });
  }
  return found.sort((a, b) => b.cells - a.cells).slice(0, most).map(({ box }) => box);
}
/** With room around it, so that one sees whether it goes on. */
export const roomy = (box: Box, size: { readonly width: number; readonly height: number }, share = 0.35): Box => { const room = within(wider(box, Math.max(40, Math.round(Math.max(box.right - box.left, box.bottom - box.top) * share))), size); return isEmpty(room) ? whole(size) : room; };
