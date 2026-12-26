/**
 * Pure Swiss-proportioned layout engine for all four quiet modern calendar designs:
 *   1. `strip`  — Large photo with a thin continuous row of days
 *   2. `grid`   — Photo paired with a crisp open hairline monthly grid
 *   3. `poster` — All twelve months symmetrically framed around one center photo
 *   4. `desk`   — Foldable cardstock desk tent with horizontal crease and inverted back face
 *
 * Shared 1:1 between the interactive preview and the real live-layer `Document` builder,
 * so what a person sees in the dialog is pixel-for-pixel what lands in the project.
 */

import type { TextAlign, TextCaps, TextRun } from '@/model/Layer';
import type { RectShape } from '@/model/Selection';

import {
  buildMonthGrid,
  calendarMonthsForRange,
  dayOfWeek,
  daysInMonth,
  isoWeekNumber,
  sundayWeekNumber,
} from './calendarDates';
import { compactHolidayName, holidaysForMonth } from './calendarHolidays';
import {
  formatCalendarRangeSubtitle,
  formatCalendarYearSpan,
  formatMonthName,
  formatWeekdayNames,
} from './calendarLocale';
import { calendarPagePixels } from './calendarPaper';
import {
  calendarTypographyPreset,
  type CalendarOwnDay,
  type CalendarSpec,
} from './calendarTypes';

export interface CalendarRuleSpec {
  readonly id: string;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly width: number;
  readonly color: string;
  readonly dash?: readonly number[];
  readonly isFoldGuide?: boolean;
}

export interface CalendarDotSpec {
  readonly id: string;
  readonly cx: number;
  readonly cy: number;
  readonly radius: number;
  readonly color: string;
}

export interface CalendarTextSpec {
  readonly id: string;
  readonly name: string;
  readonly group: 'header' | 'days' | 'annotations' | 'back' | 'fold';
  readonly content: string;
  readonly x: number;
  readonly y: number;
  readonly boxWidth?: number;
  readonly boxHeight?: number;
  readonly fontFamily: string;
  readonly fontSize: number;
  readonly fontWeight: number;
  readonly italic?: boolean;
  readonly color: string;
  readonly align: TextAlign;
  readonly letterSpacing: number;
  readonly lineHeight: number;
  readonly caps?: TextCaps;
  readonly runs?: readonly TextRun[];
  readonly overflow?: 'visible' | 'clip' | 'auto-fit';
  /** Radians; used for the 180°-rotated reverse colophon on the folded desk tent. */
  readonly rotation?: number;
}

export interface CalendarPageLayout {
  readonly width: number;
  readonly height: number;
  readonly dpi: number;
  readonly pageIndex: number;
  readonly kind: 'cover' | 'month' | 'poster';
  readonly title: string;
  readonly shortLabel: string;
  readonly year: number;
  readonly month: number | null;
  readonly paperColor: string;
  readonly photoFrame: RectShape;
  readonly rules: readonly CalendarRuleSpec[];
  readonly dots: readonly CalendarDotSpec[];
  readonly texts: readonly CalendarTextSpec[];
  /** Horizontal midpoint fold line (desk tent design only). */
  readonly foldLineY?: number;
}

function ownDaysByMonthDay(ownDays: readonly CalendarOwnDay[], month: number): ReadonlyMap<number, readonly CalendarOwnDay[]> {
  const byDay = new Map<number, CalendarOwnDay[]>();
  for (const item of ownDays) {
    if (item.month !== month) continue;
    const list = byDay.get(item.day);
    if (list) list.push(item);
    else byDay.set(item.day, [item]);
  }
  return byDay;
}

function hairline(shortEdge: number): number {
  return Math.max(1.5, Math.round(shortEdge * 0.00075 * 10) / 10);
}

/** Formats a clean compact summary of own days and holidays for strip / poster footnotes. */
function buildFootnoteEntries(
  spec: CalendarSpec,
  year: number,
  month: number,
): readonly { readonly day: number; readonly label: string; readonly isOwnDay: boolean }[] {
  const ownByDay = ownDaysByMonthDay(spec.ownDays, month);
  const holidaysByDay = holidaysForMonth(spec.holidayCountry, year, month);
  const entries: { day: number; label: string; isOwnDay: boolean }[] = [];

  for (let d = 1; d <= daysInMonth(year, month); d += 1) {
    for (const own of ownByDay.get(d) ?? []) {
      entries.push({ day: d, label: own.label, isOwnDay: true });
    }
    for (const holiday of holidaysByDay.get(d) ?? []) {
      entries.push({ day: d, label: holiday.name, isOwnDay: false });
    }
  }
  return entries;
}

