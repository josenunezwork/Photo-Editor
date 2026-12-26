import {
  defaultMarginMm,
  defaultPrintOrientation,
  formatPhysicalSize,
  maxMarginMm,
  MM_PER_CM,
  MM_PER_INCH,
  mmToUnit,
  paperSizeMm,
  paperUnit,
  PRINT_MAX_DPI,
  type PrintCopies,
  type PrintCutMark,
  type PrintFitMode,
  type PrintOrientation,
  type PrintPaperId,
  type PrintUnit,
} from './printLayout';
import { EXPORT_PAPERS, orderedExportPapers, usesLetterPaper } from './quickPresets';

export const PRINT_BLEED_MM = 3;
export const PRINT_SHARP_PPI = 250;
export const PRINT_GOOD_PPI = 200;
export const PRINT_ARMS_LENGTH_PPI = 150;
const CROP_MARK_OFFSET_MM = 2, CROP_MARK_LEN_MM = 5;
export const PRINT_BLEED_SLUG_MM = CROP_MARK_OFFSET_MM + CROP_MARK_LEN_MM + 2;

const EPS = 0.05, CUT_GAP = 1.5, CUT_LEN = 3.5;

export type PrintSheetId = PrintPaperId | 'square-15' | 'square-20' | 'square-8-in' | 'custom';
export type PrintArrangement = 'single' | 'copies' | 'pack' | 'contact';
export type PrintCopiesChoice = PrintCopies;
export type PrintPaperStock = 'glossy' | 'matt' | 'plain';
export type PrintSharpnessTier = 'sharp' | 'arms-length' | 'too-small';

export interface PrintSheetDescriptor { readonly id: PrintSheetId; readonly name: string; readonly widthMm: number; readonly heightMm: number; readonly unit: PrintUnit; }
export interface PrintSizePreset { readonly id: string; readonly label: string; readonly shortMm: number; readonly longMm: number; readonly unit: PrintUnit; readonly matchingSheet?: PrintSheetId; }
export interface ContactSheetPreset { readonly id: string; readonly label: string; readonly cols: number; readonly rows: number; }
export interface PrintPhotoItem { readonly id: string; readonly name: string; readonly widthPx: number; readonly heightPx: number; }
export interface PrintCropOffset { readonly x: number; readonly y: number; }
export interface RectMm { readonly x: number; readonly y: number; readonly w: number; readonly h: number; }
export interface PrintPlacedCell {
  readonly cellId: string; readonly photoId: string; readonly photoName: string;
  readonly trimRect: RectMm; readonly requestedTrimRect?: RectMm; readonly bleedRect: RectMm; readonly imgRect: RectMm;
  readonly rotationDeg: 0 | 90; readonly cropOffset: PrintCropOffset; readonly isCropped: boolean; readonly effectiveDpi: number;
  readonly targetBleedPixels: { readonly width: number; readonly height: number };
  readonly caption?: { readonly text: string; readonly x: number; readonly y: number; readonly w: number; readonly h: number; readonly fontSizePt: number };
}
export interface PrintPagePlan {
  readonly pageIndex: number; readonly mediaWidthMm: number; readonly mediaHeightMm: number;
  readonly trimBox: RectMm; readonly bleedBox: RectMm; readonly printerMarginMm: number;
  readonly cells: readonly PrintPlacedCell[]; readonly cutMarks: readonly PrintCutMark[];
  readonly header?: { readonly text: string; readonly x: number; readonly y: number; readonly w: number; readonly fontSizePt: number };
}
export interface PrintSharpnessVerdict { readonly tier: PrintSharpnessTier; readonly effectivePpi: number; readonly headline: string; readonly detail: string; readonly worstPhotoName?: string; }
export interface PrintPlanInput {
  readonly photos: readonly PrintPhotoItem[]; readonly sheet: PrintSheetId; readonly customSheetMm?: { readonly widthMm: number; readonly heightMm: number };
  readonly orientation: PrintOrientation; readonly autoSheetOrientation?: boolean; readonly arrangement: PrintArrangement; readonly mode: PrintFitMode;
  readonly printerMarginMm: number; readonly fitMarginMm: number; readonly exactWidthMm: number; readonly exactHeightMm: number;
  readonly copies: PrintCopiesChoice; readonly contactCols: number; readonly contactRows: number; readonly contactShowNames: boolean;
  readonly projectTitle?: string; readonly bleed: boolean; readonly cutMarks: boolean; readonly displayUnit: PrintUnit;
  readonly cropOffsets?: Readonly<Record<string, PrintCropOffset>>;
}
export interface PrintDocumentPlan {
  readonly pages: readonly PrintPagePlan[]; readonly sheetWidthMm: number; readonly sheetHeightMm: number; readonly sheetOrientation: PrintOrientation;
  readonly bleedMm: number; readonly isEdgeToEdgeBleedSheet: boolean; readonly printWidthMm: number; readonly printHeightMm: number;
  readonly totalPlacedPhotos: number; readonly isCropped: boolean; readonly overflowsPaper: boolean;
  /** The print fits the paper but reaches into the strip the printer leaves white. */
  readonly reachesPrinterMargin: boolean; readonly canShowCutMarks: boolean;
  readonly sharpness: PrintSharpnessVerdict;
}

