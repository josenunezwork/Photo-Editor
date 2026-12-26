import { type ReadableText } from '@/lib/text/readableText';
import { applyTextCanvasFont, measureTextLine, resolveTextEditingLayout } from '@/lib/text/text';
import { createTextContent, resolveRunStyle, type TextAlign, type TextCaps, type TextContent } from '@/model/Layer';

import { resolveFontPalette, type FontRole, type ResolvedFontPalette } from './availableFonts';
import { balanceWordsLines, countWords } from './balanceLines';
import {
  chooseCalmPlacement,
  PHOTO_PLACEMENT_SLOTS,
  resolveReadableInkForBoxes,
  type PhotoCalmMap,
  type PlacementItemBand,
  type RectBox,
} from './photoCalmMap';

export type WordsTone = 'light' | 'strong';

export type WordsArrangementId =
  | 'editorial'
  | 'modern'
  | 'centered'
  | 'poster'
  | 'quiet'
  | 'italic'
  | 'catalog'
  | 'gallery';

export interface WordsCopyInput {
  readonly title: string;
  readonly secondLine: string;
  readonly smallLine: string;
}

export interface WordsArrangementSpec {
  readonly id: WordsArrangementId;
  readonly name: string;
  readonly titleFont: FontRole;
  readonly secondFont: FontRole;
  readonly smallFont: FontRole;
  readonly titleWeightLight: number;
  readonly titleWeightStrong: number;
  readonly titleItalic: boolean;
  readonly titleCaps: TextCaps;
  readonly secondItalic: boolean;
  /** Title base size as a fraction of the photo's short side (before word-length adaptation). */
  readonly titleScale: number;
  /** Title letter spacing in ems (for display sizes). */
  readonly titleTrackingEm: number;
  /** Title line-height multiplier. */
  readonly titleLineHeight: number;
  /** Maximum block width as a share of photo width. */
  readonly maxWidthShare: number;
  /** Margin from photo edge as a share of short side. */
  readonly marginShare: number;
  /** Whether to prefer a readable color extracted from the photo before pure white/black. */
  readonly preferPhotoColor: boolean;
  /** Placement slots this arrangement favors when calm regions tie. */
  readonly preferredSlots: readonly string[];
  /** Whether the arrangement keeps centered alignment even when pushed to a side slot. */
  readonly alwaysCenter?: boolean;
  /** Whether the small line sits below the second line instead of above the title. */
  readonly smallBelow?: boolean;
}

/**
 * Eight quiet, modern magazine and shop arrangements.
 * No ribbons, frames, stickers, outlines, glows or hard shadows — pure typography and proportion.
 */
