// Paged contact sheets for the marketplace batch report (MKT1 lane C). Its own small renderer:
// the 12-cell general-image sheet is built for candidate comparison, not for a QA order. Cells
// run fail → warn → pass (then by stem), each labelled with stem, verdict and the worst metric;
// failing cells carry a halo inset and a drift inset beside the thumbnail.
import { encodeRgba8Png } from '@/lib/export/pngWriter';

export type SheetVerdict = 'fail' | 'warn' | 'pass' | 'error' | 'held';

export interface SheetRaster { readonly width: number; readonly height: number; readonly rgba: Uint8Array }

export interface SheetCell {
  readonly stem: string;
  readonly verdict: SheetVerdict;
  /** Short text such as "drift p99 1.3 > 0.5". */
  readonly worst: string;
  readonly image: SheetRaster | null;
  readonly haloInset?: SheetRaster | null;
  readonly driftInset?: SheetRaster | null;
}

export const SHEET_COLUMNS = 5;
export const SHEET_ROWS = 4;
export const CELLS_PER_SHEET = SHEET_COLUMNS * SHEET_ROWS;
const CELL = 300;
const LABEL = 44;
const GAP = 8;
const INSET = 96;

const VERDICT_RANK: Record<SheetVerdict, number> = { error: 0, held: 1, fail: 2, warn: 3, pass: 4 };
const VERDICT_COLOR: Record<SheetVerdict, readonly [number, number, number]> = { error: [120, 0, 160], held: [150, 20, 90], fail: [210, 30, 30], warn: [225, 150, 0], pass: [30, 150, 60] };

/** Failures first (errors lead them), then warnings, then passes; stems break ties. */
export function orderCells<T extends { readonly verdict: SheetVerdict; readonly stem: string }>(cells: readonly T[]): T[] {
  return [...cells].sort((a, b) => VERDICT_RANK[a.verdict] - VERDICT_RANK[b.verdict] || (a.stem < b.stem ? -1 : a.stem > b.stem ? 1 : 0));
}

