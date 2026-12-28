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

export interface PrintCutMark {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

export function defaultPrintChoice(language?: string): PrintLastUsed {
  return { paper: defaultExportPaper(language), mode: 'fit', copies: 1, cutMarks: false };
}

const finiteIn = (v: unknown, lo: number, hi: number): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : undefined;

function parsePrintLastUsed(value: unknown): PrintLastUsed | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const r = value as Record<string, unknown>;
  if (typeof r.paper !== 'string' || !Object.hasOwn(EXPORT_PAPERS, r.paper)) return null;
  if (r.mode !== 'fill' && r.mode !== 'fit' && r.mode !== 'exact') return null;
  if (r.copies !== 'fill-sheet' && (typeof r.copies !== 'number' || !PRINT_COPIES_OPTIONS.includes(r.copies as PrintCopies))) return null;
  if (typeof r.cutMarks !== 'boolean') return null;
  const marginMm = finiteIn(r.marginMm, 0, 150);
  const exactWidthMm = finiteIn(r.exactWidthMm, 5, 2000);
  const exactHeightMm = finiteIn(r.exactHeightMm, 5, 2000);
  const exactPresetId = typeof r.exactPresetId === 'string' && r.exactPresetId.length > 0 && r.exactPresetId.length <= 40 ? r.exactPresetId : undefined;
  const unit = r.unit === 'cm' || r.unit === 'in' ? r.unit : undefined;
  return {
    paper: r.paper as PrintPaperId,
    mode: r.mode,
    copies: r.copies as PrintCopies,
    cutMarks: r.cutMarks,
    ...(marginMm !== undefined ? { marginMm } : {}),
    ...(exactWidthMm !== undefined ? { exactWidthMm } : {}),
    ...(exactHeightMm !== undefined ? { exactHeightMm } : {}),
    ...(exactPresetId !== undefined ? { exactPresetId } : {}),
    ...(unit !== undefined ? { unit } : {}),
  };
}