export const WORDS_ARRANGEMENTS: readonly WordsArrangementSpec[] = [
  {
    id: 'editorial',
    name: 'Editorial',
    titleFont: 'editorialSerif',
    secondFont: 'cleanSans',
    smallFont: 'cleanSans',
    titleWeightLight: 400,
    titleWeightStrong: 600,
    titleItalic: false,
    titleCaps: 'none',
    secondItalic: false,
    titleScale: 0.082,
    titleTrackingEm: -0.015,
    titleLineHeight: 1.08,
    maxWidthShare: 0.48,
    marginShare: 0.068,
    preferPhotoColor: true,
    preferredSlots: ['upper-left', 'middle-left', 'top-left', 'lower-left', 'bottom-left', 'upper-right', 'middle-right', 'top-right', 'top-center', 'bottom-center'],
  },
  {
    id: 'modern',
    name: 'Modern',
    titleFont: 'cleanSans',
    secondFont: 'cleanSans',
    smallFont: 'cleanSans',
    titleWeightLight: 500,
    titleWeightStrong: 700,
    titleItalic: false,
    titleCaps: 'none',
    secondItalic: false,
    titleScale: 0.080,
    titleTrackingEm: -0.028,
    titleLineHeight: 1.04,
    maxWidthShare: 0.48,
    marginShare: 0.068,
    preferPhotoColor: false,
    preferredSlots: ['bottom-left', 'lower-left', 'top-left', 'upper-left', 'bottom-right', 'top-right', 'middle-left', 'middle-right', 'top-center', 'bottom-center'],
  },
  {
    id: 'centered',
    name: 'Centered',
    titleFont: 'displaySerif',
    secondFont: 'cleanSans',
    smallFont: 'cleanSans',
    titleWeightLight: 400,
    titleWeightStrong: 700,
    titleItalic: false,
    titleCaps: 'none',
    secondItalic: false,
    titleScale: 0.084,
    titleTrackingEm: -0.01,
    titleLineHeight: 1.08,
    maxWidthShare: 0.68,
    marginShare: 0.068,
    preferPhotoColor: true,
    preferredSlots: ['top-center', 'bottom-center', 'top-left', 'top-right', 'bottom-left', 'bottom-right', 'middle-left', 'middle-right'],
    alwaysCenter: true,
  },
  {
    id: 'poster',
    name: 'Poster',
    titleFont: 'condensed',
    secondFont: 'cleanSans',
    smallFont: 'cleanSans',
    titleWeightLight: 600,
    titleWeightStrong: 800,
    titleItalic: false,
    titleCaps: 'all',
    secondItalic: false,
    titleScale: 0.104,
    titleTrackingEm: 0.02,
    titleLineHeight: 0.96,
    maxWidthShare: 0.66,
    marginShare: 0.062,
    preferPhotoColor: false,
    preferredSlots: ['top-center', 'bottom-center', 'bottom-left', 'top-left', 'upper-left', 'lower-left', 'top-right', 'bottom-right', 'middle-left', 'middle-right'],
  },
  {
    id: 'quiet',
    name: 'Quiet',
    titleFont: 'cleanSans',
    secondFont: 'cleanSans',
    smallFont: 'cleanSans',
    titleWeightLight: 400,
    titleWeightStrong: 600,
    titleItalic: false,
    titleCaps: 'none',
    secondItalic: false,
    titleScale: 0.062,
    titleTrackingEm: 0.01,
    titleLineHeight: 1.16,
    maxWidthShare: 0.42,
    marginShare: 0.076,
    preferPhotoColor: true,
    preferredSlots: ['bottom-right', 'bottom-left', 'top-right', 'top-left', 'lower-right', 'lower-left', 'upper-right', 'upper-left'],
  },
  {
    id: 'italic',
    name: 'Italic',
    titleFont: 'displaySerif',
    secondFont: 'cleanSans',
    smallFont: 'cleanSans',
    titleWeightLight: 400,
    titleWeightStrong: 700,
    titleItalic: true,
    titleCaps: 'none',
    secondItalic: false,
    titleScale: 0.084,
    titleTrackingEm: 0,
    titleLineHeight: 1.10,
    maxWidthShare: 0.48,
    marginShare: 0.068,
    preferPhotoColor: true,
    preferredSlots: ['middle-left', 'upper-left', 'top-right', 'middle-right', 'top-left', 'bottom-left', 'top-center', 'bottom-center'],
  },
  {
    id: 'catalog',
    name: 'Catalog',
    titleFont: 'cleanSans',
    secondFont: 'cleanSans',
    smallFont: 'mono',
    titleWeightLight: 500,
    titleWeightStrong: 700,
    titleItalic: false,
    titleCaps: 'none',
    secondItalic: false,
    titleScale: 0.072,
    titleTrackingEm: -0.02,
    titleLineHeight: 1.08,
    maxWidthShare: 0.46,
    marginShare: 0.068,
    preferPhotoColor: false,
    preferredSlots: ['top-left', 'bottom-left', 'top-right', 'bottom-right', 'upper-left', 'lower-left', 'upper-right', 'lower-right', 'top-center', 'bottom-center'],
  },
  {
    id: 'gallery',
    name: 'Gallery',
    titleFont: 'cleanSans',
    secondFont: 'displaySerif',
    smallFont: 'cleanSans',
    titleWeightLight: 400,
    titleWeightStrong: 600,
    titleItalic: false,
    titleCaps: 'all',
    secondItalic: true,
    titleScale: 0.056,
    titleTrackingEm: 0.16,
    titleLineHeight: 1.24,
    maxWidthShare: 0.66,
    marginShare: 0.072,
    preferPhotoColor: true,
    preferredSlots: ['bottom-center', 'top-center', 'bottom-left', 'top-left', 'bottom-right', 'top-right', 'middle-left', 'middle-right'],
    smallBelow: true,
  },
];