/** Shared helper for a 7-column open hairline monthly grid (used by `grid` and `desk`). */
function buildMonthlyGridElements(params: {
  readonly spec: CalendarSpec;
  readonly year: number;
  readonly month: number;
  readonly box: RectShape;
  readonly shortEdge: number;
  readonly compact: boolean;
  readonly rules: CalendarRuleSpec[];
  readonly dots: CalendarDotSpec[];
  readonly texts: CalendarTextSpec[];
  readonly idPrefix: string;
}): void {
  const { spec, year, month, box, shortEdge, compact, rules, dots, texts, idPrefix } = params;
  const typo = calendarTypographyPreset(spec.typography);
  const { ink, muted, rule, accent } = spec.colors;
  const lineW = hairline(shortEdge);
  const monthName = formatMonthName(month, spec.locale, 'long');
  const shortWeekdays = formatWeekdayNames(spec.locale, compact ? 'narrow' : 'short');
  const grid = buildMonthGrid(year, month, spec.weekStart);
  const ownByDay = ownDaysByMonthDay(spec.ownDays, month);
  const holidaysByDay = holidaysForMonth(spec.holidayCountry, year, month);

  const headerH = Math.round(box.h * (compact ? 0.145 : 0.135));
  const titleSize = Math.max(16, Math.round(Math.min(box.w * (compact ? 0.068 : 0.056), headerH * 0.62)));
  const yearSize = Math.max(13, Math.round(titleSize * 0.62));

  texts.push({
    id: `${idPrefix}-month`,
    name: 'Month',
    group: 'header',
    content: monthName,
    x: box.x,
    y: box.y,
    boxWidth: Math.round(box.w * 0.72),
    fontFamily: typo.displayFont,
    fontSize: titleSize,
    fontWeight: 400,
    color: ink,
    align: 'left',
    letterSpacing: Math.round(-titleSize * 0.015),
    lineHeight: 1.15,
  });

  texts.push({
    id: `${idPrefix}-year`,
    name: 'Year',
    group: 'header',
    content: year.toString(),
    x: box.x + Math.round(box.w * 0.65),
    y: box.y + Math.round((titleSize - yearSize) * 0.42),
    boxWidth: Math.round(box.w * 0.35),
    fontFamily: typo.bodyFont,
    fontSize: yearSize,
    fontWeight: 300,
    color: muted,
    align: 'right',
    letterSpacing: Math.round(yearSize * 0.06),
    lineHeight: 1.15,
  });

  const wkColW = spec.showWeekNumbers ? Math.round(box.w * (compact ? 0.08 : 0.065)) : 0;
  const colW = (box.w - wkColW) / 7;
  const weekdayTop = box.y + headerH;
  const weekdaySize = Math.max(9, Math.round(Math.min(colW * (compact ? 0.24 : 0.14), box.h * 0.032)));
  const weekdayBandH = Math.round(weekdaySize * 2.1);

  for (let col = 0; col < 7; col += 1) {
    const dow = grid.weekdayOrder[col]!;
    const colX = box.x + wkColW + col * colW;
    texts.push({
      id: `${idPrefix}-wd-${col.toString()}`,
      name: `Weekday ${shortWeekdays[dow] ?? ''}`,
      group: 'days',
      content: shortWeekdays[dow] ?? '',
      x: Math.round(colX),
      y: Math.round(weekdayTop),
      boxWidth: Math.max(8, Math.round(colW)),
      fontFamily: typo.bodyFont,
      fontSize: weekdaySize,
      fontWeight: 500,
      color: dow === 0 || dow === 6 ? accent : muted,
      align: 'left',
      letterSpacing: Math.round(weekdaySize * 0.09),
      lineHeight: 1.2,
      caps: 'all',
    });
  }

  const gridTop = weekdayTop + weekdayBandH;
  const gridH = Math.max(40, box.y + box.h - gridTop);
  const rowCount = grid.weeks.length;
  const rowH = gridH / rowCount;

  // Horizontal open hairline rules across week rows.
  for (let r = 0; r < rowCount; r += 1) {
    const ry = Math.round(gridTop + r * rowH);
    rules.push({
      id: `${idPrefix}-rule-${r.toString()}`,
      x1: box.x,
      y1: ry,
      x2: box.x + box.w,
      y2: ry,
      width: r === 0 ? lineW * 1.25 : lineW,
      color: rule,
    });
  }

  const dayFontSize = Math.max(11, Math.round(Math.min(colW * (compact ? 0.28 : 0.22), rowH * 0.28)));
  const cellPadTop = Math.round(rowH * 0.12);
  const cellLineHeight = rowH / dayFontSize;

  // Optional week-number column.
  if (spec.showWeekNumbers && wkColW > 0) {
    const wkSize = Math.max(9, Math.round(dayFontSize * 0.68));
    texts.push({
      id: `${idPrefix}-weeks`,
      name: 'Week numbers',
      group: 'days',
      content: grid.weeks.map((week) => week.weekNumber.toString().padStart(2, '0')).join('\n'),
      x: box.x,
      y: Math.round(gridTop + cellPadTop + (dayFontSize - wkSize) * 0.25),
      boxWidth: Math.max(8, Math.round(wkColW - Math.round(shortEdge * 0.008))),
      fontFamily: typo.bodyFont,
      fontSize: wkSize,
      fontWeight: 400,
      color: muted,
      align: 'left',
      letterSpacing: 0,
      lineHeight: rowH / wkSize,
    });
  }

  // Seven vertical day-number columns for pixel-exact alignment and clean layer hierarchy.
  for (let col = 0; col < 7; col += 1) {
    const dow = grid.weekdayOrder[col]!;
    const colX = box.x + wkColW + col * colW;
    const isWeekend = dow === 0 || dow === 6;
    const lines = grid.weeks.map((week) => {
      const cell = week.cells[col]!;
      return cell.day === null ? ' ' : cell.day.toString();
    });

    texts.push({
      id: `${idPrefix}-col-${col.toString()}`,
      name: `Days (${shortWeekdays[dow] ?? col.toString()})`,
      group: 'days',
      content: lines.join('\n'),
      x: Math.round(colX),
      y: Math.round(gridTop + cellPadTop),
      boxWidth: Math.max(8, Math.round(colW * 0.85)),
      fontFamily: typo.bodyFont,
      fontSize: dayFontSize,
      fontWeight: isWeekend ? 400 : 500,
      color: isWeekend ? muted : ink,
      align: 'left',
      letterSpacing: 0,
      lineHeight: cellLineHeight,
    });

    // Own days and holidays inside each cell.
    const noteSize = Math.max(8, Math.round(Math.min(colW * (compact ? 0.145 : 0.115), rowH * 0.155)));
    const dotR = Math.max(2.5, Math.round(dayFontSize * 0.16));

    for (let r = 0; r < rowCount; r += 1) {
      const cell = grid.weeks[r]!;
      const day = cell.cells[col]!.day;
      if (day === null) continue;
      const cellTop = gridTop + r * rowH;
      const cellOwnDays = ownByDay.get(day) ?? [];
      const cellHolidays = holidaysByDay.get(day) ?? [];

      if (cellOwnDays.length > 0) {
        const dotX = Math.round(colX + dotR + 1);
        const labelTop = Math.round(cellTop + cellPadTop + dayFontSize * 1.28);
        const dotY = Math.round(labelTop + noteSize * 0.56);
        dots.push({
          id: `${idPrefix}-dot-${day.toString()}`,
          cx: dotX,
          cy: dotY,
          radius: dotR,
          color: accent,
        });
        const label = cellOwnDays.map((entry) => entry.label).join(', ');
        const textX = Math.round(dotX + dotR + Math.max(4, dotR * 1.3));
        const availW = Math.max(12, Math.round(colX + colW - textX - Math.round(colW * 0.06)));
        texts.push({
          id: `${idPrefix}-own-${day.toString()}`,
          name: `${day.toString()} ${label}`,
          group: 'annotations',
          content: label,
          x: textX,
          y: labelTop,
          boxWidth: availW,
          boxHeight: Math.max(noteSize + 4, Math.round(rowH - (labelTop - cellTop) - 2)),
          fontFamily: typo.bodyFont,
          fontSize: noteSize,
          fontWeight: 500,
          color: ink,
          align: 'left',
          letterSpacing: 0,
          lineHeight: 1.15,
          overflow: 'clip',
        });
      }

      if (cellHolidays.length > 0) {
        const holidayText = cellHolidays
          .map((entry) => (compact ? compactHolidayName(entry.name, 14) : entry.name))
          .join(' · ');
        const holidayTop = cellOwnDays.length > 0
          ? Math.round(cellTop + rowH - noteSize * 1.35)
          : Math.round(cellTop + cellPadTop + dayFontSize * 1.28);
        if (holidayTop + noteSize <= cellTop + rowH + 2) {
          texts.push({
            id: `${idPrefix}-hol-${day.toString()}`,
            name: `${day.toString()} ${holidayText}`,
            group: 'annotations',
            content: holidayText,
            x: Math.round(colX),
            y: holidayTop,
            boxWidth: Math.max(12, Math.round(colW * 0.92)),
            boxHeight: Math.max(noteSize + 4, Math.round(cellTop + rowH - holidayTop)),
            fontFamily: typo.bodyFont,
            fontSize: Math.max(7.5, Math.round(noteSize * 0.92)),
            fontWeight: 400,
            color: muted,
            align: 'left',
            letterSpacing: 0,
            lineHeight: 1.12,
            overflow: 'clip',
          });
        }
      }
    }
  }
}

