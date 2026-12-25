import { listJsonKeepingUnreadable } from '@/lib/library/unreadableStoredRows';
import { parseTextAlign, type TextCaps, type TextContent } from '@/model/Layer';

import { DEFAULT_TEXT_FONT_FAMILY, TEXT_FONT_OPTIONS } from './textOptions';

export type TextStylePatch = Pick<TextContent, 'align' | 'bold' | 'color' | 'fontFamily' | 'fontSize' | 'fontStretch' | 'fontWeight' | 'italic' | 'letterSpacing' | 'lineHeight'>;

export interface TextToolStyleOptions {
  textAlign: TextContent['align'];
  textBold: boolean;
  textFontFamily: string;
  textFontSize: number;
  textItalic: boolean;
  textLetterSpacing: number;
  textLineHeight: number;
}

/** What a ready-made style knows that a saved one does not. Its sizes are for a photo with a short side of 1000 px. */
export interface ReadyTextStyle {
  /** `patch.color` is for a dark photo; this one is for a light photo. */
  readonly darkColor: string;
  readonly caps?: TextCaps;
  /** The words stand on a ground of their own, in these colors under `patch.color` and under `darkColor`. */
  readonly ground?: { readonly light: string; readonly dark: string };
  /** Every line after the first: smaller and thinner. `size` is a share of the first line's. */
  readonly quietLines?: { readonly size: number; readonly weight: number };
}

export interface TextStylePreset {
  id: string;
  label: string;
  patch: TextStylePatch;
  readonly ready?: ReadyTextStyle;
}

export interface TextStylePresetSearchEmptyState {
  actionLabel: string;
  body: string;
  title: string;
}

export interface TextStylePresetButtonMeta {
  ariaLabel: string;
  tooltip: string;
}

/** The sizes a text can have; the store holds typed ones to the same range. */
export const MIN_STYLED_TEXT_SIZE = 6;
export const MAX_STYLED_TEXT_SIZE = 400;

const fontNamed = (label: string) => TEXT_FONT_OPTIONS.find((option) => option.label === label)?.value ?? DEFAULT_TEXT_FONT_FAMILY;
const SERIF_FONT = fontNamed('Serif');
const MONO_FONT = fontNamed('Mono');
const DISPLAY_FONT = fontNamed('Display');
const CONDENSED_FONT = fontNamed('Condensed');
const HANDWRITTEN_FONT = fontNamed('Handwriting');