const SQUARES: Readonly<Record<'square-15' | 'square-20' | 'square-8-in', Omit<PrintSheetDescriptor, 'id'>>> = {
  'square-15': { name: 'Square 15 × 15 cm', widthMm: 150, heightMm: 150, unit: 'cm' },
  'square-20': { name: 'Square 20 × 20 cm', widthMm: 200, heightMm: 200, unit: 'cm' },
  'square-8-in': { name: 'Square 8 × 8 in', widthMm: 203.2, heightMm: 203.2, unit: 'in' },
};
const BORDERLESS = new Set<PrintSheetId>(['photo-10-15', 'photo-13-18', 'photo-4-6', 'photo-5-7']);

export const PRINT_SIZE_PRESETS: readonly PrintSizePreset[] = [
  { id: 'photo-10-15', label: '10 × 15 cm', shortMm: 100, longMm: 150, unit: 'cm', matchingSheet: 'photo-10-15' },
  { id: 'photo-4-6', label: '4 × 6 in', shortMm: 101.6, longMm: 152.4, unit: 'in', matchingSheet: 'photo-4-6' },
  { id: 'photo-13-18', label: '13 × 18 cm', shortMm: 130, longMm: 180, unit: 'cm', matchingSheet: 'photo-13-18' },
  { id: 'photo-5-7', label: '5 × 7 in', shortMm: 127, longMm: 177.8, unit: 'in', matchingSheet: 'photo-5-7' },
  { id: 'photo-8-10', label: '8 × 10 in', shortMm: 203.2, longMm: 254, unit: 'in', matchingSheet: 'photo-8-10' },
  { id: 'wallet-6-9', label: 'Wallet 6 × 9 cm', shortMm: 60, longMm: 90, unit: 'cm' },
  { id: 'paper-a5', label: 'A5 (14.8 × 21 cm)', shortMm: 148, longMm: 210, unit: 'cm', matchingSheet: 'a5' },
  { id: 'paper-a4', label: 'A4 (21 × 29.7 cm)', shortMm: 210, longMm: 297, unit: 'cm', matchingSheet: 'a4' },
  { id: 'paper-a3', label: 'A3 (29.7 × 42 cm)', shortMm: 297, longMm: 420, unit: 'cm', matchingSheet: 'a3' },
  { id: 'square-10', label: 'Square 10 × 10 cm', shortMm: 100, longMm: 100, unit: 'cm' },
  { id: 'square-15', label: 'Square 15 × 15 cm', shortMm: 150, longMm: 150, unit: 'cm', matchingSheet: 'square-15' },
  { id: 'square-20', label: 'Square 20 × 20 cm', shortMm: 200, longMm: 200, unit: 'cm', matchingSheet: 'square-20' },
  { id: 'square-8-in', label: 'Square 8 × 8 in', shortMm: 203.2, longMm: 203.2, unit: 'in', matchingSheet: 'square-8-in' },
  { id: 'frame-20-25', label: 'Frame 20 × 25 cm', shortMm: 200, longMm: 250, unit: 'cm' },
  { id: 'frame-21-30', label: 'Frame 21 × 30 cm', shortMm: 210, longMm: 300, unit: 'cm' },
  { id: 'frame-30-40', label: 'Frame 30 × 40 cm', shortMm: 300, longMm: 400, unit: 'cm' },
  { id: 'frame-40-50', label: 'Frame 40 × 50 cm', shortMm: 400, longMm: 500, unit: 'cm' },
  { id: 'frame-11-14', label: 'Frame 11 × 14 in', shortMm: 279.4, longMm: 355.6, unit: 'in' },
  { id: 'frame-16-20', label: 'Frame 16 × 20 in', shortMm: 406.4, longMm: 508, unit: 'in' },
];

export const CONTACT_SHEET_PRESETS: readonly ContactSheetPreset[] = [
  { id: 'grid-2-3', label: '2 × 3 (6 per sheet)', cols: 2, rows: 3 },
  { id: 'grid-3-4', label: '3 × 4 (12 per sheet)', cols: 3, rows: 4 },
  { id: 'grid-4-4', label: '4 × 4 (16 per sheet)', cols: 4, rows: 4 },
  { id: 'grid-4-5', label: '4 × 5 (20 per sheet)', cols: 4, rows: 5 },
  { id: 'grid-5-6', label: '5 × 6 (30 per sheet)', cols: 5, rows: 6 },
  { id: 'grid-5-7', label: '5 × 7 (35 per sheet)', cols: 5, rows: 7 },
];

export const isPrintPaperId = (v: string): v is PrintPaperId => Object.hasOwn(EXPORT_PAPERS, v);
export const isPrintSheetId = (v: string): v is PrintSheetId => isPrintPaperId(v) || v in SQUARES || v === 'custom';
export const sheetUnit = (s: PrintSheetId, fallback: PrintUnit = 'cm'): PrintUnit =>
  isPrintPaperId(s) ? paperUnit(s) : s in SQUARES ? SQUARES[s as keyof typeof SQUARES].unit : fallback;
export const defaultExactPresetId = (unit: PrintUnit): string => (unit === 'in' ? 'photo-4-6' : 'photo-10-15');
export const defaultFitMarginForSheet = (s: PrintSheetId, fallback: PrintUnit = 'cm'): number =>
  isPrintPaperId(s) ? defaultMarginMm(s) : sheetUnit(s, fallback) === 'cm' ? 10 : 0.5 * MM_PER_INCH;
