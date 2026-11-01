import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { sha256Bytes } from '@/lib/automation/core/digest';

export interface GeneralImageContactSheetSource {
  readonly width: number;
  readonly height: number;
  readonly sourcePixelDigest: string;
  /** Transfers a fresh decoded RGBA buffer to this helper, which clears it after this cell. */
  readonly readPixels: (signal?: AbortSignal) => Promise<Uint8Array>;
}
export interface GeneralImageContactSheet {
  readonly identity: Readonly<{ width: number; height: number; pngSha256: string; cells: readonly GeneralImageContactSheetCell[] }>;
  /** The caller owns these preview bytes and releases them when selection ends. */
  readonly png: Uint8Array;
}

export interface GeneralImageContactSheetCell {
  readonly index: number; readonly sourcePixelDigest: string; readonly sourceWidth: number; readonly sourceHeight: number;
  readonly x: number; readonly y: number; readonly width: number; readonly height: number;
}
export interface GeneralImageContactSheetLayout {
  readonly columns: number; readonly cellWidth: number; readonly cellHeight: number; readonly padding: number;
  readonly labelBand: number; readonly maxPngBytes: number;
}
const LIMITS = { maxItems: 12, maxPixelsPerItem: 2_000_000, maxTotalPixels: 12_000_000 };

const DIGITS = ['111101101101111', '010110010010111', '111001111100111', '111001111001111', '101101111001001', '111100111001111', '111100111101111', '111001001001001', '111101111101111', '111101111001111'];

function label(pixels: Uint8Array, width: number, index: number, x: number, y: number): void {
  const scale = 3;
  const text = String(index);
  for (let digit = 0; digit < text.length; digit += 1) {
    const bitmap = DIGITS[Number(text[digit])]!;
    for (let row = 0; row < 5; row += 1) for (let column = 0; column < 3; column += 1) {
      if (bitmap[row * 3 + column] !== '1') continue;
      for (let dy = 0; dy < scale; dy += 1) for (let dx = 0; dx < scale; dx += 1) {
        const offset = ((y + row * scale + dy) * width + x + digit * 4 * scale + column * scale + dx) * 4;
        pixels.set([240, 240, 240, 255], offset);
      }
    }
  }
}

/** Fixed nearest-neighbor sampling displays exact source samples on an opaque transparency checker. */
function drawSource(sheet: Uint8Array, sheetWidth: number, source: GeneralImageContactSheetSource, rgba: Uint8Array, x: number, y: number, SHEET: GeneralImageContactSheetLayout): void {
  const availableWidth = SHEET.cellWidth - 2 * SHEET.padding;
  const availableHeight = SHEET.cellHeight - SHEET.labelBand - 2 * SHEET.padding;
  const scale = Math.min(1, availableWidth / source.width, availableHeight / source.height);
  const width = Math.max(1, Math.floor(source.width * scale));
  const height = Math.max(1, Math.floor(source.height * scale));
  const left = x + SHEET.padding + Math.floor((availableWidth - width) / 2);
  const top = y + SHEET.labelBand + SHEET.padding + Math.floor((availableHeight - height) / 2);
  for (let row = 0; row < height; row += 1) for (let column = 0; column < width; column += 1) {
    const sourceX = Math.min(source.width - 1, Math.floor((column + 0.5) * source.width / width));
    const sourceY = Math.min(source.height - 1, Math.floor((row + 0.5) * source.height / height));
    const from = (sourceY * source.width + sourceX) * 4;
    const to = ((top + row) * sheetWidth + left + column) * 4;
    const background = (Math.floor(column / 8) + Math.floor(row / 8)) % 2 === 0 ? 192 : 224;
    const alpha = rgba[from + 3]!;
    for (let channel = 0; channel < 3; channel += 1) sheet[to + channel] = Math.floor((rgba[from + channel]! * alpha + background * (255 - alpha) + 127) / 255);
    sheet[to + 3] = 255;
  }
}