export const TEXT_STYLE_PRESETS: TextStylePreset[] = [
  {
    id: 'text-hero',
    label: 'Hero',
    patch: { align: 'left', bold: true, color: '#ffffff', fontFamily: DEFAULT_TEXT_FONT_FAMILY, fontSize: 92, italic: false, letterSpacing: -2.2, lineHeight: 1.06 },
    ready: { darkColor: '#101014' },
  },
  {
    id: 'text-headline',
    label: 'Headline and Line',
    patch: { align: 'left', bold: true, color: '#ffffff', fontFamily: DEFAULT_TEXT_FONT_FAMILY, fontSize: 76, italic: false, letterSpacing: -1.2, lineHeight: 1.16 },
    ready: { darkColor: '#101014', quietLines: { size: 0.46, weight: 400 } },
  },
  {
    id: 'text-poster',
    label: 'Poster',
    patch: { align: 'center', bold: false, color: '#ffffff', fontFamily: DISPLAY_FONT, fontSize: 128, italic: false, letterSpacing: 0.6, lineHeight: 1.02 },
    ready: { darkColor: '#101014', caps: 'all' },
  },
  {
    id: 'text-editorial',
    label: 'Editorial',
    patch: { align: 'left', bold: false, color: '#fbf6ec', fontFamily: SERIF_FONT, fontSize: 66, italic: true, letterSpacing: 0, lineHeight: 1.18 },
    ready: { darkColor: '#2a211b' },
  },
  {
    id: 'text-price',
    label: 'Price',
    patch: { align: 'center', bold: true, color: '#ffffff', fontFamily: DEFAULT_TEXT_FONT_FAMILY, fontSize: 84, fontWeight: 800, italic: false, letterSpacing: -1.2, lineHeight: 1.36 },
    ready: { darkColor: '#ffffff', ground: { light: '#d01228', dark: '#d01228' } },
  },
  {
    id: 'text-label',
    label: 'Label',
    patch: { align: 'center', bold: true, color: '#ffffff', fontFamily: DEFAULT_TEXT_FONT_FAMILY, fontSize: 38, fontWeight: 600, italic: false, letterSpacing: 1.4, lineHeight: 1.5 },
    ready: { darkColor: '#101014', caps: 'all', ground: { light: '#17171b', dark: '#ffffff' } },
  },
  {
    id: 'text-before-after',
    label: 'Before / After',
    patch: { align: 'center', bold: true, color: '#ffffff', fontFamily: DEFAULT_TEXT_FONT_FAMILY, fontSize: 36, fontWeight: 600, italic: false, letterSpacing: 6, lineHeight: 1.3 },
    ready: { darkColor: '#101014', caps: 'all' },
  },
  {
    id: 'text-measure',
    label: 'Size and Measure',
    patch: { align: 'center', bold: false, color: '#ffffff', fontFamily: CONDENSED_FONT, fontSize: 46, fontWeight: 500, italic: false, letterSpacing: 0.4, lineHeight: 1.16 },
    ready: { darkColor: '#101014' },
  },
  {
    id: 'text-caption',
    label: 'Caption',
    patch: { align: 'left', bold: false, color: '#ffffff', fontFamily: DEFAULT_TEXT_FONT_FAMILY, fontSize: 32, fontWeight: 500, italic: false, letterSpacing: 0, lineHeight: 1.36 },
    ready: { darkColor: '#1b1b20' },
  },
  {
    id: 'text-annotation',
    label: 'Annotation',
    patch: { align: 'left', bold: true, color: '#ffd84d', fontFamily: DEFAULT_TEXT_FONT_FAMILY, fontSize: 38, italic: false, letterSpacing: 0, lineHeight: 1.22 },
    ready: { darkColor: '#8a3a00' },
  },
  {
    id: 'text-note',
    label: 'Handwritten Note',
    patch: { align: 'left', bold: false, color: '#ffffff', fontFamily: HANDWRITTEN_FONT, fontSize: 72, italic: false, letterSpacing: 0, lineHeight: 1.12 },
    ready: { darkColor: '#1c2a55' },
  },
  {
    id: 'text-mono-label',
    label: 'Mono Label',
    patch: { align: 'left', bold: false, color: '#ffffff', fontFamily: MONO_FONT, fontSize: 28, fontWeight: 500, italic: false, letterSpacing: 0.8, lineHeight: 1.36 },
    ready: { darkColor: '#17171b' },
  },
];

export function getTextStylePreset(presetId: string): TextStylePreset | undefined {
  return TEXT_STYLE_PRESETS.find((preset) => preset.id === presetId);
}

export function compactNumber(value: number): string {
  return Number.isInteger(value) ? value.toString() : value.toFixed(2).replace(/0+$/g, '').replace(/\.$/, '');
}

