/**
 * Calendar model (papers via `printLayout`/`quickPresets`, palettes, type voices)
 * and Swiss-proportioned layout engine for all four designs (`strip`, `grid`,
 * `poster`, `desk`), shared 1:1 between the live preview and Document builder.
 */

import { MM_PER_INCH, paperSizeMm } from '@/lib/export/printLayout';
import { PRINT_PPI, usesLetterPaper } from '@/lib/export/quickPresets';
import type { TextAlign, TextCaps, TextRun } from '@/model/Layer';
import type { RectShape } from '@/model/Selection';
import type { Point } from '@/model/types';

import {
  buildMonthGrid, calendarMonthsForRange, dayOfWeek, daysInMonth, defaultCalendarYear, defaultWeekStart,
  formatCalendarRangeSubtitle, formatCalendarYearSpan, formatMonthName, formatWeekdayNames, holidaysForMonth,
  isoWeekNumber, sundayWeekNumber, type CalendarHolidayCountry, type CalendarWeekStart,
} from './calendarDates';

export type CalendarDesignId = 'strip' | 'grid' | 'poster' | 'desk';
export type CalendarPaperId = 'a4' | 'a3' | 'letter' | 'square';
export type CalendarOrientation = 'portrait' | 'landscape';
export type CalendarPaletteId = 'warm-paper' | 'gallery-white' | 'graphite' | 'stone' | 'custom';
export type CalendarTypographyId = 'sans' | 'serif';

export interface CalendarColors { readonly paper: string; readonly ink: string; readonly muted: string; readonly rule: string; readonly accent: string }
export interface CalendarOwnDay { readonly id: string; readonly month: number; readonly day: number; readonly label: string }
export interface CalendarSpec {
  readonly design: CalendarDesignId; readonly paper: CalendarPaperId; readonly orientation: CalendarOrientation;
  readonly year: number; readonly startMonth: number; readonly weekStart: CalendarWeekStart; readonly locale: string;
  readonly showWeekNumbers: boolean; readonly holidayCountry: CalendarHolidayCountry | null;
  readonly ownDays: readonly CalendarOwnDay[]; readonly paletteId: CalendarPaletteId; readonly colors: CalendarColors;
  readonly typography: CalendarTypographyId; readonly coverTitle?: string;
}
export interface CalendarPageLink { readonly pageIndex: number; readonly refId: string; readonly title: string; readonly focus: Point }
export interface CalendarProjectRecord {
  readonly calendarId: string; readonly projectId: string; readonly spec: CalendarSpec; readonly pages: readonly CalendarPageLink[];
  readonly previousDesign?: {
    readonly spec: CalendarSpec; readonly pages: readonly CalendarPageLink[];
    readonly pageRefs: readonly { readonly pageIndex: number; readonly refId: string; readonly tileDocumentId: string; readonly title: string; readonly width: number; readonly height: number; readonly layerCount: number; readonly storageBytes?: number; readonly revisionAtAdd?: number }[];
  };
  readonly updatedAt: number;
}

export const CALENDAR_DESIGNS: readonly { readonly id: CalendarDesignId; readonly name: string; readonly description: string }[] = [
  { id: 'strip', name: 'Photo & strip', description: 'Large photo, day strip' },
  { id: 'grid', name: 'Photo & grid', description: 'Photo & monthly grid' },
  { id: 'poster', name: 'Year poster', description: '12 months, one photo' },
  { id: 'desk', name: 'Desk tent', description: 'Foldable desk card' },
];
export const CALENDAR_PAPERS: readonly { readonly id: CalendarPaperId; readonly label: string; readonly dpi: number }[] = [
  { id: 'a4', label: 'A4', dpi: PRINT_PPI }, { id: 'a3', label: 'A3', dpi: 240 },
  { id: 'letter', label: 'Letter', dpi: PRINT_PPI }, { id: 'square', label: 'Square', dpi: PRINT_PPI },
];
export const CALENDAR_PALETTES: readonly { readonly id: Exclude<CalendarPaletteId, 'custom'>; readonly label: string; readonly colors: CalendarColors }[] = [
  { id: 'warm-paper', label: 'Warm Paper', colors: { paper: '#f8f7f4', ink: '#1a1a1c', muted: '#6e6e73', rule: '#dedcd6', accent: '#e05a4d' } },
  { id: 'gallery-white', label: 'Gallery White', colors: { paper: '#ffffff', ink: '#141416', muted: '#6d6d72', rule: '#e4e4e7', accent: '#e05a4d' } },
  { id: 'graphite', label: 'Graphite', colors: { paper: '#19191b', ink: '#f2f2f0', muted: '#98989e', rule: '#323236', accent: '#ff6a5c' } },
  { id: 'stone', label: 'Stone', colors: { paper: '#eceae4', ink: '#1c1c1e', muted: '#626268', rule: '#d2cfc7', accent: '#c94d42' } },
];
const SANS = 'Inter, -apple-system, BlinkMacSystemFont, "Helvetica Neue", sans-serif';
export const CALENDAR_TYPOGRAPHY: readonly { readonly id: CalendarTypographyId; readonly label: string; readonly displayFont: string; readonly bodyFont: string }[] = [
  { id: 'sans', label: 'Modern Sans', displayFont: SANS, bodyFont: SANS },
  { id: 'serif', label: 'Editorial Serif', displayFont: 'Georgia, "Iowan Old Style", "Times New Roman", serif', bodyFont: SANS },
];

export const calendarPageCount = (d: CalendarDesignId): 1 | 13 => (d === 'poster' ? 1 : 13);
export const calendarPaletteColors = (id: Exclude<CalendarPaletteId, 'custom'>) => (CALENDAR_PALETTES.find((p) => p.id === id) ?? CALENDAR_PALETTES[0]!).colors;

