/**
 * Shared types, palettes, typography voices, and defaults for the photo calendar.
 */

import type { Point } from '@/model/types';

import { defaultCalendarYear, defaultWeekStart, type CalendarWeekStart } from './calendarDates';
import type { CalendarHolidayCountry } from './calendarHolidays';
import { defaultCalendarPaper, type CalendarOrientation, type CalendarPaperId } from './calendarPaper';

export type CalendarDesignId = 'strip' | 'grid' | 'poster' | 'desk';
export type CalendarPaletteId = 'warm-paper' | 'gallery-white' | 'graphite' | 'stone' | 'custom';
export type CalendarTypographyId = 'sans' | 'serif' | 'grotesk';
export type CalendarPhotoOrderMode = 'date-taken' | 'chosen' | 'manual';

export interface CalendarColors {
  readonly paper: string;
  readonly ink: string;
  readonly muted: string;
  readonly rule: string;
  readonly accent: string;
}

export interface CalendarPalettePreset {
  readonly id: Exclude<CalendarPaletteId, 'custom'>;
  readonly label: string;
  readonly colors: CalendarColors;
}

export const CALENDAR_PALETTES: readonly CalendarPalettePreset[] = [
  {
    id: 'warm-paper',
    label: 'Warm Paper',
    colors: {
      paper: '#f8f7f4',
      ink: '#1a1a1c',
      muted: '#6e6e73',
      rule: '#dedcd6',
      accent: '#e05a4d',
    },
  },
  {
    id: 'gallery-white',
    label: 'Gallery White',
    colors: {
      paper: '#ffffff',
      ink: '#141416',
      muted: '#6d6d72',
      rule: '#e4e4e7',
      accent: '#e05a4d',
    },
  },
  {
    id: 'graphite',
    label: 'Graphite',
    colors: {
      paper: '#19191b',
      ink: '#f2f2f0',
      muted: '#98989e',
      rule: '#323236',
      accent: '#ff6a5c',
    },
  },
  {
    id: 'stone',
    label: 'Stone',
    colors: {
      paper: '#eceae4',
      ink: '#1c1c1e',
      muted: '#626268',
      rule: '#d2cfc7',
      accent: '#c94d42',
    },
  },
];

export interface CalendarTypographyPreset {
  readonly id: CalendarTypographyId;
  readonly label: string;
  readonly displayFont: string;
  readonly bodyFont: string;
}

export const CALENDAR_TYPOGRAPHY: readonly CalendarTypographyPreset[] = [
  {
    id: 'sans',
    label: 'Modern Sans',
    displayFont: 'Inter, -apple-system, BlinkMacSystemFont, "Helvetica Neue", sans-serif',
    bodyFont: 'Inter, -apple-system, BlinkMacSystemFont, "Helvetica Neue", sans-serif',
  },
  {
    id: 'serif',
    label: 'Editorial Serif',
    displayFont: 'Georgia, "Iowan Old Style", "Times New Roman", serif',
    bodyFont: 'Inter, -apple-system, BlinkMacSystemFont, "Helvetica Neue", sans-serif',
  },
  {
    id: 'grotesk',
    label: 'Swiss Grotesk',
    displayFont: '"Helvetica Neue", Helvetica, Arial, sans-serif',
    bodyFont: '"Helvetica Neue", Helvetica, Arial, sans-serif',
  },
];

export interface CalendarDesignOption {
  readonly id: CalendarDesignId;
  readonly name: string;
  readonly description: string;
  readonly pageCount: 1 | 13;
}

export const CALENDAR_DESIGNS: readonly CalendarDesignOption[] = [
  {
    id: 'strip',
    name: 'Photo & strip',
    description: 'Large photo with a thin row of days',
    pageCount: 13,
  },
  {
    id: 'grid',
    name: 'Photo & grid',
    description: 'Photo above a clean monthly grid',
    pageCount: 13,
  },
  {
    id: 'poster',
    name: 'Year poster',
    description: 'All twelve months around one photo',
    pageCount: 1,
  },
  {
    id: 'desk',
    name: 'Desk tent',
    description: 'Folded card calendar for a desk',
    pageCount: 13,
  },
];

export interface CalendarOwnDay {
  readonly id: string;
  /** 1..12 */
  readonly month: number;
  /** 1..31 */
  readonly day: number;
  /** Short personal label, e.g. "Anna 7". */
  readonly label: string;
}

