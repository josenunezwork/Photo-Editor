/**
 * Compact synchronous PNG overview builder for the Node general-image worker.
 *
 * Packs before/after pairs into one side-by-side overview sheet (at most 512 px wide for
 * downsampled photos, fitting a single OpenAI tile and keeping Claude/Gemini pixel area
 * modest) and packs multiple region overlays into one labeled grid sheet so planner and
 * critic turns start with a cheap overview and request 100% or 200% zoom crops on demand.
 */
import { Buffer } from 'node:buffer';
import { inflateSync } from 'node:zlib';
import { GENERAL_IMAGE_PREVIEW_EDGE } from '@/lib/automation/generalImage/types';
import { encodeRgba8Png } from '@/lib/export/pngWriter';

export const GENERAL_IMAGE_OVERVIEW_SINGLE_MAX_EDGE = 384;
export const GENERAL_IMAGE_OVERVIEW_PANEL_MAX_EDGE = 254;
export const GENERAL_IMAGE_OVERVIEW_NATIVE_MAX_EDGE = 320;
export const GENERAL_IMAGE_OVERVIEW_DIVIDER_PX = 4;
export const GENERAL_IMAGE_OVERVIEW_LABEL_BAND_PX = 14;

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10] as const;
const MAX_MEMO_ENTRIES = 64;

// Wide overviews travel as separate images so provider tiling cannot shrink both panels together.
export function canPackBeforeAfterOverview(before: CompactOverviewImage, after: CompactOverviewImage): boolean {
  return Math.max(before.width, before.height, after.width, after.height) <= GENERAL_IMAGE_PREVIEW_EDGE;
}

export interface DecodedRgbaImage {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

export interface CompactOverviewImage {
  readonly dataUrl: string;
  readonly width: number;
  readonly height: number;
}

export interface BeforeAfterOverviewSheet extends CompactOverviewImage {
  readonly panelWidth: number;
  readonly panelHeight: number;
  readonly native: boolean;
}

export interface RegionOverviewSheet extends CompactOverviewImage {
  readonly columns: number;
  readonly rows: number;
  readonly cellWidth: number;
  readonly cellHeight: number;
  readonly overlayIds: readonly string[];
}

export interface MultiCandidateOverviewPanel {
  readonly label: 'ORIG' | 'A' | 'B' | 'C';
  readonly assetId: string;
  readonly role: 'source' | 'candidate';
  readonly col: number;
  readonly row: number;
}

export interface MultiCandidateOverviewSheet extends CompactOverviewImage {
  readonly columns: number;
  readonly rows: number;
  readonly cellWidth: number;
  readonly cellHeight: number;
  readonly panels: readonly MultiCandidateOverviewPanel[];
}

const FONT_3X5: Readonly<Record<string, string>> = {
  A: '010101111101101',
  B: '110101110101110',
  C: '011100100100011',
  E: '111100110100111',
  F: '111100110100100',
  G: '011100101101011',
  I: '111010010010111',
  L: '100100100100111',
  N: '101111111101101',
  O: '111101101101111',
  R: '110101110101101',
  T: '111010010010010',
  '0': '111101101101111',
  '1': '010110010010111',
  '2': '111001111100111',
  '3': '111001111001111',
  '4': '101101111001001',
};

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/** Synchronously decodes a standard 8-bit non-interlaced PNG data URL to RGBA8; returns null for non-PNG inputs. */
export function decodePngDataUrlSync(dataUrl: string): DecodedRgbaImage | null {
  const prefix = 'data:image/png;base64,';
  if (!dataUrl.startsWith(prefix)) return null;
  let bytes: Buffer;
  try {
    bytes = Buffer.from(dataUrl.slice(prefix.length), 'base64');
  } catch {
    return null;
  }
  if (bytes.length < 33 || !PNG_SIGNATURE.every((b, i) => bytes[i] === b)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(8, false) !== 13 || bytes.subarray(12, 16).toString('latin1') !== 'IHDR') return null;
  const width = view.getUint32(16, false);
  const height = view.getUint32(20, false);
  const bitDepth = bytes[24]!;
  const colorType = bytes[25]!;
  const compression = bytes[26]!;
  const filter = bytes[27]!;
  const interlace = bytes[28]!;
  if (
    width < 1 || height < 1 || width > 4096 || height > 4096
    || bitDepth !== 8 || compression !== 0 || filter !== 0 || interlace !== 0
    || ![0, 2, 3, 4, 6].includes(colorType)
  ) {
    return null;
  }

  const idatChunks: Uint8Array[] = [];
  let palette: Uint8Array | null = null;
  let transparency: Uint8Array | null = null;
  for (let offset = 8; offset + 12 <= bytes.length;) {
    const length = view.getUint32(offset, false);
    const type = bytes.subarray(offset + 4, offset + 8).toString('latin1');
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > bytes.length) return null;
    if (type === 'IDAT') idatChunks.push(bytes.subarray(dataStart, dataEnd));
    else if (type === 'PLTE') palette = bytes.subarray(dataStart, dataEnd);
    else if (type === 'tRNS') transparency = bytes.subarray(dataStart, dataEnd);
    else if (type === 'IEND') break;
    offset = dataEnd + 4;
  }
  if (idatChunks.length === 0) return null;

  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 4 ? 2 : 1;
  const rowBytes = width * channels;
  const expectedLength = height * (1 + rowBytes);
  let inflated: Buffer;
  try {
    inflated = inflateSync(Buffer.concat(idatChunks), { maxOutputLength: expectedLength });
  } catch {
    return null;
  }
  if (inflated.length < expectedLength) return null;