// 5×7 bitmap glyphs, one row per string, '#' set. Lowercase renders as uppercase.
const GLYPHS: Record<string, readonly string[]> = {
  A: ['.###.', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'], B: ['####.', '#...#', '#...#', '####.', '#...#', '#...#', '####.'],
  C: ['.###.', '#...#', '#....', '#....', '#....', '#...#', '.###.'], D: ['####.', '#...#', '#...#', '#...#', '#...#', '#...#', '####.'],
  E: ['#####', '#....', '#....', '####.', '#....', '#....', '#####'], F: ['#####', '#....', '#....', '####.', '#....', '#....', '#....'],
  G: ['.###.', '#...#', '#....', '#.###', '#...#', '#...#', '.####'], H: ['#...#', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  I: ['.###.', '..#..', '..#..', '..#..', '..#..', '..#..', '.###.'], J: ['..###', '...#.', '...#.', '...#.', '...#.', '#..#.', '.##..'],
  K: ['#...#', '#..#.', '#.#..', '##...', '#.#..', '#..#.', '#...#'], L: ['#....', '#....', '#....', '#....', '#....', '#....', '#####'],
  M: ['#...#', '##.##', '#.#.#', '#.#.#', '#...#', '#...#', '#...#'], N: ['#...#', '#...#', '##..#', '#.#.#', '#..##', '#...#', '#...#'],
  O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'], P: ['####.', '#...#', '#...#', '####.', '#....', '#....', '#....'],
  Q: ['.###.', '#...#', '#...#', '#...#', '#.#.#', '#..#.', '.##.#'], R: ['####.', '#...#', '#...#', '####.', '#.#..', '#..#.', '#...#'],
  S: ['.####', '#....', '#....', '.###.', '....#', '....#', '####.'], T: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..'],
  U: ['#...#', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'], V: ['#...#', '#...#', '#...#', '#...#', '#...#', '.#.#.', '..#..'],
  W: ['#...#', '#...#', '#...#', '#.#.#', '#.#.#', '#.#.#', '.#.#.'], X: ['#...#', '#...#', '.#.#.', '..#..', '.#.#.', '#...#', '#...#'],
  Y: ['#...#', '#...#', '.#.#.', '..#..', '..#..', '..#..', '..#..'], Z: ['#####', '....#', '...#.', '..#..', '.#...', '#....', '#####'],
  0: ['.###.', '#...#', '#..##', '#.#.#', '##..#', '#...#', '.###.'], 1: ['..#..', '.##..', '..#..', '..#..', '..#..', '..#..', '.###.'],
  2: ['.###.', '#...#', '....#', '...#.', '..#..', '.#...', '#####'], 3: ['#####', '...#.', '..#..', '...#.', '....#', '#...#', '.###.'],
  4: ['...#.', '..##.', '.#.#.', '#..#.', '#####', '...#.', '...#.'], 5: ['#####', '#....', '####.', '....#', '....#', '#...#', '.###.'],
  6: ['..##.', '.#...', '#....', '####.', '#...#', '#...#', '.###.'], 7: ['#####', '....#', '...#.', '..#..', '.#...', '.#...', '.#...'],
  8: ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'], 9: ['.###.', '#...#', '#...#', '.####', '....#', '...#.', '.##..'],
  '.': ['.....', '.....', '.....', '.....', '.....', '.##..', '.##..'], ',': ['.....', '.....', '.....', '.....', '.##..', '..#..', '.#...'],
  '-': ['.....', '.....', '.....', '#####', '.....', '.....', '.....'], _: ['.....', '.....', '.....', '.....', '.....', '.....', '#####'],
  ':': ['.....', '.##..', '.##..', '.....', '.##..', '.##..', '.....'], '/': ['....#', '....#', '...#.', '..#..', '.#...', '#....', '#....'],
  '%': ['##..#', '##..#', '...#.', '..#..', '.#...', '#..##', '#..##'], '=': ['.....', '.....', '#####', '.....', '#####', '.....', '.....'],
  '<': ['...#.', '..#..', '.#...', '#....', '.#...', '..#..', '...#.'], '>': ['.#...', '..#..', '...#.', '....#', '...#.', '..#..', '.#...'],
  '(': ['..#..', '.#...', '#....', '#....', '#....', '.#...', '..#..'], ')': ['..#..', '...#.', '....#', '....#', '....#', '...#.', '..#..'],
  '+': ['.....', '..#..', '..#..', '#####', '..#..', '..#..', '.....'], '?': ['.###.', '#...#', '....#', '...#.', '..#..', '.....', '..#..'],
};

interface Canvas { readonly width: number; readonly height: number; readonly rgba: Uint8Array }

function fill(canvas: Canvas, x0: number, y0: number, w: number, h: number, color: readonly [number, number, number]): void {
  for (let y = Math.max(0, y0); y < Math.min(canvas.height, y0 + h); y++) {
    for (let x = Math.max(0, x0); x < Math.min(canvas.width, x0 + w); x++) {
      const i = (y * canvas.width + x) * 4; canvas.rgba[i] = color[0]; canvas.rgba[i + 1] = color[1]; canvas.rgba[i + 2] = color[2]; canvas.rgba[i + 3] = 255;
    }
  }
}

/** Draws text at scale 2 (10×14 px glyphs, 12 px advance), clipped to `maxWidth`. */
export function drawText(canvas: Canvas, text: string, x: number, y: number, maxWidth: number, color: readonly [number, number, number]): void {
  const scale = 2; const advance = 6 * scale;
  const fit = Math.max(0, Math.floor(maxWidth / advance));
  const shown = text.length > fit ? text.slice(0, Math.max(0, fit - 1)) + '~' : text;
  for (let index = 0; index < shown.length; index++) {
    const glyph = GLYPHS[shown[index]!.toUpperCase()] ?? (shown[index] === ' ' ? null : shown[index] === '~' ? GLYPHS['-']! : GLYPHS['?']!);
    if (!glyph) continue;
    for (let row = 0; row < 7; row++) for (let column = 0; column < 5; column++) if (glyph[row]![column] === '#') fill(canvas, x + index * advance + column * scale, y + row * scale, scale, scale, color);
  }
}

/** Area-average downscale (over white, so straight alpha previews as it would on a page) to fit a `box` square. */
export function thumbnail(image: SheetRaster, box: number): SheetRaster {
  const scale = Math.min(1, box / image.width, box / image.height);
  const w = Math.max(1, Math.round(image.width * scale)); const h = Math.max(1, Math.round(image.height * scale));
  const rgba = new Uint8Array(w * h * 4);
  const fx = image.width / w; const fy = image.height / h;
  for (let ty = 0; ty < h; ty++) {
    const sy0 = Math.floor(ty * fy); const sy1 = Math.max(sy0 + 1, Math.floor((ty + 1) * fy));
    for (let tx = 0; tx < w; tx++) {
      const sx0 = Math.floor(tx * fx); const sx1 = Math.max(sx0 + 1, Math.floor((tx + 1) * fx));
      let r = 0; let g = 0; let b = 0; let n = 0;
      for (let sy = sy0; sy < sy1; sy += 1) for (let sx = sx0; sx < sx1; sx += 1) { const i = (sy * image.width + sx) * 4; const a = image.rgba[i + 3]! / 255; r += image.rgba[i]! * a + 255 * (1 - a); g += image.rgba[i + 1]! * a + 255 * (1 - a); b += image.rgba[i + 2]! * a + 255 * (1 - a); n += 1; }
      const o = (ty * w + tx) * 4;
      rgba[o] = Math.round(r / n); rgba[o + 1] = Math.round(g / n); rgba[o + 2] = Math.round(b / n); rgba[o + 3] = 255;
    }
  }
  return { width: w, height: h, rgba };
}

/** Fits `image` into a `box` square, centred, onto `canvas` at (x, y). */
function blitFit(canvas: Canvas, image: SheetRaster, x: number, y: number, box: number): void {
  const small = image.width <= box && image.height <= box ? image : thumbnail(image, box);
  const ox = x + Math.floor((box - small.width) / 2); const oy = y + Math.floor((box - small.height) / 2);
  for (let ty = 0; ty < small.height; ty++) {
    for (let tx = 0; tx < small.width; tx++) {
      const i = (ty * small.width + tx) * 4; const o = ((oy + ty) * canvas.width + ox + tx) * 4; const a = small.rgba[i + 3]! / 255;
      for (let c = 0; c < 3; c++) canvas.rgba[o + c] = Math.round(small.rgba[i + c]! * a + 255 * (1 - a));
      canvas.rgba[o + 3] = 255;
    }
  }
}

/** Cell thumbnail box in pixels; build thumbnails with `thumbnail(image, CELL_IMAGE_BOX)` so a large batch never keeps full canvases. */
export const CELL_IMAGE_BOX = 292;
export const CELL_INSET_BOX = 96;

function frame(canvas: Canvas, x: number, y: number, w: number, h: number, color: readonly [number, number, number], thickness: number): void {
  fill(canvas, x, y, w, thickness, color); fill(canvas, x, y + h - thickness, w, thickness, color);
  fill(canvas, x, y, thickness, h, color); fill(canvas, x + w - thickness, y, thickness, h, color);
}

/** Renders one page of at most {@link CELLS_PER_SHEET} cells, already ordered by the caller. */
export function renderSheet(cells: readonly SheetCell[]): SheetRaster {
  const width = GAP + SHEET_COLUMNS * (CELL + GAP);
  const rows = Math.max(1, Math.ceil(cells.length / SHEET_COLUMNS));
  const height = GAP + rows * (CELL + LABEL + GAP);
  const canvas: Canvas = { width, height, rgba: new Uint8Array(width * height * 4) };
  fill(canvas, 0, 0, width, height, [64, 64, 64]);
  cells.forEach((cell, index) => {
    const x = GAP + (index % SHEET_COLUMNS) * (CELL + GAP);
    const y = GAP + Math.floor(index / SHEET_COLUMNS) * (CELL + LABEL + GAP);
    fill(canvas, x, y, CELL, CELL + LABEL, [255, 255, 255]);
    if (cell.image) blitFit(canvas, cell.image, x + 4, y + 4, CELL - 8);
    if (cell.haloInset) { fill(canvas, x + 2, y + CELL - INSET - 4, INSET + 4, INSET + 4, [0, 0, 0]); blitFit(canvas, cell.haloInset, x + 4, y + CELL - INSET - 2, INSET); }
    if (cell.driftInset) { fill(canvas, x + CELL - INSET - 6, y + CELL - INSET - 4, INSET + 4, INSET + 4, [0, 0, 0]); blitFit(canvas, cell.driftInset, x + CELL - INSET - 4, y + CELL - INSET - 2, INSET); }
    const color = VERDICT_COLOR[cell.verdict];
    frame(canvas, x, y, CELL, CELL + LABEL, color, 4);
    fill(canvas, x, y + CELL, CELL, LABEL, color);
    drawText(canvas, cell.verdict.toUpperCase() + ' ' + cell.stem, x + 6, y + CELL + 4, CELL - 12, [255, 255, 255]);
    drawText(canvas, cell.worst, x + 6, y + CELL + 24, CELL - 12, [255, 255, 255]);
  });
  return { width, height, rgba: canvas.rgba };
}

/** Orders, pages and encodes the sheets; returns PNG bytes per page (page 1 first). */
export function renderContactSheets(cells: readonly SheetCell[]): Uint8Array[] {
  const ordered = orderCells(cells);
  const pages: Uint8Array[] = [];
  for (let start = 0; start < ordered.length; start += CELLS_PER_SHEET) {
    const sheet = renderSheet(ordered.slice(start, start + CELLS_PER_SHEET));
    pages.push(encodeRgba8Png({ width: sheet.width, height: sheet.height, data: sheet.rgba }));
  }
  return pages;
}