/** Design 1: Large photo with a thin continuous horizontal row of days. */
function layoutStripPage(
  spec: CalendarSpec,
  pageIndex: number,
  width: number,
  height: number,
  dpi: number,
): CalendarPageLayout {
  const shortEdge = Math.min(width, height);
  const margin = Math.round(shortEdge * 0.056);
  const typo = calendarTypographyPreset(spec.typography);
  const { paper, ink, muted, rule, accent } = spec.colors;
  const lineW = hairline(shortEdge);
  const rules: CalendarRuleSpec[] = [];
  const dots: CalendarDotSpec[] = [];
  const texts: CalendarTextSpec[] = [];

  if (pageIndex === 0) {
    const yearSpan = formatCalendarYearSpan(spec.year, spec.startMonth);
    const title = spec.coverTitle?.trim() || yearSpan;
    const subtitle = formatCalendarRangeSubtitle(spec.year, spec.startMonth, spec.locale);
    const footerH = Math.round(height * 0.13);
    const gap = Math.round(shortEdge * 0.028);
    const photoFrame: RectShape = {
      x: margin,
      y: margin,
      w: width - 2 * margin,
      h: Math.max(100, height - 2 * margin - footerH - gap),
    };
    const ruleY = photoFrame.y + photoFrame.h + gap;
    rules.push({ id: 'strip-cover-rule', x1: margin, y1: ruleY, x2: width - margin, y2: ruleY, width: lineW, color: rule });

    const titleSize = Math.round(shortEdge * 0.054);
    const subSize = Math.round(shortEdge * 0.017);
    const textY = ruleY + Math.round(shortEdge * 0.026);
    texts.push(
      {
        id: 'strip-cover-year',
        name: 'Cover Year',
        group: 'header',
        content: title,
        x: margin,
        y: textY,
        boxWidth: Math.round((width - 2 * margin) * 0.55),
        fontFamily: typo.displayFont,
        fontSize: titleSize,
        fontWeight: 300,
        color: ink,
        align: 'left',
        letterSpacing: Math.round(titleSize * 0.04),
        lineHeight: 1.1,
      },
      {
        id: 'strip-cover-sub',
        name: 'Cover Subtitle',
        group: 'header',
        content: subtitle,
        x: margin + Math.round((width - 2 * margin) * 0.45),
        y: textY + Math.round((titleSize - subSize) * 0.58),
        boxWidth: Math.round((width - 2 * margin) * 0.55),
        fontFamily: typo.bodyFont,
        fontSize: subSize,
        fontWeight: 400,
        color: muted,
        align: 'right',
        letterSpacing: Math.round(subSize * 0.06),
        lineHeight: 1.2,
      },
    );

    return {
      width,
      height,
      dpi,
      pageIndex: 0,
      kind: 'cover',
      title: `Cover — ${yearSpan}`,
      shortLabel: 'Cover',
      year: spec.year,
      month: null,
      paperColor: paper,
      photoFrame,
      rules,
      dots,
      texts,
    };
  }

  const months = calendarMonthsForRange(spec.year, spec.startMonth);
  const { year, month } = months[pageIndex - 1]!;
  const monthName = formatMonthName(month, spec.locale, 'long');
  const shortMonth = formatMonthName(month, spec.locale, 'short');
  const narrowWeekdays = formatWeekdayNames(spec.locale, 'narrow');
  const totalDays = daysInMonth(year, month);
  const ownByDay = ownDaysByMonthDay(spec.ownDays, month);
  const holidaysByDay = holidaysForMonth(spec.holidayCountry, year, month);
  const footnotes = buildFootnoteEntries(spec, year, month);

  const isLandscape = width > height;
  const approxFootnoteChars = footnotes.reduce((sum, entry) => sum + entry.label.length + 10, 0);
  const needsTwoFootnoteLines = approxFootnoteChars > (isLandscape ? 86 : 62);
  const bandH = Math.round(height * (isLandscape
    ? (needsTwoFootnoteLines ? 0.268 : 0.245)
    : (needsTwoFootnoteLines ? 0.194 : 0.175)));
  const gap = Math.round(shortEdge * 0.024);
  const photoFrame: RectShape = {
    x: margin,
    y: margin,
    w: width - 2 * margin,
    h: Math.max(100, height - 2 * margin - bandH - gap),
  };

  const headY = photoFrame.y + photoFrame.h + gap;
  const monthSize = Math.round(shortEdge * 0.036);
  const yearSize = Math.round(shortEdge * 0.022);
  texts.push(
    {
      id: 'strip-month',
      name: 'Month',
      group: 'header',
      content: monthName,
      x: margin,
      y: headY,
      boxWidth: Math.round((width - 2 * margin) * 0.65),
      fontFamily: typo.displayFont,
      fontSize: monthSize,
      fontWeight: 400,
      color: ink,
      align: 'left',
      letterSpacing: Math.round(-monthSize * 0.01),
      lineHeight: 1.15,
    },
    {
      id: 'strip-year',
      name: 'Year',
      group: 'header',
      content: year.toString(),
      x: margin + Math.round((width - 2 * margin) * 0.65),
      y: headY + Math.round((monthSize - yearSize) * 0.48),
      boxWidth: Math.round((width - 2 * margin) * 0.35),
      fontFamily: typo.bodyFont,
      fontSize: yearSize,
      fontWeight: 300,
      color: muted,
      align: 'right',
      letterSpacing: Math.round(yearSize * 0.08),
      lineHeight: 1.15,
    },
  );

  const ruleY = headY + Math.round(monthSize * 1.38);
  rules.push({ id: 'strip-rule', x1: margin, y1: ruleY, x2: width - margin, y2: ruleY, width: lineW, color: rule });

  const stripW = width - 2 * margin;
  const slotW = stripW / totalDays;
  const wkStartDow = spec.weekStart === 'sunday' ? 0 : 1;
  const wkSize = Math.max(8, Math.round(shortEdge * 0.0085));
  const wdSize = Math.max(9, Math.round(Math.min(slotW * 0.38, shortEdge * 0.0115)));
  const daySize = Math.max(11, Math.round(Math.min(slotW * 0.5, shortEdge * 0.0165)));
  const dotR = Math.max(2.5, Math.round(shortEdge * 0.0028));

  const wkY = ruleY + Math.round(shortEdge * 0.011);
  const wdY = spec.showWeekNumbers ? wkY + Math.round(wkSize * 1.8) : ruleY + Math.round(shortEdge * 0.018);
  const dayY = wdY + Math.round(wdSize * 1.65);
  const dotY = dayY + Math.round(daySize * 1.48);

  for (let d = 1; d <= totalDays; d += 1) {
    const dow = dayOfWeek(year, month, d);
    const isWeekend = dow === 0 || dow === 6;
    const slotX = margin + (d - 1) * slotW;
    const hasOwn = ownByDay.has(d);
    const hasHol = holidaysByDay.has(d);

    if (spec.showWeekNumbers && (dow === wkStartDow || d === 1)) {
      const wn = spec.weekStart === 'monday' ? isoWeekNumber(year, month, d) : sundayWeekNumber(year, month, d);
      texts.push({
        id: `strip-wk-${d.toString()}`,
        name: `Week ${wn.toString()}`,
        group: 'days',
        content: `W${wn.toString().padStart(2, '0')}`,
        x: Math.round(slotX - slotW * 0.15),
        y: wkY,
        boxWidth: Math.max(12, Math.round(slotW * 1.3)),
        fontFamily: typo.bodyFont,
        fontSize: wkSize,
        fontWeight: 400,
        color: muted,
        align: 'center',
        letterSpacing: 0,
        lineHeight: 1.1,
      });
    }

    const wdChar = narrowWeekdays[dow] ?? '';
    const dayStr = d.toString();
    const content = `${wdChar}\n${dayStr}`;
    const runs: TextRun[] = [
      {
        start: 0,
        end: wdChar.length,
        style: {
          fontSize: wdSize,
          fontWeight: 500,
          color: isWeekend ? accent : muted,
        },
      },
      {
        start: wdChar.length + 1,
        end: content.length,
        style: {
          fontSize: daySize,
          fontWeight: hasOwn ? 600 : isWeekend ? 400 : 500,
          color: isWeekend ? muted : ink,
        },
      },
    ];

    texts.push({
      id: `strip-day-${d.toString()}`,
      name: `Day ${dayStr}`,
      group: 'days',
      content,
      x: Math.round(slotX),
      y: wdY,
      boxWidth: Math.max(10, Math.round(slotW)),
      fontFamily: typo.bodyFont,
      fontSize: daySize,
      fontWeight: 500,
      color: ink,
      align: 'center',
      letterSpacing: 0,
      lineHeight: (dayY - wdY) / daySize,
      runs,
    });

    if (hasOwn) {
      dots.push({
        id: `strip-own-dot-${d.toString()}`,
        cx: Math.round(slotX + slotW / 2),
        cy: dotY,
        radius: dotR,
        color: accent,
      });
    } else if (hasHol) {
      dots.push({
        id: `strip-hol-dot-${d.toString()}`,
        cx: Math.round(slotX + slotW / 2),
        cy: dotY,
        radius: Math.max(2, Math.round(dotR * 0.72)),
        color: muted,
      });
    }
  }

  if (footnotes.length > 0) {
    const footSize = Math.max(9, Math.round(shortEdge * 0.0112));
    const footBoxH = Math.round(footSize * 1.25 * 2 + footSize * 0.25);
    const footY = Math.min(height - margin - footBoxH, dotY + Math.round(shortEdge * 0.018));
    const parts: string[] = [];
    const runs: TextRun[] = [];
    let cursor = 0;
    footnotes.forEach((entry, index) => {
      if (index > 0) {
        const sep = '   ·   ';
        parts.push(sep);
        runs.push({ start: cursor, end: cursor + sep.length, style: { color: muted } });
        cursor += sep.length;
      }
      if (entry.isOwnDay) {
        const mark = '● ';
        parts.push(mark);
        runs.push({ start: cursor, end: cursor + mark.length, style: { color: accent } });
        cursor += mark.length;
      }
      const chunk = `${entry.day.toString()} ${entry.label}`;
      parts.push(chunk);
      runs.push({
        start: cursor,
        end: cursor + chunk.length,
        style: { color: entry.isOwnDay ? ink : muted, fontWeight: entry.isOwnDay ? 500 : 400 },
      });
      cursor += chunk.length;
    });

    texts.push({
      id: 'strip-footnote',
      name: 'Days & Holidays',
      group: 'annotations',
      content: parts.join(''),
      x: margin,
      y: footY,
      boxWidth: stripW,
      boxHeight: footBoxH,
      fontFamily: typo.bodyFont,
      fontSize: footSize,
      fontWeight: 400,
      color: muted,
      align: 'left',
      letterSpacing: 0,
      lineHeight: 1.25,
      runs,
      overflow: 'clip',
    });
  }

  return {
    width,
    height,
    dpi,
    pageIndex,
    kind: 'month',
    title: `${monthName} ${year.toString()}`,
    shortLabel: shortMonth,
    year,
    month,
    paperColor: paper,
    photoFrame,
    rules,
    dots,
    texts,
  };
}

