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

/** Standard print-shop bleed on every outer edge, in millimetres. */
export const PRINT_BLEED_MM = 3;
/** Minimum points per inch for a sharp print held in the hand. */
export const PRINT_SHARP_PPI = 250;
/** Recommended points per inch used to state the largest still-good print size. */
export const PRINT_GOOD_PPI = 200;
/** Floor below which a photo is reported as too small for the chosen print size. */
export const PRINT_ARMS_LENGTH_PPI = 150;

/** Extra room around the BleedBox when crop marks are drawn outside a single full-bleed page. */
export const PRINT_CROP_MARK_OFFSET_MM = 2;
export const PRINT_CROP_MARK_LENGTH_MM = 5;
export const PRINT_CROP_MARK_OUTER_PAD_MM = 2;
export const PRINT_BLEED_SLUG_MM = PRINT_CROP_MARK_OFFSET_MM + PRINT_CROP_MARK_LENGTH_MM + PRINT_CROP_MARK_OUTER_PAD_MM;

const CROP_EPSILON_MM = 0.05;
const CUT_MARK_GAP_MM = 1.5;
const CUT_MARK_LENGTH_MM = 3.5;

export type PrintSheetId = PrintPaperId | 'square-15' | 'square-20' | 'square-8-in' | 'custom';
export type PrintArrangement = 'single' | 'copies' | 'pack' | 'contact';
export type PrintCopiesChoice = PrintCopies;
export type PrintPaperStock = 'glossy' | 'matt' | 'plain';

export interface PrintSheetDescriptor {
  readonly id: PrintSheetId;
  readonly name: string;
  readonly widthMm: number;
  readonly heightMm: number;
  readonly unit: PrintUnit;
  readonly borderlessDefault: boolean;
}

const EXTRA_SHEETS: Readonly<Record<'square-15' | 'square-20' | 'square-8-in', Omit<PrintSheetDescriptor, 'id'>>> = {
  'square-15': { name: 'Square 15 × 15 cm', widthMm: 150, heightMm: 150, unit: 'cm', borderlessDefault: false },
  'square-20': { name: 'Square 20 × 20 cm', widthMm: 200, heightMm: 200, unit: 'cm', borderlessDefault: false },
  'square-8-in': { name: 'Square 8 × 8 in', widthMm: 203.2, heightMm: 203.2, unit: 'in', borderlessDefault: false },
};

const BORDERLESS_PAPERS = new Set<PrintSheetId>(['photo-10-15', 'photo-13-18', 'photo-4-6', 'photo-5-7']);

export function isPrintPaperId(value: string): value is PrintPaperId {
  return Object.hasOwn(EXPORT_PAPERS, value);
}

export function isPrintSheetId(value: string): value is PrintSheetId {
  return isPrintPaperId(value) || value === 'square-15' || value === 'square-20' || value === 'square-8-in' || value === 'custom';
}

export function orderedPrintSheets(language?: string): readonly PrintSheetDescriptor[] {
  const base = orderedExportPapers(language).map((id): PrintSheetDescriptor => {
    const { widthMm, heightMm } = paperSizeMm(id, 'portrait');
    return {
      id,
      name: EXPORT_PAPERS[id].name,
      widthMm,
      heightMm,
      unit: paperUnit(id),
      borderlessDefault: BORDERLESS_PAPERS.has(id),
    };
  });
  const metricSquares: PrintSheetDescriptor[] = [
    { id: 'square-15', ...EXTRA_SHEETS['square-15'] },
    { id: 'square-20', ...EXTRA_SHEETS['square-20'] },
  ];
  const inchSquares: PrintSheetDescriptor[] = [
    { id: 'square-8-in', ...EXTRA_SHEETS['square-8-in'] },
  ];
  const squares = usesLetterPaper(language) ? [...inchSquares, ...metricSquares] : [...metricSquares, ...inchSquares];
  return [
    ...base,
    ...squares,
    { id: 'custom', name: 'Custom size…', widthMm: 210, heightMm: 297, unit: usesLetterPaper(language) ? 'in' : 'cm', borderlessDefault: false },
  ];
}

export function sheetUnit(sheet: PrintSheetId, fallbackUnit: PrintUnit = 'cm'): PrintUnit {
  if (isPrintPaperId(sheet)) return paperUnit(sheet);
  if (sheet === 'square-8-in') return 'in';
  if (sheet === 'square-15' || sheet === 'square-20') return 'cm';
  return fallbackUnit;
}

export function sheetSizeMm(
  sheet: PrintSheetId,
  orientation: PrintOrientation,
  customSheetMm?: { readonly widthMm: number; readonly heightMm: number },
): { readonly widthMm: number; readonly heightMm: number } {
  if (isPrintPaperId(sheet)) return paperSizeMm(sheet, orientation);
  if (sheet === 'custom') {
    const w = Math.max(30, Math.min(1200, Number.isFinite(customSheetMm?.widthMm) ? customSheetMm!.widthMm : 210));
    const h = Math.max(30, Math.min(1200, Number.isFinite(customSheetMm?.heightMm) ? customSheetMm!.heightMm : 297));
    return { widthMm: w, heightMm: h };
  }
  const extra = EXTRA_SHEETS[sheet];
  return { widthMm: extra.widthMm, heightMm: extra.heightMm };
}

/** Default hardware unprintable rim for the selected paper: 0 on photo cards, 4 mm on metric sheets, 0.15 in on inch sheets. */
export function defaultPrinterMarginMm(sheet: PrintSheetId, fallbackUnit: PrintUnit = 'cm'): number {
  if (BORDERLESS_PAPERS.has(sheet)) return 0;
  return sheetUnit(sheet, fallbackUnit) === 'in' ? Math.round(0.15 * MM_PER_INCH * 100) / 100 : 4;
}

/** Formats the printer's unprintable margin in the active paper's unit (`in` for inch papers, `mm` for metric papers). */
export function formatPrinterMargin(mm: number, unit: PrintUnit, borderlessLabel: string): string {
  if (mm <= 0.01) return borderlessLabel;
  if (unit === 'in') {
    const inches = Math.round((mm / MM_PER_INCH) * 100) / 100;
    return `${inches.toString()} in`;
  }
  const rounded = Math.round(mm * 10) / 10;
  return `${rounded.toString()} mm`;
}

/** Regional default exact-size preset matching the active measurement unit. */
export function defaultExactPresetId(unit: PrintUnit): string {
  return unit === 'in' ? 'photo-4-6' : 'photo-10-15';
}

export function defaultFitMarginForSheet(sheet: PrintSheetId, fallbackUnit: PrintUnit = 'cm'): number {
  if (isPrintPaperId(sheet)) return defaultMarginMm(sheet);
  return sheetUnit(sheet, fallbackUnit) === 'cm' ? 10 : 0.5 * MM_PER_INCH;
}

export interface PrintSizePreset {
  readonly id: string;
  readonly label: string;
  readonly group: 'photo' | 'paper' | 'square' | 'frame';
  /** Short side first, in millimetres. */
  readonly shortMm: number;
  readonly longMm: number;
  readonly unit: PrintUnit;
  /** Matching sheet id when the preset matches a built-in sheet size. */
  readonly matchingSheet?: PrintSheetId;
}