/** Constructs a transient preview only; this helper grants no sharing or execution authority. */
export async function buildGeneralImageContactSheet(sources: readonly GeneralImageContactSheetSource[], options: Readonly<{ signal?: AbortSignal; isCurrent: () => boolean }>, SHEET: GeneralImageContactSheetLayout): Promise<GeneralImageContactSheet> {
  const active = () => { if (options.signal?.aborted || !options.isCurrent()) throw new DOMException('Contact sheet inputs are no longer current.', 'AbortError'); };
  active();
  if (SHEET.columns !== 3 || SHEET.cellWidth !== 384 || SHEET.cellHeight !== 320 || SHEET.padding !== 8 || SHEET.labelBand !== 24 || SHEET.maxPngBytes !== 6_000_000) throw new Error('Invalid contact sheet geometry.');
  if (!Array.isArray(sources) || sources.length < 1 || sources.length > LIMITS.maxItems) throw new Error('Invalid contact sheet members.');
  const members = Array.from(sources, source => ({ width: source.width, height: source.height, sourcePixelDigest: source.sourcePixelDigest, readPixels: source.readPixels }));
  let totalPixels = 0;
  for (const source of members) {
    if (!Number.isSafeInteger(source.width) || !Number.isSafeInteger(source.height) || source.width < 1 || source.height < 1
      || source.width * source.height > LIMITS.maxPixelsPerItem || typeof source.readPixels !== 'function' || !/^[a-f0-9]{64}$/.test(source.sourcePixelDigest)) throw new Error('Invalid contact sheet source.');
    totalPixels += source.width * source.height;
  }
  if (totalPixels > LIMITS.maxTotalPixels || new Set(members.map(source => JSON.stringify([source.width, source.height, source.sourcePixelDigest]))).size !== members.length) throw new Error('Invalid contact sheet membership.');
  const width = SHEET.columns * SHEET.cellWidth;
  const height = Math.ceil(members.length / SHEET.columns) * SHEET.cellHeight;
  const pixels = new Uint8Array(width * height * 4);
  pixels.fill(32);
  for (let offset = 3; offset < pixels.length; offset += 4) pixels[offset] = 255;
  let png: Uint8Array | null = null;
  let transferred = false;
  try {
    const cells: GeneralImageContactSheetCell[] = [];
    for (let index = 0; index < members.length; index += 1) {
      active();
      const source = members[index]!;
      const copy = await source.readPixels(options.signal);
      try {
        active();
        if (!(copy instanceof Uint8Array) || copy.byteLength !== source.width * source.height * 4) throw new Error('Invalid decoded contact sheet source.');
        const digest = await sha256Bytes(copy);
        active();
        if (digest !== source.sourcePixelDigest) throw new Error('Contact sheet source identity changed.');
        const x = index % SHEET.columns * SHEET.cellWidth;
        const y = Math.floor(index / SHEET.columns) * SHEET.cellHeight;
        drawSource(pixels, width, source, copy, x, y, SHEET);
        label(pixels, width, index, x + SHEET.padding, y + SHEET.padding / 2);
        cells.push(Object.freeze({ index, sourcePixelDigest: digest, sourceWidth: source.width, sourceHeight: source.height, x, y, width: SHEET.cellWidth, height: SHEET.cellHeight }));
      } finally { if (copy instanceof Uint8Array) copy.fill(0); }
    }
    active();
    png = encodeRgba8Png({ width, height, data: pixels });
    active();
    if (png.byteLength === 0 || png.byteLength > SHEET.maxPngBytes) throw new Error('Contact sheet preview exceeds its byte limit.');
    const pngSha256 = await sha256Bytes(png);
    active();
    const identity = Object.freeze({ width, height, pngSha256, cells: Object.freeze(cells) });
    transferred = true;
    return { identity, png };
  } finally { pixels.fill(0); if (!transferred) png?.fill(0); }
}
