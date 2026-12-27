import { labelComponents } from './morphology';

/** A photo's small copy, sRGB RGBA. */
interface WorkingPhoto { readonly width: number; readonly height: number; readonly data: Uint8Array }

/** Everything is read at this longer side. */
const SIDE = 500;
/** Letters are this much lighter or darker, in levels, than the mean of the square of this half width round them. */
const STANDS_OUT = 34, AROUND = 14;
/** Heights of a letter, in pixels, and its most width for its height. */
const LOW = 5, TALL = 70, WIDE = 1.7;
/** A row of words: least letters, how far their middles and heights may differ, and the widest gap, each by the letter's height. */
const LETTERS = 5, LEVEL = 0.4, ALIKE = 2.1, GAP = 1.5;
/** Ground runs on from the frame's edge while the color changes no more than this from pixel to pixel, in levels. */
const RUNS_ON = 9;
/** Share of the border round a row that must be ground. */
const ON_GROUND = 0.6;
/** From this many rows of words on the ground, together this many widths of the frame, a picture is a poster. A white pack on white came to 5 rows and 1.1. */
const ROWS = 6, WIDTHS = 1.25;

export interface GroundWords { readonly rows: number; readonly widths: number }

function smallCopy({ width, height, data }: WorkingPhoto): WorkingPhoto {
  const by = Math.max(1, Math.max(width, height) / SIDE), w = Math.max(1, Math.round(width / by)), h = Math.max(1, Math.round(height / by));
  if (by === 1) return { width, height, data };
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const x0 = Math.floor(x * width / w), x1 = Math.max(x0 + 1, Math.floor((x + 1) * width / w)), y0 = Math.floor(y * height / h), y1 = Math.max(y0 + 1, Math.floor((y + 1) * height / h));
    for (let c = 0; c < 4; c += 1) {
      let sum = 0;
      for (let sy = y0; sy < y1; sy += 1) for (let sx = x0; sx < x1; sx += 1) sum += data[(sy * width + sx) * 4 + c]!;
      out[(y * w + x) * 4 + c] = Math.round(sum / ((x1 - x0) * (y1 - y0)));
    }
  }
  return { width: w, height: h, data: out };
}

/** What runs on in quiet color from the frame's edge. */
function groundOf({ width: w, height: h, data }: WorkingPhoto): Uint8Array {
  const on = new Uint8Array(w * h), stack: number[] = [];
  const take = (i: number) => { if (!on[i]) { on[i] = 1; stack.push(i); } };
  for (let x = 0; x < w; x += 1) { take(x); take((h - 1) * w + x); }
  for (let y = 0; y < h; y += 1) { take(y * w); take(y * w + w - 1); }
  while (stack.length) {
    const i = stack.pop()!, x = i % w;
    for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
      if (j >= 0 && j < on.length && !on[j] && Math.max(Math.abs(data[i * 4]! - data[j * 4]!), Math.abs(data[i * 4 + 1]! - data[j * 4 + 1]!), Math.abs(data[i * 4 + 2]! - data[j * 4 + 2]!)) <= RUNS_ON) take(j);
    }
  }
  return on;
}

/** Rows of words that stand on the photo's own ground, not on a thing in it: a label's words stand on the label. */
export function wordsOnGround(photo: WorkingPhoto): GroundWords {
  const small = smallCopy(photo), { width: w, height: h, data } = small, n = w * h, light = Float32Array.from({ length: n }, (_, i) => data[i * 4]! * 0.3 + data[i * 4 + 1]! * 0.59 + data[i * 4 + 2]! * 0.11);
  const sums = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y += 1) for (let x = 0, row = 0; x < w; x += 1) { row += light[y * w + x]!; sums[(y + 1) * (w + 1) + x + 1] = sums[y * (w + 1) + x + 1]! + row; }
  const mean = (x: number, y: number) => {
    const x0 = Math.max(0, x - AROUND), x1 = Math.min(w, x + AROUND + 1), y0 = Math.max(0, y - AROUND), y1 = Math.min(h, y + AROUND + 1);
    return (sums[y1 * (w + 1) + x1]! - sums[y0 * (w + 1) + x1]! - sums[y1 * (w + 1) + x0]! + sums[y0 * (w + 1) + x0]!) / ((x1 - x0) * (y1 - y0));
  };
  const ground = groundOf(small);
  let rows = 0, wide = 0;
  for (const side of [1, -1]) {
    const ink = Uint8Array.from(light, (v, i) => Number((v - mean(i % w, Math.floor(i / w))) * side > STANDS_OUT));
    const letters = labelComponents(ink, w, h, 8).components.filter(({ box, pixels }) => box.height >= LOW && box.height <= TALL && box.width <= box.height * WIDE && pixels >= box.width * box.height * 0.15).sort((a, b) => a.box.x - b.box.x);
    const used = new Set<number>();
    for (const first of letters) {
      if (used.has(first.id)) continue;
      const row = [first];
      for (const next of letters) {
        const last = row.at(-1)!.box, { box } = next, tall = Math.max(last.height, box.height);
        if (used.has(next.id) || box.x < last.x + last.width * 0.5 || box.x - last.x - last.width > tall * GAP) continue;
        if (Math.abs(box.y + box.height / 2 - last.y - last.height / 2) <= tall * LEVEL && tall <= Math.min(last.height, box.height) * ALIKE) row.push(next);
      }
      if (row.length < LETTERS) continue;
      for (const { id } of row) used.add(id);
      const x0 = row[0]!.box.x, x1 = row.at(-1)!.box.x + row.at(-1)!.box.width, y0 = Math.min(...row.map(({ box }) => box.y)), y1 = Math.max(...row.map(({ box }) => box.y + box.height));
      let round = 0, onGround = 0;
      const look = (x: number, y: number) => { if (x >= 0 && y >= 0 && x < w && y < h) { round += 1; onGround += ground[y * w + x]!; } };
      for (let x = x0 - 3; x < x1 + 3; x += 1) { look(x, y0 - 3); look(x, y1 + 2); }
      for (let y = y0 - 3; y < y1 + 3; y += 1) { look(x0 - 3, y); look(x1 + 2, y); }
      if (onGround >= round * ON_GROUND) { rows += 1; wide += (x1 - x0) / w; }
    }
  }
  return { rows, widths: wide };
}

/** Words and pictures laid out to fill the frame: a poster, a flyer or an advertisement, not a photo of a product. */
export function isWordsAndPictures(photo: WorkingPhoto): boolean {
  const { rows, widths } = wordsOnGround(photo);
  return rows >= ROWS && widths >= WIDTHS;
}