export const PRINT_SIZE_PRESETS: readonly PrintSizePreset[] = [
  { id: 'photo-10-15', label: '10 × 15 cm', group: 'photo', shortMm: 100, longMm: 150, unit: 'cm', matchingSheet: 'photo-10-15' },
  { id: 'photo-4-6', label: '4 × 6 in', group: 'photo', shortMm: 101.6, longMm: 152.4, unit: 'in', matchingSheet: 'photo-4-6' },
  { id: 'photo-13-18', label: '13 × 18 cm', group: 'photo', shortMm: 130, longMm: 180, unit: 'cm', matchingSheet: 'photo-13-18' },
  { id: 'photo-5-7', label: '5 × 7 in', group: 'photo', shortMm: 127, longMm: 177.8, unit: 'in', matchingSheet: 'photo-5-7' },
  { id: 'photo-8-10', label: '8 × 10 in', group: 'photo', shortMm: 203.2, longMm: 254, unit: 'in', matchingSheet: 'photo-8-10' },
  { id: 'wallet-6-9', label: 'Wallet 6 × 9 cm', group: 'photo', shortMm: 60, longMm: 90, unit: 'cm' },
  { id: 'paper-a5', label: 'A5 (14.8 × 21 cm)', group: 'paper', shortMm: 148, longMm: 210, unit: 'cm', matchingSheet: 'a5' },
  { id: 'paper-a4', label: 'A4 (21 × 29.7 cm)', group: 'paper', shortMm: 210, longMm: 297, unit: 'cm', matchingSheet: 'a4' },
  { id: 'paper-a3', label: 'A3 (29.7 × 42 cm)', group: 'paper', shortMm: 297, longMm: 420, unit: 'cm', matchingSheet: 'a3' },
  { id: 'square-10', label: 'Square 10 × 10 cm', group: 'square', shortMm: 100, longMm: 100, unit: 'cm' },
  { id: 'square-15', label: 'Square 15 × 15 cm', group: 'square', shortMm: 150, longMm: 150, unit: 'cm', matchingSheet: 'square-15' },
  { id: 'square-20', label: 'Square 20 × 20 cm', group: 'square', shortMm: 200, longMm: 200, unit: 'cm', matchingSheet: 'square-20' },
  { id: 'square-8-in', label: 'Square 8 × 8 in', group: 'square', shortMm: 203.2, longMm: 203.2, unit: 'in', matchingSheet: 'square-8-in' },
  { id: 'frame-20-25', label: 'Frame 20 × 25 cm', group: 'frame', shortMm: 200, longMm: 250, unit: 'cm' },
  { id: 'frame-21-30', label: 'Frame 21 × 30 cm', group: 'frame', shortMm: 210, longMm: 300, unit: 'cm' },
  { id: 'frame-30-40', label: 'Frame 30 × 40 cm', group: 'frame', shortMm: 300, longMm: 400, unit: 'cm' },
  { id: 'frame-40-50', label: 'Frame 40 × 50 cm', group: 'frame', shortMm: 400, longMm: 500, unit: 'cm' },
  { id: 'frame-11-14', label: 'Frame 11 × 14 in', group: 'frame', shortMm: 279.4, longMm: 355.6, unit: 'in' },
  { id: 'frame-16-20', label: 'Frame 16 × 20 in', group: 'frame', shortMm: 406.4, longMm: 508, unit: 'in' },
];

export interface ContactSheetPreset {
  readonly id: string;
  readonly label: string;
  readonly cols: number;
  readonly rows: number;
}

export const CONTACT_SHEET_PRESETS: readonly ContactSheetPreset[] = [
  { id: 'grid-2-3', label: '2 × 3 (6 per sheet)', cols: 2, rows: 3 },
  { id: 'grid-3-4', label: '3 × 4 (12 per sheet)', cols: 3, rows: 4 },
  { id: 'grid-4-4', label: '4 × 4 (16 per sheet)', cols: 4, rows: 4 },
  { id: 'grid-4-5', label: '4 × 5 (20 per sheet)', cols: 4, rows: 5 },
  { id: 'grid-5-6', label: '5 × 6 (30 per sheet)', cols: 5, rows: 6 },
  { id: 'grid-5-7', label: '5 × 7 (35 per sheet)', cols: 5, rows: 7 },
];

export interface PrintPhotoItem {
  readonly id: string;
  readonly name: string;
  readonly widthPx: number;
  readonly heightPx: number;
}

export interface PrintCropOffset {
  /** Normalized pan in [-1, 1]; 0 centers the photo, +1 shifts the photo right/down inside the frame. */
  readonly x: number;
  readonly y: number;
}

