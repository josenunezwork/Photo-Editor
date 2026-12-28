import type { Point } from '@/model/types';
import type { TextAlign, TextContent } from '@/model/Layer';

import { colorContrast, readableStrengthFor, type ReadableText } from './readableText';
import { isDarkInkBetter, LARGE_LETTERS_GAP, SMALL_LETTERS_GAP, type TextInkRect, type TextInkVerdict } from './textInk';
import { measureTextEditingLayout, textFrameBox } from './textFrame';
import { keepTextLinesInPlace } from './textLinePlace';
import { formatTextRuns, wholeTextStyle } from './textRunFormatting';
import { MAX_STYLED_TEXT_SIZE, MIN_STYLED_TEXT_SIZE, type TextStylePatch, type TextStylePreset } from './textStylePresets';

/** What a style needs to know of the photo it lands on. Without `judge` the photo is taken for a dark, calm one. */
export interface PhotoForTextStyle {
  readonly width: number;
  readonly height: number;
  /** For words in the middle of a shape, a badge say: puts changed words back in the room it leaves them. */
  readonly seat?: (before: TextContent, after: TextContent) => TextContent;
  readonly judge?: (rect: { readonly x: number; readonly y: number; readonly w: number; readonly h: number }, light: string, dark: string, gap?: number) => TextInkVerdict | null;
}

export interface TextInStyle {
  readonly text: TextContent;
  readonly readable: ReadableText | null;
}

/** A photo with this short side takes a ready-made style at the sizes it is written in. */
const WRITTEN_FOR_PX = 1000;
/** For a photo that cannot be read just now. */
const UNJUDGED_STRENGTH = 50;
/** Room left between the words and the edge of the photo, as a share of its short side. */
export const TEXT_EDGE_SHARE = 0.04;

function frameOf(text: TextContent) {
  try { return textFrameBox(text, measureTextEditingLayout(text)); } catch { return null; }
}

const anchorShare = (align: TextAlign) => (align === 'center' ? 0.5 : align === 'right' ? 1 : 0);

/**
 * Text without a box hangs from a point: left-aligned text to its right, centred text to both sides. Another alignment
 * alone would therefore throw the words sideways, off the photo. This moves the point instead, and the words stay.
 */
export function textKeptInPlace(before: TextContent, after: TextContent): TextContent {
  if (before.align === after.align) return after;
  // On a path the alignment is the place there: its beginning, its middle or its end. A closed one has none of these.
  if (after.bend?.style === 'path') {
    return after.bend.path.subpaths.some(({ closed }) => closed) ? after : { ...after, bend: { ...after.bend, start: anchorShare(after.align) } };
  }
  if (after.boxWidth !== undefined) return after;
  const from = frameOf(before);
  const to = frameOf(after);
  if (!from || !to) return after;
  const share = anchorShare(after.align);
  return { ...after, x: Math.round(before.x + from.x + from.w * share - (to.x + to.w * share)) };
}

/** The point for `align`, or the place on a path, as a change to a text layer. */
export function alignmentInPlace(text: TextContent, align: TextAlign): Partial<Pick<TextContent, 'align' | 'bend' | 'x'>> {
  const { bend, x } = textKeptInPlace(text, { ...text, align });
  return { align, ...(x === text.x ? {} : { x }), ...(bend === text.bend ? {} : { bend }) };
}

/** The sizes a style gives on this photo. A saved style is taken as it was saved. */
export function textStylePatchForPhoto(preset: TextStylePreset, photo: Pick<PhotoForTextStyle, 'height' | 'width'>): TextStylePatch & Pick<Partial<TextContent>, 'caps'> {
  if (!preset.ready) return preset.patch;
  const scale = Math.min(photo.width, photo.height) / WRITTEN_FOR_PX;
  return {
    ...preset.patch,
    caps: preset.ready.caps ?? 'none',
    fontSize: Math.max(MIN_STYLED_TEXT_SIZE, Math.min(MAX_STYLED_TEXT_SIZE, Math.round(preset.patch.fontSize * scale))),
    fontWeight: preset.patch.fontWeight ?? (preset.patch.bold ? 700 : 400),
    letterSpacing: Math.round(preset.patch.letterSpacing * scale * 10) / 10,
  };
}

/** Lines after the first in the quieter lettering that goes with a headline. */
export function withQuietLines(text: TextContent, preset: TextStylePreset): TextContent {
  const quiet = preset.ready?.quietLines;
  const start = text.content.indexOf('\n') + 1;
  if (!quiet || start === 0 || start >= text.content.length) return text;
  const styled = formatTextRuns(text, { start, end: text.content.length }, { kind: 'patch', style: {
    bold: quiet.weight >= 600, fontSize: Math.max(MIN_STYLED_TEXT_SIZE, Math.round(text.fontSize * quiet.size)), fontWeight: quiet.weight, letterSpacing: 0,
  } });
  return styled.ok ? styled.text : text;
}