export type WordsLayerRole = 'small' | 'title' | 'second';

export interface WordsLayoutItem {
  readonly role: WordsLayerRole;
  readonly text: TextContent;
  /** Bounding box of this layer in document coordinates. */
  readonly box: RectBox;
  /** Soft shade applied only when direct contrast against the photo is below 4.5:1. */
  readonly readable: ReadableText | null;
}

export interface WordsOnPhotoLayout {
  readonly spec: WordsArrangementSpec;
  /** Ordered visually top-to-bottom (small, title, second — or title, second, small). */
  readonly items: readonly WordsLayoutItem[];
  /** Unified bounding box of the whole block in document pixels. */
  readonly blockBox: RectBox;
  readonly align: TextAlign;
  /** Resolved font family names actually installed on this device, deduplicated. */
  readonly fontLabels: readonly string[];
  /** Primary chosen ink hex color. */
  readonly color: string;
  /** Worst-case contrast against pixels behind the block, before any soft shade. */
  readonly worstContrast: number;
  /** Whether any layer needed the soft shade to reach 4.5:1 readability. */
  readonly usesShade: boolean;
  /** Auto-chosen calm slot id, or 'custom' when the user dragged the block. */
  readonly slotId: string;
}

export interface WordsLayoutOptions {
  readonly photoWidth: number;
  readonly photoHeight: number;
  readonly copy: WordsCopyInput;
  readonly tone: WordsTone;
  /** User size multiplier, 0.5..1.8 (default 1). */
  readonly sizeScale: number;
  /** Optional photo calmness & contrast map; null uses safe defaults. */
  readonly calmMap: PhotoCalmMap | null;
  /** Optional custom top-left block position in document pixels (from dragging). */
  readonly customOrigin?: { readonly x: number; readonly y: number } | null;
  /** Optional alignment override locked during dragging so text does not jump mid-drag. */
  readonly lockedAlign?: TextAlign | null;
  /** Optional user-picked ink hex color (null = automatic black, white, or photo ink). */
  readonly forcedColor?: string | null;
  /** Optional pre-resolved font palette (cached across tiles & tests). */
  readonly fonts?: ResolvedFontPalette;
}

let measureCanvas: HTMLCanvasElement | null = null;

function createLineMeasurer(text: TextContent): (line: string) => number {
  const style = resolveRunStyle(text, undefined);
  const display = (value: string) => (style.caps === 'all' ? value.toUpperCase() : value);
  if (typeof document === 'undefined') {
    const narrowFactor = style.fontFamily.toLowerCase().includes('narrow') || style.fontFamily.toLowerCase().includes('condensed') ? 0.46 : 0.56;
    const weightFactor = style.fontWeight >= 600 ? 1.05 : 1.0;
    return (line: string) => {
      const value = display(line);
      return Array.from(value).length * (style.fontSize * narrowFactor * weightFactor + style.letterSpacing);
    };
  }
  measureCanvas ??= document.createElement('canvas');
  const ctx = measureCanvas.getContext('2d');
  if (!ctx) {
    return (line: string) => Array.from(display(line)).length * (style.fontSize * 0.56 + style.letterSpacing);
  }
  applyTextCanvasFont(ctx, style);
  return (line: string) => measureTextLine(ctx, display(line), style.letterSpacing);
}

function measureTextBlockSize(text: TextContent): { readonly width: number; readonly height: number } {
  const style = resolveRunStyle(text, undefined);
  if (typeof document === 'undefined') {
    const measurer = createLineMeasurer(text);
    const lines = text.content.split('\n');
    const width = Math.max(1, ...lines.map(measurer));
    return { width, height: Math.max(1, lines.length * text.fontSize * text.lineHeight) };
  }
  measureCanvas ??= document.createElement('canvas');
  const ctx = measureCanvas.getContext('2d');
  if (!ctx) {
    const measurer = createLineMeasurer(text);
    const lines = text.content.split('\n');
    return { width: Math.max(1, ...lines.map(measurer)), height: Math.max(1, lines.length * text.fontSize * text.lineHeight) };
  }
  const layout = resolveTextEditingLayout(text, ctx, (runStyle) => applyTextCanvasFont(ctx, runStyle));
  const lines = layout.editingLines.slice(0, layout.maxLines);
  const width = Math.max(1, ...lines.map((line) => line.width));
  const last = lines[lines.length - 1];
  const height = last ? Math.max(1, last.top + last.height) : Math.max(1, style.fontSize * text.lineHeight);
  return { width, height };
}