  const raw = new Uint8Array(height * rowBytes);
  for (let y = 0; y < height; y += 1) {
    const srcOffset = y * (1 + rowBytes);
    const filterType = inflated[srcOffset]!;
    const dstOffset = y * rowBytes;
    const prevOffset = (y - 1) * rowBytes;
    for (let x = 0; x < rowBytes; x += 1) {
      const value = inflated[srcOffset + 1 + x]!;
      const left = x >= channels ? raw[dstOffset + x - channels]! : 0;
      const up = y > 0 ? raw[prevOffset + x]! : 0;
      const upLeft = y > 0 && x >= channels ? raw[prevOffset + x - channels]! : 0;
      let recon = value;
      if (filterType === 1) recon = (value + left) & 0xff;
      else if (filterType === 2) recon = (value + up) & 0xff;
      else if (filterType === 3) recon = (value + ((left + up) >>> 1)) & 0xff;
      else if (filterType === 4) recon = (value + paethPredictor(left, up, upLeft)) & 0xff;
      else if (filterType !== 0) return null;
      raw[dstOffset + x] = recon;
    }
  }

  if (colorType === 6) return { width, height, data: raw };
  const rgba = new Uint8Array(width * height * 4);
  if (colorType === 2) {
    for (let i = 0, s = 0, d = 0; i < width * height; i += 1, s += 3, d += 4) {
      rgba[d] = raw[s]!; rgba[d + 1] = raw[s + 1]!; rgba[d + 2] = raw[s + 2]!; rgba[d + 3] = 255;
    }
  } else if (colorType === 0) {
    for (let i = 0, d = 0; i < width * height; i += 1, d += 4) {
      const v = raw[i]!;
      rgba[d] = v; rgba[d + 1] = v; rgba[d + 2] = v; rgba[d + 3] = 255;
    }
  } else if (colorType === 4) {
    for (let i = 0, s = 0, d = 0; i < width * height; i += 1, s += 2, d += 4) {
      const v = raw[s]!;
      rgba[d] = v; rgba[d + 1] = v; rgba[d + 2] = v; rgba[d + 3] = raw[s + 1]!;
    }
  } else if (colorType === 3 && palette) {
    for (let i = 0, d = 0; i < width * height; i += 1, d += 4) {
      const idx = raw[i]!;
      const p = idx * 3;
      if (p + 2 >= palette.length) return null;
      rgba[d] = palette[p]!; rgba[d + 1] = palette[p + 1]!; rgba[d + 2] = palette[p + 2]!;
      rgba[d + 3] = transparency && idx < transparency.length ? transparency[idx]! : 255;
    }
  } else {
    return null;
  }
  return { width, height, data: rgba };
}