function scaledLettering(text: TextContent, scale: number): TextContent {
  const size = (value: number) => Math.max(MIN_STYLED_TEXT_SIZE, Math.floor(value * scale));
  return { ...text, fontSize: size(text.fontSize), letterSpacing: Math.round(text.letterSpacing * scale * 10) / 10,
    ...(text.runs ? { runs: text.runs.map((run) => ({ ...run, style: { ...run.style, ...(run.style.fontSize === undefined ? {} : { fontSize: size(run.style.fontSize) }) } })) } : {}) };
}

/** Words too wide for the photo get smaller, and words that would hang over its edge move in. */
function textOnPhoto(text: TextContent, photo: PhotoForTextStyle, origin: Point): TextContent {
  if (text.boxWidth !== undefined || text.bend?.style === 'path') return text;
  const edge = Math.round(Math.min(photo.width, photo.height) * TEXT_EDGE_SHARE);
  let placed = text;
  let frame = frameOf(placed);
  const room = photo.width - edge * 2;
  if (frame && frame.w > room && room > 0) {
    const left = placed.x + frame.x + frame.w * anchorShare(placed.align);
    placed = scaledLettering(placed, room / frame.w);
    frame = frameOf(placed);
    if (frame) placed = { ...placed, x: Math.round(left - frame.x - frame.w * anchorShare(placed.align)) };
  }
  if (!frame) return placed;
  const within = (at: number, size: number, whole: number) => Math.max(edge, Math.min(Math.max(edge, whole - edge - size), at));
  const left = origin.x + placed.x + frame.x;
  const top = origin.y + placed.y + frame.y;
  return { ...placed, x: Math.round(placed.x + within(left, frame.w, photo.width) - left), y: Math.round(placed.y + within(top, frame.h, photo.height) - top) };
}

/** Letters this large, as a share of the photo's short side, read with less between them and the photo. */
const LARGE_LETTERS = 0.03;
/** What an ink may miss on a word and still do without a shadow. */
const NEARLY_READS = 5;

interface JudgedWord extends TextInkVerdict { readonly start: number; readonly end: number; readonly line: number; /** What the word covers: a headline counts for more than the small line under it. */ readonly area: number }

/** Each word on the ground under its own letters: the room above and below a line is not what they are read on. */
function judgeWords(text: TextContent, photo: PhotoForTextStyle, place: (rect: TextInkRect) => TextInkRect, light: string, dark: string): JudgedWord[] {
  if (!photo.judge) return [];
  const large = Math.min(photo.width, photo.height) * LARGE_LETTERS;
  const words: JudgedWord[] = [];
  try {
    const layout = measureTextEditingLayout(text);
    layout.editingLines.slice(0, layout.maxLines).forEach((line, index) => {
      const letters = line.ascent + line.descent;
      const gap = Math.max(...line.fragments.map(({ style }) => style.fontSize)) >= large ? LARGE_LETTERS_GAP : SMALL_LETTERS_GAP;
      for (const match of line.text.matchAll(/\S+/gu)) {
        const start = line.start + match.index;
        const end = start + match[0].length;
        const stops = line.caretStops.filter(({ offset }) => offset >= start && offset <= end).map(({ x }) => x);
        if (stops.length < 2) continue;
        const left = Math.min(...stops);
        const w = Math.max(1, Math.max(...stops) - left);
        const verdict = photo.judge!(place({ x: line.left + left, y: text.y + line.baseline - letters * 0.6, w, h: Math.max(1, letters * 0.62) }), light, dark, gap);
        if (verdict) words.push({ ...verdict, area: w * letters, end, line: index, start });
      }
    });
  } catch { return []; }
  return words;
}

/** The words together: what each ink misses over all of them, and the veil the hardest word needs. */
function allWords(words: readonly JudgedWord[]): Omit<TextInkVerdict, 'dark'> {
  const whole = words.reduce((sum, { area }) => sum + area, 0);
  const missing = (ink: 'dark' | 'light') => words.reduce((sum, word) => sum + word.missing[ink] * word.area, 0) / whole;
  const veil = (ink: 'dark' | 'light') => Math.max(...words.map((word) => word.veil[ink]));
  const largest = words.reduce((best, word) => (word.area > best.area ? word : best), words[0]!);
  return { missing: { dark: missing('dark'), light: missing('light') }, veil: { dark: veil('dark'), light: veil('light') }, ...(largest.shade ? { shade: largest.shade } : {}) };
}

/** Black, white and the greys: nobody's brand color, so another of them may take its place. */
function isNeutral(color: string): boolean {
  const value = Number.parseInt(color.slice(1), 16);
  const channels = [value >> 16 & 255, value >> 8 & 255, value & 255];
  return Math.max(...channels) - Math.min(...channels) <= 24;
}