export const defaultPrinterMarginMm = (s: PrintSheetId, fallback: PrintUnit = 'cm'): number =>
  BORDERLESS.has(s) ? 0 : sheetUnit(s, fallback) === 'in' ? Math.round(0.15 * MM_PER_INCH * 100) / 100 : 4;
export const roundedUnitInput = (mm: number, unit: PrintUnit): number => Math.round(mmToUnit(mm, unit) * 10) / 10;

export function formatPrinterMargin(mm: number, unit: PrintUnit, borderlessLabel: string): string {
  if (mm <= 0.01) return borderlessLabel;
  return unit === 'in' ? `${(Math.round((mm / MM_PER_INCH) * 100) / 100).toString()} in` : `${(Math.round(mm * 10) / 10).toString()} mm`;
}

export function orderedPrintSheets(language?: string): readonly PrintSheetDescriptor[] {
  const base = orderedExportPapers(language).map((id) => ({ id, name: EXPORT_PAPERS[id].name, ...paperSizeMm(id, 'portrait'), unit: paperUnit(id) }));
  const metricSq: PrintSheetDescriptor[] = [{ id: 'square-15', ...SQUARES['square-15'] }, { id: 'square-20', ...SQUARES['square-20'] }];
  const inchSq: PrintSheetDescriptor[] = [{ id: 'square-8-in', ...SQUARES['square-8-in'] }];
  const us = usesLetterPaper(language);
  return [...base, ...(us ? [...inchSq, ...metricSq] : [...metricSq, ...inchSq]), { id: 'custom', name: 'Custom size', widthMm: 210, heightMm: 297, unit: us ? 'in' : 'cm' }];
}

export function sheetSizeMm(
  sheet: PrintSheetId,
  orientation: PrintOrientation,
  custom?: { readonly widthMm: number; readonly heightMm: number },
): { readonly widthMm: number; readonly heightMm: number } {
  if (isPrintPaperId(sheet)) return paperSizeMm(sheet, orientation);
  if (sheet === 'custom') {
    const clamp = (n: number | undefined, d: number) => Math.max(30, Math.min(1200, Number.isFinite(n) ? n! : d));
    return { widthMm: clamp(custom?.widthMm, 210), heightMm: clamp(custom?.heightMm, 297) };
  }
  return { widthMm: SQUARES[sheet].widthMm, heightMm: SQUARES[sheet].heightMm };
}

export const clampCropOffset = (o?: PrintCropOffset): PrintCropOffset => ({
  x: o && Number.isFinite(o.x) ? Math.max(-1, Math.min(1, o.x)) : 0,
  y: o && Number.isFinite(o.y) ? Math.max(-1, Math.min(1, o.y)) : 0,
});
/** Maps source-photo crop pan to sheet axes under 0° or 90° CW rotation so mixed-orientation copies match. */
export const sourceOffsetToSheetOffset = (o: PrintCropOffset, rot: 0 | 90): PrintCropOffset => {
  const c = clampCropOffset(o);
  return rot === 90 ? { x: -c.y, y: c.x } : c;
};
export const sheetOffsetToSourceOffset = (o: PrintCropOffset, rot: 0 | 90): PrintCropOffset => {
  const c = clampCropOffset(o);
  return rot === 90 ? { x: c.y, y: -c.x } : c;
};

/** Minimum pixel size to export from the open document so every placed cell (including 90° rotated) gets up to 300 dpi. */
export function printLiveDocExportSize(docW: number, docH: number, cells: readonly PrintPlacedCell[]): { readonly width: number; readonly height: number } {
  const sw = Math.max(1, docW), sh = Math.max(1, docH);
  let maxScale = 0;
  for (const c of cells) {
    const ow = c.rotationDeg === 90 ? sh : sw, oh = c.rotationDeg === 90 ? sw : sh;
    maxScale = Math.max(maxScale, Math.min(1, Math.max(((c.imgRect.w / MM_PER_INCH) * PRINT_MAX_DPI) / ow, ((c.imgRect.h / MM_PER_INCH) * PRINT_MAX_DPI) / oh)));
  }
  const s = maxScale > 0 ? maxScale : 1;
  return { width: Math.max(1, Math.min(sw, Math.round(sw * s))), height: Math.max(1, Math.min(sh, Math.round(sh * s))) };
}

export function orientedPresetMm(p: PrintSizePreset, w: number, h: number): { readonly widthMm: number; readonly heightMm: number } {
  return p.shortMm === p.longMm || w < h ? { widthMm: p.shortMm, heightMm: p.longMm } : { widthMm: p.longMm, heightMm: p.shortMm };
}

function coverImgRect(trim: RectMm, w: number, h: number, offset: PrintCropOffset): { readonly imgRect: RectMm; readonly isCropped: boolean } {
  const scale = Math.max(trim.w / Math.max(1, w), trim.h / Math.max(1, h));
  const iw = Math.max(1, w) * scale, ih = Math.max(1, h) * scale;
  const ex = Math.max(0, iw - trim.w), ey = Math.max(0, ih - trim.h);
  const c = clampCropOffset(offset);
  return { imgRect: { x: trim.x + (trim.w - iw) / 2 + c.x * (ex / 2), y: trim.y + (trim.h - ih) / 2 + c.y * (ey / 2), w: iw, h: ih }, isCropped: ex > EPS || ey > EPS };
}

