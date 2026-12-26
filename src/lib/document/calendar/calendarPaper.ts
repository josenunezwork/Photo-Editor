/**
 * Calendar paper formats, orientations, working print pixel sizes, and bleed math.
 */

import { usesLetterPaper } from '@/lib/export/quickPresets';

export type CalendarPaperId = 'a4' | 'a3' | 'letter' | 'square';
export type CalendarOrientation = 'portrait' | 'landscape';

export interface CalendarPaperSpec {
  readonly id: CalendarPaperId;
  readonly label: string;
  /** Short edge in millimetres. */
  readonly shortMm: number;
  /** Long edge in millimetres (equal to `shortMm` for square). */
  readonly longMm: number;
  /** Default authoring DPI for crisp print-shop output while staying responsive in-browser. */
  readonly dpi: number;
}

const MM_PER_INCH = 25.4;

/** Standard print-shop bleed in millimetres (3 mm ≈ 0.118 in). */
export const DEFAULT_CALENDAR_BLEED_MM = 3;

export const CALENDAR_PAPERS: readonly CalendarPaperSpec[] = [
  { id: 'a4', label: 'A4', shortMm: 210, longMm: 297, dpi: 300 },
  { id: 'a3', label: 'A3', shortMm: 297, longMm: 420, dpi: 240 },
  { id: 'letter', label: 'Letter', shortMm: 215.9, longMm: 279.4, dpi: 300 },
  { id: 'square', label: 'Square', shortMm: 210, longMm: 210, dpi: 300 },
];

export function calendarPaperSpec(id: CalendarPaperId): CalendarPaperSpec {
  return CALENDAR_PAPERS.find((paper) => paper.id === id) ?? CALENDAR_PAPERS[0]!;
}

/** Regional first-time paper default: Letter in Letter regions, A4 elsewhere. */
export function defaultCalendarPaper(language?: string): CalendarPaperId {
  return usesLetterPaper(language) ? 'letter' : 'a4';
}

export function calendarPageMm(
  paper: CalendarPaperId,
  orientation: CalendarOrientation,
): { readonly widthMm: number; readonly heightMm: number } {
  const spec = calendarPaperSpec(paper);
  if (spec.shortMm === spec.longMm) return { widthMm: spec.shortMm, heightMm: spec.longMm };
  return orientation === 'landscape'
    ? { widthMm: spec.longMm, heightMm: spec.shortMm }
    : { widthMm: spec.shortMm, heightMm: spec.longMm };
}

export function calendarPagePixels(
  paper: CalendarPaperId,
  orientation: CalendarOrientation,
  dpiOverride?: number,
): { readonly width: number; readonly height: number; readonly dpi: number } {
  const spec = calendarPaperSpec(paper);
  const dpi = dpiOverride ?? spec.dpi;
  const { widthMm, heightMm } = calendarPageMm(paper, orientation);
  return {
    width: Math.max(1, Math.round((widthMm / MM_PER_INCH) * dpi)),
    height: Math.max(1, Math.round((heightMm / MM_PER_INCH) * dpi)),
    dpi,
  };
}

export function bleedMmToPixels(bleedMm: number, dpi: number): number {
  if (!(bleedMm > 0) || !(dpi > 0)) return 0;
  return Math.max(0, Math.round((bleedMm / MM_PER_INCH) * dpi));
}

export function formatPaperSizeCaption(paper: CalendarPaperId, orientation: CalendarOrientation): string {
  const { widthMm, heightMm } = calendarPageMm(paper, orientation);
  if (paper === 'letter') {
    return orientation === 'landscape' ? '11 × 8.5 in' : '8.5 × 11 in';
  }
  const fmt = (mm: number) => (Number.isInteger(mm) ? mm.toString() : mm.toFixed(1));
  return `${fmt(widthMm)} × ${fmt(heightMm)} mm`;
}