/** Each word in the ink its own ground asks for; null where that does not make all of them read, or would turn a line into a patchwork. */
function wordsInOwnInk(text: TextContent, words: readonly JudgedWord[], inks: { readonly dark: string; readonly light: string }, isDark: boolean): TextContent | null {
  const own = words.map((word) => isDarkInkBetter(word.missing, isDark));
  if (words.some((word, at) => word.missing[own[at] ? 'dark' : 'light'] > NEARLY_READS)) return null;
  const turns = new Map<number, number>();
  words.forEach(({ line }, at) => { if (at > 0 && words[at - 1]!.line === line && own[at] !== own[at - 1]) turns.set(line, (turns.get(line) ?? 0) + 1); });
  if (own.every((dark) => dark === isDark) || [...turns.values()].some((count) => count > 1)) return null;
  let inked: TextContent = { ...text, ...wholeTextStyle(text, { color: inks[isDark ? 'dark' : 'light'] }) };
  for (const [at, { end, start }] of words.entries()) {
    if (own[at] === isDark) continue;
    const next = formatTextRuns(inked, { start, end }, { kind: 'patch', style: { color: inks[isDark ? 'light' : 'dark'] } });
    if (!next.ok) return null;
    inked = next.text;
  }
  return keepTextLinesInPlace(text, inked);
}

/**
 * These words made to stand out where they are: in the ink that reads there, a word at a time where the ground changes
 * under them, and with the weakest shadow that is still needed. A color, and letters inked one by one, stay as chosen.
 */
export function readableAsNeeded(text: TextContent, photo: PhotoForTextStyle, place: (rect: TextInkRect) => TextInkRect): TextInStyle & { readonly readable: ReadableText } {
  const wasDark = colorContrast(text.color, '#ffffff') > colorContrast(text.color, '#000000');
  const inks = wasDark ? { dark: text.color, light: '#ffffff' } : { dark: '#000000', light: text.color };
  const words = judgeWords(text, photo, place, inks.light, inks.dark);
  if (words.length === 0) return { readable: { strength: UNJUDGED_STRENGTH }, text };
  const { missing, shade, veil } = allWords(words);
  const mayChange = isNeutral(text.color) && !text.runs?.some(({ style }) => style.color !== undefined && style.color !== text.color);
  const isDark = mayChange ? isDarkInkBetter(missing, wasDark) : wasDark;
  const ink = isDark ? 'dark' : 'light';
  const split = mayChange && missing[ink] > NEARLY_READS ? wordsInOwnInk(text, words, inks, isDark) : null;
  if (split) return { readable: { strength: 0 }, text: split };
  const strength = readableStrengthFor(veil[ink]);
  const shadeColor = strength > 0 ? shade?.[isDark ? 'light' : 'dark'] : undefined;
  return { readable: shadeColor ? { strength, color: shadeColor } : { strength }, text: isDark === wasDark ? text : { ...text, ...wholeTextStyle(text, { color: inks[ink] }) } };
}

/**
 * Text wearing a style on this photo: sized for it, kept on it, in the ink that reads there, and with a shadow where the
 * photo is too lively for ink alone. `origin` is where the layer's own pixels start on the photo; null for a turned or
 * scaled layer, whose words are then only kept where they stand. `inOneInk` is for words that are still to be typed.
 */
export function textInStyle(before: TextContent, preset: TextStylePreset, photo: PhotoForTextStyle, origin: Point | null, worn: ReadableText | null, inOneInk = false): TextInStyle {
  const { ready } = preset;
  const patch = textStylePatchForPhoto(preset, photo);
  if (photo.seat) {
    // The shape is the words' ground already, and their ink and size were chosen for it: only the lettering changes.
    const { align, color, fontSize } = before;
    return { readable: worn, text: photo.seat(before, { ...before, ...wholeTextStyle(before, { ...patch, align, color, fontSize, letterSpacing: patch.letterSpacing * fontSize / patch.fontSize }) }) };
  }
  let text = textKeptInPlace(before, keepTextLinesInPlace(before, withQuietLines({ ...before, ...wholeTextStyle(before, patch) }, preset)));
  if (!ready) return { readable: worn, text };
  if (origin) text = textOnPhoto(text, photo, origin);
  const words = origin ? judgeWords(text, photo, (rect) => ({ ...rect, x: rect.x + origin.x, y: rect.y + origin.y }), patch.color, ready.darkColor) : [];
  const verdict = words.length > 0 ? allWords(words) : null;
  const isDark = verdict !== null && isDarkInkBetter(verdict.missing, words.filter(({ dark }) => dark).length * 2 > words.length);
  const split = verdict && !inOneInk && verdict.missing[isDark ? 'dark' : 'light'] > NEARLY_READS
    ? wordsInOwnInk(text, words, { dark: ready.darkColor, light: patch.color }, isDark) : null;
  if (split) return { readable: null, text: split };
  if (isDark) text = { ...text, color: ready.darkColor };
  const strength = verdict ? readableStrengthFor(isDark ? verdict.veil.dark : verdict.veil.light) : 0;
  const shadeColor = strength > 0 ? verdict?.shade?.[isDark ? 'light' : 'dark'] : undefined;
  return { readable: strength > 0 ? (shadeColor ? { strength, color: shadeColor } : { strength }) : null, text };
}