/** Design 2: Balanced photo paired with an open hairline monthly grid. */
function layoutGridPage(
  spec: CalendarSpec,
  pageIndex: number,
  width: number,
  height: number,
  dpi: number,
): CalendarPageLayout {
  const shortEdge = Math.min(width, height);
  const margin = Math.round(shortEdge * 0.056);
  const typo = calendarTypographyPreset(spec.typography);
  const { paper, ink, muted, rule } = spec.colors;
  const lineW = hairline(shortEdge);
  const rules: CalendarRuleSpec[] = [];
  const dots: CalendarDotSpec[] = [];
  const texts: CalendarTextSpec[] = [];
  const isLandscape = width > height;

  if (pageIndex === 0) {
    const yearSpan = formatCalendarYearSpan(spec.year, spec.startMonth);
    const title = spec.coverTitle?.trim() || yearSpan;
    const subtitle = formatCalendarRangeSubtitle(spec.year, spec.startMonth, spec.locale);
    const titleSize = Math.round(shortEdge * 0.068);
    const subSize = Math.round(shortEdge * 0.018);

    let photoFrame: RectShape;
    if (isLandscape) {
      const gutter = Math.round(shortEdge * 0.05);
      const photoW = Math.round((width - 2 * margin - gutter) * 0.6);
      photoFrame = { x: margin, y: margin, w: photoW, h: height - 2 * margin };
      const colX = photoFrame.x + photoFrame.w + gutter;
      const colW = width - margin - colX;
      const ruleY = height - margin - Math.round(titleSize * 2.1);
      rules.push({ id: 'grid-cover-rule', x1: colX, y1: ruleY, x2: width - margin, y2: ruleY, width: lineW, color: rule });
      texts.push(
        {
          id: 'grid-cover-year',
          name: 'Cover Year',
          group: 'header',
          content: title,
          x: colX,
          y: ruleY + Math.round(shortEdge * 0.02),
          boxWidth: colW,
          fontFamily: typo.displayFont,
          fontSize: titleSize,
          fontWeight: 300,
          color: ink,
          align: 'left',
          letterSpacing: Math.round(titleSize * 0.03),
          lineHeight: 1.05,
        },
        {
          id: 'grid-cover-sub',
          name: 'Cover Subtitle',
          group: 'header',
          content: subtitle,
          x: colX,
          y: ruleY + Math.round(shortEdge * 0.02 + titleSize * 1.25),
          boxWidth: colW,
          fontFamily: typo.bodyFont,
          fontSize: subSize,
          fontWeight: 400,
          color: muted,
          align: 'left',
          letterSpacing: Math.round(subSize * 0.06),
          lineHeight: 1.2,
        },
      );
    } else {
      const footerH = Math.round(height * 0.2);
      const gap = Math.round(shortEdge * 0.032);
      photoFrame = { x: margin, y: margin, w: width - 2 * margin, h: Math.max(100, height - 2 * margin - footerH - gap) };
      const ruleY = photoFrame.y + photoFrame.h + gap;
      rules.push({ id: 'grid-cover-rule', x1: margin, y1: ruleY, x2: width - margin, y2: ruleY, width: lineW, color: rule });
      texts.push(
        {
          id: 'grid-cover-year',
          name: 'Cover Year',
          group: 'header',
          content: title,
          x: margin,
          y: ruleY + Math.round(shortEdge * 0.028),
          boxWidth: width - 2 * margin,
          fontFamily: typo.displayFont,
          fontSize: titleSize,
          fontWeight: 300,
          color: ink,
          align: 'left',
          letterSpacing: Math.round(titleSize * 0.03),
          lineHeight: 1.08,
        },
        {
          id: 'grid-cover-sub',
          name: 'Cover Subtitle',
          group: 'header',
          content: subtitle,
          x: margin,
          y: ruleY + Math.round(shortEdge * 0.032 + titleSize * 1.18),
          boxWidth: width - 2 * margin,
          fontFamily: typo.bodyFont,
          fontSize: subSize,
          fontWeight: 400,
          color: muted,
          align: 'left',
          letterSpacing: Math.round(subSize * 0.06),
          lineHeight: 1.2,
        },
      );
    }

    return {
      width,
      height,
      dpi,
      pageIndex: 0,
      kind: 'cover',
      title: `Cover — ${yearSpan}`,
      shortLabel: 'Cover',
      year: spec.year,
      month: null,
      paperColor: paper,
      photoFrame,
      rules,
      dots,
      texts,
    };
  }

  const months = calendarMonthsForRange(spec.year, spec.startMonth);
  const { year, month } = months[pageIndex - 1]!;
  const monthName = formatMonthName(month, spec.locale, 'long');
  const shortMonth = formatMonthName(month, spec.locale, 'short');

  let photoFrame: RectShape;
  let calBox: RectShape;
  if (isLandscape) {
    const gutter = Math.round(shortEdge * 0.048);
    const innerW = width - 2 * margin - gutter;
    const photoW = Math.round(innerW * 0.51);
    photoFrame = { x: margin, y: margin, w: photoW, h: height - 2 * margin };
    calBox = { x: margin + photoW + gutter, y: margin, w: innerW - photoW, h: height - 2 * margin };
  } else {
    const gap = Math.round(shortEdge * 0.032);
    const innerH = height - 2 * margin - gap;
    const photoH = Math.round(innerH * 0.51);
    photoFrame = { x: margin, y: margin, w: width - 2 * margin, h: photoH };
    calBox = { x: margin, y: margin + photoH + gap, w: width - 2 * margin, h: innerH - photoH };
  }

  buildMonthlyGridElements({
    spec,
    year,
    month,
    box: calBox,
    shortEdge,
    compact: false,
    rules,
    dots,
    texts,
    idPrefix: 'grid',
  });

  return {
    width,
    height,
    dpi,
    pageIndex,
    kind: 'month',
    title: `${monthName} ${year.toString()}`,
    shortLabel: shortMonth,
    year,
    month,
    paperColor: paper,
    photoFrame,
    rules,
    dots,
    texts,
  };
}