function encodePngDataUrl(width: number, height: number, data: Uint8Array): string {
  const png = encodeRgba8Png({ width, height, data });
  return `data:image/png;base64,${Buffer.from(png.buffer, png.byteOffset, png.byteLength).toString('base64')}`;
}

/** Area-averaged RGBA downsample that avoids aliasing on thin edges and text strokes. */
function downsampleRgba(src: DecodedRgbaImage, dstWidth: number, dstHeight: number): Uint8Array {
  if (src.width === dstWidth && src.height === dstHeight) return src.data;
  const out = new Uint8Array(dstWidth * dstHeight * 4);
  const stepX = src.width / dstWidth;
  const stepY = src.height / dstHeight;
  const area = stepX * stepY;
  for (let y = 0; y < dstHeight; y += 1) {
    const sy0 = y * stepY;
    const sy1 = Math.min(src.height, (y + 1) * stepY);
    const iy0 = Math.floor(sy0);
    const iy1 = Math.ceil(sy1);
    for (let x = 0; x < dstWidth; x += 1) {
      const sx0 = x * stepX;
      const sx1 = Math.min(src.width, (x + 1) * stepX);
      const ix0 = Math.floor(sx0);
      const ix1 = Math.ceil(sx1);
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = iy0; sy < iy1; sy += 1) {
        const wy = Math.min(sy + 1, sy1) - Math.max(sy, sy0);
        const row = sy * src.width;
        for (let sx = ix0; sx < ix1; sx += 1) {
          const w = wy * (Math.min(sx + 1, sx1) - Math.max(sx, sx0));
          const off = (row + sx) * 4;
          r += src.data[off]! * w;
          g += src.data[off + 1]! * w;
          b += src.data[off + 2]! * w;
          a += src.data[off + 3]! * w;
        }
      }
      const dst = (y * dstWidth + x) * 4;
      out[dst] = Math.min(255, Math.round(r / area));
      out[dst + 1] = Math.min(255, Math.round(g / area));
      out[dst + 2] = Math.min(255, Math.round(b / area));
      out[dst + 3] = Math.min(255, Math.round(a / area));
    }
  }
  return out;
}

function drawLabel(canvas: Uint8Array, width: number, height: number, text: string, startX: number, startY: number): void {
  const scale = 2;
  let cursorX = startX;
  for (const ch of text) {
    const glyph = FONT_3X5[ch];
    if (glyph) {
      for (let row = 0; row < 5; row += 1) {
        for (let col = 0; col < 3; col += 1) {
          if (glyph[row * 3 + col] !== '1') continue;
          for (let dy = 0; dy < scale; dy += 1) {
            const py = startY + row * scale + dy;
            if (py < 0 || py >= height) continue;
            for (let dx = 0; dx < scale; dx += 1) {
              const px = cursorX + col * scale + dx;
              if (px < 0 || px >= width) continue;
              const off = (py * width + px) * 4;
              canvas[off] = 235;
              canvas[off + 1] = 235;
              canvas[off + 2] = 235;
              canvas[off + 3] = 255;
            }
          }
        }
      }
    }
    cursorX += 4 * scale;
  }
}

function blitOpaquePanel(
  canvas: Uint8Array,
  canvasWidth: number,
  panel: Uint8Array,
  panelWidth: number,
  panelHeight: number,
  destX: number,
  destY: number,
): void {
  for (let y = 0; y < panelHeight; y += 1) {
    const dstRow = (destY + y) * canvasWidth + destX;
    const srcRow = y * panelWidth;
    for (let x = 0; x < panelWidth; x += 1) {
      const s = (srcRow + x) * 4;
      const d = (dstRow + x) * 4;
      const alpha = panel[s + 3]! / 255;
      if (alpha >= 1) {
        canvas[d] = panel[s]!;
        canvas[d + 1] = panel[s + 1]!;
        canvas[d + 2] = panel[s + 2]!;
        canvas[d + 3] = 255;
      } else {
        const bg = ((x >> 3) + (y >> 3)) % 2 === 0 ? 192 : 224;
        canvas[d] = Math.round(panel[s]! * alpha + bg * (1 - alpha));
        canvas[d + 1] = Math.round(panel[s + 1]! * alpha + bg * (1 - alpha));
        canvas[d + 2] = Math.round(panel[s + 2]! * alpha + bg * (1 - alpha));
        canvas[d + 3] = 255;
      }
    }
  }
}