export interface RectMm {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** One placed photo frame on a single physical page (top-left origin in mm, relative to MediaBox). */
export interface PrintPlacedCell {
  readonly cellId: string;
  readonly photoId: string;
  readonly photoName: string;
  readonly sourceWidthPx: number;
  readonly sourceHeightPx: number;
  /** Visible trimmed rectangle on the page (in mm from top-left of MediaBox). */
  readonly trimRect: RectMm;
  /** Unclipped requested exact frame when an oversized exact print overflows the sheet (used for sharpness sizing). */
  readonly requestedTrimRect?: RectMm;
  /** Rectangle that actually carries ink (equals trimRect when bleed is off, or expanded by 3 mm on every edge). */
  readonly bleedRect: RectMm;
  /** Unclipped scaled photo rectangle (in mm from top-left of MediaBox), used for preview ghost overhang and crop math. */
  readonly imgRect: RectMm;
  /** Rotation applied to the source photo to fit the cell (0 or 90 degrees clockwise). */
  readonly rotationDeg: 0 | 90;
  readonly cropOffset: PrintCropOffset;
  readonly isCropped: boolean;
  /** Source pixel density at the printed size (measured on the visible cropped area). */
  readonly effectiveDpi: number;
  /** Target pixels for rendering the bleedRect (at most 300 dpi and never upscaling source pixels beyond 1:1). */
  readonly targetBleedPixels: { readonly width: number; readonly height: number };
  /** Caption below the frame (contact sheets). */
  readonly caption?: {
    readonly text: string;
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
    readonly fontSizePt: number;
  };
}

export interface PrintPagePlan {
  readonly pageIndex: number;
  /** Full PDF / sheet media dimensions in mm. */
  readonly mediaWidthMm: number;
  readonly mediaHeightMm: number;
  /** Finished sheet / trim box in mm from top-left of MediaBox. */
  readonly trimBox: RectMm;
  /** Ink / bleed box in mm from top-left of MediaBox. */
  readonly bleedBox: RectMm;
  /** Printer's own unprintable margin inset inside trimBox (0 when borderless or edge-to-edge bleed PDF). */
  readonly printerMarginMm: number;
  readonly cells: readonly PrintPlacedCell[];
  readonly cutMarks: readonly PrintCutMark[];
  readonly header?: {
    readonly text: string;
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly fontSizePt: number;
  };
}

export type PrintSharpnessTier = 'sharp' | 'arms-length' | 'too-small';

export interface PrintSharpnessVerdict {
  readonly tier: PrintSharpnessTier;
  readonly effectivePpi: number;
  readonly headline: string;
  readonly detail: string;
  readonly maxGoodWidthMm: number;
  readonly maxGoodHeightMm: number;
  readonly maxGoodLabel: string;
  readonly worstPhotoName?: string;
}

export interface PrintPlanInput {
  readonly photos: readonly PrintPhotoItem[];
  readonly sheet: PrintSheetId;
  readonly customSheetMm?: { readonly widthMm: number; readonly heightMm: number };
  readonly orientation: PrintOrientation;
  /** When true (pack / fewest sheets), may flip sheet orientation to minimize total sheets. */
  readonly autoSheetOrientation?: boolean;
  readonly arrangement: PrintArrangement;
  readonly mode: PrintFitMode;
  /** Printer's own unprintable rim around the paper edge, in mm. */
  readonly printerMarginMm: number;
  /** Extra outer margin in Fit mode, in mm. */
  readonly fitMarginMm: number;
  /** Exact print frame width & height in mm (used in `exact` mode). */
  readonly exactWidthMm: number;
  readonly exactHeightMm: number;
  /** Copies per photo (used in `copies` mode; `'fill-sheet'` packs as many as fit on one sheet). */
  readonly copies: PrintCopiesChoice;
  /** Contact sheet grid dimensions (used in `contact` mode). */
  readonly contactCols: number;
  readonly contactRows: number;
  readonly contactShowNames: boolean;
  readonly projectTitle?: string;
  /** Add 3 mm bleed (real overhang first, mirrored edge where photo ends). */
  readonly bleed: boolean;
  /** Draw cutting lines / crop marks outside the print edges. */
  readonly cutMarks: boolean;
  /** Unit used for displaying largest-good-size measurements. */
  readonly displayUnit: PrintUnit;
  /** Per-photo crop pan offsets in [-1, 1]. */
  readonly cropOffsets?: Readonly<Record<string, PrintCropOffset>>;
}

export interface PrintDocumentPlan {
  readonly pages: readonly PrintPagePlan[];
  readonly sheetWidthMm: number;
  readonly sheetHeightMm: number;
  readonly sheetOrientation: PrintOrientation;
  readonly bleedMm: number;
  /** True when the PDF TrimBox is surrounded by 3 mm bleed outside the sheet itself (single print-shop full-bleed page). */
  readonly isEdgeToEdgeBleedSheet: boolean;
  readonly printWidthMm: number;
  readonly printHeightMm: number;
  readonly totalPlacedPhotos: number;
  readonly isCropped: boolean;
  readonly overflowsPaper: boolean;
  readonly canShowCutMarks: boolean;
  readonly sharpness: PrintSharpnessVerdict;
}

export function clampCropOffset(offset: PrintCropOffset | undefined): PrintCropOffset {
  if (!offset) return { x: 0, y: 0 };
  const x = Number.isFinite(offset.x) ? Math.max(-1, Math.min(1, offset.x)) : 0;
  const y = Number.isFinite(offset.y) ? Math.max(-1, Math.min(1, offset.y)) : 0;
  return { x, y };
}

/**
 * Maps a source-photo-axis crop offset into sheet axes for a cell rotated 0° or 90° clockwise.
 * Under 90° CW (`dx = sh - 1 - sy`, `dy = sx`), shifting source +Y moves the rotated bitmap -X
 * and shifting source +X moves it +Y, so mixed-orientation copies keep the exact same crop.
 */
export function sourceOffsetToSheetOffset(offset: PrintCropOffset, rotationDeg: 0 | 90): PrintCropOffset {
  const c = clampCropOffset(offset);
  return rotationDeg === 90 ? { x: -c.y, y: c.x } : c;
}

/** Inverse of `sourceOffsetToSheetOffset`: converts a sheet-space crop offset back to source-photo axes. */
export function sheetOffsetToSourceOffset(sheetOffset: PrintCropOffset, rotationDeg: 0 | 90): PrintCropOffset {
  const c = clampCropOffset(sheetOffset);
  return rotationDeg === 90 ? { x: c.y, y: -c.x } : c;
}

/**
 * Computes the minimum pixel dimensions to export from the open editor document so every placed
 * cell for that photo (including 90°-rotated cells) receives up to 300 dpi without upscaling.
 */
export function printLiveDocExportSize(
  docWidth: number,
  docHeight: number,
  cells: readonly PrintPlacedCell[],
): { readonly width: number; readonly height: number } {
  const safeW = Math.max(1, docWidth);
  const safeH = Math.max(1, docHeight);
  let maxScale = 0;
  for (const cell of cells) {
    const orientedDocW = cell.rotationDeg === 90 ? safeH : safeW;
    const orientedDocH = cell.rotationDeg === 90 ? safeW : safeH;
    const scaleW = ((cell.imgRect.w / MM_PER_INCH) * PRINT_MAX_DPI) / orientedDocW;
    const scaleH = ((cell.imgRect.h / MM_PER_INCH) * PRINT_MAX_DPI) / orientedDocH;
    maxScale = Math.max(maxScale, Math.min(1, Math.max(scaleW, scaleH)));
  }
  const scale = maxScale > 0 ? maxScale : 1;
  return {
    width: Math.max(1, Math.min(safeW, Math.round(safeW * scale))),
    height: Math.max(1, Math.min(safeH, Math.round(safeH * scale))),
  };
}

/** Orients a preset size so its long side matches the photo's orientation (square stays square). */
export function orientedPresetMm(
  preset: PrintSizePreset,
  photoWidthPx: number,
  photoHeightPx: number,
): { readonly widthMm: number; readonly heightMm: number } {
  if (preset.shortMm === preset.longMm) {
    return { widthMm: preset.shortMm, heightMm: preset.longMm };
  }
  return photoWidthPx >= photoHeightPx
    ? { widthMm: preset.longMm, heightMm: preset.shortMm }
    : { widthMm: preset.shortMm, heightMm: preset.longMm };
}

/** Computes the scaled unclipped photo box inside `trimRect` for Fill/Exact-cover, honouring `cropOffset`. */
export function computeCoverImageRect(
  trimRect: RectMm,
  orientedSrcW: number,
  orientedSrcH: number,
  cropOffset: PrintCropOffset,
): { readonly imgRect: RectMm; readonly isCropped: boolean } {
  const safeW = Math.max(1, orientedSrcW);
  const safeH = Math.max(1, orientedSrcH);
  const scale = Math.max(trimRect.w / safeW, trimRect.h / safeH);
  const imgW = safeW * scale;
  const imgH = safeH * scale;
  const excessW = Math.max(0, imgW - trimRect.w);
  const excessH = Math.max(0, imgH - trimRect.h);
  const clamped = clampCropOffset(cropOffset);
  const imgX = trimRect.x + (trimRect.w - imgW) / 2 + clamped.x * (excessW / 2);
  const imgY = trimRect.y + (trimRect.h - imgH) / 2 + clamped.y * (excessH / 2);
  const isCropped = excessW > CROP_EPSILON_MM || excessH > CROP_EPSILON_MM;
  return { imgRect: { x: imgX, y: imgY, w: imgW, h: imgH }, isCropped };
}

/** Fits the whole photo inside `box` without cropping. */
export function computeContainRect(box: RectMm, orientedSrcW: number, orientedSrcH: number): RectMm {
  const safeW = Math.max(1, orientedSrcW);
  const safeH = Math.max(1, orientedSrcH);
  const scale = Math.min(box.w / safeW, box.h / safeH);
  const w = safeW * scale;
  const h = safeH * scale;
  return {
    x: box.x + (box.w - w) / 2,
    y: box.y + (box.h - h) / 2,
    w,
    h,
  };
}

function clampRectToBounds(rect: RectMm, maxW: number, maxH: number): RectMm {
  const x0 = Math.max(0, Math.min(maxW, rect.x));
  const y0 = Math.max(0, Math.min(maxH, rect.y));
  const x1 = Math.max(x0, Math.min(maxW, rect.x + rect.w));
  const y1 = Math.max(y0, Math.min(maxH, rect.y + rect.h));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

function buildPlacedCell({
  cellId,
  photo,
  trimRect,
  bleedMm,
  fitContain,
  rotationDeg,
  cropOffset,
  caption,
}: {
  readonly cellId: string;
  readonly photo: PrintPhotoItem;
  readonly trimRect: RectMm;
  readonly bleedMm: number;
  readonly fitContain: boolean;
  readonly rotationDeg: 0 | 90;
  readonly cropOffset: PrintCropOffset;
  readonly caption?: PrintPlacedCell['caption'];
}): PrintPlacedCell {
  const orientedW = rotationDeg === 90 ? photo.heightPx : photo.widthPx;
  const orientedH = rotationDeg === 90 ? photo.widthPx : photo.heightPx;
  const safeW = Math.max(1, orientedW);
  const safeH = Math.max(1, orientedH);

  let finalTrim = trimRect;
  let imgRect: RectMm;
  let isCropped = false;

  if (fitContain) {
    finalTrim = computeContainRect(trimRect, safeW, safeH);
    imgRect = finalTrim;
  } else {
    const sheetOffset = sourceOffsetToSheetOffset(cropOffset, rotationDeg);
    const covered = computeCoverImageRect(trimRect, safeW, safeH, sheetOffset);
    imgRect = covered.imgRect;
    isCropped = covered.isCropped;
  }

  const bleedRect: RectMm = bleedMm > 0
    ? {
        x: finalTrim.x - bleedMm,
        y: finalTrim.y - bleedMm,
        w: finalTrim.w + bleedMm * 2,
        h: finalTrim.h + bleedMm * 2,
      }
    : finalTrim;

  // Source density on the printed paper: source pixels divided by drawn photo size in inches.
  const effectiveDpi = safeW / (imgRect.w / MM_PER_INCH);
  // Target pixel density for the bleedRect: capped at 300 dpi and never upscaled past native photo density.
  const targetDpi = Math.min(PRINT_MAX_DPI, Math.max(1, effectiveDpi));
  const targetW = Math.max(1, Math.round((bleedRect.w / MM_PER_INCH) * targetDpi));
  const targetH = Math.max(1, Math.round((bleedRect.h / MM_PER_INCH) * targetDpi));

  return {
    cellId,
    photoId: photo.id,
    photoName: photo.name,
    sourceWidthPx: photo.widthPx,
    sourceHeightPx: photo.heightPx,
    trimRect: finalTrim,
    bleedRect,
    imgRect,
    rotationDeg,
    cropOffset: clampCropOffset(cropOffset),
    isCropped,
    effectiveDpi,
    targetBleedPixels: { width: targetW, height: targetH },
    ...(caption ? { caption } : {}),
  };
}

/** Eight print-shop crop marks collinear with `trimBox`, starting outside `bleedBox` so ink is never marked. */
export function buildBleedCropMarks(trimBox: RectMm, bleedBox: RectMm): PrintCutMark[] {
  const left = trimBox.x;
  const right = trimBox.x + trimBox.w;
  const top = trimBox.y;
  const bottom = trimBox.y + trimBox.h;

  const bLeft = bleedBox.x;
  const bRight = bleedBox.x + bleedBox.w;
  const bTop = bleedBox.y;
  const bBottom = bleedBox.y + bleedBox.h;

  const gap = PRINT_CROP_MARK_OFFSET_MM;
  const len = PRINT_CROP_MARK_LENGTH_MM;

  return [
    // Top-left
    { x1: bLeft - gap - len, y1: top, x2: bLeft - gap, y2: top },
    { x1: left, y1: bTop - gap - len, x2: left, y2: bTop - gap },
    // Top-right
    { x1: bRight + gap, y1: top, x2: bRight + gap + len, y2: top },
    { x1: right, y1: bTop - gap - len, x2: right, y2: bTop - gap },
    // Bottom-left
    { x1: bLeft - gap - len, y1: bottom, x2: bLeft - gap, y2: bottom },
    { x1: left, y1: bBottom + gap, x2: left, y2: bBottom + gap + len },
    // Bottom-right
    { x1: bRight + gap, y1: bottom, x2: bRight + gap + len, y2: bottom },
    { x1: right, y1: bBottom + gap, x2: right, y2: bBottom + gap + len },
  ];
}

/** Corner cutting lines inside a sheet, staying clear of every cell's bleed/trim box. */
function buildSheetCutMarks(cells: readonly PrintPlacedCell[], mediaW: number, mediaH: number): PrintCutMark[] {
  const marks: PrintCutMark[] = [];
  const seen = new Set<string>();

  const pushSegment = (x1: number, y1: number, x2: number, y2: number) => {
    const cx1 = Math.max(0, Math.min(mediaW, x1));
    const cy1 = Math.max(0, Math.min(mediaH, y1));
    const cx2 = Math.max(0, Math.min(mediaW, x2));
    const cy2 = Math.max(0, Math.min(mediaH, y2));
    if (Math.hypot(cx2 - cx1, cy2 - cy1) < 0.8) return;
    const ordered = cx1 < cx2 || (cx1 === cx2 && cy1 <= cy2)
      ? { x1: cx1, y1: cy1, x2: cx2, y2: cy2 }
      : { x1: cx2, y1: cy2, x2: cx1, y2: cy1 };
    const key = `${ordered.x1.toFixed(2)},${ordered.y1.toFixed(2)},${ordered.x2.toFixed(2)},${ordered.y2.toFixed(2)}`;
    if (seen.has(key)) return;
    seen.add(key);
    marks.push(ordered);
  };

  const pushHorizontal = (trimX: number, bleedEdgeX: number, y: number, dir: -1 | 1) => {
    const startX = bleedEdgeX + dir * CUT_MARK_GAP_MM;
    let endX = startX + dir * CUT_MARK_LENGTH_MM;
    for (const other of cells) {
      const ob = other.bleedRect;
      if (y < ob.y - CROP_EPSILON_MM || y > ob.y + ob.h + CROP_EPSILON_MM) continue;
      if (dir === -1 && ob.x + ob.w <= trimX + CROP_EPSILON_MM) {
        endX = Math.max(endX, ob.x + ob.w + CUT_MARK_GAP_MM);
      } else if (dir === 1 && ob.x >= trimX - CROP_EPSILON_MM) {
        endX = Math.min(endX, ob.x - CUT_MARK_GAP_MM);
      }
    }
    if ((dir === -1 && startX > endX) || (dir === 1 && endX > startX)) {
      pushSegment(startX, y, endX, y);
    }
  };

  const pushVertical = (x: number, trimY: number, bleedEdgeY: number, dir: -1 | 1) => {
    const startY = bleedEdgeY + dir * CUT_MARK_GAP_MM;
    let endY = startY + dir * CUT_MARK_LENGTH_MM;
    for (const other of cells) {
      const ob = other.bleedRect;
      if (x < ob.x - CROP_EPSILON_MM || x > ob.x + ob.w + CROP_EPSILON_MM) continue;
      if (dir === -1 && ob.y + ob.h <= trimY + CROP_EPSILON_MM) {
        endY = Math.max(endY, ob.y + ob.h + CUT_MARK_GAP_MM);
      } else if (dir === 1 && ob.y >= trimY - CROP_EPSILON_MM) {
        endY = Math.min(endY, ob.y - CUT_MARK_GAP_MM);
      }
    }
    if ((dir === -1 && startY > endY) || (dir === 1 && endY > startY)) {
      pushSegment(x, startY, x, endY);
    }
  };

  for (const cell of cells) {
    const { x: left, y: top, w, h } = cell.trimRect;
    const right = left + w;
    const bottom = top + h;
    const bLeft = cell.bleedRect.x;
    const bTop = cell.bleedRect.y;
    const bRight = bLeft + cell.bleedRect.w;
    const bBottom = bTop + cell.bleedRect.h;

    if (bLeft > CUT_MARK_GAP_MM) {
      pushHorizontal(left, bLeft, top, -1);
      pushHorizontal(left, bLeft, bottom, -1);
    }
    if (bRight < mediaW - CUT_MARK_GAP_MM) {
      pushHorizontal(right, bRight, top, 1);
      pushHorizontal(right, bRight, bottom, 1);
    }
    if (bTop > CUT_MARK_GAP_MM) {
      pushVertical(left, top, bTop, -1);
      pushVertical(right, top, bTop, -1);
    }
    if (bBottom < mediaH - CUT_MARK_GAP_MM) {
      pushVertical(left, bottom, bBottom, 1);
      pushVertical(right, bottom, bBottom, 1);
    }
  }

  return marks;
}

interface PackedSlot {
  readonly rect: RectMm;
  readonly rotated: boolean;
}

/**
 * Packs the maximum number of `itemW × itemH` prints onto `availW × availH` (testing pure grids and
 * two-band mixed-orientation shelves) so exact prints use the fewest possible sheets.
 */
export function packExactSlotsOnSheet(
  availW: number,
  availH: number,
  itemW: number,
  itemH: number,
  gapMm: number,
  allowRotate = true,
): readonly PackedSlot[] {
  if (availW < 1 || availH < 1 || itemW < 1 || itemH < 1) return [];
  const gap = Math.max(0, gapMm);

  let best: PackedSlot[] = [];
  const consider = (candidate: PackedSlot[]) => {
    if (candidate.length > best.length) {
      best = candidate;
      return;
    }
    if (candidate.length === best.length && candidate.length > 0) {
      // Tie-break: prefer uniform orientation (fewer rotated items) for cleaner cutting.
      const candMixed = candidate.some((s) => s.rotated) && candidate.some((s) => !s.rotated);
      const bestMixed = best.some((s) => s.rotated) && best.some((s) => !s.rotated);
      if (!candMixed && bestMixed) best = candidate;
    }
  };

  const makeGrid = (
    ox: number,
    oy: number,
    cols: number,
    rows: number,
    w: number,
    h: number,
    rotated: boolean,
  ): PackedSlot[] => {
    const out: PackedSlot[] = [];
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        out.push({
          rect: { x: ox + c * (w + gap), y: oy + r * (h + gap), w, h },
          rotated,
        });
      }
    }
    return out;
  };