/** Reads the last print choice saved on this device, falling back to regional defaults when absent or invalid. */
export function loadLastPrintChoice(language?: string): PrintLastUsed {
  try {
    const raw = localStorage.getItem(PRINT_LAST_USED_STORAGE_KEY);
    const parsed = raw ? parsePrintLastUsed(JSON.parse(raw)) : null;
    if (parsed) return parsed;
  } catch {
    // Missing, corrupt, or blocked storage falls back cleanly.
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

/** At fewer pixels to the inch a size is one for screens, whatever inches it comes to. */
const MADE_FOR_PAPER_PPI = 150;

/** The paper a picture was made for, when its own size in inches is one: a card made as A5 is printed as A5. */
export function paperMadeFor({ dpi, height, width }: { readonly dpi: number; readonly height: number; readonly width: number }): PrintPaperId | null {
  if (!(dpi >= MADE_FOR_PAPER_PPI)) return null;
  const short = Math.min(width, height) / dpi * MM_PER_INCH, long = Math.max(width, height) / dpi * MM_PER_INCH;
  const near = (a: number, b: number) => Math.abs(a - b) <= 1;
  return (Object.keys(EXPORT_PAPERS) as PrintPaperId[]).find((paper) => {
    const { heightMm, widthMm } = paperSizeMm(paper, 'portrait');
    return near(short, widthMm) && near(long, heightMm);
  }) ?? null;
}

export const unitToMm = (value: number, unit: PrintUnit): number => value * (unit === 'cm' ? MM_PER_CM : MM_PER_INCH);
export const mmToUnit = (mm: number, unit: PrintUnit): number => mm / (unit === 'cm' ? MM_PER_CM : MM_PER_INCH);
export const paperUnit = (paper: PrintPaperId): PrintUnit => (EXPORT_PAPERS[paper].perInch === CM ? 'cm' : 'in');

export function paperSizeMm(paper: PrintPaperId, orientation: PrintOrientation): { readonly widthMm: number; readonly heightMm: number } {
  const { perInch, sides: [short, long] } = EXPORT_PAPERS[paper];
  const f = perInch === CM ? MM_PER_CM : MM_PER_INCH;
  const s = Math.round(short * f * 1000) / 1000;
  const l = Math.round(long * f * 1000) / 1000;
  return orientation === 'landscape' ? { widthMm: l, heightMm: s } : { widthMm: s, heightMm: l };
}

/** Turns the paper to match the photo; flips for 2-up so each half keeps the photo's shape. */
export function defaultPrintOrientation(photoWidthPx: number, photoHeightPx: number, copies: PrintCopies = 1): PrintOrientation {
  const landscape = photoWidthPx > photoHeightPx;
  return (copies === 2 ? !landscape : landscape) ? 'landscape' : 'portrait';
}

export const defaultMarginMm = (paper: PrintPaperId): number => (paperUnit(paper) === 'cm' ? 10 : 0.5 * MM_PER_INCH);
export const maxMarginMm = (w: number, h: number): number => Math.max(0, Math.floor(Math.min(w, h) * 0.25));

export function formatPhysicalSize(widthMm: number, heightMm: number, unit: PrintUnit): string {
  const fmt = (mm: number) => {
    const val = Math.round(mmToUnit(mm, unit) * 10) / 10;
    return Number.isInteger(val) ? val.toString() : val.toFixed(1);
  };
  return `${fmt(widthMm)} × ${fmt(heightMm)} ${unit}`;
}

export interface CutMarkRect {
  readonly x: number; readonly y: number; readonly w: number; readonly h: number;
  /** Where the ink ends when it runs past the cut; marks start outside it. */
  readonly bleedRect?: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
}

const CUT_EPS_MM = 0.05;

/** Corner cut marks around printed photos, in sheet millimetres: each once, and never over a neighbouring photo. */
export function buildCornerCutMarks(
  rects: readonly CutMarkRect[], sheetW: number, sheetH: number,
  { gapMm = 1.5, lengthMm = 3.5, minLengthMm = 0.8, edgeMarginMm = gapMm }: {
    readonly gapMm?: number; readonly lengthMm?: number; readonly minLengthMm?: number; readonly edgeMarginMm?: number;
  } = {},
): PrintCutMark[] {
  const marks: PrintCutMark[] = [], seen = new Set<string>();
  const add = (x1: number, y1: number, x2: number, y2: number) => {
    const a = Math.max(0, Math.min(sheetW, x1)), b = Math.max(0, Math.min(sheetH, y1));
    const c = Math.max(0, Math.min(sheetW, x2)), d = Math.max(0, Math.min(sheetH, y2));
    if (Math.hypot(c - a, d - b) < minLengthMm) return;
    const m = a < c || (a === c && b <= d) ? { x1: a, y1: b, x2: c, y2: d } : { x1: c, y1: d, x2: a, y2: b };
    const k = `${m.x1.toFixed(2)},${m.y1.toFixed(2)},${m.x2.toFixed(2)},${m.y2.toFixed(2)}`;
    if (!seen.has(k)) { seen.add(k); marks.push(m); }
  };
  const clipAxis = (trimPos: number, bleedEdge: number, perp: number, dir: -1 | 1, horiz: boolean) => {
    const start = bleedEdge + dir * gapMm;
    let end = start + dir * lengthMm;
    for (const o of rects) {
      const ob = o.bleedRect ?? o;
      const [p0, p1, a0, a1] = horiz ? [ob.y, ob.y + ob.h, ob.x, ob.x + ob.w] : [ob.x, ob.x + ob.w, ob.y, ob.y + ob.h];
      if (perp < p0 - CUT_EPS_MM || perp > p1 + CUT_EPS_MM) continue;
      if (dir === -1 && a1 <= trimPos + CUT_EPS_MM) end = Math.max(end, a1 + gapMm);
      else if (dir === 1 && a0 >= trimPos - CUT_EPS_MM) end = Math.min(end, a0 - gapMm);
    }
    if ((dir === -1 && start > end) || (dir === 1 && end > start)) {
      if (horiz) add(start, perp, end, perp); else add(perp, start, perp, end);
    }
  };
  for (const r of rects) {
    const b = r.bleedRect ?? r, right = r.x + r.w, bottom = r.y + r.h;
    if (b.x > edgeMarginMm) { clipAxis(r.x, b.x, r.y, -1, true); clipAxis(r.x, b.x, bottom, -1, true); }
    if (b.x + b.w < sheetW - edgeMarginMm) { clipAxis(right, b.x + b.w, r.y, 1, true); clipAxis(right, b.x + b.w, bottom, 1, true); }
    if (b.y > edgeMarginMm) { clipAxis(r.y, b.y, r.x, -1, false); clipAxis(r.y, b.y, right, -1, false); }
    if (b.y + b.h < sheetH - edgeMarginMm) { clipAxis(bottom, b.y + b.h, r.x, 1, false); clipAxis(bottom, b.y + b.h, right, 1, false); }
  }
  return marks;
}

/** Exact `@page` and `@media print` rules so browsers print only the physical sheet(s) at true paper size. */
export function buildPrintPageCss(sheetWidthMm: number, sheetHeightMm: number): string {
  const w = `${sheetWidthMm.toFixed(2)}mm`;
  const h = `${sheetHeightMm.toFixed(2)}mm`;
  return `@page { size: ${w} ${h}; margin: 0; }
@media screen { [data-print-sheet="true"] { display: none !important; } }
@media print {
  html, body { margin: 0 !important; padding: 0 !important; background: #ffffff !important; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
  body > :not([data-print-sheet="true"]) { display: none !important; }
  [data-print-sheet="true"] { display: block !important; position: static !important; margin: 0 !important; padding: 0 !important; background: #ffffff !important; }
  [data-print-page] { position: relative !important; width: ${w} !important; height: ${h} !important; overflow: hidden !important; background: #ffffff !important; page-break-after: always !important; break-after: page !important; }
  [data-print-page]:last-child { page-break-after: avoid !important; break-after: avoid !important; }
}`;
}