function memoGet<T>(map: Map<string, T>, key: string): T | undefined {
  const hit = map.get(key);
  if (hit !== undefined) {
    map.delete(key);
    map.set(key, hit);
  }
  return hit;
}

function memoSet<T>(map: Map<string, T>, key: string, value: T): T {
  map.set(key, value);
  if (map.size > MAX_MEMO_ENTRIES) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  return value;
}

const singleOverviewMemo = new Map<string, CompactOverviewImage | null>();
const beforeAfterMemo = new Map<string, BeforeAfterOverviewSheet | null>();
const regionSheetMemo = new Map<string, RegionOverviewSheet | null>();
const multiCandidateSheetMemo = new Map<string, MultiCandidateOverviewSheet | null>();

/** Downsamples a single PNG preview to at most `maxEdge` on its longest side; returns null when already small or non-PNG. */
export function downsampleOverviewPng(
  dataUrl: string,
  maxEdge = GENERAL_IMAGE_OVERVIEW_SINGLE_MAX_EDGE,
): CompactOverviewImage | null {
  const key = `${maxEdge}|${dataUrl}`;
  const cached = memoGet(singleOverviewMemo, key);
  if (cached !== undefined) return cached;
  const decoded = decodePngDataUrlSync(dataUrl);
  if (!decoded || Math.max(decoded.width, decoded.height) <= maxEdge) {
    return memoSet(singleOverviewMemo, key, null);
  }
  const scale = maxEdge / Math.max(decoded.width, decoded.height);
  const width = Math.max(1, Math.round(decoded.width * scale));
  const height = Math.max(1, Math.round(decoded.height * scale));
  const pixels = downsampleRgba(decoded, width, height);
  return memoSet(singleOverviewMemo, key, Object.freeze({
    dataUrl: encodePngDataUrl(width, height, pixels),
    width,
    height,
  }));
}

/**
 * Composites BEFORE (left) and AFTER (right) previews into one side-by-side overview sheet.
 * When `keepNative` is true and both images fit within `GENERAL_IMAGE_OVERVIEW_NATIVE_MAX_EDGE`,
 * pixels stay 1:1 native in the single sheet so small photos keep 100% evidence without a second turn.
 */
export function buildBeforeAfterOverviewSheet(
  beforeDataUrl: string,
  afterDataUrl: string,
  options: Readonly<{ keepNative?: boolean; maxPanelEdge?: number }> = {},
): BeforeAfterOverviewSheet | null {
  const maxPanelEdge = options.maxPanelEdge ?? GENERAL_IMAGE_OVERVIEW_PANEL_MAX_EDGE;
  const keepNative = options.keepNative === true;
  const key = `${keepNative ? 1 : 0}|${maxPanelEdge}|${beforeDataUrl}|${afterDataUrl}`;
  const cached = memoGet(beforeAfterMemo, key);
  if (cached !== undefined) return cached;

  const before = decodePngDataUrlSync(beforeDataUrl);
  const after = decodePngDataUrlSync(afterDataUrl);
  if (!before || !after) return memoSet(beforeAfterMemo, key, null);
  const longest = Math.max(before.width, before.height, after.width, after.height);
  const native = keepNative && longest <= GENERAL_IMAGE_OVERVIEW_NATIVE_MAX_EDGE;
  const scale = native ? 1 : Math.min(1, maxPanelEdge / longest);
  const leftWidth = Math.max(1, Math.round(before.width * scale)), leftHeight = Math.max(1, Math.round(before.height * scale));
  const rightWidth = Math.max(1, Math.round(after.width * scale)), rightHeight = Math.max(1, Math.round(after.height * scale));
  const panelWidth = Math.max(leftWidth, rightWidth), panelHeight = Math.max(leftHeight, rightHeight);
  const leftPixels = downsampleRgba(before, leftWidth, leftHeight);
  const rightPixels = downsampleRgba(after, rightWidth, rightHeight);

  const width = panelWidth * 2 + GENERAL_IMAGE_OVERVIEW_DIVIDER_PX;
  const height = panelHeight + GENERAL_IMAGE_OVERVIEW_LABEL_BAND_PX;
  const canvas = new Uint8Array(width * height * 4);
  for (let i = 0; i < canvas.length; i += 4) {
    canvas[i] = 28;
    canvas[i + 1] = 28;
    canvas[i + 2] = 32;
    canvas[i + 3] = 255;
  }
  drawLabel(canvas, width, height, 'BEFORE', 4, 2);
  drawLabel(canvas, width, height, 'AFTER', panelWidth + GENERAL_IMAGE_OVERVIEW_DIVIDER_PX + 4, 2);
  blitOpaquePanel(canvas, width, leftPixels, leftWidth, leftHeight, Math.floor((panelWidth - leftWidth) / 2), GENERAL_IMAGE_OVERVIEW_LABEL_BAND_PX + Math.floor((panelHeight - leftHeight) / 2));
  blitOpaquePanel(canvas, width, rightPixels, rightWidth, rightHeight, panelWidth + GENERAL_IMAGE_OVERVIEW_DIVIDER_PX + Math.floor((panelWidth - rightWidth) / 2), GENERAL_IMAGE_OVERVIEW_LABEL_BAND_PX + Math.floor((panelHeight - rightHeight) / 2));

  return memoSet(beforeAfterMemo, key, Object.freeze({
    dataUrl: encodePngDataUrl(width, height, canvas),
    width,
    height,
    panelWidth,
    panelHeight,
    native: scale === 1 && keepNative,
  }));
}