  const cols0 = Math.floor((availW + gap + CROP_EPSILON_MM) / (itemW + gap));
  const rows0 = Math.floor((availH + gap + CROP_EPSILON_MM) / (itemH + gap));
  if (cols0 > 0 && rows0 > 0) {
    consider(makeGrid(0, 0, cols0, rows0, itemW, itemH, false));
  }

  if (allowRotate && Math.abs(itemW - itemH) > CROP_EPSILON_MM) {
    const colsR = Math.floor((availW + gap + CROP_EPSILON_MM) / (itemH + gap));
    const rowsR = Math.floor((availH + gap + CROP_EPSILON_MM) / (itemW + gap));
    if (colsR > 0 && rowsR > 0) {
      consider(makeGrid(0, 0, colsR, rowsR, itemH, itemW, true));
    }

    // Two-band horizontal splits (top band one orientation, bottom band rotated).
    for (const [w1, h1, rot1, w2, h2, rot2] of [
      [itemW, itemH, false, itemH, itemW, true] as const,
      [itemH, itemW, true, itemW, itemH, false] as const,
    ]) {
      const c1 = Math.floor((availW + gap + CROP_EPSILON_MM) / (w1 + gap));
      const maxR1 = Math.floor((availH + gap + CROP_EPSILON_MM) / (h1 + gap));
      const c2 = Math.floor((availW + gap + CROP_EPSILON_MM) / (w2 + gap));
      if (c1 > 0 && c2 > 0) {
        for (let r1 = 1; r1 <= maxR1; r1 += 1) {
          const usedH = r1 * h1 + r1 * gap;
          const remH = availH - usedH;
          const r2 = remH >= h2 - CROP_EPSILON_MM ? Math.floor((remH + gap + CROP_EPSILON_MM) / (h2 + gap)) : 0;
          if (r2 > 0) {
            consider([
              ...makeGrid(0, 0, c1, r1, w1, h1, rot1),
              ...makeGrid(0, usedH, c2, r2, w2, h2, rot2),
            ]);
          }
        }
      }

      // Two-band vertical splits (left band one orientation, right band rotated).
      const r1 = Math.floor((availH + gap + CROP_EPSILON_MM) / (h1 + gap));
      const maxC1 = Math.floor((availW + gap + CROP_EPSILON_MM) / (w1 + gap));
      const r2 = Math.floor((availH + gap + CROP_EPSILON_MM) / (h2 + gap));
      if (r1 > 0 && r2 > 0) {
        for (let col1 = 1; col1 <= maxC1; col1 += 1) {
          const usedW = col1 * w1 + col1 * gap;
          const remW = availW - usedW;
          const col2 = remW >= w2 - CROP_EPSILON_MM ? Math.floor((remW + gap + CROP_EPSILON_MM) / (w2 + gap)) : 0;
          if (col2 > 0) {
            consider([
              ...makeGrid(0, 0, col1, r1, w1, h1, rot1),
              ...makeGrid(usedW, 0, col2, r2, w2, h2, rot2),
            ]);
          }
        }
      }
    }
  }