export interface CalendarSpec {
  readonly design: CalendarDesignId;
  readonly paper: CalendarPaperId;
  readonly orientation: CalendarOrientation;
  /** Starting year (defaults to 2027 in late Dec 2026). */
  readonly year: number;
  /** Starting month 1..12 (defaults to 1 = January). */
  readonly startMonth: number;
  readonly weekStart: CalendarWeekStart;
  /** BCP 47 locale tag, or `''` for the system's own language. */
  readonly locale: string;
  readonly showWeekNumbers: boolean;
  /** Switched off (`null`) by default. */
  readonly holidayCountry: CalendarHolidayCountry | null;
  readonly ownDays: readonly CalendarOwnDay[];
  readonly paletteId: CalendarPaletteId;
  readonly colors: CalendarColors;
  readonly typography: CalendarTypographyId;
  /** Optional custom cover title (defaults to year span like "2027"). */
  readonly coverTitle?: string;
}

export interface CalendarPageLink {
  readonly pageIndex: number;
  readonly refId: string;
  readonly title: string;
  readonly focus: Point;
}

/** Month page retained in `documents[0].versions` while a 13-page calendar is temporarily in 1-page Year Poster mode. */
export interface CalendarParkedPage {
  readonly pageIndex: number;
  readonly refId: string;
  readonly tileDocumentId: string;
  readonly versionId: string;
  readonly title: string;
  readonly focus: Point;
}

/** Archived project state captured before "Apply to all pages" so one click restores every prior page intact. */
export interface CalendarPreviousDesignSnapshot {
  readonly spec: CalendarSpec;
  readonly pages: readonly CalendarPageLink[];
  readonly parkedPages?: readonly CalendarParkedPage[];
  readonly pageRefs: readonly {
    readonly pageIndex: number;
    readonly refId: string;
    readonly tileDocumentId: string;
    readonly title: string;
    readonly width: number;
    readonly height: number;
    readonly layerCount: number;
    readonly storageBytes?: number;
    readonly revisionAtAdd?: number;
  }[];
  readonly savedAt: number;
}

/** Persisted in localStorage under `gimpshop:calendars:v1` so Erase Local Data clears it. */
export interface CalendarProjectRecord {
  readonly calendarId: string;
  readonly projectId: string;
  readonly spec: CalendarSpec;
  readonly pages: readonly CalendarPageLink[];
  /** Retained pages 1..12 when switching to 1-page Year Poster so switching back restores every month's photo. */
  readonly parkedPages?: readonly CalendarParkedPage[];
  /** Last pre-design-change snapshot so "Apply to all pages" has a one-click Undo. */
  readonly previousDesign?: CalendarPreviousDesignSnapshot;
  readonly updatedAt: number;
}

export function calendarPageCount(design: CalendarDesignId): 1 | 13 {
  return design === 'poster' ? 1 : 13;
}

export function calendarTypographyPreset(id: CalendarTypographyId): CalendarTypographyPreset {
  return CALENDAR_TYPOGRAPHY.find((entry) => entry.id === id) ?? CALENDAR_TYPOGRAPHY[0]!;
}

export function calendarPaletteColors(id: Exclude<CalendarPaletteId, 'custom'>): CalendarColors {
  return CALENDAR_PALETTES.find((entry) => entry.id === id)?.colors ?? CALENDAR_PALETTES[0]!.colors;
}

/** Derives muted & rule tones cleanly when a person chooses custom paper & ink colors. */
export function deriveCalendarColors(paper: string, ink: string, accent: string): CalendarColors {
  const parseHex = (hex: string): [number, number, number] => {
    const clean = hex.replace('#', '');
    if (clean.length !== 6) return [128, 128, 128];
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
    ];
  };
  const mixHex = (a: string, b: string, weightB: number): string => {
    const [ar, ag, ab] = parseHex(a);
    const [br, bg, bb] = parseHex(b);
    const r = Math.round(ar * (1 - weightB) + br * weightB);
    const g = Math.round(ag * (1 - weightB) + bg * weightB);
    const bl = Math.round(ab * (1 - weightB) + bb * weightB);
    return '#' + [r, g, bl].map((v) => Math.min(255, Math.max(0, v)).toString(16).padStart(2, '0')).join('');
  };
  return {
    paper,
    ink,
    muted: mixHex(paper, ink, 0.52),
    rule: mixHex(paper, ink, 0.14),
    accent,
  };
}

export function createDefaultCalendarSpec(locale?: string, now?: Date): CalendarSpec {
  return {
    design: 'strip',
    paper: defaultCalendarPaper(locale),
    orientation: 'portrait',
    year: defaultCalendarYear(now),
    startMonth: 1,
    weekStart: defaultWeekStart(locale),
    locale: '',
    showWeekNumbers: false,
    holidayCountry: null,
    ownDays: [],
    paletteId: 'warm-paper',
    colors: { ...CALENDAR_PALETTES[0]!.colors },
    typography: 'sans',
  };
}