/** Packs 2..4 region overlay previews into one compact labeled grid sheet (<= 512 px wide). */
export function buildRegionOverviewSheet(
  overlays: readonly Readonly<{ assetId: string; dataUrl: string }>[],
  maxCellEdge = GENERAL_IMAGE_OVERVIEW_PANEL_MAX_EDGE,
): RegionOverviewSheet | null {
  if (overlays.length < 2 || overlays.length > 4) return null;
  const key = `${maxCellEdge}|${overlays.map(item => `${item.assetId}:${item.dataUrl}`).join('|')}`;
  const cached = memoGet(regionSheetMemo, key);
  if (cached !== undefined) return cached;

  const decoded = overlays.map(item => decodePngDataUrlSync(item.dataUrl));
  if (decoded.some(img => img === null)) return memoSet(regionSheetMemo, key, null);
  const images = decoded as DecodedRgbaImage[];
  const first = images[0]!;
  const scale = Math.min(1, maxCellEdge / Math.max(first.width, first.height));
  const cellWidth = Math.max(1, Math.round(first.width * scale));
  const cellHeight = Math.max(1, Math.round(first.height * scale));
  const columns = 2;
  const rows = Math.ceil(images.length / columns);
  const cellFullHeight = cellHeight + GENERAL_IMAGE_OVERVIEW_LABEL_BAND_PX;
  const width = columns * cellWidth + (columns - 1) * GENERAL_IMAGE_OVERVIEW_DIVIDER_PX;
  const height = rows * cellFullHeight + (rows - 1) * GENERAL_IMAGE_OVERVIEW_DIVIDER_PX;
  const canvas = new Uint8Array(width * height * 4);
  for (let i = 0; i < canvas.length; i += 4) {
    canvas[i] = 28;
    canvas[i + 1] = 28;
    canvas[i + 2] = 32;
    canvas[i + 3] = 255;
  }
  for (let i = 0; i < images.length; i += 1) {
    const col = i % columns;
    const row = Math.floor(i / columns);
    const x = col * (cellWidth + GENERAL_IMAGE_OVERVIEW_DIVIDER_PX);
    const y = row * (cellFullHeight + GENERAL_IMAGE_OVERVIEW_DIVIDER_PX);
    const scaled = downsampleRgba(images[i]!, cellWidth, cellHeight);
    drawLabel(canvas, width, height, String(i + 1), x + 4, y + 2);
    blitOpaquePanel(canvas, width, scaled, cellWidth, cellHeight, x, y + GENERAL_IMAGE_OVERVIEW_LABEL_BAND_PX);
  }
  return memoSet(regionSheetMemo, key, Object.freeze({
    dataUrl: encodePngDataUrl(width, height, canvas),
    width,
    height,
    columns,
    rows,
    cellWidth,
    cellHeight,
    overlayIds: Object.freeze(overlays.map(item => item.assetId)),
  }));
}