  return best;
}

function centerSlotsInBox(slots: readonly PackedSlot[], box: RectMm): readonly PackedSlot[] {
  if (slots.length === 0) return [];
  let maxX = 0;
  let maxY = 0;
  for (const s of slots) {
    maxX = Math.max(maxX, s.rect.x + s.rect.w);
    maxY = Math.max(maxY, s.rect.y + s.rect.h);
  }
  const dx = box.x + (box.w - maxX) / 2;
  const dy = box.y + (box.h - maxY) / 2;
  return slots.map((s) => ({
    rotated: s.rotated,
    rect: { x: s.rect.x + dx, y: s.rect.y + dy, w: s.rect.w, h: s.rect.h },
  }));
}

function gridForCopyCount(count: number, availW: number, availH: number): { readonly cols: number; readonly rows: number } {
  if (count <= 1) return { cols: 1, rows: 1 };
  if (count === 2) return availW >= availH ? { cols: 2, rows: 1 } : { cols: 1, rows: 2 };
  if (count === 4) return { cols: 2, rows: 2 };
  if (count === 6) return availW >= availH ? { cols: 3, rows: 2 } : { cols: 2, rows: 3 };
  return { cols: 3, rows: 3 };
}

/**
 * Evaluates print sharpness in plain language: "Sharp", "Fine from an arm's length", or
 * "Too small for this size: 72 of 200 points per inch", together with the largest size that stays good.
 */