function buildCell(
  cellId: string, photo: PrintPhotoItem, trim: RectMm, bleedMm: number, fitContain: boolean,
  rotationDeg: 0 | 90, cropOffset: PrintCropOffset, caption?: PrintPlacedCell['caption'],
): PrintPlacedCell {
  const ow = Math.max(1, rotationDeg === 90 ? photo.heightPx : photo.widthPx);
  const oh = Math.max(1, rotationDeg === 90 ? photo.widthPx : photo.heightPx);
  let finalTrim = trim, imgRect: RectMm, isCropped = false;
  if (fitContain) {
    const s = Math.min(trim.w / ow, trim.h / oh);
    finalTrim = { x: trim.x + (trim.w - ow * s) / 2, y: trim.y + (trim.h - oh * s) / 2, w: ow * s, h: oh * s };
    imgRect = finalTrim;
  } else {
    const covered = coverImgRect(trim, ow, oh, sourceOffsetToSheetOffset(cropOffset, rotationDeg));
    imgRect = covered.imgRect;
    isCropped = covered.isCropped;
  }
  const bleedRect = bleedMm > 0 ? { x: finalTrim.x - bleedMm, y: finalTrim.y - bleedMm, w: finalTrim.w + bleedMm * 2, h: finalTrim.h + bleedMm * 2 } : finalTrim;
  const effectiveDpi = ow / (imgRect.w / MM_PER_INCH);
  const dpi = Math.min(PRINT_MAX_DPI, Math.max(1, effectiveDpi));
  return {
    cellId, photoId: photo.id, photoName: photo.name,
    trimRect: finalTrim, bleedRect, imgRect, rotationDeg, cropOffset: clampCropOffset(cropOffset), isCropped, effectiveDpi,
    targetBleedPixels: { width: Math.max(1, Math.round((bleedRect.w / MM_PER_INCH) * dpi)), height: Math.max(1, Math.round((bleedRect.h / MM_PER_INCH) * dpi)) },
    ...(caption ? { caption } : {}),
  };
}

/** Cuts a cell that is larger than the paper down to the paper, keeping the asked size for the sharpness verdict. */
function clipCellToSheet(cell: PrintPlacedCell, sheetW: number, sheetH: number): PrintPlacedCell {
  const clip = (r: RectMm): RectMm => {
    const x = Math.max(0, Math.min(sheetW, r.x)), y = Math.max(0, Math.min(sheetH, r.y));
    return { x, y, w: Math.max(0, Math.min(sheetW, r.x + r.w) - x), h: Math.max(0, Math.min(sheetH, r.y + r.h) - y) };
  };
  const bleedRect = clip(cell.bleedRect), dpi = Math.min(PRINT_MAX_DPI, Math.max(1, cell.effectiveDpi));
  return {
    ...cell, trimRect: clip(cell.trimRect), requestedTrimRect: cell.trimRect, bleedRect,
    targetBleedPixels: { width: Math.max(1, Math.round((bleedRect.w / MM_PER_INCH) * dpi)), height: Math.max(1, Math.round((bleedRect.h / MM_PER_INCH) * dpi)) },
  };
}

function buildBleedCropMarks(t: RectMm, b: RectMm): PrintCutMark[] {
  const g = CROP_MARK_OFFSET_MM, l = CROP_MARK_LEN_MM;
  const tr = t.x + t.w, tb = t.y + t.h, br = b.x + b.w, bb = b.y + b.h;
  return [
    { x1: b.x - g - l, y1: t.y, x2: b.x - g, y2: t.y }, { x1: t.x, y1: b.y - g - l, x2: t.x, y2: b.y - g },
    { x1: br + g, y1: t.y, x2: br + g + l, y2: t.y }, { x1: tr, y1: b.y - g - l, x2: tr, y2: b.y - g },
    { x1: b.x - g - l, y1: tb, x2: b.x - g, y2: tb }, { x1: t.x, y1: bb + g, x2: t.x, y2: bb + g + l },
    { x1: br + g, y1: tb, x2: br + g + l, y2: tb }, { x1: tr, y1: bb + g, x2: tr, y2: bb + g + l },
  ];
}