/**
 * Smoothly adapts headline scale to copy length:
 * one short word becomes monumental, a two-to-three-word headline stays editorial,
 * and a long sentence scales calmly down so it stays airy and readable.
 */
export function titleLengthFactor(title: string): number {
  const clean = title.trim();
  const chars = Array.from(clean).length;
  const words = countWords(clean);
  if (chars === 0) return 1;
  if (words === 1) {
    if (chars <= 6) return 1.44;
    if (chars <= 10) return 1.24;
    if (chars <= 14) return 1.06;
    return 0.9;
  }
  // Smooth continuous curve from 8 chars (~1.12) down to 90 chars (~0.45).
  const t = Math.max(0, Math.min(1, (chars - 8) / 76));
  const eased = 1 - Math.pow(1 - t, 1.35);
  return 1.12 - eased * 0.67;
}

/** Adapts second-line scale slightly when the user types a longer descriptive sentence. */
function secondLengthFactor(secondLine: string): number {
  const chars = Array.from(secondLine.trim()).length;
  if (chars <= 26) return 1.0;
  const t = Math.max(0, Math.min(1, (chars - 26) / 74));
  return 1.0 - t * 0.22;
}

function clampFontSize(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(value)));
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

interface UnplacedItem {
  readonly role: WordsLayerRole;
  readonly text: TextContent;
  readonly width: number;
  readonly height: number;
}

function hasSingleWordOrphan(rawContent: string, lines: readonly string[]): boolean {
  if (lines.length < 2) return false;
  const paragraphs = rawContent.replace(/\r\n?/gu, '\n').trim().split('\n').map((p) => p.trim()).filter(Boolean);
  const lastParagraph = paragraphs[paragraphs.length - 1] ?? '';
  if (countWords(lastParagraph) < 3) return false;
  return countWords(lines[lines.length - 1] ?? '') === 1;
}