/** Design 3: Single-page year poster — all twelve months symmetrically framed around one center photo. */
function layoutPosterPage(
  spec: CalendarSpec,
  width: number,
  height: number,
  dpi: number,
): CalendarPageLayout {
  const shortEdge = Math.min(width, height);
  const margin = Math.round(shortEdge * 0.052);
  const typo = calendarTypographyPreset(spec.typography);
  const { paper, ink, muted, rule, accent } = spec.colors;
  const lineW = hairline(shortEdge);
  const rules: CalendarRuleSpec[] = [];
  const dots: CalendarDotSpec[] = [];
  const texts: CalendarTextSpec[] = [];

  const yearSpan = formatCalendarYearSpan(spec.year, spec.startMonth);
  const title = spec.coverTitle?.trim() || yearSpan;
  const subtitle = formatCalendarRangeSubtitle(spec.year, spec.startMonth, spec.locale);
  const months = calendarMonthsForRange(spec.year, spec.startMonth);
  const narrowWeekdays = formatWeekdayNames(spec.locale, 'narrow');

  const headerSize = Math.round(shortEdge * 0.042);
  const subSize = Math.round(shortEdge * 0.0145);
  const headerH = Math.round(headerSize * 1.48);

  texts.push(
    {
      id: 'poster-year',
      name: 'Poster Year',
      group: 'header',
      content: title,
      x: margin,
      y: margin,
      boxWidth: Math.round((width - 2 * margin) * 0.55),
      fontFamily: typo.displayFont,
      fontSize: headerSize,
      fontWeight: 300,
      color: ink,
      align: 'left',
      letterSpacing: Math.round(headerSize * 0.06),
      lineHeight: 1.1,
    },
    {
      id: 'poster-subtitle',
      name: 'Poster Subtitle',
      group: 'header',
      content: subtitle,
      x: margin + Math.round((width - 2 * margin) * 0.45),
      y: margin + Math.round((headerSize - subSize) * 0.56),
      boxWidth: Math.round((width - 2 * margin) * 0.55),
      fontFamily: typo.bodyFont,
      fontSize: subSize,
      fontWeight: 400,
      color: muted,
      align: 'right',
      letterSpacing: Math.round(subSize * 0.08),
      lineHeight: 1.2,
    },
  );

  const topRuleY = margin + headerH;
  rules.push({ id: 'poster-top-rule', x1: margin, y1: topRuleY, x2: width - margin, y2: topRuleY, width: lineW, color: rule });

  const posterFooterEntries: {
    readonly monthName: string;
    readonly day: number;
    readonly label: string;
    readonly isOwnDay: boolean;
  }[] = [];
  for (const m of months) {
    const shortM = formatMonthName(m.month, spec.locale, 'short');
    for (const own of spec.ownDays) {
      if (own.month === m.month) {
        posterFooterEntries.push({ monthName: shortM, day: own.day, label: own.label, isOwnDay: true });
      }
    }
    const monthHols = holidaysForMonth(spec.holidayCountry, m.year, m.month);
    for (const [day, list] of monthHols) {
      for (const hol of list) {
        posterFooterEntries.push({
          monthName: shortM,
          day,
          label: compactHolidayName(hol.name, 14),
          isOwnDay: false,
        });
      }
    }
  }
  const hasFooter = posterFooterEntries.length > 0;
  const approxPosterFooterChars = posterFooterEntries.reduce((sum, entry) => sum + entry.monthName.length + entry.label.length + 8, 0);
  const posterFooterTwoLines = approxPosterFooterChars > (width > height ? 105 : 78);
  const footSize = Math.max(8.5, Math.round(shortEdge * (posterFooterTwoLines ? 0.0096 : 0.0104)));
  const footerH = hasFooter ? Math.round(footSize * (posterFooterTwoLines ? 3.25 : 2.3)) : 0;

  // 4 × 4 Swiss poster grid: center 2 × 2 is the hero photo, outer 12 cells are the 12 months.
  const gridTop = topRuleY + Math.round(shortEdge * 0.022);
  const gridW = width - 2 * margin;
  const gridH = Math.max(200, height - margin - footerH - gridTop);
  const colGap = Math.round(shortEdge * 0.024);
  const rowGap = Math.round(shortEdge * 0.022);
  const cellW = (gridW - 3 * colGap) / 4;
  const cellH = (gridH - 3 * rowGap) / 4;

  const cellBox = (col: number, row: number): RectShape => ({
    x: Math.round(margin + col * (cellW + colGap)),
    y: Math.round(gridTop + row * (cellH + rowGap)),
    w: Math.round(cellW),
    h: Math.round(cellH),
  });

  // Hero photo occupies the exact center 2 × 2 grid block (cols 1..2, rows 1..2).
  const centerTopLeft = cellBox(1, 1);
  const centerBottomRight = cellBox(2, 2);
  const photoFrame: RectShape = {
    x: centerTopLeft.x,
    y: centerTopLeft.y,
    w: centerBottomRight.x + centerBottomRight.w - centerTopLeft.x,
    h: centerBottomRight.y + centerBottomRight.h - centerTopLeft.y,
  };

  // Perimeter reading positions for the 12 months around the hero photo.
  const monthPositions: readonly (readonly [col: number, row: number])[] = [
    [0, 0], [1, 0], [2, 0], [3, 0],
    [0, 1], [0, 2],
    [3, 1], [3, 2],
    [0, 3], [1, 3], [2, 3], [3, 3],
  ];

  const miniTitleSize = Math.max(10, Math.round(Math.min(cellW * 0.092, cellH * 0.095)));
  const miniWdSize = Math.max(8, Math.round(Math.min(cellW * 0.064, cellH * 0.068)));
  const miniDaySize = Math.max(8.5, Math.round(Math.min(cellW * 0.072, cellH * 0.078)));
  const miniDotR = Math.max(2, Math.round(miniDaySize * 0.16));

  months.forEach((mRef, idx) => {
    const [col, row] = monthPositions[idx]!;
    const box = cellBox(col, row);
    const mName = formatMonthName(mRef.month, spec.locale, 'long');
    const grid = buildMonthGrid(mRef.year, mRef.month, spec.weekStart);
    const ownByDay = ownDaysByMonthDay(spec.ownDays, mRef.month);
    const holByDay = holidaysForMonth(spec.holidayCountry, mRef.year, mRef.month);

    texts.push({
      id: `poster-m-${idx.toString()}-title`,
      name: mName,
      group: 'days',
      content: mName,
      x: box.x,
      y: box.y,
      boxWidth: box.w,
      fontFamily: typo.displayFont,
      fontSize: miniTitleSize,
      fontWeight: 500,
      color: ink,
      align: 'left',
      letterSpacing: Math.round(miniTitleSize * 0.02),
      lineHeight: 1.15,
    });

    const mRuleY = box.y + Math.round(miniTitleSize * 1.4);
    rules.push({
      id: `poster-m-${idx.toString()}-rule`,
      x1: box.x,
      y1: mRuleY,
      x2: box.x + box.w,
      y2: mRuleY,
      width: Math.max(1, lineW * 0.8),
      color: rule,
    });

    const wkColW = spec.showWeekNumbers ? Math.round(box.w * 0.13) : 0;
    const dayColW = (box.w - wkColW) / 7;
    const wdY = mRuleY + Math.round(miniTitleSize * 0.38);
    const daysTop = wdY + Math.round(miniWdSize * 1.65);
    const daysAvailH = Math.max(24, box.y + box.h - daysTop);
    // Fixed 6-row cadence keeps every mini-month aligned cleanly across the poster.
    const miniRowH = daysAvailH / 6;

    if (spec.showWeekNumbers && wkColW > 0) {
      const wkSize = Math.max(7, Math.round(miniDaySize * 0.78));
      texts.push({
        id: `poster-m-${idx.toString()}-wk`,
        name: `${mName} weeks`,
        group: 'days',
        content: grid.weeks.map((week) => week.weekNumber.toString().padStart(2, '0')).join('\n'),
        x: box.x,
        y: Math.round(daysTop + (miniDaySize - wkSize) * 0.2),
        boxWidth: Math.max(8, wkColW - 2),
        fontFamily: typo.bodyFont,
        fontSize: wkSize,
        fontWeight: 400,
        color: muted,
        align: 'left',
        letterSpacing: 0,
        lineHeight: miniRowH / wkSize,
      });
    }

    for (let c = 0; c < 7; c += 1) {
      const dow = grid.weekdayOrder[c]!;
      const cx = box.x + wkColW + c * dayColW;
      const isWeekend = dow === 0 || dow === 6;

      texts.push({
        id: `poster-m-${idx.toString()}-wd-${c.toString()}`,
        name: `${mName} ${narrowWeekdays[dow] ?? ''}`,
        group: 'days',
        content: narrowWeekdays[dow] ?? '',
        x: Math.round(cx),
        y: wdY,
        boxWidth: Math.max(8, Math.round(dayColW)),
        fontFamily: typo.bodyFont,
        fontSize: miniWdSize,
        fontWeight: 500,
        color: isWeekend ? accent : muted,
        align: 'center',
        letterSpacing: 0,
        lineHeight: 1.15,
      });

      const colLines = grid.weeks.map((week) => {
        const d = week.cells[c]!.day;
        return d === null ? ' ' : d.toString();
      });
      texts.push({
        id: `poster-m-${idx.toString()}-c-${c.toString()}`,
        name: `${mName} col ${(c + 1).toString()}`,
        group: 'days',
        content: colLines.join('\n'),
        x: Math.round(cx),
        y: daysTop,
        boxWidth: Math.max(8, Math.round(dayColW)),
        fontFamily: typo.bodyFont,
        fontSize: miniDaySize,
        fontWeight: isWeekend ? 400 : 500,
        color: isWeekend ? muted : ink,
        align: 'center',
        letterSpacing: 0,
        lineHeight: miniRowH / miniDaySize,
      });

      for (let r = 0; r < grid.weeks.length; r += 1) {
        const day = grid.weeks[r]!.cells[c]!.day;
        if (day === null) continue;
        const hasOwn = ownByDay.has(day);
        const hasHol = holByDay.has(day);
        if (hasOwn || hasHol) {
          dots.push({
            id: `poster-m-${idx.toString()}-dot-${day.toString()}`,
            cx: Math.round(cx + dayColW * 0.8),
            cy: Math.round(daysTop + r * miniRowH + miniDaySize * 0.22),
            radius: hasOwn ? miniDotR : Math.max(1.5, Math.round(miniDotR * 0.72)),
            color: hasOwn ? accent : muted,
          });
        }
      }
    }
  });

  if (hasFooter) {
    const footBoxH = Math.round(footSize * 1.25 * 2 + footSize * 0.25);
    const footY = height - margin - (posterFooterTwoLines ? Math.round(footSize * 2.55) : Math.round(footSize * 1.3));
    const parts: string[] = [];
    const runs: TextRun[] = [];
    let cursor = 0;
    posterFooterEntries.forEach((entry, index) => {
      if (index > 0) {
        const sep = '  ·  ';
        parts.push(sep);
        runs.push({ start: cursor, end: cursor + sep.length, style: { color: muted } });
        cursor += sep.length;
      }
      if (entry.isOwnDay) {
        const mark = '● ';
        parts.push(mark);
        runs.push({ start: cursor, end: cursor + mark.length, style: { color: accent } });
        cursor += mark.length;
      }
      const chunk = `${entry.monthName} ${entry.day.toString()} ${entry.label}`;
      parts.push(chunk);
      runs.push({
        start: cursor,
        end: cursor + chunk.length,
        style: { color: entry.isOwnDay ? ink : muted, fontWeight: entry.isOwnDay ? 500 : 400 },
      });
      cursor += chunk.length;
    });
    texts.push({
      id: 'poster-own-footer',
      name: spec.holidayCountry ? 'Own Days & Holidays' : 'Own Days',
      group: 'annotations',
      content: parts.join(''),
      x: margin,
      y: footY,
      boxWidth: width - 2 * margin,
      boxHeight: footBoxH,
      fontFamily: typo.bodyFont,
      fontSize: footSize,
      fontWeight: 400,
      color: ink,
      align: 'center',
      letterSpacing: 0,
      lineHeight: 1.25,
      runs,
      overflow: 'clip',
    });
  }

  return {
    width,
    height,
    dpi,
    pageIndex: 0,
    kind: 'poster',
    title: `${yearSpan} Year Poster`,
    shortLabel: 'Year',
    year: spec.year,
    month: null,
    paperColor: paper,
    photoFrame,
    rules,
    dots,
    texts,
  };
}