/**
 * Packs ORIG plus 2..3 candidate previews (labelled A, B, C) into ONE compact 2x2 contact sheet
 * (<= 512 px wide) so a single critic call can rank all K candidates before requesting top-2 crops.
 */
export function buildMultiCandidateOverviewSheet(
  source: Readonly<{ assetId: string; dataUrl: string }>,
  candidates: readonly Readonly<{ label: 'A' | 'B' | 'C'; assetId: string; dataUrl: string }>[],
  maxCellEdge = GENERAL_IMAGE_OVERVIEW_PANEL_MAX_EDGE,
): MultiCandidateOverviewSheet | null {
  if (candidates.length < 2 || candidates.length > 3) return null;
  const key = `${maxCellEdge}|${source.assetId}:${source.dataUrl}|${candidates.map(c => `${c.label}:${c.assetId}:${c.dataUrl}`).join('|')}`;
  const cached = memoGet(multiCandidateSheetMemo, key);
  if (cached !== undefined) return cached;

  const decodedSource = decodePngDataUrlSync(source.dataUrl);
  const decodedCandidates = candidates.map(item => decodePngDataUrlSync(item.dataUrl));
  if (!decodedSource || decodedCandidates.some(img => img === null)) {
    return memoSet(multiCandidateSheetMemo, key, null);
  }
  const allEntries: Array<{
    label: 'ORIG' | 'A' | 'B' | 'C';
    assetId: string;
    role: 'source' | 'candidate';
    image: DecodedRgbaImage;
  }> = [
    { label: 'ORIG', assetId: source.assetId, role: 'source', image: decodedSource },
    ...candidates.map((item, idx) => ({
      label: item.label,
      assetId: item.assetId,
      role: 'candidate' as const,
      image: decodedCandidates[idx]!,
    })),
  ];

  const scale = Math.min(1, maxCellEdge / Math.max(decodedSource.width, decodedSource.height));
  const cellWidth = Math.max(1, Math.round(decodedSource.width * scale));
  const cellHeight = Math.max(1, Math.round(decodedSource.height * scale));
  const columns = 2;
  const rows = 2;
  const cellFullHeight = cellHeight + GENERAL_IMAGE_OVERVIEW_LABEL_BAND_PX;
  const width = columns * cellWidth + (columns - 1) * GENERAL_IMAGE_OVERVIEW_DIVIDER_PX;
  const height = rows * cellFullHeight + (rows - 1) * GENERAL_IMAGE_OVERVIEW_DIVIDER_PX;
  const canvas = new Uint8Array(width * height * 4);
  for (let i = 0; i < canvas.length; i += 4) {
    canvas[i] = 28;
    canvas[i + 1] = 28;
    canvas[i + 2] = 32;
    canvas[i + 3] = 255;
  }

  const panels: MultiCandidateOverviewPanel[] = [];
  for (let i = 0; i < allEntries.length; i += 1) {
    const entry = allEntries[i]!;
    const col = i % columns;
    const row = Math.floor(i / columns);
    const x = col * (cellWidth + GENERAL_IMAGE_OVERVIEW_DIVIDER_PX);
    const y = row * (cellFullHeight + GENERAL_IMAGE_OVERVIEW_DIVIDER_PX);
    const scaled = downsampleRgba(entry.image, cellWidth, cellHeight);
    drawLabel(canvas, width, height, entry.label, x + 4, y + 2);
    blitOpaquePanel(canvas, width, scaled, cellWidth, cellHeight, x, y + GENERAL_IMAGE_OVERVIEW_LABEL_BAND_PX);
    panels.push(Object.freeze({
      label: entry.label,
      assetId: entry.assetId,
      role: entry.role,
      col,
      row,
    }));
  }

  return memoSet(multiCandidateSheetMemo, key, Object.freeze({
    dataUrl: encodePngDataUrl(width, height, canvas),
    width,
    height,
    columns,
    rows,
    cellWidth,
    cellHeight,
    panels: Object.freeze(panels),
  }));
}