export function deriveCalendarColors(paper: string, ink: string, accent: string): CalendarColors {
  const rgb = (hex: string) => { const h = hex.replace('#', ''); return h.length === 6 ? [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) : [128, 128, 128]; };
  const mix = (w: number) => { const a = rgb(paper), b = rgb(ink); return '#' + [0, 1, 2].map((i) => Math.min(255, Math.max(0, Math.round(a[i]! * (1 - w) + b[i]! * w))).toString(16).padStart(2, '0')).join(''); };
  return { paper, ink, muted: mix(0.52), rule: mix(0.14), accent };
}

export const calendarPageMm = (paper: CalendarPaperId, orientation: CalendarOrientation) =>
  paper === 'square' ? { widthMm: 210, heightMm: 210 } : paperSizeMm(paper, orientation);

export function calendarPagePixels(paper: CalendarPaperId, orientation: CalendarOrientation, dpiOverride?: number) {
  const dpi = dpiOverride ?? (CALENDAR_PAPERS.find((p) => p.id === paper) ?? CALENDAR_PAPERS[0]!).dpi;
  const { widthMm, heightMm } = calendarPageMm(paper, orientation);
  return { width: Math.max(1, Math.round((widthMm / MM_PER_INCH) * dpi)), height: Math.max(1, Math.round((heightMm / MM_PER_INCH) * dpi)), dpi };
}

export function formatPaperSizeCaption(paper: CalendarPaperId, orientation: CalendarOrientation): string {
  if (paper === 'letter') return orientation === 'landscape' ? '11 × 8.5 in' : '8.5 × 11 in';
  const { widthMm, heightMm } = calendarPageMm(paper, orientation), f = (n: number) => (Number.isInteger(n) ? n.toString() : n.toFixed(1));
  return `${f(widthMm)} × ${f(heightMm)} mm`;
}

export function createDefaultCalendarSpec(locale?: string, now?: Date): CalendarSpec {
  return {
    design: 'strip', paper: usesLetterPaper(locale) ? 'letter' : 'a4', orientation: 'portrait',
    year: defaultCalendarYear(now), startMonth: 1, weekStart: defaultWeekStart(locale), locale: '',
    showWeekNumbers: false, holidayCountry: null, ownDays: [],
    paletteId: 'warm-paper', colors: { ...CALENDAR_PALETTES[0]!.colors }, typography: 'sans',
  };
}

export interface CalendarRuleSpec { readonly id: string; readonly x1: number; readonly y1: number; readonly x2: number; readonly y2: number; readonly width: number; readonly color: string; readonly dash?: readonly number[]; readonly isFoldGuide?: boolean }
export interface CalendarDotSpec { readonly id: string; readonly cx: number; readonly cy: number; readonly radius: number; readonly color: string }
export interface CalendarTextSpec {
  readonly id: string; readonly name: string; readonly group: 'header' | 'days' | 'annotations' | 'back' | 'fold';
  readonly content: string; readonly x: number; readonly y: number; readonly boxWidth?: number; readonly boxHeight?: number;
  readonly fontFamily: string; readonly fontSize: number; readonly fontWeight: number; readonly color: string;
  readonly align: TextAlign; readonly letterSpacing: number; readonly lineHeight: number;
  readonly caps?: TextCaps; readonly runs?: readonly TextRun[]; readonly overflow?: 'visible' | 'clip'; readonly rotation?: number;
}
export interface CalendarPageLayout {
  readonly width: number; readonly height: number; readonly dpi: number; readonly pageIndex: number;
  readonly kind: 'cover' | 'month' | 'poster'; readonly title: string; readonly shortLabel: string;
  readonly paperColor: string; readonly photoFrame: RectShape;
  readonly rules: readonly CalendarRuleSpec[]; readonly dots: readonly CalendarDotSpec[]; readonly texts: readonly CalendarTextSpec[];
  readonly foldLineY?: number;
}

const hairline = (s: number) => Math.max(1.5, Math.round(s * 0.00075 * 10) / 10);
const shortStr = (s: string, max = 14) => (s.length > max ? s.slice(0, max - 1).trimEnd() + '…' : s);
const ownByDayMap = (list: readonly CalendarOwnDay[], month: number) => {
  const map = new Map<number, CalendarOwnDay[]>();
  for (const o of list) if (o.month === month) (map.get(o.day) ?? (map.set(o.day, []), map.get(o.day)!)).push(o);
  return map;
};

const footCharEm = (s: string) => {
  let em = 0;
  for (const ch of s) {
    const cp = ch.codePointAt(0) ?? 0;
    em += cp > 0x2e7f ? 1.02
      : ch === ' ' || ch === '·' || ch === 'i' || ch === 'l' || ch === 'j' || ch === 'I' || ch === 't' || ch === 'f' || ch === 'r' || ch === '.' || ch === ',' || ch === '’' || ch === "'" ? 0.30
      : ch === 'W' || ch === 'M' || ch === 'w' || ch === 'm' || ch === '●' ? 0.94
      : ch >= 'A' && ch <= 'Z' ? 0.66
      : ch >= '0' && ch <= '9' ? 0.58
      : 0.52;
  }
  return em;
};

