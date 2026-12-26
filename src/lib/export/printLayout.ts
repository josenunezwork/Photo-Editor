import { CM, defaultExportPaper, EXPORT_PAPERS, PRINT_PPI, type ExportPaper } from './quickPresets';

export type PrintPaperId = ExportPaper;
export type PrintOrientation = 'portrait' | 'landscape';
export type PrintFitMode = 'fill' | 'fit' | 'exact';
export type PrintCopies = 1 | 2 | 4 | 6 | 9 | 'fill-sheet';
export type PrintUnit = 'cm' | 'in';

export const PRINT_COPIES_OPTIONS: readonly PrintCopies[] = [1, 2, 4, 6, 9, 'fill-sheet'];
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
  readonly exactHeightMm?: number;
  readonly exactPresetId?: string;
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

function isValidCopies(value: unknown): value is PrintCopies {
  return value === 'fill-sheet' || (typeof value === 'number' && PRINT_COPIES_OPTIONS.includes(value as PrintCopies));
}

function parsePrintLastUsed(value: unknown): PrintLastUsed | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.paper !== 'string' || !Object.hasOwn(EXPORT_PAPERS, record.paper)) return null;
  if (record.mode !== 'fill' && record.mode !== 'fit' && record.mode !== 'exact') return null;
  if (!isValidCopies(record.copies)) return null;
  if (typeof record.cutMarks !== 'boolean') return null;

  const marginMm = typeof record.marginMm === 'number' && Number.isFinite(record.marginMm) && record.marginMm >= 0 && record.marginMm <= 150
    ? record.marginMm
    : undefined;
  const exactWidthMm = typeof record.exactWidthMm === 'number' && Number.isFinite(record.exactWidthMm) && record.exactWidthMm >= 5 && record.exactWidthMm <= 2000
    ? record.exactWidthMm
    : undefined;
  const exactHeightMm = typeof record.exactHeightMm === 'number' && Number.isFinite(record.exactHeightMm) && record.exactHeightMm >= 5 && record.exactHeightMm <= 2000
    ? record.exactHeightMm
    : undefined;
  const exactPresetId = typeof record.exactPresetId === 'string' && record.exactPresetId.length > 0 && record.exactPresetId.length <= 40
    ? record.exactPresetId
    : undefined;
  const unit = record.unit === 'cm' || record.unit === 'in' ? record.unit : undefined;

  return {
    paper: record.paper as PrintPaperId,
    mode: record.mode,
    copies: record.copies,
    cutMarks: record.cutMarks,
    ...(marginMm !== undefined ? { marginMm } : {}),
    ...(exactWidthMm !== undefined ? { exactWidthMm } : {}),
    ...(exactHeightMm !== undefined ? { exactHeightMm } : {}),
    ...(exactPresetId !== undefined ? { exactPresetId } : {}),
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

/** One thin corner cut mark segment in sheet millimetres. */
export interface PrintCutMark {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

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

/** Formats a physical size pair like "10 × 15 cm" or "4 × 6 in" with at most one decimal place. */
export function formatPhysicalSize(widthMm: number, heightMm: number, unit: PrintUnit): string {
  const fmt = (mm: number) => {
    const val = Math.round(mmToUnit(mm, unit) * 10) / 10;
    return Number.isInteger(val) ? val.toString() : val.toFixed(1);
  };
  return `${fmt(widthMm)} × ${fmt(heightMm)} ${unit}`;
}

/** Exact `@page` and `@media print` rules so browsers print only the multi-page sheet(s) at their true paper size. */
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
    margin: 0 !important;
    padding: 0 !important;
    background: #ffffff !important;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }
  body > :not([data-print-sheet="true"]) {
    display: none !important;
  }
  [data-print-sheet="true"] {
    display: block !important;
    position: static !important;
    margin: 0 !important;
    padding: 0 !important;
    background: #ffffff !important;
  }
  [data-print-page] {
    position: relative !important;
    width: ${w} !important;
    height: ${h} !important;
    overflow: hidden !important;
    background: #ffffff !important;
    page-break-after: always !important;
    break-after: page !important;
  }
  [data-print-page]:last-child {
    page-break-after: avoid !important;
    break-after: avoid !important;
  }
}`;
}