export function textStyleFontLabel(fontFamily: string): string {
  const option = TEXT_FONT_OPTIONS.find((candidate) => candidate.value === fontFamily);

  if (option) {
    return option.label;
  }

  return fontFamily.split(',')[0]?.trim().replace(/^['"]|['"]$/g, '') || 'Custom font';
}

export function resolvedFontWeight(patch: TextStylePatch): number {
  if (typeof patch.fontWeight === 'number' && Number.isFinite(patch.fontWeight)) {
    return Math.round(Math.min(1000, Math.max(1, patch.fontWeight)));
  }

  return patch.bold ? 700 : 400;
}

export function textStyleWeightLabel(patch: TextStylePatch): string {
  // Rendering lets explicit fontWeight override bold (`resolveRunStyle`), so labels must
  // derive weight from fontWeight first rather than reading `patch.bold` alone.
  const weight = resolvedFontWeight(patch);

  if (weight !== 400 && weight !== 700) {
    return patch.italic ? weight.toString() + ' italic' : weight.toString();
  }

  const bold = weight >= 600;

  if (bold && patch.italic) {
    return 'bold italic';
  }

  if (bold) {
    return 'bold';
  }

  if (patch.italic) {
    return 'italic';
  }

  return 'regular';
}

function titleCase(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function textStyleSummary({ patch, ready }: Pick<TextStylePreset, 'patch' | 'ready'>): string {
  const fontSize = compactNumber(patch.fontSize);
  const lineHeight = compactNumber(patch.lineHeight);
  const tracking = compactNumber(patch.letterSpacing);

  return [
    textStyleFontLabel(patch.fontFamily),
    // A ready-made style has a size of its own for every photo.
    (ready ? '' : fontSize + ' px ') + titleCase(textStyleWeightLabel(patch)),
    titleCase(patch.align),
    'Line ' + lineHeight,
    'Track ' + tracking,
    ...(ready ? [] : [patch.color.toUpperCase()]),
  ].join(', ');
}

export function textStylePresetButtonMeta(preset: Pick<TextStylePreset, 'label' | 'patch' | 'ready'>): TextStylePresetButtonMeta {
  const summary = textStyleSummary(preset);

  return {
    ariaLabel: 'Apply ' + preset.label + ' Type Style - ' + summary,
    tooltip: 'Apply ' + preset.label + ': ' + summary,
  };
}

const CUSTOM_TEXT_STYLE_PRESETS_KEY = 'gimpshop:customTextStylePresets';

function isTextAlign(value: unknown): value is TextContent['align'] {
  return parseTextAlign(value) !== undefined;
}

export function parseTextStylePatch(value: unknown): TextStylePatch | null {
  if (!value || typeof value !== 'object') {
    return null;
  }

  const patch = value as Partial<TextStylePatch>;

  if (
    !isTextAlign(patch.align) ||
    typeof patch.bold !== 'boolean' ||
    typeof patch.color !== 'string' ||
    typeof patch.fontFamily !== 'string' ||
    typeof patch.fontSize !== 'number' ||
    !Number.isFinite(patch.fontSize) ||
    typeof patch.italic !== 'boolean' ||
    typeof patch.letterSpacing !== 'number' ||
    !Number.isFinite(patch.letterSpacing) ||
    typeof patch.lineHeight !== 'number' ||
    !Number.isFinite(patch.lineHeight)
  ) {
    return null;
  }

  return {
    align: patch.align,
    bold: patch.bold,
    color: patch.color,
    fontFamily: patch.fontFamily,
    fontSize: patch.fontSize,
    fontWeight: typeof patch.fontWeight === 'number' && Number.isFinite(patch.fontWeight) ? patch.fontWeight : undefined,
    fontStretch: typeof patch.fontStretch === 'number' && Number.isFinite(patch.fontStretch) ? patch.fontStretch : undefined,
    italic: patch.italic,
    letterSpacing: patch.letterSpacing,
    lineHeight: patch.lineHeight,
  };
}

function parseStoredTextStylePreset(value: unknown): TextStylePreset | null {
  if (!value || typeof value !== 'object') return null;
  const candidate = value as Partial<TextStylePreset>;
  const patch = parseTextStylePatch(candidate.patch);
  return typeof candidate.id === 'string' && typeof candidate.label === 'string' && patch
    ? { id: candidate.id, label: candidate.label, patch } : null;
}

export function loadCustomTextStylePresets(): TextStylePreset[] {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(CUSTOM_TEXT_STYLE_PRESETS_KEY) : null;

    if (!raw) {
      return [];
    }

    const parsed: unknown = JSON.parse(raw);

    if (!Array.isArray(parsed)) {
      return [];
    }

    return parsed.map(parseStoredTextStylePreset).filter((preset): preset is TextStylePreset => preset !== null);
  } catch {
    return [];
  }
}

export type TextStylePresetStorageResult = Readonly<{ code: 'stored' }>
  | Readonly<{ code: 'refused'; reason: 'storage-unavailable' | 'storage-write-failed' }>;

export function persistCustomTextStylePresets(presets: TextStylePreset[]): TextStylePresetStorageResult {
  try {
    if (typeof localStorage === 'undefined') return { code: 'refused', reason: 'storage-unavailable' };
    localStorage.setItem(CUSTOM_TEXT_STYLE_PRESETS_KEY, listJsonKeepingUnreadable(
      presets, localStorage.getItem(CUSTOM_TEXT_STYLE_PRESETS_KEY), parseStoredTextStylePreset));
    return { code: 'stored' };
  } catch {
    return { code: 'refused', reason: 'storage-write-failed' };
  }
}