/** Design 4: Foldable cardstock desk tent — horizontal midline fold, inverted minimal back above, front card below. */
function layoutDeskPage(
  spec: CalendarSpec,
  pageIndex: number,
  width: number,
  height: number,
  dpi: number,
): CalendarPageLayout {
  const shortEdge = Math.min(width, height);
  const foldLineY = Math.round(height / 2);
  const margin = Math.round(shortEdge * 0.044);
  const typo = calendarTypographyPreset(spec.typography);
  const { paper, ink, muted, rule } = spec.colors;
  const lineW = hairline(shortEdge);
  const rules: CalendarRuleSpec[] = [];
  const dots: CalendarDotSpec[] = [];
  const texts: CalendarTextSpec[] = [];

  // Crisp dashed fold crease right along the horizontal midpoint.
  const dashLen = Math.max(6, Math.round(shortEdge * 0.008));
  const dashGap = Math.max(5, Math.round(shortEdge * 0.006));
  rules.push({
    id: 'desk-fold-line',
    x1: margin,
    y1: foldLineY,
    x2: width - margin,
    y2: foldLineY,
    width: lineW,
    color: rule,
    dash: [dashLen, dashGap],
    isFoldGuide: true,
  });

  const foldLabelSize = Math.max(8, Math.round(shortEdge * 0.0085));
  texts.push({
    id: 'desk-fold-label',
    name: 'Fold label',
    group: 'fold',
    content: 'FOLD',
    x: width - margin - Math.round(shortEdge * 0.055),
    y: foldLineY - Math.round(foldLabelSize * 1.45),
    boxWidth: Math.round(shortEdge * 0.055),
    fontFamily: typo.bodyFont,
    fontSize: foldLabelSize,
    fontWeight: 500,
    color: muted,
    align: 'right',
    letterSpacing: Math.round(foldLabelSize * 0.2),
    lineHeight: 1.1,
    caps: 'all',
  });

  const yearSpan = formatCalendarYearSpan(spec.year, spec.startMonth);
  const months = calendarMonthsForRange(spec.year, spec.startMonth);
  const monthRef = pageIndex > 0 ? months[pageIndex - 1]! : null;
  const monthName = monthRef ? formatMonthName(monthRef.month, spec.locale, 'long') : null;
  const shortMonth = monthRef ? formatMonthName(monthRef.month, spec.locale, 'short') : 'Cover';
  const backLabel = monthRef && monthName
    ? `${monthName}  ·  ${monthRef.year.toString()}`
    : (spec.coverTitle?.trim() || yearSpan);

  // Top half: quiet 180°-rotated reverse face of the desk tent (stands right-side up when folded).
  const backPadX = Math.round(width * 0.16);
  const backW = width - 2 * backPadX;
  const backTitleSize = Math.max(12, Math.round(shortEdge * 0.02));
  texts.push({
    id: 'desk-back-colophon',
    name: 'Back Face Title (180°)',
    group: 'back',
    content: backLabel,
    x: backPadX,
    y: Math.round(foldLineY * 0.74 - backTitleSize * 0.5),
    boxWidth: backW,
    fontFamily: typo.displayFont,
    fontSize: backTitleSize,
    fontWeight: 300,
    color: muted,
    align: 'center',
    letterSpacing: Math.round(backTitleSize * 0.12),
    lineHeight: 1.2,
    rotation: Math.PI,
  });

  // Subtle horizontal note hairlines on the reverse face.
  const noteLines = 4;
  const notesStart = Math.round(foldLineY * 0.22);
  const notesSpan = Math.round(foldLineY * 0.34);
  for (let i = 0; i < noteLines; i += 1) {
    const ny = Math.round(notesStart + (i * notesSpan) / Math.max(1, noteLines - 1));
    rules.push({
      id: `desk-back-note-${i.toString()}`,
      x1: backPadX,
      y1: ny,
      x2: width - backPadX,
      y2: ny,
      width: Math.max(1, lineW * 0.85),
      color: rule,
    });
  }

  // Bottom half: upright front face of the desk tent.
  const frontTop = foldLineY + margin;
  const frontH = Math.max(100, height - foldLineY - 2 * margin);
  const frontW = width - 2 * margin;
  const gutter = Math.round(shortEdge * 0.042);

  if (pageIndex === 0) {
    const title = spec.coverTitle?.trim() || yearSpan;
    const subtitle = formatCalendarRangeSubtitle(spec.year, spec.startMonth, spec.locale);
    const photoW = Math.round((frontW - gutter) * 0.56);
    const photoFrame: RectShape = { x: margin, y: frontTop, w: photoW, h: frontH };
    const textX = margin + photoW + gutter;
    const textW = frontW - photoW - gutter;
    const titleSize = Math.round(Math.min(frontH * 0.22, textW * 0.2));
    const subSize = Math.max(11, Math.round(titleSize * 0.28));
    const blockY = frontTop + Math.round(frontH * 0.36);

    rules.push({
      id: 'desk-cover-rule',
      x1: textX,
      y1: blockY - Math.round(shortEdge * 0.018),
      x2: textX + textW,
      y2: blockY - Math.round(shortEdge * 0.018),
      width: lineW,
      color: rule,
    });

    texts.push(
      {
        id: 'desk-cover-year',
        name: 'Cover Year',
        group: 'header',
        content: title,
        x: textX,
        y: blockY,
        boxWidth: textW,
        fontFamily: typo.displayFont,
        fontSize: titleSize,
        fontWeight: 300,
        color: ink,
        align: 'left',
        letterSpacing: Math.round(titleSize * 0.04),
        lineHeight: 1.08,
      },
      {
        id: 'desk-cover-sub',
        name: 'Cover Subtitle',
        group: 'header',
        content: subtitle,
        x: textX,
        y: blockY + Math.round(titleSize * 1.24),
        boxWidth: textW,
        fontFamily: typo.bodyFont,
        fontSize: subSize,
        fontWeight: 400,
        color: muted,
        align: 'left',
        letterSpacing: Math.round(subSize * 0.06),
        lineHeight: 1.2,
      },
    );

    return {
      width,
      height,
      dpi,
      pageIndex: 0,
      kind: 'cover',
      title: `Cover — ${yearSpan}`,
      shortLabel: 'Cover',
      year: spec.year,
      month: null,
      paperColor: paper,
      photoFrame,
      rules,
      dots,
      texts,
      foldLineY,
    };
  }

  const photoW = Math.round((frontW - gutter) * 0.49);
  const photoFrame: RectShape = { x: margin, y: frontTop, w: photoW, h: frontH };
  const calBox: RectShape = { x: margin + photoW + gutter, y: frontTop, w: frontW - photoW - gutter, h: frontH };

  buildMonthlyGridElements({
    spec,
    year: monthRef!.year,
    month: monthRef!.month,
    box: calBox,
    shortEdge,
    compact: true,
    rules,
    dots,
    texts,
    idPrefix: 'desk',
  });

  return {
    width,
    height,
    dpi,
    pageIndex,
    kind: 'month',
    title: `${monthName!} ${monthRef!.year.toString()}`,
    shortLabel: shortMonth,
    year: monthRef!.year,
    month: monthRef!.month,
    paperColor: paper,
    photoFrame,
    rules,
    dots,
    texts,
    foldLineY,
  };
}