function buildTextItem(
  role: WordsLayerRole,
  rawContent: string,
  maxWidth: number,
  photoWidth: number,
  photoHeight: number,
  style: {
    readonly fontFamily: string;
    readonly fontSize: number;
    readonly fontWeight: number;
    readonly italic: boolean;
    readonly caps: TextCaps;
    readonly letterSpacing: number;
    readonly lineHeight: number;
    readonly maxLines?: number;
  },
): UnplacedItem {
  let fontSize = style.fontSize;
  const minSize = Math.max(10, Math.round(Math.min(photoWidth, photoHeight) * 0.012));

  const makeDraft = (size: number, content: string): TextContent => ({
    ...createTextContent(photoWidth, photoHeight),
    align: 'left',
    bold: style.fontWeight >= 600,
    caps: style.caps,
    color: '#ffffff',
    content,
    fontFamily: style.fontFamily,
    fontSize: size,
    fontWeight: style.fontWeight,
    italic: style.italic,
    letterSpacing: round1((style.letterSpacing / Math.max(1, style.fontSize)) * size),
    lineHeight: style.lineHeight,
    overflow: 'visible',
    x: 0,
    y: 0,
  });

  // Balance lines, shrinking slightly if a single unbreakable word or tight 2-word title overflows maxWidth.
  let wrapped = balanceWordsLines(rawContent, maxWidth, createLineMeasurer(makeDraft(fontSize, rawContent)), style.maxLines);
  let draft = makeDraft(fontSize, wrapped.join('\n'));
  let measured = measureTextBlockSize(draft);

  // If a 2-word title got split onto 2 lines only because it was marginally wider than maxWidth,
  // check if a subtle shrink keeps both words together cleanly.
  if (role === 'title' && countWords(rawContent) === 2 && wrapped.length === 2 && !rawContent.includes('\n')) {
    const singleWidth = createLineMeasurer(draft)(rawContent.trim());
    if (singleWidth <= maxWidth * 1.16) {
      const fittedSize = clampFontSize(Math.floor(fontSize * (maxWidth / singleWidth)), minSize, fontSize);
      const singleDraft = makeDraft(fittedSize, rawContent.trim());
      const singleMeasured = measureTextBlockSize(singleDraft);
      if (singleMeasured.width <= maxWidth * 1.02) {
        fontSize = fittedSize;
        wrapped = [rawContent.trim()];
        draft = singleDraft;
        measured = singleMeasured;
      }
    }
  }

  let guard = 0;
  const maxLinesTarget = role === 'title' ? 3 : style.maxLines;
  while (
    (measured.width > maxWidth * 1.01
      || (maxLinesTarget !== undefined && wrapped.length > maxLinesTarget)
      || hasSingleWordOrphan(rawContent, wrapped))
    && fontSize > minSize
    && guard < 24
  ) {
    guard += 1;
    const widthRatio = measured.width > maxWidth * 1.01 ? maxWidth / Math.max(1, measured.width) : 0.88;
    const ratio = Math.min(0.92, widthRatio);
    const nextSize = Math.max(minSize, Math.floor(fontSize * ratio));
    if (nextSize === fontSize) break;
    fontSize = nextSize;
    wrapped = balanceWordsLines(rawContent, maxWidth, createLineMeasurer(makeDraft(fontSize, rawContent)), style.maxLines);
    draft = makeDraft(fontSize, wrapped.join('\n'));
    measured = measureTextBlockSize(draft);
  }

  return { role, text: draft, width: measured.width, height: measured.height };
}

/**
 * Computes one complete typographic arrangement on the person's photo:
 * resolved local fonts, length-adapted sizes and spacing, orphan-free balanced wrapping,
 * calm placement avoiding faces and focal subjects, and 4.5:1 readable ink (plus soft shade only when needed).
 */
