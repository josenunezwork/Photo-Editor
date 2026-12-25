import type { Point } from '@/model/types';
import type { TextAlign, TextContent } from '@/model/Layer';

import { READABLE_TEXT_STRENGTH, type ReadableText } from './readableText';
import { measureTextEditingLayout, textFrameBox } from './textFrame';
import { keepTextLinesInPlace } from './textLinePlace';
import { formatTextRuns, wholeTextStyle } from './textRunFormatting';
import { MAX_STYLED_TEXT_SIZE, MIN_STYLED_TEXT_SIZE, type TextStylePatch, type TextStylePreset } from './textStylePresets';

export interface TextInkVerdict {
  /** The photo under the words is light, so dark letters read better. */
  readonly dark: boolean;
  /** Share of the photo there, 0 to 1, on which that ink is the better one. */
  readonly agree: number;
  /** Share of the photo there, 0 to 1, that the letters hardly stand out from. */
  readonly clash: number;
}

/** What a style needs to know of the photo it lands on. Without `judge` the photo is taken for a dark, calm one. */
export interface PhotoForTextStyle {
  readonly width: number;
  readonly height: number;
  /** For words in the middle of a shape, a badge say: puts changed words back in the room it leaves them. */
  readonly seat?: (before: TextContent, after: TextContent) => TextContent;
  readonly judge?: (rect: { readonly x: number; readonly y: number; readonly w: number; readonly h: number }, light: string, dark: string) => TextInkVerdict | null;
}

export interface TextInStyle {
  readonly text: TextContent;
  readonly readable: ReadableText | null;
}

/** A photo with this short side takes a ready-made style at the sizes it is written in. */
const WRITTEN_FOR_PX = 1000;
/** Room left between the words and the edge of the photo, as a share of its short side. */
const EDGE_SHARE = 0.04;
/** More of the photo than this too close to the letters' own color, and they get a shadow. */
const CLASH_LIMIT = 0.12;
/** Where a photo is too lively for dark letters alone, light ones in a dark shadow read better, unless this much of it is light. */
const LIGHT_PHOTO = 0.7;

function frameOf(text: TextContent) {
  try { return textFrameBox(text, measureTextEditingLayout(text)); } catch { return null; }
}

const anchorShare = (align: TextAlign) => (align === 'center' ? 0.5 : align === 'right' ? 1 : 0);

/**
 * Text without a box hangs from a point: left-aligned text to its right, centred text to both sides. Another alignment
 * alone would therefore throw the words sideways, off the photo. This moves the point instead, and the words stay.
 */
export function textKeptInPlace(before: TextContent, after: TextContent): TextContent {
  if (after.boxWidth !== undefined || before.align === after.align) return after;
  const from = frameOf(before);
  const to = frameOf(after);
  if (!from || !to) return after;
  const share = anchorShare(after.align);
  return { ...after, x: Math.round(before.x + from.x + from.w * share - (to.x + to.w * share)) };
}

/** The point for `align`, as a change to a text layer. */
export function alignmentInPlace(text: TextContent, align: TextAlign): Partial<Pick<TextContent, 'align' | 'x'>> {
  const { x } = textKeptInPlace(text, { ...text, align });
  return x === text.x ? { align } : { align, x };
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
  if (text.boxWidth !== undefined) return text;
  const edge = Math.round(Math.min(photo.width, photo.height) * EDGE_SHARE);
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

/**
 * Text wearing a style on this photo: sized for it, kept on it, in the ink that reads there, and with a shadow where the
 * photo is too lively for ink alone. `origin` is where the layer's own pixels start on the photo; null for a turned or
 * scaled layer, whose words are then only kept where they stand.
 */
export function textInStyle(before: TextContent, preset: TextStylePreset, photo: PhotoForTextStyle, origin: Point | null, worn: ReadableText | null): TextInStyle {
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
  const frame = origin && photo.judge ? frameOf(text) : null;
  const verdict = frame && origin ? photo.judge!({ x: origin.x + text.x + frame.x, y: origin.y + text.y, w: frame.w, h: frame.h }, patch.color, ready.darkColor) : null;
  const isDark = verdict !== null && verdict.dark && (verdict.clash <= CLASH_LIMIT || verdict.agree >= LIGHT_PHOTO);
  if (isDark) text = { ...text, color: ready.darkColor };
  if (ready.ground) return { readable: { color: isDark ? ready.ground.dark : ready.ground.light, kind: 'ground', strength: 100 }, text };
  const kept = worn?.kind === 'shadow' ? worn : null;
  return { readable: kept ?? (verdict && verdict.clash > CLASH_LIMIT ? { kind: 'shadow', strength: READABLE_TEXT_STRENGTH } : null), text };
}