function packFootnotes(entries: readonly { readonly text: string; readonly isOwnDay: boolean }[], maxLine: number, maxLines: number, colors: CalendarColors, maxEm?: number) {
  type Entry = { readonly text: string; readonly isOwnDay: boolean };
  const groups: Entry[][] = [[]];
  let len = 0;
  if (maxEm !== undefined) {
    const sepEm = 1.5, itemEm = (e: Entry) => footCharEm(e.text) + (e.isOwnDay ? 1.3 : 0);
    const fitEntry = (e: Entry): Entry => {
      if (itemEm(e) <= maxEm) return e;
      let cut = e.text;
      while (cut.length > 4 && footCharEm(`${cut}…`) + (e.isOwnDay ? 1.3 : 0) > maxEm) cut = cut.slice(0, -1);
      return { ...e, text: `${cut.trimEnd()}…` };
    };
    let dropped = 0;
    for (let idx = 0; idx < entries.length; idx += 1) {
      const e = fitEntry(entries[idx]!), step = itemEm(e);
      if ((len > 0 ? len + sepEm : 0) + step <= maxEm) {
        groups[groups.length - 1]!.push(e); len += (len > 0 ? sepEm : 0) + step;
      } else if (groups.length < maxLines) {
        groups.push([e]); len = step;
      } else {
        dropped = entries.length - idx;
        break;
      }
    }
    if (dropped > 0) {
      const last = groups[groups.length - 1]!;
      const lineEm = () => last.reduce((sum, e, i) => sum + (i > 0 ? sepEm : 0) + itemEm(e), 0);
      while (last.length > 0 && lineEm() + sepEm + footCharEm(`+${dropped} more`) > maxEm) { last.pop(); dropped += 1; }
      last.push({ text: `+${dropped} more`, isOwnDay: false });
    }
  } else {
    for (const e of entries) {
      const step = e.text.length + (e.isOwnDay ? 2 : 0);
      if (len > 0 && len + 5 + step > maxLine && groups.length < maxLines) { groups.push([e]); len = step; }
      else { groups[groups.length - 1]!.push(e); len += (len > 0 ? 5 : 0) + step; }
    }
  }
  const parts: string[] = [], runs: TextRun[] = [];
  let cur = 0;
  groups.forEach((g, li) => {
    if (li > 0) { parts.push('\n'); cur += 1; }
    g.forEach((e, i) => {
      if (i > 0) { parts.push('  ·  '); runs.push({ start: cur, end: cur + 5, style: { color: colors.muted } }); cur += 5; }
      if (e.isOwnDay) { parts.push('● '); runs.push({ start: cur, end: cur + 2, style: { color: colors.accent } }); cur += 2; }
      parts.push(e.text); runs.push({ start: cur, end: cur + e.text.length, style: { color: e.isOwnDay ? colors.ink : colors.muted, fontWeight: e.isOwnDay ? 500 : 400 } });
      cur += e.text.length;
    });
  });
  return { content: parts.join(''), runs, lineCount: groups.length };
}

