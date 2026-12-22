import { listJsonKeepingUnreadable } from '@/lib/library/unreadableStoredRows';
import { parseTextAlign, type TextContent } from '@/model/Layer';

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

export interface TextStylePreset {
  id: string;
  label: string;
  patch: TextStylePatch;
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

const SERIF_FONT = TEXT_FONT_OPTIONS.find((option) => option.label === 'Serif')?.value ?? DEFAULT_TEXT_FONT_FAMILY;
const MONO_FONT = TEXT_FONT_OPTIONS.find((option) => option.label === 'Mono')?.value ?? DEFAULT_TEXT_FONT_FAMILY;
const DISPLAY_FONT = TEXT_FONT_OPTIONS.find((option) => option.label === 'Display')?.value ?? DEFAULT_TEXT_FONT_FAMILY;

export const TEXT_STYLE_PRESETS: TextStylePreset[] = [
  {
    id: 'text-hero',
    label: 'Hero',
    patch: {
      align: 'left',
      bold: true,
      color: '#ffffff',
      fontFamily: DEFAULT_TEXT_FONT_FAMILY,
      fontSize: 72,
      italic: false,
      letterSpacing: -1,
      lineHeight: 1.08,
    },
  },
  {
    id: 'text-poster',
    label: 'Poster',
    patch: {
      align: 'center',
      bold: true,
      color: '#f8fafc',
      fontFamily: DISPLAY_FONT,
      fontSize: 96,
      italic: false,
      letterSpacing: 0,
      lineHeight: 0.95,
    },
  },
  {
    id: 'text-editorial',
    label: 'Editorial',
    patch: {
      align: 'left',
      bold: false,
      color: '#f4efe7',
      fontFamily: SERIF_FONT,
      fontSize: 56,
      italic: true,
      letterSpacing: 0.2,
      lineHeight: 1.18,
    },
  },
  {
    id: 'text-caption',
    label: 'Caption',
    patch: {
      align: 'left',
      bold: false,
      color: '#d6d6df',
      fontFamily: DEFAULT_TEXT_FONT_FAMILY,
      fontSize: 24,
      italic: false,
      letterSpacing: 0,
      lineHeight: 1.35,
    },
  },
  {
    id: 'text-annotation',
    label: 'Annotation',
    patch: {
      align: 'left',
      bold: true,
      color: '#ffd166',
      fontFamily: DEFAULT_TEXT_FONT_FAMILY,
      fontSize: 32,
      italic: false,
      letterSpacing: 0.5,
      lineHeight: 1.2,
    },
  },
  {
    id: 'text-mono-label',
    label: 'Mono Label',
    patch: {
      align: 'left',
      bold: true,
      color: '#b9f6ff',
      fontFamily: MONO_FONT,
      fontSize: 20,
      italic: false,
      letterSpacing: 1,
      lineHeight: 1.25,
    },
  },
];

export function getTextStylePreset(presetId: string): TextStylePreset | undefined {
  return TEXT_STYLE_PRESETS.find((preset) => preset.id === presetId);
}

export function countTextStylePresets(customPresets: readonly TextStylePreset[]): number {
  return TEXT_STYLE_PRESETS.length + customPresets.length;
}

function compactNumber(value: number): string {
  return Number.isInteger(value) ? value.toString() : value.toFixed(2).replace(/0+$/g, '').replace(/\.$/, '');
}

function textStyleFontLabel(fontFamily: string): string {
  const option = TEXT_FONT_OPTIONS.find((candidate) => candidate.value === fontFamily);

  if (option) {
    return option.label;
  }

  return fontFamily.split(',')[0]?.trim().replace(/^['"]|['"]$/g, '') || 'Custom font';
}

function resolvedFontWeight(patch: TextStylePatch): number {
  if (typeof patch.fontWeight === 'number' && Number.isFinite(patch.fontWeight)) {
    return Math.round(Math.min(1000, Math.max(1, patch.fontWeight)));
  }

  return patch.bold ? 700 : 400;
}

function textStyleWeightLabel(patch: TextStylePatch): string {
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

function textStyleSummary(patch: TextStylePatch): string {
  const fontSize = compactNumber(patch.fontSize);
  const lineHeight = compactNumber(patch.lineHeight);
  const tracking = compactNumber(patch.letterSpacing);

  return [
    textStyleFontLabel(patch.fontFamily),
    fontSize + ' px ' + titleCase(textStyleWeightLabel(patch)),
    titleCase(patch.align),
    'Line ' + lineHeight,
    'Track ' + tracking,
    patch.color.toUpperCase(),
  ].join(', ');
}

function textStylePresetTerms(preset: TextStylePreset): string[] {
  const patch = preset.patch;
  const fontSize = compactNumber(patch.fontSize);
  const lineHeight = compactNumber(patch.lineHeight);
  const tracking = compactNumber(patch.letterSpacing);
  const weight = resolvedFontWeight(patch);
  const weightTerms = [textStyleWeightLabel(patch)];

  if (weight !== 400 && weight !== 700 && weight >= 600) {
    weightTerms.push(patch.italic ? 'bold italic' : 'bold');
  }

  return [
    preset.id,
    preset.label,
    textStyleFontLabel(patch.fontFamily),
    patch.fontFamily,
    patch.align,
    ...weightTerms,
    patch.color,
    patch.color.toUpperCase(),
    fontSize,
    fontSize + ' px',
    'size ' + fontSize,
    lineHeight,
    'line ' + lineHeight,
    'line height ' + lineHeight,
    tracking,
    'track ' + tracking,
    'tracking ' + tracking,
    'type style',
    'typography',
  ];
}

export function textStylePresetButtonMeta(preset: Pick<TextStylePreset, 'label' | 'patch'>): TextStylePresetButtonMeta {
  const summary = textStyleSummary(preset.patch);

  return {
    ariaLabel: 'Apply ' + preset.label + ' Type Style - ' + summary,
    tooltip: 'Apply ' + preset.label + ': ' + summary,
  };
}

export function filterTextStylePresets<TPreset extends TextStylePreset>(
  presets: readonly TPreset[],
  query: string,
): TPreset[] {
  const normalizedQuery = query.trim().toLowerCase();

  if (!normalizedQuery) {
    return [...presets];
  }

  return presets.filter((preset) =>
    textStylePresetTerms(preset).some((term) => term.toLowerCase().includes(normalizedQuery)),
  );
}

export function textStylePresetSearchEmptyState(query: string): TextStylePresetSearchEmptyState | null {
  const trimmed = query.trim();

  if (!trimmed) {
    return null;
  }

  return {
    actionLabel: 'Clear Search',
    body: 'No Type Styles match “' + trimmed + '”. Clear Search to show every Type Style.',
    title: 'No matching Type Styles',
  };
}

export function textStylePatchToToolOptions(patch: TextStylePatch): TextToolStyleOptions {
  return {
    textAlign: patch.align,
    textBold: resolvedFontWeight(patch) >= 600,
    textFontFamily: patch.fontFamily,
    textFontSize: patch.fontSize,
    textItalic: patch.italic,
    textLetterSpacing: patch.letterSpacing,
    textLineHeight: patch.lineHeight,
  };
}

export function textStylePatchMatchesToolOptions(
  patch: TextStylePatch,
  options: TextToolStyleOptions,
  color: string,
): boolean {
  return (
    patch.align === options.textAlign &&
    (resolvedFontWeight(patch) >= 600) === options.textBold &&
    patch.fontFamily === options.textFontFamily &&
    patch.fontSize === options.textFontSize &&
    patch.italic === options.textItalic &&
    patch.letterSpacing === options.textLetterSpacing &&
    patch.lineHeight === options.textLineHeight &&
    patch.color.toLowerCase() === color.toLowerCase()
  );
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
      presets, localStorage.getItem(CUSTOM_TEXT_STYLE_PRESETS_KEY), row => parseStoredTextStylePreset(row) !== null));
    return { code: 'stored' };
  } catch {
    return { code: 'refused', reason: 'storage-write-failed' };
  }
}