export function buildWordsArrangement(
  spec: WordsArrangementSpec,
  options: WordsLayoutOptions,
): WordsOnPhotoLayout {
  const {
    calmMap,
    copy,
    customOrigin = null,
    fonts = resolveFontPalette(),
    forcedColor = null,
    lockedAlign = null,
    photoHeight,
    photoWidth,
    sizeScale,
    tone,
  } = options;

  const shortSide = Math.min(photoWidth, photoHeight);
  const clampedScale = Math.max(0.5, Math.min(1.8, sizeScale));
  const isStrong = tone === 'strong';
  const marginX = Math.round(shortSide * spec.marginShare);
  const marginY = Math.round(shortSide * spec.marginShare);

  // Portrait photos leave slightly wider relative text measure so words don't wrap into tall skinny columns.
  const aspectBoost = photoHeight > photoWidth ? 1.18 : 1.0;
  const fullMaxWidth = Math.min(
    photoWidth - marginX * 2,
    Math.round(photoWidth * Math.min(0.84, spec.maxWidthShare * aspectBoost * (0.94 + clampedScale * 0.08))),
  );
  const compactMaxWidth = Math.min(fullMaxWidth, Math.round(photoWidth * (photoHeight > photoWidth ? 0.54 : 0.34)));

  const titleText = copy.title.trim();
  const secondText = copy.secondLine.trim();
  const smallText = copy.smallLine.trim();

  const titleLength = titleLengthFactor(titleText || secondText || smallText);
  const toneScaleBoost = isStrong ? 1.08 : 0.96;
  const rawTitleSize = shortSide * spec.titleScale * titleLength * toneScaleBoost * clampedScale;
  const minTitleSize = Math.max(14, Math.round(shortSide * 0.022));
  const maxTitleSize = Math.round(shortSide * 0.24);
  const titleSize = clampFontSize(rawTitleSize, minTitleSize, maxTitleSize);

  const titleCharCount = Array.from(titleText).length;
  // Long sentences relax tight display tracking and gain a touch more line height for effortless reading.
  const sentenceRelax = Math.max(0, Math.min(1, (titleCharCount - 26) / 48));
  const titleTrackingPx = titleSize * (spec.titleTrackingEm * (1 - sentenceRelax * 0.65));
  const titleLineHeight = spec.titleLineHeight + sentenceRelax * 0.1;

  // Second line stays proportionally subordinate to the title and legible at every photo size.
  const baseSecondSize = Math.max(
    shortSide * 0.024 * clampedScale,
    Math.min(titleSize * 0.42, shortSide * 0.036 * clampedScale),
  ) * secondLengthFactor(secondText);
  const secondSize = clampFontSize(baseSecondSize, Math.max(12, Math.round(shortSide * 0.016)), Math.round(titleSize * 0.56));

  // Small line (kicker/eyebrow) stays compact, crisp and tracked.
  const baseSmallSize = Math.max(
    shortSide * 0.017 * clampedScale,
    Math.min(titleSize * 0.26, shortSide * 0.023 * clampedScale),
  );
  const smallSize = clampFontSize(baseSmallSize, Math.max(10, Math.round(shortSide * 0.013)), Math.round(shortSide * 0.032));

  const titleFont = fonts[spec.titleFont];
  const secondFont = fonts[spec.secondFont];
  const smallFont = fonts[spec.smallFont];

  const assembleBlock = (measureLimit: number) => {
    const list: UnplacedItem[] = [];
    const pushSmall = () => {
      if (!smallText) return;
      list.push(buildTextItem('small', smallText, measureLimit, photoWidth, photoHeight, {
        fontFamily: smallFont.fontFamily,
        fontSize: smallSize,
        fontWeight: isStrong ? 600 : 500,
        italic: false,
        caps: 'all',
        letterSpacing: round1(smallSize * (spec.smallFont === 'mono' ? 0.14 : 0.18)),
        lineHeight: 1.32,
        maxLines: 2,
      }));
    };
    const pushTitle = () => {
      if (!titleText) return;
      list.push(buildTextItem('title', titleText, measureLimit, photoWidth, photoHeight, {
        fontFamily: titleFont.fontFamily,
        fontSize: titleSize,
        fontWeight: isStrong ? spec.titleWeightStrong : spec.titleWeightLight,
        italic: spec.titleItalic,
        caps: spec.titleCaps,
        letterSpacing: round1(titleTrackingPx),
        lineHeight: round1(titleLineHeight * 100) / 100,
      }));
    };
    const pushSecond = () => {
      if (!secondText) return;
      list.push(buildTextItem('second', secondText, Math.min(measureLimit, Math.round(photoWidth * 0.54)), photoWidth, photoHeight, {
        fontFamily: secondFont.fontFamily,
        fontSize: secondSize,
        fontWeight: isStrong ? 500 : 400,
        italic: spec.secondItalic,
        caps: 'none',
        letterSpacing: round1(spec.secondItalic ? secondSize * 0.01 : 0),
        lineHeight: 1.34,
      }));
    };

    if (spec.smallBelow) { pushTitle(); pushSecond(); pushSmall(); }
    else { pushSmall(); pushTitle(); pushSecond(); }

    const effTitle = list.find((item) => item.role === 'title')?.text.fontSize ?? titleSize;
    const gapBetween = (upper: WordsLayerRole, lower: WordsLayerRole): number => {
      if (upper === 'small' && lower === 'title') {
        return Math.round(Math.max(shortSide * 0.012, Math.min(shortSide * 0.032, effTitle * 0.28)));
      }
      if (upper === 'title' && lower === 'second') {
        return Math.round(Math.max(shortSide * 0.014, Math.min(shortSide * 0.038, effTitle * 0.28)));
      }
      return Math.round(Math.max(shortSide * 0.014, Math.min(shortSide * 0.034, effTitle * 0.26)));
    };

    let width = Math.max(1, ...list.map((item) => item.width));
    let height = list.reduce((sum, item, idx) => (
      sum + item.height + (idx > 0 ? gapBetween(list[idx - 1]!.role, item.role) : 0)
    ), 0);

    const maxBlockHeight = Math.round((photoHeight - marginY * 2) * 0.56);
    let gapScale = 1;
    if (height > maxBlockHeight && height > 0 && list.length > 0) {
      gapScale = maxBlockHeight / height;
      for (let i = 0; i < list.length; i += 1) {
        const item = list[i]!;
        const nextSize = Math.max(10, Math.floor(item.text.fontSize * gapScale));
        const nextText: TextContent = {
          ...item.text,
          fontSize: nextSize,
          letterSpacing: round1(item.text.letterSpacing * gapScale),
        };
        const measured = measureTextBlockSize(nextText);
        list[i] = { ...item, text: nextText, width: measured.width, height: measured.height };
      }
      width = Math.max(1, ...list.map((item) => item.width));
      height = list.reduce((sum, item, idx) => (
        sum + item.height + (idx > 0 ? Math.round(gapBetween(list[idx - 1]!.role, item.role) * gapScale) : 0)
      ), 0);
    }

    const bands: PlacementItemBand[] = [];
    let bandY = 0;
    for (let i = 0; i < list.length; i += 1) {
      const item = list[i]!;
      bands.push({ yOffset: bandY, w: item.width, h: item.height });
      bandY += item.height;
      if (i + 1 < list.length) {
        bandY += Math.round(gapBetween(item.role, list[i + 1]!.role) * gapScale);
      }
    }

    return { list, bands, width, height, gapBetween, gapScale };
  };

  let assembled = assembleBlock(fullMaxWidth);
  let chosen = !customOrigin && calmMap
    ? chooseCalmPlacement(calmMap, assembled.width, assembled.height, marginX, marginY, spec.preferredSlots, PHOTO_PLACEMENT_SLOTS, assembled.bands, Boolean(spec.alwaysCenter))
    : null;

  // If the full-width block overlaps a face, focal subject, or busy/unrested center (for example a
  // wide Centered or Poster block spanning over a person from behind or street lights), try a
  // compact editorial measure that stays inside a calm side margin.
  if (
    chosen
    && calmMap
    && compactMaxWidth < fullMaxWidth * 0.92
    && (
      chosen.score.facePeak > 0.2
      || chosen.score.importancePeak > 0.62
      || chosen.score.importanceMean > 0.24
      || chosen.score.unrestMean > 0.20
      || (spec.maxWidthShare > 0.5 && (chosen.score.importanceMean > 0.14 || chosen.score.unrestMean > 0.15))
    )
  ) {
    const compact = assembleBlock(compactMaxWidth);
    const compactChosen = chooseCalmPlacement(calmMap, compact.width, compact.height, marginX, marginY, spec.preferredSlots, PHOTO_PLACEMENT_SLOTS, compact.bands, Boolean(spec.alwaysCenter));
    const busyChosen = chosen.score.importancePeak > 0.7 || chosen.score.unrestMean > 0.28;
    const improvement = busyChosen ? 0.02 : (spec.maxWidthShare > 0.5 ? 0.06 : 0.10);
    if (compactChosen.calmPlusContrast + improvement < chosen.calmPlusContrast) {
      assembled = compact;
      chosen = compactChosen;
    }
  }

  const { list: unplaced, width: blockWidth, height: blockHeight, gapBetween, gapScale } = assembled;

  // Choose calm placement on the photo, or honor the person's dragged origin.
  let originX = marginX;
  let originY = marginY;
  let align: TextAlign = spec.alwaysCenter ? 'center' : 'left';
  let slotId = 'top-left';

  if (customOrigin) {
    const safeEdge = Math.round(shortSide * 0.025);
    originX = Math.round(Math.max(safeEdge, Math.min(Math.max(safeEdge, photoWidth - safeEdge - blockWidth), customOrigin.x)));
    originY = Math.round(Math.max(safeEdge, Math.min(Math.max(safeEdge, photoHeight - safeEdge - blockHeight), customOrigin.y)));
    align = lockedAlign ?? (spec.alwaysCenter ? 'center' : 'left');
    slotId = 'custom';
  } else if (chosen) {
    originX = chosen.box.x;
    originY = chosen.box.y;
    align = spec.alwaysCenter ? 'center' : chosen.slot.align;
    slotId = chosen.slot.id;
  } else {
    const fallbackSlot = PHOTO_PLACEMENT_SLOTS.find((slot) => slot.id === spec.preferredSlots[0]) ?? PHOTO_PLACEMENT_SLOTS[0]!;
    const usableW = Math.max(0, photoWidth - marginX * 2 - blockWidth);
    const usableH = Math.max(0, photoHeight - marginY * 2 - blockHeight);
    originX = Math.round(marginX + usableW * fallbackSlot.nx);
    originY = Math.round(marginY + usableH * fallbackSlot.ny);
    align = spec.alwaysCenter ? 'center' : fallbackSlot.align;
    slotId = fallbackSlot.id;
  }

  // Lay out each layer's exact document-pixel coordinates inside the block.
  const anchorX = align === 'center'
    ? Math.round(originX + blockWidth / 2)
    : align === 'right'
      ? Math.round(originX + blockWidth)
      : Math.round(originX);

  const positioned: Array<{ readonly role: WordsLayerRole; readonly text: TextContent; readonly box: RectBox }> = [];
  let cursorY = originY;
  for (let i = 0; i < unplaced.length; i += 1) {
    const item = unplaced[i]!;
    const left = align === 'center'
      ? Math.round(anchorX - item.width / 2)
      : align === 'right'
        ? Math.round(anchorX - item.width)
        : anchorX;
    const box: RectBox = { x: left, y: Math.round(cursorY), w: Math.round(item.width), h: Math.round(item.height) };
    positioned.push({
      role: item.role,
      text: { ...item.text, align, x: anchorX, y: Math.round(cursorY) },
      box,
    });
    cursorY += item.height;
    if (i + 1 < unplaced.length) {
      cursorY += Math.round(gapBetween(item.role, unplaced[i + 1]!.role) * gapScale);
    }
  }

  const blockBox: RectBox = {
    x: Math.round(originX),
    y: Math.round(originY),
    w: Math.round(blockWidth),
    h: Math.round(Math.max(1, blockHeight)),
  };

  // Evaluate color & 4.5:1 readability over the exact areas where the letters sit.
  const inkBoxes = positioned.length > 0 ? positioned.map((entry) => entry.box) : [blockBox];
  const primaryInk = resolveReadableInkForBoxes(calmMap, inkBoxes, {
    preferPhotoColor: spec.preferPhotoColor,
    forcedColor,
    strongTone: isStrong,
  });

  // Check each individual layer against its own exact patch of the photo so a small line crossing
  // a bright highlight gets its own soft shade even if the title above sits on calm dark sky.
  const items: WordsLayoutItem[] = positioned.map((entry) => {
    const layerCheck = resolveReadableInkForBoxes(calmMap, [entry.box], {
      preferPhotoColor: false,
      forcedColor: primaryInk.color,
      strongTone: isStrong,
    });
    const readable = layerCheck.readable ?? primaryInk.readable;
    return {
      role: entry.role,
      text: { ...entry.text, color: primaryInk.color },
      box: entry.box,
      readable,
    };
  });

  // Collect the real names of fonts actually used by the non-empty lines, in order.
  const fontLabels: string[] = [];
  const usedRoles: readonly FontRole[] = [
    ...(titleText ? [spec.titleFont] : []),
    ...(secondText ? [spec.secondFont] : []),
    ...(smallText ? [spec.smallFont] : []),
  ];
  for (const role of usedRoles.length > 0 ? usedRoles : [spec.titleFont]) {
    const label = fonts[role].label;
    if (!fontLabels.includes(label)) fontLabels.push(label);
  }

  return {
    spec,
    items,
    blockBox,
    align,
    fontLabels,
    color: primaryInk.color,
    worstContrast: primaryInk.worstContrast,
    usesShade: items.some((item) => item.readable !== null),
    slotId,
  };
}

/** Sample words shown in the previews before the person types their own. */
export const SAMPLE_WORDS_COPY: WordsCopyInput = {
  title: 'Quiet Morning',
  secondLine: 'Hand-thrown stoneware in natural light',
  smallLine: 'Edition 04',
};