function buildSheetCutMarks(cells: readonly PrintPlacedCell[], mediaW: number, mediaH: number): PrintCutMark[] {
  const marks: PrintCutMark[] = [], seen = new Set<string>();
  const add = (x1: number, y1: number, x2: number, y2: number) => {
    const a = Math.max(0, Math.min(mediaW, x1)), b = Math.max(0, Math.min(mediaH, y1));
    const c = Math.max(0, Math.min(mediaW, x2)), d = Math.max(0, Math.min(mediaH, y2));
    if (Math.hypot(c - a, d - b) < 0.8) return;
    const m = a < c || (a === c && b <= d) ? { x1: a, y1: b, x2: c, y2: d } : { x1: c, y1: d, x2: a, y2: b };
    const k = `${m.x1.toFixed(2)},${m.y1.toFixed(2)},${m.x2.toFixed(2)},${m.y2.toFixed(2)}`;
    if (!seen.has(k)) { seen.add(k); marks.push(m); }
  };
  const clipAxis = (trimPos: number, bleedEdge: number, perp: number, dir: -1 | 1, horiz: boolean) => {
    const start = bleedEdge + dir * CUT_GAP;
    let end = start + dir * CUT_LEN;
    for (const o of cells) {
      const ob = o.bleedRect;
      const [p0, p1, a0, a1] = horiz ? [ob.y, ob.y + ob.h, ob.x, ob.x + ob.w] : [ob.x, ob.x + ob.w, ob.y, ob.y + ob.h];
      if (perp < p0 - EPS || perp > p1 + EPS) continue;
      if (dir === -1 && a1 <= trimPos + EPS) end = Math.max(end, a1 + CUT_GAP);
      else if (dir === 1 && a0 >= trimPos - EPS) end = Math.min(end, a0 - CUT_GAP);
    }
    if ((dir === -1 && start > end) || (dir === 1 && end > start)) {
      if (horiz) add(start, perp, end, perp); else add(perp, start, perp, end);
    }
  };
  for (const { trimRect: t, bleedRect: b } of cells) {
    if (b.x > CUT_GAP) { clipAxis(t.x, b.x, t.y, -1, true); clipAxis(t.x, b.x, t.y + t.h, -1, true); }
    if (b.x + b.w < mediaW - CUT_GAP) { clipAxis(t.x + t.w, b.x + b.w, t.y, 1, true); clipAxis(t.x + t.w, b.x + b.w, t.y + t.h, 1, true); }
    if (b.y > CUT_GAP) { clipAxis(t.y, b.y, t.x, -1, false); clipAxis(t.y, b.y, t.x + t.w, -1, false); }
    if (b.y + b.h < mediaH - CUT_GAP) { clipAxis(t.y + t.h, b.y + b.h, t.x, 1, false); clipAxis(t.y + t.h, b.y + b.h, t.x + t.w, 1, false); }
  }
  return marks;
}

interface PackedSlot { readonly rect: RectMm; readonly rotated: boolean; }

/** Packs the maximum number of `itemW × itemH` prints onto `availW × availH`, trying grids and two-band shelves. */
export function packExactSlotsOnSheet(availW: number, availH: number, itemW: number, itemH: number, gapMm: number, allowRotate = true): readonly PackedSlot[] {
  if (availW < 1 || availH < 1 || itemW < 1 || itemH < 1) return [];
  const gap = Math.max(0, gapMm);
  const fit = (span: number, size: number) => Math.floor((span + gap + EPS) / (size + gap));
  const grid = (ox: number, oy: number, cols: number, rows: number, w: number, h: number, rotated: boolean): PackedSlot[] =>
    Array.from({ length: rows * cols }, (_, i) => ({ rect: { x: ox + (i % cols) * (w + gap), y: oy + Math.floor(i / cols) * (h + gap), w, h }, rotated }));

  let best: PackedSlot[] = [];
  const consider = (cand: PackedSlot[]) => {
    if (cand.length > best.length) { best = cand; return; }
    if (cand.length === best.length && cand.length > 0 && best.some((s) => s.rotated) && best.some((s) => !s.rotated)
      && !(cand.some((s) => s.rotated) && cand.some((s) => !s.rotated))) best = cand;
  };
  const c0 = fit(availW, itemW), r0 = fit(availH, itemH);
  if (c0 > 0 && r0 > 0) consider(grid(0, 0, c0, r0, itemW, itemH, false));

  if (allowRotate && Math.abs(itemW - itemH) > EPS) {
    const cr = fit(availW, itemH), rr = fit(availH, itemW);
    if (cr > 0 && rr > 0) consider(grid(0, 0, cr, rr, itemH, itemW, true));
    for (const [w1, h1, rot1, w2, h2, rot2] of [[itemW, itemH, false, itemH, itemW, true], [itemH, itemW, true, itemW, itemH, false]] as const) {
      const hc1 = fit(availW, w1), hc2 = fit(availW, w2);
      for (let r1 = 1; hc1 > 0 && hc2 > 0 && r1 <= fit(availH, h1); r1 += 1) {
        const used = r1 * (h1 + gap), r2 = availH - used >= h2 - EPS ? fit(availH - used, h2) : 0;
        if (r2 > 0) consider([...grid(0, 0, hc1, r1, w1, h1, rot1), ...grid(0, used, hc2, r2, w2, h2, rot2)]);
      }
      const vr1 = fit(availH, h1), vr2 = fit(availH, h2);
      for (let col1 = 1; vr1 > 0 && vr2 > 0 && col1 <= fit(availW, w1); col1 += 1) {
        const used = col1 * (w1 + gap), col2 = availW - used >= w2 - EPS ? fit(availW - used, w2) : 0;
        if (col2 > 0) consider([...grid(0, 0, col1, vr1, w1, h1, rot1), ...grid(used, 0, col2, vr2, w2, h2, rot2)]);
      }
    }
  }
  return best;
}