export function computeCalendarPageLayout(spec: CalendarSpec, pageIndex: number, dpiOverride?: number): CalendarPageLayout {
  const { width, height, dpi } = calendarPagePixels(spec.paper, spec.orientation, dpiOverride);
  const shortEdge = Math.min(width, height), lineW = hairline(shortEdge), isLand = width > height;
  const typo = CALENDAR_TYPOGRAPHY.find((t) => t.id === spec.typography) ?? CALENDAR_TYPOGRAPHY[0]!;
  const { paper, ink, muted, rule, accent } = spec.colors;
  const yearSpan = formatCalendarYearSpan(spec.year, spec.startMonth), coverTitle = spec.coverTitle?.trim() || yearSpan;
  const coverSub = formatCalendarRangeSubtitle(spec.year, spec.startMonth, spec.locale);
  const months = calendarMonthsForRange(spec.year, spec.startMonth);
  const rules: CalendarRuleSpec[] = [], dots: CalendarDotSpec[] = [], texts: CalendarTextSpec[] = [];
  const putText = (t: Partial<CalendarTextSpec> & Pick<CalendarTextSpec, 'id' | 'name' | 'content' | 'x' | 'y' | 'fontSize'>) =>
    texts.push({ group: 'header', fontFamily: typo.bodyFont, fontWeight: 400, color: ink, align: 'left', letterSpacing: 0, lineHeight: 1.15, ...t });
  const putRule = (id: string, x1: number, y1: number, x2: number, y2: number, w = lineW, extra?: Partial<CalendarRuleSpec>) =>
    rules.push({ id, x1, y1, x2, y2, width: w, color: rule, ...extra });

  const addGrid = (year: number, month: number, box: RectShape, compact: boolean, pfx: string) => {
    const grid = buildMonthGrid(year, month, spec.weekStart), wds = formatWeekdayNames(spec.locale, compact ? 'narrow' : 'short');
    const ownByDay = ownByDayMap(spec.ownDays, month), holByDay = holidaysForMonth(spec.holidayCountry, year, month);
    const headerH = Math.round(box.h * (compact ? 0.145 : 0.135));
    const tSize = Math.max(16, Math.round(Math.min(box.w * (compact ? 0.068 : 0.056), headerH * 0.62))), ySize = Math.max(13, Math.round(tSize * 0.62));
    putText({ id: `${pfx}-m`, name: 'Month', content: formatMonthName(month, spec.locale), x: box.x, y: box.y, boxWidth: Math.round(box.w * 0.72), fontFamily: typo.displayFont, fontSize: tSize, letterSpacing: Math.round(-tSize * 0.015) });
    putText({ id: `${pfx}-y`, name: 'Year', content: year.toString(), x: box.x + Math.round(box.w * 0.65), y: box.y + Math.round((tSize - ySize) * 0.42), boxWidth: Math.round(box.w * 0.35), fontSize: ySize, fontWeight: 300, color: muted, align: 'right', letterSpacing: Math.round(ySize * 0.06) });
    const wkW = spec.showWeekNumbers ? Math.round(box.w * (compact ? 0.08 : 0.065)) : 0, colW = (box.w - wkW) / 7;
    const wdTop = box.y + headerH, wdSize = Math.max(9, Math.round(Math.min(colW * (compact ? 0.24 : 0.14), box.h * 0.032)));
    const gridTop = wdTop + Math.round(wdSize * 2.1), rowH = Math.max(40, box.y + box.h - gridTop) / grid.weeks.length;
    const daySize = Math.max(11, Math.round(Math.min(colW * (compact ? 0.28 : 0.22), rowH * 0.28))), padTop = Math.round(rowH * 0.12);
    const noteSize = Math.max(8, Math.round(Math.min(colW * (compact ? 0.145 : 0.115), rowH * 0.155))), dotR = Math.max(2.5, Math.round(daySize * 0.16));
    grid.weeks.forEach((_, r) => putRule(`${pfx}-r-${r}`, box.x, Math.round(gridTop + r * rowH), box.x + box.w, Math.round(gridTop + r * rowH), r === 0 ? lineW * 1.25 : lineW));
    if (wkW > 0) {
      const wkSize = Math.max(9, Math.round(daySize * 0.68));
      putText({ id: `${pfx}-wk`, name: 'Week numbers', group: 'days', content: grid.weeks.map((w) => w.weekNumber.toString().padStart(2, '0')).join('\n'), x: box.x, y: Math.round(gridTop + padTop + (daySize - wkSize) * 0.25), boxWidth: Math.max(8, wkW - Math.round(shortEdge * 0.008)), fontSize: wkSize, color: muted, lineHeight: rowH / wkSize });
    }
    grid.weekdayOrder.forEach((dow, col) => {
      const colX = box.x + wkW + col * colW, weekend = dow === 0 || dow === 6;
      putText({ id: `${pfx}-wd-${col}`, name: `Weekday ${wds[dow] ?? ''}`, group: 'days', content: wds[dow] ?? '', x: Math.round(colX), y: Math.round(wdTop), boxWidth: Math.max(8, Math.round(colW)), fontSize: wdSize, fontWeight: 500, color: weekend ? accent : muted, letterSpacing: Math.round(wdSize * 0.09), lineHeight: 1.2, caps: 'all' });
      putText({ id: `${pfx}-c-${col}`, name: `Days (${wds[dow] ?? col})`, group: 'days', content: grid.weeks.map((w) => w.cells[col]!.day?.toString() ?? ' ').join('\n'), x: Math.round(colX), y: Math.round(gridTop + padTop), boxWidth: Math.max(8, Math.round(colW * 0.85)), fontSize: daySize, fontWeight: weekend ? 400 : 500, color: weekend ? muted : ink, lineHeight: rowH / daySize });
      grid.weeks.forEach((week, r) => {
        const day = week.cells[col]!.day; if (day === null) return;
        const cTop = gridTop + r * rowH, owns = ownByDay.get(day) ?? [], hols = holByDay.get(day) ?? [];
        if (owns.length) {
          const dotX = Math.round(colX + dotR + 1), lTop = Math.round(cTop + padTop + daySize * 1.28), label = owns.map((o) => o.label).join(', '), tx = Math.round(dotX + dotR + Math.max(4, dotR * 1.3));
          dots.push({ id: `${pfx}-d-${day}`, cx: dotX, cy: Math.round(lTop + noteSize * 0.56), radius: dotR, color: accent });
          putText({ id: `${pfx}-o-${day}`, name: `${day} ${label}`, group: 'annotations', content: label, x: tx, y: lTop, boxWidth: Math.max(12, Math.round(colX + colW - tx - colW * 0.06)), boxHeight: Math.max(noteSize + 4, Math.round(rowH - (lTop - cTop) - 2)), fontSize: noteSize, fontWeight: 500, overflow: 'clip' });
        }
        if (hols.length) {
          const hText = hols.map((h) => (compact ? shortStr(h.name) : h.name)).join(' · ');
          const hTop = owns.length ? Math.round(cTop + rowH - noteSize * 1.35) : Math.round(cTop + padTop + daySize * 1.28);
          if (hTop + noteSize <= cTop + rowH + 2) putText({ id: `${pfx}-h-${day}`, name: `${day} ${hText}`, group: 'annotations', content: hText, x: Math.round(colX), y: hTop, boxWidth: Math.max(12, Math.round(colW * 0.92)), boxHeight: Math.max(noteSize + 4, Math.round(cTop + rowH - hTop)), fontSize: Math.max(7.5, Math.round(noteSize * 0.92)), color: muted, lineHeight: 1.12, overflow: 'clip' });
        }
      });
    });
  };

  if (spec.design === 'poster') {
    const margin = Math.round(shortEdge * 0.052), innerW = width - 2 * margin, headSize = Math.round(shortEdge * 0.042), subSize = Math.round(shortEdge * 0.0145), topRuleY = margin + Math.round(headSize * 1.48);
    putText({ id: 'poster-y', name: 'Poster Year', content: coverTitle, x: margin, y: margin, boxWidth: Math.round(innerW * 0.55), fontFamily: typo.displayFont, fontSize: headSize, fontWeight: 300, letterSpacing: Math.round(headSize * 0.06), lineHeight: 1.1 });
    putText({ id: 'poster-s', name: 'Poster Subtitle', content: coverSub, x: margin + Math.round(innerW * 0.45), y: margin + Math.round((headSize - subSize) * 0.56), boxWidth: Math.round(innerW * 0.55), fontSize: subSize, color: muted, align: 'right', letterSpacing: Math.round(subSize * 0.08), lineHeight: 1.2 });
    putRule('poster-top', margin, topRuleY, width - margin, topRuleY);
    const footItems: { text: string; isOwnDay: boolean }[] = [];
    for (const m of months) {
      const sm = formatMonthName(m.month, spec.locale, 'short');
      for (const o of spec.ownDays) if (o.month === m.month) footItems.push({ text: `${sm} ${o.day} ${o.label}`, isOwnDay: true });
      for (const [day, list] of holidaysForMonth(spec.holidayCountry, m.year, m.month)) for (const h of list) footItems.push({ text: `${sm} ${day} ${shortStr(h.name)}`, isOwnDay: false });
    }
    const packed = footItems.length ? packFootnotes(footItems, isLand ? 112 : 84, 3, spec.colors) : null;
    const footSize = Math.max(8.5, Math.round(shortEdge * ((packed?.lineCount ?? 1) >= 3 ? 0.0092 : packed?.lineCount === 2 ? 0.0098 : 0.0106)));
    const footerH = packed ? Math.round(footSize * (packed.lineCount * 1.38 + 0.95)) : 0;
    const gridTop = topRuleY + Math.round(shortEdge * 0.022), gap = Math.round(shortEdge * 0.024);
    const cellW = (innerW - 3 * gap) / 4, cellH = (Math.max(200, height - margin - footerH - gridTop) - 3 * gap) / 4;
    const cellBox = (c: number, r: number): RectShape => ({ x: Math.round(margin + c * (cellW + gap)), y: Math.round(gridTop + r * (cellH + gap)), w: Math.round(cellW), h: Math.round(cellH) });
    const tl = cellBox(1, 1), br = cellBox(2, 2), photoFrame: RectShape = { x: tl.x, y: tl.y, w: br.x + br.w - tl.x, h: br.y + br.h - tl.y };
    const pos = [[0, 0], [1, 0], [2, 0], [3, 0], [0, 1], [0, 2], [3, 1], [3, 2], [0, 3], [1, 3], [2, 3], [3, 3]] as const;
    const mono = 'Menlo, "SF Mono", Monaco, Consolas, ui-monospace, monospace', pfxC = spec.showWeekNumbers ? 4 : 0;
    const mTitle = Math.max(10, Math.round(Math.min(cellW * 0.092, cellH * 0.095))), mDay = Math.max(8, Math.min(Math.floor(cellW / ((pfxC + 20) * 0.618)), Math.round(cellH * 0.074)));
    const adv = mDay * 0.602, dotR = Math.max(2, Math.round(mDay * 0.145)), narrow = formatWeekdayNames(spec.locale, 'narrow');

    months.forEach((mRef, idx) => {
      const box = cellBox(pos[idx]![0], pos[idx]![1]), mName = formatMonthName(mRef.month, spec.locale), grid = buildMonthGrid(mRef.year, mRef.month, spec.weekStart);
      const ownByDay = ownByDayMap(spec.ownDays, mRef.month), holByDay = holidaysForMonth(spec.holidayCountry, mRef.year, mRef.month);
      putText({ id: `pm-${idx}-t`, name: mName, group: 'days', content: mName, x: box.x, y: box.y, boxWidth: box.w, fontFamily: typo.displayFont, fontSize: mTitle, fontWeight: 500, letterSpacing: Math.round(mTitle * 0.02) });
      const ry = box.y + Math.round(mTitle * 1.4), top = ry + Math.round(mTitle * 0.36), mRowH = Math.max(36, box.y + box.h - top - Math.round(dotR * 2)) / 7;
      putRule(`pm-${idx}-r`, box.x, ry, box.x + box.w, ry, Math.max(1, lineW * 0.8));
      const lines: string[] = [], runs: TextRun[] = [];
      let cur = 0;
      const wdRow: string[] = [];
      if (spec.showWeekNumbers) { wdRow.push('    '); cur += 4; }
      grid.weekdayOrder.forEach((dow, c) => {
        if (c > 0) { wdRow.push(' '); cur += 1; }
        const ch = Array.from(narrow[dow] ?? ' ')[0] ?? ' ', tok = (ch.codePointAt(0) ?? 0) > 0x2e7f ? ch : ` ${ch}`;
        wdRow.push(tok); runs.push({ start: cur, end: cur + tok.length, style: { color: dow === 0 || dow === 6 ? accent : muted, fontWeight: 500 } }); cur += tok.length;
      });
      lines.push(wdRow.join('')); cur += 1;
      grid.weeks.forEach((wk, r) => {
        const rc: string[] = [];
        if (spec.showWeekNumbers) { const wt = `${wk.weekNumber.toString().padStart(2, '0')}  `; rc.push(wt); runs.push({ start: cur, end: cur + 2, style: { color: muted, fontWeight: 400 } }); cur += wt.length; }
        grid.weekdayOrder.forEach((dow, c) => {
          if (c > 0) { rc.push(' '); cur += 1; }
          const day = wk.cells[c]!.day, tok = day === null ? '  ' : day.toString().padStart(2, ' '); rc.push(tok);
          if (day !== null) {
            const hasOwn = ownByDay.has(day), hasHol = holByDay.has(day);
            if (hasOwn) runs.push({ start: cur, end: cur + 2, style: { color: ink, fontWeight: 700 } });
            else if (dow === 0 || dow === 6) runs.push({ start: cur, end: cur + 2, style: { color: muted, fontWeight: 400 } });
            if (hasOwn || hasHol) dots.push({ id: `pm-${idx}-d-${day}`, cx: Math.round(box.x + (pfxC + c * 3 + (day < 10 ? 1.5 : 1)) * adv), cy: Math.round(top + (r + 1) * mRowH + mDay * 1.26), radius: hasOwn ? dotR : Math.max(1.5, Math.round(dotR * 0.72)), color: hasOwn ? accent : muted });
          }
          cur += tok.length;
        });
        lines.push(rc.join('')); cur += 1;
      });
      putText({ id: `pm-${idx}-g`, name: `${mName} dates`, group: 'days', content: lines.join('\n'), x: box.x, y: top, boxWidth: box.w, fontFamily: mono, fontSize: mDay, fontWeight: 500, lineHeight: mRowH / mDay, runs });
    });
    if (packed) putText({ id: 'poster-foot', name: spec.holidayCountry ? 'Own Days & Holidays' : 'Own Days', group: 'annotations', content: packed.content, x: margin, y: height - margin - Math.round(footSize * packed.lineCount * 1.32), boxWidth: innerW, boxHeight: Math.round(footSize * 1.32 * packed.lineCount + footSize * 0.3), fontSize: footSize, align: 'center', lineHeight: 1.32, runs: packed.runs, overflow: 'clip' });
    return { width, height, dpi, pageIndex: 0, kind: 'poster', title: `${yearSpan} Year Poster`, shortLabel: 'Year', paperColor: paper, photoFrame, rules, dots, texts };
  }

  const idx = Math.max(0, Math.min(12, Math.floor(pageIndex))), mRef = idx > 0 ? months[idx - 1]! : null;
  const mName = mRef ? formatMonthName(mRef.month, spec.locale) : null, mShort = mRef ? formatMonthName(mRef.month, spec.locale, 'short') : 'Cover';
  const title = mRef ? `${mName!} ${mRef.year}` : `Cover — ${yearSpan}`, kind = idx === 0 ? 'cover' : 'month';

  if (spec.design === 'desk') {
    const foldLineY = Math.round(height / 2), margin = Math.round(shortEdge * 0.044), fSize = Math.max(8, Math.round(shortEdge * 0.0085));
    putRule('desk-fold', margin, foldLineY, width - margin, foldLineY, lineW, { dash: [Math.max(6, Math.round(shortEdge * 0.008)), Math.max(5, Math.round(shortEdge * 0.006))], isFoldGuide: true });
    putText({ id: 'desk-fl', name: 'Fold label', group: 'fold', content: 'FOLD', x: width - margin - Math.round(shortEdge * 0.055), y: foldLineY - Math.round(fSize * 1.45), boxWidth: Math.round(shortEdge * 0.055), fontSize: fSize, fontWeight: 500, color: muted, align: 'right', letterSpacing: Math.round(fSize * 0.2), lineHeight: 1.1, caps: 'all' });
    const backPad = Math.round(width * 0.16), backSize = Math.max(12, Math.round(shortEdge * 0.02));
    putText({ id: 'desk-back', name: 'Back Face Title (180°)', group: 'back', content: mRef ? `${mName!}  ·  ${mRef.year}` : coverTitle, x: backPad, y: Math.round(foldLineY * 0.74 - backSize * 0.5), boxWidth: width - 2 * backPad, fontFamily: typo.displayFont, fontSize: backSize, fontWeight: 300, color: muted, align: 'center', letterSpacing: Math.round(backSize * 0.12), lineHeight: 1.2, rotation: Math.PI });
    for (let i = 0; i < 4; i += 1) putRule(`desk-n-${i}`, backPad, Math.round(foldLineY * (0.22 + i * 0.113)), width - backPad, Math.round(foldLineY * (0.22 + i * 0.113)), Math.max(1, lineW * 0.85));
    const frontTop = foldLineY + margin, frontH = Math.max(100, height - foldLineY - 2 * margin), frontW = width - 2 * margin, gutter = Math.round(shortEdge * 0.042);
    const photoW = Math.round((frontW - gutter) * (idx === 0 ? 0.56 : 0.49)), photoFrame: RectShape = { x: margin, y: frontTop, w: photoW, h: frontH };
    const rx = margin + photoW + gutter, rw = frontW - photoW - gutter;
    if (idx === 0) {
      const tSize = Math.round(Math.min(frontH * 0.22, rw * 0.2)), sSize = Math.max(11, Math.round(tSize * 0.28)), by = frontTop + Math.round(frontH * 0.36);
      putRule('desk-cr', rx, by - Math.round(shortEdge * 0.018), rx + rw, by - Math.round(shortEdge * 0.018));
      putText({ id: 'desk-cy', name: 'Cover Year', content: coverTitle, x: rx, y: by, boxWidth: rw, fontFamily: typo.displayFont, fontSize: tSize, fontWeight: 300, letterSpacing: Math.round(tSize * 0.04), lineHeight: 1.08 });
      putText({ id: 'desk-cs', name: 'Cover Subtitle', content: coverSub, x: rx, y: by + Math.round(tSize * 1.24), boxWidth: rw, fontSize: sSize, color: muted, letterSpacing: Math.round(sSize * 0.06), lineHeight: 1.2 });
    } else addGrid(mRef!.year, mRef!.month, { x: rx, y: frontTop, w: rw, h: frontH }, true, 'desk');
    return { width, height, dpi, pageIndex: idx, kind, title, shortLabel: mShort, paperColor: paper, photoFrame, rules, dots, texts, foldLineY };
  }

  const margin = Math.round(shortEdge * 0.056), innerW = width - 2 * margin;
  if (idx === 0) {
    const tSize = Math.round(shortEdge * (spec.design === 'grid' ? 0.068 : 0.054)), sSize = Math.round(shortEdge * 0.0175);
    if (spec.design === 'grid' && isLand) {
      const gutter = Math.round(shortEdge * 0.05), photoW = Math.round((innerW - gutter) * 0.6), colX = margin + photoW + gutter, colW = width - margin - colX, ry = height - margin - Math.round(tSize * 2.1);
      putRule('cov-r', colX, ry, width - margin, ry);
      putText({ id: 'cov-y', name: 'Cover Year', content: coverTitle, x: colX, y: ry + Math.round(shortEdge * 0.02), boxWidth: colW, fontFamily: typo.displayFont, fontSize: tSize, fontWeight: 300, letterSpacing: Math.round(tSize * 0.03), lineHeight: 1.05 });
      putText({ id: 'cov-s', name: 'Cover Subtitle', content: coverSub, x: colX, y: ry + Math.round(shortEdge * 0.02 + tSize * 1.25), boxWidth: colW, fontSize: sSize, color: muted, letterSpacing: Math.round(sSize * 0.06), lineHeight: 1.2 });
      return { width, height, dpi, pageIndex: 0, kind: 'cover', title, shortLabel: 'Cover', paperColor: paper, photoFrame: { x: margin, y: margin, w: photoW, h: height - 2 * margin }, rules, dots, texts };
    }
    const gap = Math.round(shortEdge * 0.028), photoFrame: RectShape = { x: margin, y: margin, w: innerW, h: Math.max(100, height - 2 * margin - Math.round(height * (spec.design === 'grid' ? 0.2 : 0.13)) - gap) };
    const ry = photoFrame.y + photoFrame.h + gap, ty = ry + Math.round(shortEdge * 0.026), stacked = spec.design === 'grid';
    putRule('cov-r', margin, ry, width - margin, ry);
    putText({ id: 'cov-y', name: 'Cover Year', content: coverTitle, x: margin, y: ty, boxWidth: stacked ? innerW : Math.round(innerW * 0.55), fontFamily: typo.displayFont, fontSize: tSize, fontWeight: 300, letterSpacing: Math.round(tSize * 0.04), lineHeight: 1.1 });
    putText({ id: 'cov-s', name: 'Cover Subtitle', content: coverSub, x: stacked ? margin : margin + Math.round(innerW * 0.45), y: stacked ? ty + Math.round(tSize * 1.2) : ty + Math.round((tSize - sSize) * 0.58), boxWidth: stacked ? innerW : Math.round(innerW * 0.55), fontSize: sSize, color: muted, align: stacked ? 'left' : 'right', letterSpacing: Math.round(sSize * 0.06), lineHeight: 1.2 });
    return { width, height, dpi, pageIndex: 0, kind: 'cover', title, shortLabel: 'Cover', paperColor: paper, photoFrame, rules, dots, texts };
  }

  if (spec.design === 'grid') {
    const gap = Math.round(shortEdge * (isLand ? 0.048 : 0.032));
    const photoFrame: RectShape = isLand ? { x: margin, y: margin, w: Math.round((innerW - gap) * 0.51), h: height - 2 * margin } : { x: margin, y: margin, w: innerW, h: Math.round((height - 2 * margin - gap) * 0.51) };
    const calBox: RectShape = isLand ? { x: margin + photoFrame.w + gap, y: margin, w: innerW - photoFrame.w - gap, h: height - 2 * margin } : { x: margin, y: margin + photoFrame.h + gap, w: innerW, h: height - 2 * margin - photoFrame.h - gap };
    addGrid(mRef!.year, mRef!.month, calBox, false, 'grid');
    return { width, height, dpi, pageIndex: idx, kind: 'month', title, shortLabel: mShort, paperColor: paper, photoFrame, rules, dots, texts };
  }

  const totalDays = daysInMonth(mRef!.year, mRef!.month), narrow = formatWeekdayNames(spec.locale, 'narrow');
  const ownByDay = ownByDayMap(spec.ownDays, mRef!.month), holByDay = holidaysForMonth(spec.holidayCountry, mRef!.year, mRef!.month);
  const footItems: { text: string; isOwnDay: boolean }[] = [];
  for (let d = 1; d <= totalDays; d += 1) {
    for (const o of ownByDay.get(d) ?? []) footItems.push({ text: `${d} ${o.label}`, isOwnDay: true });
    for (const h of holByDay.get(d) ?? []) footItems.push({ text: `${d} ${h.name}`, isOwnDay: false });
  }
  const fSize = Math.max(4, Math.round(shortEdge * 0.0155));
  const footMaxEm = Math.max(12, (innerW / fSize) * 0.86);
  const packed = footItems.length ? packFootnotes(footItems, 0, 2, spec.colors, footMaxEm) : null;
  const twoRows = !isLand;
  const bandFracFor = (lines: number) => (isLand ? (lines === 2 ? 0.268 : 0.245) : spec.paper === 'square' ? 0.21 : (lines === 2 ? 0.194 : 0.175));
  const bandFrac = bandFracFor(packed?.lineCount ?? 0);
  const bandH = Math.round(height * bandFrac), gap = Math.round(shortEdge * 0.024);
  const photoFrame: RectShape = { x: margin, y: margin, w: innerW, h: Math.max(100, height - 2 * margin - bandH - gap) };
  const headY = photoFrame.y + photoFrame.h + gap, mSize = Math.round(shortEdge * 0.036), ySize = Math.round(shortEdge * 0.022), ruleY = headY + Math.round(mSize * 1.38);
  putText({ id: 'st-m', name: 'Month', content: mName!, x: margin, y: headY, boxWidth: Math.round(innerW * 0.65), fontFamily: typo.displayFont, fontSize: mSize, letterSpacing: Math.round(-mSize * 0.01) });
  putText({ id: 'st-y', name: 'Year', content: mRef!.year.toString(), x: margin + Math.round(innerW * 0.65), y: headY + Math.round((mSize - ySize) * 0.48), boxWidth: Math.round(innerW * 0.35), fontSize: ySize, fontWeight: 300, color: muted, align: 'right', letterSpacing: Math.round(ySize * 0.08) });
  putRule('st-r', margin, ruleY, width - margin, ruleY);
  const mono = 'Menlo, "SF Mono", Monaco, Consolas, ui-monospace, monospace';
  const fLineH = 1.22, footHeightFor = (lines: number) => (lines > 0 ? Math.round(fSize * fLineH * lines) : 0);
  const fH = footHeightFor(packed?.lineCount ?? 0);
  const footGap = packed ? Math.max(2, Math.round(fSize * 0.48)) : 0;
  const rawRoom = Math.max(12, height - margin - fH - footGap - ruleY);
  // Keep daySize monotonic when bandH steps up for a 2nd footnote line on A4/A3/Letter.
  const room1 = packed?.lineCount === 2 ? Math.max(12, Math.round(height * bandFracFor(1)) - Math.round(mSize * 1.38) - footHeightFor(1) - footGap) : rawRoom;
  const room = Math.min(rawRoom, room1);
  const hasDotIn = (s: number, e: number) => {
    for (let d = s; d <= e; d += 1) if (ownByDay.has(d) || holByDay.has(d)) return true;
    return false;
  };
  const r1Dots = hasDotIn(1, twoRows ? 16 : totalDays), r2Dots = twoRows && hasDotIn(17, totalDays);
  const topPadF = spec.showWeekNumbers ? 0.18 : 0.26, wkStepF = spec.showWeekNumbers ? 0.68 : 0, wdStepF = spec.showWeekNumbers ? 1.16 : 1.20;
  const dotOffF = 1.32, dotBotF = 1.45, rowGapF = spec.showWeekNumbers ? 0.30 : 0.44;
  const r1H = wkStepF + wdStepF + (r1Dots ? dotBotF : 1.0), r2H = wkStepF + wdStepF + (r2Dots ? dotBotF : 1.0);
  const rowsNeed = twoRows ? topPadF + r1H + rowGapF + r2H : topPadF + r1H;
  const maxCols = twoRows ? 16 * 3 - 1 : 31 * 3 - 1, padPx = Math.max(2, Math.round(shortEdge * 0.0015));
  const daySize = Math.max(3, Math.min(Math.floor(innerW / (maxCols * 0.605)), Math.floor((room - padPx) / rowsNeed)));
  const adv = daySize * 0.602, dotR = Math.max(1, Math.round(Math.min(daySize * 0.13, shortEdge * 0.0036)));
  const wkSize = Math.max(2, Math.round(daySize * 0.54)), wdWideSize = Math.max(3, Math.round(daySize * 0.84));
  const hasWideWd = narrow.some((w) => (Array.from(w)[0]?.codePointAt(0) ?? 0) > 0x2e7f);
  const stripStartX = margin, wkStartDow = spec.weekStart === 'sunday' ? 0 : 1;

  const addStripRow = (startDay: number, endDay: number, rowTop: number, suffix: '' | '-2', rowHasDots: boolean) => {
    const wkY = rowTop, wdY = spec.showWeekNumbers ? wkY + Math.round(daySize * wkStepF) : rowTop;
    const dayY = wdY + Math.round(daySize * wdStepF), dotY = dayY + Math.round(daySize * dotOffF);
    const wdChunks: string[] = [], dayChunks: string[] = [], stripRuns: TextRun[] = [];
    let wdCur = 0, firstWk = true;
    for (let d = startDay; d <= endDay; d += 1) {
      const col = d - startDay, dow = dayOfWeek(mRef!.year, mRef!.month, d), weekend = dow === 0 || dow === 6;
      if (col > 0) { wdChunks.push(' '); dayChunks.push(' '); wdCur += 1; }
      const ch = Array.from(narrow[dow] ?? ' ')[0] ?? ' ';
      if (hasWideWd) {
        putText({ id: `st-wd-${d}`, name: `Weekday ${d}`, group: 'days', content: ch, x: Math.round(stripStartX + col * 3 * adv), y: wdY, boxWidth: Math.max(4, Math.ceil(wdWideSize * 1.35)), fontFamily: typo.bodyFont, fontSize: wdWideSize, fontWeight: 400, color: weekend ? accent : muted, lineHeight: 1.1 });
      } else {
        const wdTok = `${ch} `;
        wdChunks.push(wdTok);
        stripRuns.push({ start: wdCur, end: wdCur + wdTok.length, style: { fontWeight: 400, color: weekend ? accent : muted } });
        wdCur += wdTok.length;
      }
      dayChunks.push(d < 10 ? `${d} ` : d.toString());
      if (spec.showWeekNumbers && (dow === wkStartDow || d === startDay)) {
        const wn = spec.weekStart === 'monday' ? isoWeekNumber(mRef!.year, mRef!.month, d) : sundayWeekNumber(mRef!.year, mRef!.month, d);
        putText({ id: firstWk ? `st-wk${suffix}` : `st-wk${suffix}-d${d}`, name: firstWk ? (suffix ? 'Week numbers (row 2)' : 'Week numbers') : `Week ${wn}`, group: 'days', content: wn.toString().padStart(2, '0'), x: Math.round(stripStartX + col * 3 * adv), y: wkY, boxWidth: Math.max(6, Math.ceil(wkSize * 1.6)), fontFamily: mono, fontSize: wkSize, color: muted, lineHeight: 1.1 });
        firstWk = false;
      }
    }
    const dayLine = dayChunks.join(''), wdLine = hasWideWd ? '' : wdChunks.join('');
    let dayCur = hasWideWd ? 0 : wdLine.length + 1;
    for (let d = startDay; d <= endDay; d += 1) {
      const col = d - startDay;
      if (col > 0) dayCur += 1;
      const dow = dayOfWeek(mRef!.year, mRef!.month, d), weekend = dow === 0 || dow === 6, hasOwn = ownByDay.has(d), hasHol = holByDay.has(d);
      stripRuns.push({ start: dayCur, end: dayCur + 2, style: { fontSize: daySize, fontWeight: hasOwn ? 600 : weekend ? 400 : 500, color: weekend ? muted : ink } });
      if (hasOwn || hasHol) {
        dots.push({ id: `st-dot-${d}`, cx: Math.round(stripStartX + (col * 3 + (d < 10 ? 0.5 : 1)) * adv), cy: dotY, radius: hasOwn ? dotR : Math.max(1, Math.round(dotR * 0.72)), color: hasOwn ? accent : muted });
      }
      dayCur += 2;
    }
    putText({ id: `st-days${suffix}`, name: suffix ? 'Days (row 2)' : 'Days', group: 'days', content: hasWideWd ? dayLine : `${wdLine}\n${dayLine}`, x: stripStartX, y: hasWideWd ? dayY : wdY, boxWidth: innerW, fontFamily: mono, fontSize: daySize, fontWeight: 500, lineHeight: hasWideWd ? 1.1 : (dayY - wdY) / daySize, runs: stripRuns });
    return rowHasDots ? dotY + dotR : dayY + daySize;
  };

  const row1Top = ruleY + Math.round(daySize * topPadF);
  const row1Bottom = addStripRow(1, twoRows ? 16 : totalDays, row1Top, '', r1Dots);
  const lastStripBottom = twoRows ? addStripRow(17, totalDays, row1Bottom + Math.round(daySize * rowGapF), '-2', r2Dots) : row1Bottom;
  if (packed) {
    putText({ id: 'st-foot', name: 'Days & Holidays', group: 'annotations', content: packed.content, x: margin, y: lastStripBottom + footGap, boxWidth: innerW, boxHeight: fH, fontSize: fSize, color: muted, lineHeight: fLineH, runs: packed.runs, overflow: 'clip' });
  }
  return { width, height, dpi, pageIndex: idx, kind: 'month', title, shortLabel: mShort, paperColor: paper, photoFrame, rules, dots, texts };
}

export function calendarPageLabels(spec: CalendarSpec) {
  const span = formatCalendarYearSpan(spec.year, spec.startMonth);
  if (spec.design === 'poster') return [{ pageIndex: 0, label: 'Year', title: `${span} Year Poster` }];
  return [{ pageIndex: 0, label: 'Cover', title: `Cover — ${span}` }, ...calendarMonthsForRange(spec.year, spec.startMonth).map((m, i) => ({ pageIndex: i + 1, label: formatMonthName(m.month, spec.locale, 'short'), title: `${formatMonthName(m.month, spec.locale)} ${m.year}` }))];
}