export function evaluatePrintSharpness(
  cells: readonly PrintPlacedCell[],
  unit: PrintUnit,
): PrintSharpnessVerdict {
  if (cells.length === 0) {
    return {
      tier: 'sharp',
      effectivePpi: PRINT_MAX_DPI,
      headline: 'Sharp',
      detail: `${PRINT_MAX_DPI.toString()} points per inch`,
      maxGoodWidthMm: 0,
      maxGoodHeightMm: 0,
      maxGoodLabel: formatPhysicalSize(0, 0, unit),
    };
  }

  let worst = cells[0]!;
  for (const cell of cells) {
    if (cell.effectiveDpi < worst.effectiveDpi) worst = cell;
  }

  const ppi = Math.max(1, Math.round(worst.effectiveDpi));
  // Visible source pixels inside the requested frame (never paper-clipped) determine the largest good print at 200 ppi.
  const basisRect = worst.requestedTrimRect ?? worst.trimRect;
  const visiblePxW = basisRect.w * (worst.effectiveDpi / MM_PER_INCH);
  const visiblePxH = basisRect.h * (worst.effectiveDpi / MM_PER_INCH);
  const maxGoodWidthMm = (visiblePxW / PRINT_GOOD_PPI) * MM_PER_INCH;
  const maxGoodHeightMm = (visiblePxH / PRINT_GOOD_PPI) * MM_PER_INCH;
  const maxGoodLabel = formatPhysicalSize(maxGoodWidthMm, maxGoodHeightMm, unit);
  const distinctPhotos = new Set(cells.map((c) => c.photoId)).size;
  const worstPhotoName = distinctPhotos > 1 ? worst.photoName : undefined;

  if (ppi >= PRINT_SHARP_PPI) {
    const shownPpi = Math.min(PRINT_MAX_DPI, ppi);
    return {
      tier: 'sharp',
      effectivePpi: ppi,
      headline: 'Sharp',
      detail: `${shownPpi.toString()} points per inch`,
      maxGoodWidthMm,
      maxGoodHeightMm,
      maxGoodLabel,
      ...(worstPhotoName ? { worstPhotoName } : {}),
    };
  }

  if (ppi >= PRINT_ARMS_LENGTH_PPI) {
    const sharpW = (visiblePxW / PRINT_SHARP_PPI) * MM_PER_INCH;
    const sharpH = (visiblePxH / PRINT_SHARP_PPI) * MM_PER_INCH;
    const sharpLabel = formatPhysicalSize(sharpW, sharpH, unit);
    return {
      tier: 'arms-length',
      effectivePpi: ppi,
      headline: "Fine from an arm's length",
      detail: `${ppi.toString()} points per inch · Sharp up to ${sharpLabel}`,
      maxGoodWidthMm,
      maxGoodHeightMm,
      maxGoodLabel,
      ...(worstPhotoName ? { worstPhotoName } : {}),
    };
  }

  return {
    tier: 'too-small',
    effectivePpi: ppi,
    headline: `Too small for this size: ${ppi.toString()} of ${PRINT_GOOD_PPI.toString()} points per inch`,
    detail: `Good up to ${maxGoodLabel}`,
    maxGoodWidthMm,
    maxGoodHeightMm,
    maxGoodLabel,
    ...(worstPhotoName ? { worstPhotoName } : {}),
  };
}

/** Picks portrait or landscape orientation for the sheet when auto-orientation is active. */
function chooseSheetOrientation(input: PrintPlanInput): PrintOrientation {
  if (!input.autoSheetOrientation) return input.orientation;
  const primary = input.photos[0];
  if (!primary) return input.orientation;
  if (input.arrangement === 'contact') {
    return input.contactRows > input.contactCols ? 'portrait' : 'landscape';
  }

  const pSize = sheetSizeMm(input.sheet, 'portrait', input.customSheetMm);
  const lSize = sheetSizeMm(input.sheet, 'landscape', input.customSheetMm);
  if (Math.abs(pSize.widthMm - lSize.widthMm) < CROP_EPSILON_MM) return 'portrait';

  if (input.mode === 'exact') {
    const bleedMm = input.bleed ? PRINT_BLEED_MM : 0;
    const pm = Math.max(0, input.printerMarginMm);
    const gap = Math.max(bleedMm * 2 + (input.cutMarks ? 4 : 2), input.cutMarks ? 6 : 3);
    const pCap = packExactSlotsOnSheet(
      Math.max(1, pSize.widthMm - pm * 2 - bleedMm * 2),
      Math.max(1, pSize.heightMm - pm * 2 - bleedMm * 2),
      input.exactWidthMm,
      input.exactHeightMm,
      gap,
      true,
    ).length;
    const lCap = packExactSlotsOnSheet(
      Math.max(1, lSize.widthMm - pm * 2 - bleedMm * 2),
      Math.max(1, lSize.heightMm - pm * 2 - bleedMm * 2),
      input.exactWidthMm,
      input.exactHeightMm,
      gap,
      true,
    ).length;
    if (lCap > pCap) return 'landscape';
    if (pCap > lCap) return 'portrait';
    return input.orientation;
  }
  return defaultPrintOrientation(primary.widthPx, primary.heightPx, 1);
}

/**
 * Computes the complete multi-page physical print plan (in exact millimetres) shared by the dialog
 * preview, the browser print sheet portal, and the print-shop PDF writer.
 */
