import { CM, defaultExportPaper, EXPORT_PAPERS, PRINT_PPI, type ExportPaper } from './quickPresets';

export type PrintPaperId = ExportPaper;
export type PrintOrientation = 'portrait' | 'landscape';
export type PrintFitMode = 'fill' | 'fit' | 'exact';
export type PrintCopies = 1 | 2 | 4 | 9;
export type PrintUnit = 'cm' | 'in';

export const PRINT_COPIES_OPTIONS: readonly PrintCopies[] = [1, 2, 4, 9];
export const PRINT_SOFT_DPI = 150;
export const PRINT_MAX_DPI = PRINT_PPI;
export const MM_PER_INCH = 25.4;
export const MM_PER_CM = 10;
/** `gimpshop:` prefix so Erase Local Data clears it without any extra wiring. */
export const PRINT_LAST_USED_STORAGE_KEY = 'gimpshop:print-last-used:v1';

/** Last print choices kept on this device; orientation still turns with each photo. */
export interface PrintLastUsed {
  readonly paper: PrintPaperId;
  readonly mode: PrintFitMode;
  readonly copies: PrintCopies;
  readonly cutMarks: boolean;
  readonly marginMm?: number;
  readonly exactWidthMm?: number;
  readonly unit?: PrintUnit;
}

/** First-time default on a fresh device: Letter in Letter regions, A4 elsewhere, Fit with its margin. */
export function defaultPrintChoice(language?: string): PrintLastUsed {
  return {
    paper: defaultExportPaper(language),
    mode: 'fit',
    copies: 1,
    cutMarks: false,
  };
}

function parsePrintLastUsed(value: unknown): PrintLastUsed | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.paper !== 'string' || !Object.hasOwn(EXPORT_PAPERS, record.paper)) return null;
  if (record.mode !== 'fill' && record.mode !== 'fit' && record.mode !== 'exact') return null;
  if (typeof record.copies !== 'number' || !PRINT_COPIES_OPTIONS.includes(record.copies as PrintCopies)) return null;
  if (typeof record.cutMarks !== 'boolean') return null;

  const marginMm = typeof record.marginMm === 'number' && Number.isFinite(record.marginMm) && record.marginMm >= 0 && record.marginMm <= 150
    ? record.marginMm
    : undefined;
  const exactWidthMm = typeof record.exactWidthMm === 'number' && Number.isFinite(record.exactWidthMm) && record.exactWidthMm >= 5 && record.exactWidthMm <= 2000
    ? record.exactWidthMm
    : undefined;
  const unit = record.unit === 'cm' || record.unit === 'in' ? record.unit : undefined;

  return {
    paper: record.paper as PrintPaperId,
    mode: record.mode,
    copies: record.copies as PrintCopies,
    cutMarks: record.cutMarks,
    ...(marginMm !== undefined ? { marginMm } : {}),
    ...(exactWidthMm !== undefined ? { exactWidthMm } : {}),
    ...(unit !== undefined ? { unit } : {}),
  };
}

/** Reads the last print choice saved on this device, falling back cleanly to regional defaults when absent or invalid. */
export function loadLastPrintChoice(language?: string): PrintLastUsed {
  try {
    const raw = localStorage.getItem(PRINT_LAST_USED_STORAGE_KEY);
    if (raw) {
      const parsed = parsePrintLastUsed(JSON.parse(raw));
      if (parsed) return parsed;
    }
  } catch {
    // Missing, corrupt, or blocked storage falls back cleanly to regional defaults.
  }
  return defaultPrintChoice(language);
}

/** Saves the person's print choice on this device. Returns false without throwing if storage is blocked. */
export function saveLastPrintChoice(choice: PrintLastUsed): boolean {
  const parsed = parsePrintLastUsed(choice);
  if (!parsed) return false;
  try {
    localStorage.setItem(PRINT_LAST_USED_STORAGE_KEY, JSON.stringify(parsed));
    return true;
  } catch {
    return false;
  }
}