/**
 * Computes the complete geometric & typographic layout for one page of a calendar.
 * For `poster`, `pageIndex` is always `0`. For `strip`, `grid`, and `desk`,
 * `pageIndex` `0` is the Cover and `1..12` are the twelve consecutive months.
 */
export function computeCalendarPageLayout(
  spec: CalendarSpec,
  pageIndex: number,
  dpiOverride?: number,
): CalendarPageLayout {
  const { width, height, dpi } = calendarPagePixels(spec.paper, spec.orientation, dpiOverride);
  if (spec.design === 'poster') return layoutPosterPage(spec, width, height, dpi);
  const clamped = Math.max(0, Math.min(12, Math.floor(pageIndex)));
  if (spec.design === 'strip') return layoutStripPage(spec, clamped, width, height, dpi);
  if (spec.design === 'grid') return layoutGridPage(spec, clamped, width, height, dpi);
  return layoutDeskPage(spec, clamped, width, height, dpi);
}

/** Compact labels for all pages in the calendar (`['Cover', 'Jan', …, 'Dec']` or `['Year']`). */
export function calendarPageLabels(spec: CalendarSpec): readonly { readonly pageIndex: number; readonly label: string; readonly title: string }[] {
  const yearSpan = formatCalendarYearSpan(spec.year, spec.startMonth);
  if (spec.design === 'poster') {
    return [{ pageIndex: 0, label: 'Year', title: `${yearSpan} Year Poster` }];
  }
  const months = calendarMonthsForRange(spec.year, spec.startMonth);
  return [
    { pageIndex: 0, label: 'Cover', title: `Cover — ${yearSpan}` },
    ...months.map((m, idx) => ({
      pageIndex: idx + 1,
      label: formatMonthName(m.month, spec.locale, 'short'),
      title: `${formatMonthName(m.month, spec.locale, 'long')} ${m.year.toString()}`,
    })),
  ];
}