export function computePrintDocumentPlan(input: PrintPlanInput): PrintDocumentPlan {
  const photos: readonly PrintPhotoItem[] = input.photos.length > 0
    ? input.photos
    : [{ id: 'placeholder', name: 'Photo', widthPx: 1, heightPx: 1 }];
  const primary = photos[0]!;
  const rawOrientation = chooseSheetOrientation(input);
  const { widthMm: sheetW, heightMm: sheetH } = sheetSizeMm(input.sheet, rawOrientation, input.customSheetMm);
  const sheetOrientation: PrintOrientation = input.sheet === 'custom'
    ? (sheetW > sheetH + CROP_EPSILON_MM ? 'landscape' : sheetH > sheetW + CROP_EPSILON_MM ? 'portrait' : rawOrientation)
    : rawOrientation;
  const bleedMm = input.bleed ? PRINT_BLEED_MM : 0;
  const maxPm = Math.min(20, maxMarginMm(sheetW, sheetH));
  const printerMarginMm = Math.max(0, Math.min(maxPm, Number.isFinite(input.printerMarginMm) ? input.printerMarginMm : 0));
  const cropOffsets = input.cropOffsets ?? {};
  const offsetFor = (photoId: string): PrintCropOffset => clampCropOffset(cropOffsets[photoId]);

  const pages: PrintPagePlan[] = [];
  let isEdgeToEdgeBleedSheet = false;
  let overflowsPaper = false;
  let printWidthMm = 0;
  let printHeightMm = 0;

  // ── 1. Contact sheet (grid with photo names across as many sheets as needed) ──
  if (input.arrangement === 'contact') {
    const cols = Math.max(1, Math.min(10, Math.round(input.contactCols)));
    const rows = Math.max(1, Math.min(12, Math.round(input.contactRows)));
    const perPage = cols * rows;
    const outer = Math.max(printerMarginMm, 8);
    const headerH = input.projectTitle ? 7 : 0;
    const gapX = 4;
    const gapY = input.contactShowNames ? 5 : 4;
    const captionH = input.contactShowNames ? 4.5 : 0;

    const availW = Math.max(10, sheetW - outer * 2 - gapX * (cols - 1));
    const availH = Math.max(10, sheetH - outer * 2 - headerH - gapY * (rows - 1));
    const slotW = availW / cols;
    const slotH = availH / rows;
    const imgSlotH = Math.max(4, slotH - captionH);

    const pageCount = Math.max(1, Math.ceil(photos.length / perPage));
    for (let p = 0; p < pageCount; p += 1) {
      const slice = photos.slice(p * perPage, (p + 1) * perPage);
      const cells: PrintPlacedCell[] = slice.map((photo, idx) => {
        const r = Math.floor(idx / cols);
        const c = idx % cols;
        const slotX = outer + c * (slotW + gapX);
        const slotY = outer + headerH + r * (slotH + gapY);
        const photoBox: RectMm = { x: slotX, y: slotY, w: slotW, h: imgSlotH };
        const fontSizePt = cols >= 5 ? 6.5 : 7.5;
        const caption = input.contactShowNames
          ? {
              text: photo.name,
              x: slotX,
              y: slotY + imgSlotH + 1,
              w: slotW,
              h: captionH - 1,
              fontSizePt,
            }
          : undefined;
        return buildPlacedCell({
          cellId: `p${p.toString()}-c${idx.toString()}-${photo.id}`,
          photo,
          trimRect: photoBox,
          bleedMm: 0,
          fitContain: input.mode !== 'fill',
          rotationDeg: 0,
          cropOffset: offsetFor(photo.id),
          caption,
        });
      });

      const trimBox: RectMm = { x: 0, y: 0, w: sheetW, h: sheetH };
      const cutMarks = input.cutMarks ? buildSheetCutMarks(cells, sheetW, sheetH) : [];
      const header = input.projectTitle
        ? {
            text: pageCount > 1
              ? `${input.projectTitle} · Page ${(p + 1).toString()} of ${pageCount.toString()}`
              : input.projectTitle,
            x: outer,
            y: outer,
            w: sheetW - outer * 2,
            fontSizePt: 9,
          }
        : undefined;

      pages.push({
        pageIndex: p,
        mediaWidthMm: sheetW,
        mediaHeightMm: sheetH,
        trimBox,
        bleedBox: trimBox,
        printerMarginMm,
        cells,
        cutMarks,
        ...(header ? { header } : {}),
      });
    }

    const firstCell = pages[0]?.cells[0];
    printWidthMm = firstCell?.trimRect.w ?? slotW;
    printHeightMm = firstCell?.trimRect.h ?? imgSlotH;
  } else if (
    // ── 2. Single photo edge-to-edge full-bleed print-shop page (3 mm bleed outside TrimBox) ──
    input.arrangement === 'single'
    && bleedMm > 0
    && (
      input.mode === 'fill'
      || (input.mode === 'exact'
        && Math.abs(input.exactWidthMm - sheetW) < 0.25
        && Math.abs(input.exactHeightMm - sheetH) < 0.25)
    )
  ) {
    isEdgeToEdgeBleedSheet = true;
    const slug = input.cutMarks ? PRINT_BLEED_SLUG_MM : 0;
    const mediaW = sheetW + 2 * (bleedMm + slug);
    const mediaH = sheetH + 2 * (bleedMm + slug);
    const bleedBox: RectMm = { x: slug, y: slug, w: sheetW + bleedMm * 2, h: sheetH + bleedMm * 2 };
    const trimBox: RectMm = { x: slug + bleedMm, y: slug + bleedMm, w: sheetW, h: sheetH };

    const cell = buildPlacedCell({
      cellId: `p0-c0-${primary.id}`,
      photo: primary,
      trimRect: trimBox,
      bleedMm,
      fitContain: false,
      rotationDeg: 0,
      cropOffset: offsetFor(primary.id),
    });

    pages.push({
      pageIndex: 0,
      mediaWidthMm: mediaW,
      mediaHeightMm: mediaH,
      trimBox,
      bleedBox,
      printerMarginMm: 0,
      cells: [cell],
      cutMarks: input.cutMarks ? buildBleedCropMarks(trimBox, bleedBox) : [],
    });

    printWidthMm = sheetW;
    printHeightMm = sheetH;
  } else if (input.mode === 'exact') {
    // ── 3. Exact physical size (single, copies, fill-sheet, or project pack in fewest sheets) ──
    const reqW = Math.max(10, Math.min(1200, Number.isFinite(input.exactWidthMm) ? input.exactWidthMm : 100));
    const reqH = Math.max(10, Math.min(1200, Number.isFinite(input.exactHeightMm) ? input.exactHeightMm : 150));
    printWidthMm = reqW;
    printHeightMm = reqH;

    const effectiveMargin = bleedMm > 0 ? Math.max(printerMarginMm, bleedMm + (input.cutMarks ? 5 : 1)) : printerMarginMm;
    const printableBox: RectMm = {
      x: effectiveMargin,
      y: effectiveMargin,
      w: Math.max(1, sheetW - effectiveMargin * 2),
      h: Math.max(1, sheetH - effectiveMargin * 2),
    };
    const gap = Math.max(bleedMm * 2 + (input.cutMarks ? 4 : 2), input.cutMarks ? 6 : 3);
    const allowRotate = input.arrangement === 'pack' || input.copies === 'fill-sheet';

    const maxSlots = packExactSlotsOnSheet(printableBox.w, printableBox.h, reqW, reqH, gap, allowRotate);

    // Build the ordered list of photo items to place.
    let itemsToPlace: readonly PrintPhotoItem[];
    if (input.arrangement === 'pack') {
      itemsToPlace = photos;
    } else if (input.arrangement === 'single') {
      itemsToPlace = [primary];
    } else {
      const count = input.copies === 'fill-sheet' ? Math.max(1, maxSlots.length) : input.copies;
      itemsToPlace = Array.from({ length: count }, () => primary);
    }

    if (maxSlots.length === 0) {
      // Requested exact print exceeds the sheet's printable box: center it on the sheet and flag overflow.
      overflowsPaper = reqW > sheetW + CROP_EPSILON_MM || reqH > sheetH + CROP_EPSILON_MM
        || reqW > printableBox.w + CROP_EPSILON_MM || reqH > printableBox.h + CROP_EPSILON_MM;
      for (let p = 0; p < itemsToPlace.length; p += 1) {
        const photo = itemsToPlace[p]!;
        const rawTrim: RectMm = {
          x: (sheetW - reqW) / 2,
          y: (sheetH - reqH) / 2,
          w: reqW,
          h: reqH,
        };
        const clippedTrim = clampRectToBounds(rawTrim, sheetW, sheetH);
        const covered = computeCoverImageRect(rawTrim, photo.widthPx, photo.heightPx, offsetFor(photo.id));
        const effectiveDpi = Math.max(1, photo.widthPx) / (covered.imgRect.w / MM_PER_INCH);
        const targetDpi = Math.min(PRINT_MAX_DPI, Math.max(1, effectiveDpi));
        const cell: PrintPlacedCell = {
          cellId: `p${p.toString()}-c0-${photo.id}`,
          photoId: photo.id,
          photoName: photo.name,
          sourceWidthPx: photo.widthPx,
          sourceHeightPx: photo.heightPx,
          trimRect: clippedTrim,
          requestedTrimRect: rawTrim,
          bleedRect: clippedTrim,
          imgRect: covered.imgRect,
          rotationDeg: 0,
          cropOffset: offsetFor(photo.id),
          isCropped: true,
          effectiveDpi,
          targetBleedPixels: {
            width: Math.max(1, Math.round((clippedTrim.w / MM_PER_INCH) * targetDpi)),
            height: Math.max(1, Math.round((clippedTrim.h / MM_PER_INCH) * targetDpi)),
          },
        };
        const trimBox: RectMm = { x: 0, y: 0, w: sheetW, h: sheetH };
        pages.push({
          pageIndex: p,
          mediaWidthMm: sheetW,
          mediaHeightMm: sheetH,
          trimBox,
          bleedBox: trimBox,
          printerMarginMm,
          cells: [cell],
          cutMarks: input.cutMarks ? buildSheetCutMarks([cell], sheetW, sheetH) : [],
        });
      }
    } else {
      const perPage = input.arrangement === 'copies' && input.copies !== 'fill-sheet'
        ? Math.min(input.copies, maxSlots.length)
        : maxSlots.length;
      if (input.arrangement === 'copies' && input.copies !== 'fill-sheet' && input.copies > maxSlots.length) {
        // Multi-sheet spillover if the user asked for e.g. 9 large copies that fit 2 per sheet.
        overflowsPaper = false;
      }
      const pageCount = Math.max(1, Math.ceil(itemsToPlace.length / perPage));
      for (let p = 0; p < pageCount; p += 1) {
        const slice = itemsToPlace.slice(p * perPage, (p + 1) * perPage);
        const activeSlots = centerSlotsInBox(maxSlots.slice(0, slice.length), printableBox);
        const cells = slice.map((photo, idx) => {
          const slot = activeSlots[idx]!;
          // In pack mode, align photo orientation with the slot automatically when rotating reduces cropping.
          const slotLandscape = slot.rect.w > slot.rect.h + CROP_EPSILON_MM;
          const photoLandscape = photo.widthPx > photo.heightPx;
          const shouldRotate = input.arrangement === 'pack'
            ? (Math.abs(slot.rect.w - slot.rect.h) > CROP_EPSILON_MM && slotLandscape !== photoLandscape)
            : slot.rotated;
          return buildPlacedCell({
            cellId: `p${p.toString()}-c${idx.toString()}-${photo.id}`,
            photo,
            trimRect: slot.rect,
            bleedMm,
            fitContain: false,
            rotationDeg: shouldRotate ? 90 : 0,
            cropOffset: offsetFor(photo.id),
          });
        });
        const trimBox: RectMm = { x: 0, y: 0, w: sheetW, h: sheetH };
        pages.push({
          pageIndex: p,
          mediaWidthMm: sheetW,
          mediaHeightMm: sheetH,
          trimBox,
          bleedBox: trimBox,
          printerMarginMm,
          cells,
          cutMarks: input.cutMarks ? buildSheetCutMarks(cells, sheetW, sheetH) : [],
        });
      }
    }
  } else {
    // ── 4. Fill or Fit mode (single, copies, or project pack across sheets) ──
    const numericCopies = input.arrangement === 'single'
      ? 1
      : input.copies === 'fill-sheet'
        ? 4
        : input.copies;
    const perPage = Math.max(1, numericCopies);

    const itemsToPlace: readonly PrintPhotoItem[] = input.arrangement === 'pack'
      ? photos
      : Array.from({ length: perPage }, () => primary);

    const baseMargin = input.mode === 'fit'
      ? Math.max(printerMarginMm, Math.min(maxMarginMm(sheetW, sheetH), input.fitMarginMm))
      : perPage > 1 && (input.cutMarks || bleedMm > 0)
        ? Math.max(printerMarginMm, bleedMm + 5)
        : printerMarginMm;
    const gap = perPage > 1
      ? Math.max(
          bleedMm * 2 + (input.cutMarks ? 4 : 2),
          input.cutMarks ? 6 : (input.mode === 'fill' && baseMargin === 0 ? 0 : 4),
        )
      : 0;

    const { cols, rows } = gridForCopyCount(perPage, sheetW - baseMargin * 2, sheetH - baseMargin * 2);
    const cellW = Math.max(4, (sheetW - baseMargin * 2 - gap * (cols - 1)) / cols);
    const cellH = Math.max(4, (sheetH - baseMargin * 2 - gap * (rows - 1)) / rows);
    const pageCount = Math.max(1, Math.ceil(itemsToPlace.length / perPage));

    for (let p = 0; p < pageCount; p += 1) {
      const slice = itemsToPlace.slice(p * perPage, (p + 1) * perPage);
      const cells: PrintPlacedCell[] = [];

      if (input.mode === 'fit' && input.arrangement !== 'pack') {
        // Keep copies tightly grouped with symmetric gaps around their actual fitted photo boxes.
        const fittedW = Math.min(cellW, cellH * (primary.widthPx / Math.max(1, primary.heightPx)));
        const fittedH = fittedW / (primary.widthPx / Math.max(1, primary.heightPx));
        const blockW = cols * fittedW + (cols - 1) * gap;
        const blockH = rows * fittedH + (rows - 1) * gap;
        const startX = (sheetW - blockW) / 2;
        const startY = (sheetH - blockH) / 2;
        for (let idx = 0; idx < slice.length; idx += 1) {
          const r = Math.floor(idx / cols);
          const c = idx % cols;
          const x = startX + c * (fittedW + gap);
          const y = startY + r * (fittedH + gap);
          cells.push(buildPlacedCell({
            cellId: `p${p.toString()}-c${idx.toString()}-${slice[idx]!.id}`,
            photo: slice[idx]!,
            trimRect: { x, y, w: fittedW, h: fittedH },
            bleedMm: 0,
            fitContain: true,
            rotationDeg: 0,
            cropOffset: offsetFor(slice[idx]!.id),
          }));
        }
      } else {
        for (let idx = 0; idx < slice.length; idx += 1) {
          const photo = slice[idx]!;
          const r = Math.floor(idx / cols);
          const c = idx % cols;
          const slot: RectMm = {
            x: baseMargin + c * (cellW + gap),
            y: baseMargin + r * (cellH + gap),
            w: cellW,
            h: cellH,
          };
          const slotLandscape = cellW > cellH + CROP_EPSILON_MM;
          const photoLandscape = photo.widthPx > photo.heightPx;
          const shouldRotate = input.arrangement === 'pack' && Math.abs(cellW - cellH) > CROP_EPSILON_MM && slotLandscape !== photoLandscape;
          cells.push(buildPlacedCell({
            cellId: `p${p.toString()}-c${idx.toString()}-${photo.id}`,
            photo,
            trimRect: slot,
            bleedMm: input.mode === 'fill' ? bleedMm : 0,
            fitContain: input.mode === 'fit',
            rotationDeg: shouldRotate ? 90 : 0,
            cropOffset: offsetFor(photo.id),
          }));
        }
      }

      const trimBox: RectMm = { x: 0, y: 0, w: sheetW, h: sheetH };
      pages.push({
        pageIndex: p,
        mediaWidthMm: sheetW,
        mediaHeightMm: sheetH,
        trimBox,
        bleedBox: trimBox,
        printerMarginMm,
        cells,
        cutMarks: input.cutMarks ? buildSheetCutMarks(cells, sheetW, sheetH) : [],
      });
    }

    const firstCell = pages[0]?.cells[0];
    printWidthMm = firstCell?.trimRect.w ?? sheetW;
    printHeightMm = firstCell?.trimRect.h ?? sheetH;
  }

  const allCells = pages.flatMap((page) => page.cells);
  const isCropped = allCells.some((cell) => cell.isCropped);
  const potentialMarks = isEdgeToEdgeBleedSheet
    ? true
    : pages.some((page) => buildSheetCutMarks(page.cells, page.mediaWidthMm, page.mediaHeightMm).length > 0);
  const canShowCutMarks = isEdgeToEdgeBleedSheet || allCells.length > 1 || potentialMarks;
  const sharpness = evaluatePrintSharpness(allCells, input.displayUnit);

  return {
    pages,
    sheetWidthMm: sheetW,
    sheetHeightMm: sheetH,
    sheetOrientation,
    bleedMm,
    isEdgeToEdgeBleedSheet,
    printWidthMm,
    printHeightMm,
    totalPlacedPhotos: allCells.length,
    isCropped,
    overflowsPaper,
    canShowCutMarks,
    sharpness,
  };
}

/** Converts a sheet dimension in millimetres into the user's chosen display unit, rounded to 0.1. */
export function roundedUnitInput(mm: number, unit: PrintUnit): number {
  return Math.round(mmToUnit(mm, unit) * 10) / 10;
}

export { MM_PER_CM, MM_PER_INCH };