/** A single photo placement on the sheet, in exact millimetres from the sheet's top-left corner. */
export interface PrintCell {
  /** Clipped frame on the sheet (what actually prints). */
  readonly clipX: number;
  readonly clipY: number;
  readonly clipW: number;
  readonly clipH: number;
  /** Full unclipped photo box in sheet coordinates; extends past `clip*` when Fill or Exact crops edges. */
  readonly imgX: number;
  readonly imgY: number;
  readonly imgW: number;
  readonly imgH: number;
}

/** One thin corner cut mark segment in sheet millimetres. */
export interface PrintCutMark {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

/** A rectangular printed cell in sheet millimetres for corner cut-mark generation. */
export interface CutMarkRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface CornerCutMarkOptions {
  readonly gapMm?: number;
  readonly lengthMm?: number;
  readonly minLengthMm?: number;
  readonly edgeMarginMm?: number;
}

export interface PrintLayoutInput {
  readonly photoWidthPx: number;
  readonly photoHeightPx: number;
  readonly paper: PrintPaperId;
  readonly orientation: PrintOrientation;
  readonly mode: PrintFitMode;
  /** Outer margin in millimetres (used in `fit` mode). */
  readonly marginMm: number;
  /** Requested photo width in millimetres (used in `exact` mode; height derives from aspect ratio). */
  readonly exactWidthMm: number;
  readonly copies: PrintCopies;
  readonly cutMarks: boolean;
}

export interface PrintLayout {
  readonly sheetWidthMm: number;
  readonly sheetHeightMm: number;
  readonly cols: number;
  readonly rows: number;
  readonly cells: readonly PrintCell[];
  /** Physical size of one printed photo box (the visible clipped area on the sheet) in mm. */
  readonly printWidthMm: number;
  readonly printHeightMm: number;
  /** Full scaled photo width & height in mm (larger than `print*` when Fill crops edges). */
  readonly photoDrawnWidthMm: number;
  readonly photoDrawnHeightMm: number;
  /** True when Fill or an oversized Exact size trims part of the photo. */
  readonly isCropped: boolean;
  /** True in Exact mode when the requested print(s) extend outside the paper sheet. */
  readonly overflowsPaper: boolean;
  /** Source dots per inch on the paper (before the 300 dpi print cap). */
  readonly effectiveDpi: number;
  /** True below 150 dpi, where a print held in the hand starts to look soft. */
  readonly isSoft: boolean;
  /** Pixel dimensions to render for printing: at most 300 dpi and never upscaled past the source photo. */
  readonly targetPixels: { readonly width: number; readonly height: number };
  /** Thin corner cut marks that sit inside the sheet outside each printed frame. */
  readonly cutMarks: readonly PrintCutMark[];
  /** Whether cut marks have room on the sheet around the printed area. */
  readonly canShowCutMarks: boolean;
}

const CUT_MARK_GAP_MM = 1.5;
const CUT_MARK_LENGTH_MM = 3;
const MULTI_FILL_CUT_MARGIN_MM = 5;
const MULTI_FILL_CUT_GAP_MM = 6;
const CROP_EPSILON_MM = 0.05;

export function unitToMm(value: number, unit: PrintUnit): number {
  return unit === 'cm' ? value * MM_PER_CM : value * MM_PER_INCH;
}

export function mmToUnit(mm: number, unit: PrintUnit): number {
  return unit === 'cm' ? mm / MM_PER_CM : mm / MM_PER_INCH;
}

/** Natural measurement unit for a paper entry in `EXPORT_PAPERS`. */
export function paperUnit(paper: PrintPaperId): PrintUnit {
  return EXPORT_PAPERS[paper].perInch === CM ? 'cm' : 'in';
}

/** Exact sheet dimensions in millimetres for a paper size and orientation. */
export function paperSizeMm(paper: PrintPaperId, orientation: PrintOrientation): { readonly widthMm: number; readonly heightMm: number } {
  const { perInch, sides: [short, long] } = EXPORT_PAPERS[paper];
  const factor = perInch === CM ? MM_PER_CM : MM_PER_INCH;
  const shortMm = Math.round(short * factor * 1000) / 1000;
  const longMm = Math.round(long * factor * 1000) / 1000;
  return orientation === 'landscape'
    ? { widthMm: longMm, heightMm: shortMm }
    : { widthMm: shortMm, heightMm: longMm };
}

/**
 * Turns the paper to match the photo. For 2 on one sheet, flips the sheet so each half keeps the
 * photo's own shape (for example, two landscape photos stacked on portrait A4).
 */
export function defaultPrintOrientation(photoWidthPx: number, photoHeightPx: number, copies: PrintCopies = 1): PrintOrientation {
  const photoLandscape = photoWidthPx > photoHeightPx;
  if (copies === 2) {
    return photoLandscape ? 'portrait' : 'landscape';
  }
  return photoLandscape ? 'landscape' : 'portrait';
}

/** Default margin in mm for Fit mode: 10 mm for metric papers, 0.5 in (12.7 mm) for inch papers. */
export function defaultMarginMm(paper: PrintPaperId): number {
  return paperUnit(paper) === 'cm' ? 10 : 0.5 * MM_PER_INCH;
}

/** Largest sensible margin in mm for the current sheet so the printable area stays usable. */
export function maxMarginMm(sheetWidthMm: number, sheetHeightMm: number): number {
  return Math.max(0, Math.floor(Math.min(sheetWidthMm, sheetHeightMm) * 0.25));
}

function gridForCopies(copies: PrintCopies, sheetWidthMm: number, sheetHeightMm: number): { readonly cols: number; readonly rows: number } {
  if (copies === 1) return { cols: 1, rows: 1 };
  if (copies === 2) return sheetWidthMm >= sheetHeightMm ? { cols: 2, rows: 1 } : { cols: 1, rows: 2 };
  if (copies === 4) return { cols: 2, rows: 2 };
  return { cols: 3, rows: 3 };
}

function clampRectToSheet(
  x: number,
  y: number,
  w: number,
  h: number,
  sheetW: number,
  sheetH: number,
): { readonly x: number; readonly y: number; readonly w: number; readonly h: number } {
  const x0 = Math.max(0, Math.min(sheetW, x));
  const y0 = Math.max(0, Math.min(sheetH, y));
  const x1 = Math.max(x0, Math.min(sheetW, x + w));
  const y1 = Math.max(y0, Math.min(sheetH, y + h));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/**
 * Generates deduplicated corner cut marks around printed cells that never cross into neighbouring cells.
 * Shared by both Print (`computePrintLayout`) and Passport print sheets (`computePassportSheetLayout`).
 */
export function buildCornerCutMarks(
  rects: readonly CutMarkRect[],
  sheetW: number,
  sheetH: number,
  options: CornerCutMarkOptions = {},
): PrintCutMark[] {
  const gapMm = options.gapMm ?? CUT_MARK_GAP_MM;
  const lengthMm = options.lengthMm ?? CUT_MARK_LENGTH_MM;
  const minLengthMm = options.minLengthMm ?? 0.8;
  const edgeMarginMm = options.edgeMarginMm ?? gapMm;
  const marks: PrintCutMark[] = [];
  const seen = new Set<string>();
  const pushSegment = (x1: number, y1: number, x2: number, y2: number) => {
    const cx1 = Math.max(0, Math.min(sheetW, x1));
    const cy1 = Math.max(0, Math.min(sheetH, y1));
    const cx2 = Math.max(0, Math.min(sheetW, x2));
    const cy2 = Math.max(0, Math.min(sheetH, y2));
    if (Math.hypot(cx2 - cx1, cy2 - cy1) < minLengthMm) return;
    // Normalize direction so identical gutter marks shared by neighbouring cells deduplicate cleanly.
    const ordered = cx1 < cx2 || (cx1 === cx2 && cy1 <= cy2)
      ? { x1: cx1, y1: cy1, x2: cx2, y2: cy2 }
      : { x1: cx2, y1: cy2, x2: cx1, y2: cy1 };
    const key = `${ordered.x1.toFixed(2)},${ordered.y1.toFixed(2)},${ordered.x2.toFixed(2)},${ordered.y2.toFixed(2)}`;
    if (seen.has(key)) return;
    seen.add(key);
    marks.push(ordered);
  };

  // Keep every cut mark at least `gapMm` away from any neighbouring photo cell.
  const pushHorizontal = (cornerX: number, y: number, dir: -1 | 1) => {
    const startX = cornerX + dir * gapMm;
    let endX = startX + dir * lengthMm;
    for (const other of rects) {
      if (y < other.y - CROP_EPSILON_MM || y > other.y + other.height + CROP_EPSILON_MM) continue;
      if (dir === -1 && other.x + other.width <= cornerX + CROP_EPSILON_MM) {
        endX = Math.max(endX, other.x + other.width + gapMm);
      } else if (dir === 1 && other.x >= cornerX - CROP_EPSILON_MM) {
        endX = Math.min(endX, other.x - gapMm);
      }
    }
    if ((dir === -1 && startX > endX) || (dir === 1 && endX > startX)) {
      pushSegment(startX, y, endX, y);
    }
  };

  const pushVertical = (x: number, cornerY: number, dir: -1 | 1) => {
    const startY = cornerY + dir * gapMm;
    let endY = startY + dir * lengthMm;
    for (const other of rects) {
      if (x < other.x - CROP_EPSILON_MM || x > other.x + other.width + CROP_EPSILON_MM) continue;
      if (dir === -1 && other.y + other.height <= cornerY + CROP_EPSILON_MM) {
        endY = Math.max(endY, other.y + other.height + gapMm);
      } else if (dir === 1 && other.y >= cornerY - CROP_EPSILON_MM) {
        endY = Math.min(endY, other.y - gapMm);
      }
    }
    if ((dir === -1 && startY > endY) || (dir === 1 && endY > startY)) {
      pushSegment(x, startY, x, endY);
    }
  };

  for (const rect of rects) {
    const left = rect.x;
    const top = rect.y;
    const right = rect.x + rect.width;
    const bottom = rect.y + rect.height;

    if (left > edgeMarginMm) {
      pushHorizontal(left, top, -1);
      pushHorizontal(left, bottom, -1);
    }
    if (right < sheetW - edgeMarginMm) {
      pushHorizontal(right, top, 1);
      pushHorizontal(right, bottom, 1);
    }
    if (top > edgeMarginMm) {
      pushVertical(left, top, -1);
      pushVertical(right, top, -1);
    }
    if (bottom < sheetH - edgeMarginMm) {
      pushVertical(left, bottom, 1);
      pushVertical(right, bottom, 1);
    }
  }

  return marks;
}

function buildCutMarks(cells: readonly PrintCell[], sheetW: number, sheetH: number): PrintCutMark[] {
  return buildCornerCutMarks(
    cells.map((cell) => ({ x: cell.clipX, y: cell.clipY, width: cell.clipW, height: cell.clipH })),
    sheetW,
    sheetH,
  );
}

/** Computes exact physical layout in millimetres for both the on-screen preview and the printed sheet. */
export function computePrintLayout(input: PrintLayoutInput): PrintLayout {
  const safeW = Math.max(1, input.photoWidthPx);
  const safeH = Math.max(1, input.photoHeightPx);
  const aspect = safeW / safeH;
  const { widthMm: sheetWidthMm, heightMm: sheetHeightMm } = paperSizeMm(input.paper, input.orientation);
  const { cols, rows } = gridForCopies(input.copies, sheetWidthMm, sheetHeightMm);

  const cells: PrintCell[] = [];
  let printWidthMm = 0;
  let printHeightMm = 0;
  let photoDrawnWidthMm = 0;
  let photoDrawnHeightMm = 0;
  let isCropped = false;
  let overflowsPaper = false;

  if (input.mode === 'fill') {
    const useCutRoom = input.copies > 1 && input.cutMarks;
    const outer = useCutRoom ? MULTI_FILL_CUT_MARGIN_MM : 0;
    const gap = useCutRoom ? MULTI_FILL_CUT_GAP_MM : 0;
    const cellW = Math.max(1, (sheetWidthMm - outer * 2 - gap * (cols - 1)) / cols);
    const cellH = Math.max(1, (sheetHeightMm - outer * 2 - gap * (rows - 1)) / rows);
    const scale = Math.max(cellW / safeW, cellH / safeH);
    photoDrawnWidthMm = safeW * scale;
    photoDrawnHeightMm = safeH * scale;
    printWidthMm = cellW;
    printHeightMm = cellH;
    isCropped = photoDrawnWidthMm - cellW > CROP_EPSILON_MM || photoDrawnHeightMm - cellH > CROP_EPSILON_MM;

    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        const clipX = outer + c * (cellW + gap);
        const clipY = outer + r * (cellH + gap);
        cells.push({
          clipX,
          clipY,
          clipW: cellW,
          clipH: cellH,
          imgX: clipX + (cellW - photoDrawnWidthMm) / 2,
          imgY: clipY + (cellH - photoDrawnHeightMm) / 2,
          imgW: photoDrawnWidthMm,
          imgH: photoDrawnHeightMm,
        });
      }
    }
  } else if (input.mode === 'fit') {
    const margin = Math.max(0, Math.min(maxMarginMm(sheetWidthMm, sheetHeightMm), input.marginMm));
    const gap = input.copies > 1 ? (input.cutMarks ? Math.max(6, Math.min(margin, 8)) : Math.min(margin, 4)) : 0;
    const availW = Math.max(1, sheetWidthMm - margin * 2 - gap * (cols - 1));
    const availH = Math.max(1, sheetHeightMm - margin * 2 - gap * (rows - 1));
    const cellW = availW / cols;
    const cellH = availH / rows;
    const scale = Math.min(cellW / safeW, cellH / safeH);
    photoDrawnWidthMm = safeW * scale;
    photoDrawnHeightMm = safeH * scale;
    printWidthMm = photoDrawnWidthMm;
    printHeightMm = photoDrawnHeightMm;

    // Centre the whole block tightly so multiple copies have even gaps between their printed edges.
    const blockW = cols * photoDrawnWidthMm + (cols - 1) * gap;
    const blockH = rows * photoDrawnHeightMm + (rows - 1) * gap;
    const startX = (sheetWidthMm - blockW) / 2;
    const startY = (sheetHeightMm - blockH) / 2;

    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        const x = startX + c * (photoDrawnWidthMm + gap);
        const y = startY + r * (photoDrawnHeightMm + gap);
        cells.push({
          clipX: x,
          clipY: y,
          clipW: photoDrawnWidthMm,
          clipH: photoDrawnHeightMm,
          imgX: x,
          imgY: y,
          imgW: photoDrawnWidthMm,
          imgH: photoDrawnHeightMm,
        });
      }
    }
  } else {
    // Exact physical width/height (aspect locked).
    const requestedW = Math.max(5, Number.isFinite(input.exactWidthMm) ? input.exactWidthMm : 100);
    const requestedH = requestedW / aspect;
    photoDrawnWidthMm = requestedW;
    photoDrawnHeightMm = requestedH;
    const gap = input.copies > 1 ? (input.cutMarks ? 6 : 4) : 0;
    const blockW = cols * requestedW + (cols - 1) * gap;
    const blockH = rows * requestedH + (rows - 1) * gap;
    overflowsPaper = blockW > sheetWidthMm + CROP_EPSILON_MM || blockH > sheetHeightMm + CROP_EPSILON_MM;
    isCropped = overflowsPaper;
    const startX = (sheetWidthMm - blockW) / 2;
    const startY = (sheetHeightMm - blockH) / 2;

    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        const imgX = startX + c * (requestedW + gap);
        const imgY = startY + r * (requestedH + gap);
        const clipped = clampRectToSheet(imgX, imgY, requestedW, requestedH, sheetWidthMm, sheetHeightMm);
        cells.push({
          clipX: clipped.x,
          clipY: clipped.y,
          clipW: clipped.w,
          clipH: clipped.h,
          imgX,
          imgY,
          imgW: requestedW,
          imgH: requestedH,
        });
      }
    }
    printWidthMm = requestedW;
    printHeightMm = requestedH;
  }

  const effectiveDpi = safeW / (photoDrawnWidthMm / MM_PER_INCH);
  const isSoft = effectiveDpi < PRINT_SOFT_DPI;

  // Send only as many pixels as 300 dpi needs, never larger, never upscaled beyond source pixels.
  const scaleToMaxDpi = Math.min(1, ((photoDrawnWidthMm / MM_PER_INCH) * PRINT_MAX_DPI) / safeW);
  const targetPixels = {
    width: Math.max(1, Math.min(safeW, Math.round(safeW * scaleToMaxDpi))),
    height: Math.max(1, Math.min(safeH, Math.round(safeH * scaleToMaxDpi))),
  };

  const potentialMarks = buildCutMarks(cells, sheetWidthMm, sheetHeightMm);
  const canShowCutMarks = input.copies > 1 || potentialMarks.length > 0;
  const cutMarks = input.cutMarks ? potentialMarks : [];

  return {
    sheetWidthMm,
    sheetHeightMm,
    cols,
    rows,
    cells,
    printWidthMm,
    printHeightMm,
    photoDrawnWidthMm,
    photoDrawnHeightMm,
    isCropped,
    overflowsPaper,
    effectiveDpi,
    isSoft,
    targetPixels,
    cutMarks,
    canShowCutMarks,
  };
}