export function evaluatePrintSharpness(cells: readonly PrintPlacedCell[], unit: PrintUnit): PrintSharpnessVerdict {
  if (cells.length === 0) return { tier: 'sharp', effectivePpi: PRINT_MAX_DPI, headline: 'Sharp', detail: `${PRINT_MAX_DPI.toString()} points per inch` };
  const worst = cells.reduce((a, b) => (b.effectiveDpi < a.effectiveDpi ? b : a));
  const ppi = Math.max(1, Math.round(worst.effectiveDpi)), basis = worst.requestedTrimRect ?? worst.trimRect;
  const visW = basis.w * (worst.effectiveDpi / MM_PER_INCH), visH = basis.h * (worst.effectiveDpi / MM_PER_INCH);
  const worstPhotoName = new Set(cells.map((c) => c.photoId)).size > 1 ? worst.photoName : undefined;
  const base = { effectivePpi: ppi, ...(worstPhotoName ? { worstPhotoName } : {}) };
  if (ppi >= PRINT_SHARP_PPI) return { ...base, tier: 'sharp', headline: 'Sharp', detail: `${Math.min(PRINT_MAX_DPI, ppi).toString()} points per inch` };
  if (ppi >= PRINT_ARMS_LENGTH_PPI) {
    const sharpLabel = formatPhysicalSize((visW / PRINT_SHARP_PPI) * MM_PER_INCH, (visH / PRINT_SHARP_PPI) * MM_PER_INCH, unit);
    return { ...base, tier: 'arms-length', headline: "Fine from an arm's length", detail: `${ppi.toString()} points per inch · Sharp up to ${sharpLabel}` };
  }
  const goodLabel = formatPhysicalSize((visW / PRINT_GOOD_PPI) * MM_PER_INCH, (visH / PRINT_GOOD_PPI) * MM_PER_INCH, unit);
  return { ...base, tier: 'too-small', headline: `Too small for this size: ${ppi.toString()} of ${PRINT_GOOD_PPI.toString()} points per inch`, detail: `Good up to ${goodLabel}` };
}