/** Rounds a DPI figure cleanly for human reading (nearest 10 above 50, exact below). */
export function roundedPrintDpi(dpi: number): number {
  if (dpi >= 50) return Math.round(dpi / 10) * 10;
  return Math.max(1, Math.round(dpi));
}

/** Formats a physical size pair like "10 × 15 cm" or "4 × 6 in" with at most one decimal place. */
export function formatPhysicalSize(widthMm: number, heightMm: number, unit: PrintUnit): string {
  const fmt = (mm: number) => {
    const val = Math.round(mmToUnit(mm, unit) * 10) / 10;
    return Number.isInteger(val) ? val.toString() : val.toFixed(1);
  };
  return `${fmt(widthMm)} × ${fmt(heightMm)} ${unit}`;
}

/** Plain-language sharpness summary, verdict first, warning kindly below 150 dots per inch. */
export function printSharpnessCopy(effectiveDpi: number): { readonly text: string; readonly isSoft: boolean } {
  const shown = roundedPrintDpi(effectiveDpi);
  if (effectiveDpi >= PRINT_MAX_DPI || shown >= PRINT_MAX_DPI) {
    return { text: `Sharp at this size · ${PRINT_MAX_DPI.toString()} dots per inch`, isSoft: false };
  }
  if (effectiveDpi >= PRINT_SOFT_DPI) {
    return { text: `Good at this size · about ${shown.toString()} dots per inch`, isSoft: false };
  }
  return {
    text: `Soft at this size · about ${shown.toString()} dots per inch. A smaller print looks sharper.`,
    isSoft: true,
  };
}

/** Exact `@page` and `@media print` rules so browsers print only the sheet at its true paper size. */
export function buildPrintPageCss(sheetWidthMm: number, sheetHeightMm: number): string {
  const w = `${sheetWidthMm.toFixed(2)}mm`;
  const h = `${sheetHeightMm.toFixed(2)}mm`;
  return `@page {
  size: ${w} ${h};
  margin: 0;
}
@media screen {
  [data-print-sheet="true"] {
    display: none !important;
  }
}
@media print {
  html, body {
    width: ${w} !important;
    height: ${h} !important;
    margin: 0 !important;
    padding: 0 !important;
    background: #ffffff !important;
    overflow: hidden !important;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }
  body > :not([data-print-sheet="true"]) {
    display: none !important;
  }
  [data-print-sheet="true"] {
    display: block !important;
    position: fixed !important;
    left: 0 !important;
    top: 0 !important;
    width: ${w} !important;
    height: ${h} !important;
    margin: 0 !important;
    padding: 0 !important;
    overflow: hidden !important;
    background: #ffffff !important;
    page-break-after: avoid !important;
    break-after: avoid !important;
  }
}`;
}