/** Computes the exact-millimetre multi-page print plan shared by the preview, browser print portal, and PDF writer. */
export function computePrintDocumentPlan(input: PrintPlanInput): PrintDocumentPlan {
  const photos = input.photos.length > 0 ? input.photos : [{ id: 'placeholder', name: 'Photo', widthPx: 1, heightPx: 1 }];
  const primary = photos[0]!;
  const bleedMm = input.bleed ? PRINT_BLEED_MM : 0;

  let rawOrientation = input.orientation;
  if (input.autoSheetOrientation) {
    if (input.arrangement === 'contact') rawOrientation = input.contactRows > input.contactCols ? 'portrait' : 'landscape';
    else if (input.mode === 'exact') {
      const pS = sheetSizeMm(input.sheet, 'portrait', input.customSheetMm), lS = sheetSizeMm(input.sheet, 'landscape', input.customSheetMm);
      const pm = Math.max(0, input.printerMarginMm), gap = Math.max(bleedMm * 2 + (input.cutMarks ? 4 : 2), input.cutMarks ? 6 : 3);
      const cap = (s: { readonly widthMm: number; readonly heightMm: number }) =>
        packExactSlotsOnSheet(Math.max(1, s.widthMm - pm * 2 - bleedMm * 2), Math.max(1, s.heightMm - pm * 2 - bleedMm * 2), input.exactWidthMm, input.exactHeightMm, gap, true).length;
      if (Math.abs(pS.widthMm - lS.widthMm) >= EPS) rawOrientation = cap(lS) > cap(pS) ? 'landscape' : cap(pS) > cap(lS) ? 'portrait' : input.orientation;
    } else rawOrientation = defaultPrintOrientation(primary.widthPx, primary.heightPx, 1);
  }

  const { widthMm: sheetW, heightMm: sheetH } = sheetSizeMm(input.sheet, rawOrientation, input.customSheetMm);
  const sheetOrientation: PrintOrientation = input.sheet === 'custom'
    ? (sheetW > sheetH + EPS ? 'landscape' : sheetH > sheetW + EPS ? 'portrait' : rawOrientation)
    : rawOrientation;
  // In Fit the white border is the one margin.
  const printerMarginMm = input.mode === 'fit' && input.arrangement !== 'contact' ? 0 : Math.max(0, Math.min(Math.min(20, maxMarginMm(sheetW, sheetH)), Number.isFinite(input.printerMarginMm) ? input.printerMarginMm : 0));
  // Several photos share one sheet orientation, so a photo of the other shape is turned instead of cropped hard.
  const turnsToFit = (w: number, h: number, photo: PrintPhotoItem): 0 | 90 =>
    (photos.length > 1 && Math.abs(w - h) > EPS && photo.widthPx !== photo.heightPx && (w > h) !== (photo.widthPx > photo.heightPx) ? 90 : 0);
  const offsetFor = (id: string) => clampCropOffset(input.cropOffsets?.[id]);
  const fullBox: RectMm = { x: 0, y: 0, w: sheetW, h: sheetH };
  const pages: PrintPagePlan[] = [];
  const pushSheet = (cells: readonly PrintPlacedCell[], wantMarks: boolean, header?: PrintPagePlan['header']) => {
    pages.push({ pageIndex: pages.length, mediaWidthMm: sheetW, mediaHeightMm: sheetH, trimBox: fullBox, bleedBox: fullBox, printerMarginMm, cells, cutMarks: wantMarks ? buildSheetCutMarks(cells, sheetW, sheetH) : [], ...(header ? { header } : {}) });
  };

  let isEdgeToEdgeBleedSheet = false, overflowsPaper = false, reachesPrinterMargin = false, printWidthMm = 0, printHeightMm = 0;

  if (input.arrangement === 'contact') {
    const cols = Math.max(1, Math.min(10, Math.round(input.contactCols))), rows = Math.max(1, Math.min(12, Math.round(input.contactRows)));
    const outer = Math.max(printerMarginMm, 8), headerH = input.projectTitle ? 7 : 0;
    const gapX = 4, gapY = input.contactShowNames ? 5 : 4, capH = input.contactShowNames ? 4.5 : 0;
    const slotW = Math.max(10, sheetW - outer * 2 - gapX * (cols - 1)) / cols;
    const slotH = Math.max(10, sheetH - outer * 2 - headerH - gapY * (rows - 1)) / rows;
    const imgH = Math.max(4, slotH - capH);
    const pageCount = Math.max(1, Math.ceil(photos.length / (cols * rows)));
    for (let p = 0; p < pageCount; p += 1) {
      const cells = photos.slice(p * cols * rows, (p + 1) * cols * rows).map((photo, idx) => {
        const sx = outer + (idx % cols) * (slotW + gapX), sy = outer + headerH + Math.floor(idx / cols) * (slotH + gapY);
        const cap = input.contactShowNames ? { text: photo.name, x: sx, y: sy + imgH + 1, w: slotW, h: capH - 1, fontSizePt: cols >= 5 ? 6.5 : 7.5 } : undefined;
        return buildCell(`p${p.toString()}-c${idx.toString()}-${photo.id}`, photo, { x: sx, y: sy, w: slotW, h: imgH }, 0, input.mode !== 'fill', 0, offsetFor(photo.id), cap);
      });
      pushSheet(cells, false, input.projectTitle ? { text: pageCount > 1 ? `${input.projectTitle} · Page ${(p + 1).toString()} of ${pageCount.toString()}` : input.projectTitle, x: outer, y: outer, w: sheetW - outer * 2, fontSizePt: 9 } : undefined);
    }
    printWidthMm = pages[0]?.cells[0]?.trimRect.w ?? slotW;
    printHeightMm = pages[0]?.cells[0]?.trimRect.h ?? imgH;
  } else if (
    input.arrangement === 'single' && bleedMm > 0
    && (input.mode === 'fill' || (input.mode === 'exact' && Math.abs(input.exactWidthMm - sheetW) < 0.25 && Math.abs(input.exactHeightMm - sheetH) < 0.25))
  ) {
    isEdgeToEdgeBleedSheet = true;
    const slug = input.cutMarks ? PRINT_BLEED_SLUG_MM : 0;
    const bleedBox: RectMm = { x: slug, y: slug, w: sheetW + bleedMm * 2, h: sheetH + bleedMm * 2 };
    const trimBox: RectMm = { x: slug + bleedMm, y: slug + bleedMm, w: sheetW, h: sheetH };
    for (const photo of photos) pages.push({
      pageIndex: pages.length, mediaWidthMm: sheetW + 2 * (bleedMm + slug), mediaHeightMm: sheetH + 2 * (bleedMm + slug),
      trimBox, bleedBox, printerMarginMm: 0,
      cells: [buildCell(`p${pages.length.toString()}-c0-${photo.id}`, photo, trimBox, bleedMm, false, turnsToFit(sheetW, sheetH, photo), offsetFor(photo.id))],
      cutMarks: input.cutMarks ? buildBleedCropMarks(trimBox, bleedBox) : [],
    });
    printWidthMm = sheetW; printHeightMm = sheetH;
  } else if (input.mode === 'exact') {
    const reqW = Math.max(10, Math.min(1200, Number.isFinite(input.exactWidthMm) ? input.exactWidthMm : 100));
    const reqH = Math.max(10, Math.min(1200, Number.isFinite(input.exactHeightMm) ? input.exactHeightMm : 150));
    printWidthMm = reqW; printHeightMm = reqH;
    const margin = bleedMm > 0 ? Math.max(printerMarginMm, bleedMm + (input.cutMarks ? 5 : 1)) : printerMarginMm;
    const box: RectMm = { x: margin, y: margin, w: Math.max(1, sheetW - margin * 2), h: Math.max(1, sheetH - margin * 2) };
    const gap = Math.max(bleedMm * 2 + (input.cutMarks ? 4 : 2), input.cutMarks ? 6 : 3);
    // Prints are turned on the sheet only when that puts more of the wanted ones on it.
    const wanted = input.arrangement === 'single' ? 1 : input.arrangement === 'pack' || input.copies === 'fill-sheet' ? Number.POSITIVE_INFINITY : input.copies;
    const upright = packExactSlotsOnSheet(box.w, box.h, reqW, reqH, gap, false), turned = packExactSlotsOnSheet(box.w, box.h, reqW, reqH, gap, true);
    const maxSlots = Math.min(wanted, turned.length) > Math.min(wanted, upright.length) ? turned : upright;
    const items = input.arrangement !== 'copies' ? photos
      : Array.from({ length: input.copies === 'fill-sheet' ? Math.max(1, maxSlots.length) : input.copies }, () => primary);

    if (maxSlots.length === 0) {
      overflowsPaper = reqW > sheetW + EPS || reqH > sheetH + EPS;
      reachesPrinterMargin = !overflowsPaper;
      for (let p = 0; p < items.length; p += 1) {
        const photo = items[p]!, raw: RectMm = { x: (sheetW - reqW) / 2, y: (sheetH - reqH) / 2, w: reqW, h: reqH };
        const cell = buildCell(`p${p.toString()}-c0-${photo.id}`, photo, raw, bleedMm, false, turnsToFit(reqW, reqH, photo), offsetFor(photo.id));
        pushSheet([clipCellToSheet(cell, sheetW, sheetH)], input.cutMarks);
      }
    } else {
      const perPage = Math.min(wanted, maxSlots.length);
      for (let p = 0; p < Math.max(1, Math.ceil(items.length / perPage)); p += 1) {
        const slice = items.slice(p * perPage, (p + 1) * perPage), slots = maxSlots.slice(0, slice.length);
        const maxX = Math.max(...slots.map((s) => s.rect.x + s.rect.w)), maxY = Math.max(...slots.map((s) => s.rect.y + s.rect.h));
        const dx = box.x + (box.w - maxX) / 2, dy = box.y + (box.h - maxY) / 2;
        pushSheet(slice.map((photo, idx) => {
          const s = slots[idx]!, rect = { x: s.rect.x + dx, y: s.rect.y + dy, w: s.rect.w, h: s.rect.h };
          const rot = photos.length > 1 ? turnsToFit(rect.w, rect.h, photo) : s.rotated ? 90 : 0;
          return buildCell(`p${p.toString()}-c${idx.toString()}-${photo.id}`, photo, rect, bleedMm, false, rot, offsetFor(photo.id));
        }), input.cutMarks);
      }
    }
  } else {
    const perPage = Math.max(1, input.arrangement === 'single' ? 1 : input.copies === 'fill-sheet' ? 4 : input.copies);
    const items = input.arrangement !== 'copies' ? photos : Array.from({ length: perPage }, () => primary);
    const baseMargin = input.mode === 'fit'
      ? Math.max(0, Math.min(maxMarginMm(sheetW, sheetH), input.fitMarginMm))
      : perPage > 1 && (input.cutMarks || bleedMm > 0) ? Math.max(printerMarginMm, bleedMm + 5) : printerMarginMm;
    const gap = perPage > 1 ? Math.max(bleedMm * 2 + (input.cutMarks ? 4 : 2), input.cutMarks ? 6 : (input.mode === 'fill' && baseMargin === 0 ? 0 : 4)) : 0;
    const aw = sheetW - baseMargin * 2, ah = sheetH - baseMargin * 2;
    const [cols, rows] = perPage <= 1 ? [1, 1] : perPage === 2 ? (aw >= ah ? [2, 1] : [1, 2]) : perPage === 4 ? [2, 2] : perPage === 6 ? (aw >= ah ? [3, 2] : [2, 3]) : [3, 3];
    const cellW = Math.max(4, (aw - gap * (cols - 1)) / cols), cellH = Math.max(4, (ah - gap * (rows - 1)) / rows);
    const tightFit = input.mode === 'fit' && photos.length === 1;
    const aspect = primary.widthPx / Math.max(1, primary.heightPx);
    const fw = tightFit ? Math.min(cellW, cellH * aspect) : cellW, fh = tightFit ? fw / aspect : cellH;
    const sx = tightFit ? (sheetW - (cols * fw + (cols - 1) * gap)) / 2 : baseMargin;
    const sy = tightFit ? (sheetH - (rows * fh + (rows - 1) * gap)) / 2 : baseMargin;
    for (let p = 0; p < Math.max(1, Math.ceil(items.length / perPage)); p += 1) {
      pushSheet(items.slice(p * perPage, (p + 1) * perPage).map((photo, idx) => {
        const rect: RectMm = { x: sx + (idx % cols) * (fw + gap), y: sy + Math.floor(idx / cols) * (fh + gap), w: fw, h: fh };
        return buildCell(`p${p.toString()}-c${idx.toString()}-${photo.id}`, photo, rect, input.mode === 'fill' ? bleedMm : 0, input.mode === 'fit', turnsToFit(fw, fh, photo), offsetFor(photo.id));
      }), input.cutMarks);
    }
    printWidthMm = pages[0]?.cells[0]?.trimRect.w ?? sheetW;
    printHeightMm = pages[0]?.cells[0]?.trimRect.h ?? sheetH;
  }

  const allCells = pages.flatMap((p) => p.cells);
  return {
    pages, sheetWidthMm: sheetW, sheetHeightMm: sheetH, sheetOrientation, bleedMm, isEdgeToEdgeBleedSheet,
    printWidthMm, printHeightMm, totalPlacedPhotos: allCells.length,
    isCropped: allCells.some((c) => c.isCropped), overflowsPaper, reachesPrinterMargin,
    canShowCutMarks: isEdgeToEdgeBleedSheet || allCells.length > 1 || pages.some((p) => buildSheetCutMarks(p.cells, p.mediaWidthMm, p.mediaHeightMm).length > 0),
    sharpness: evaluatePrintSharpness(allCells, input.displayUnit),
  };
}

export { MM_PER_CM, MM_PER_INCH };
