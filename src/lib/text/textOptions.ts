import type { TextContent } from '@/model/Layer';
import { normalizeHexColor } from '@/lib/color/color';

export const TEXT_FONT_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'Inter, system-ui, sans-serif', label: 'Sans (Inter)' },
  { value: 'Georgia, "Times New Roman", serif', label: 'Serif' },
  { value: '"JetBrains Mono", ui-monospace, monospace', label: 'Mono' },
  { value: 'Impact, "Arial Black", sans-serif', label: 'Display' },
];

export const DEFAULT_TEXT_FONT_FAMILY = TEXT_FONT_OPTIONS[0]?.value ?? 'Inter, system-ui, sans-serif';

export const TEXT_ALIGN_OPTIONS: Array<{ value: TextContent['align']; label: string }> = [
  { value: 'left', label: 'Left' },
  { value: 'center', label: 'Center' },
  { value: 'right', label: 'Right' },
  // Justify distributes real word space in the renderer; it only has an effect
  // against a fixed text box, because without one there is no measure to fill.
  { value: 'justify', label: 'Justify' },
];

export interface TextLayerSetupSummaryInput {
  align: TextContent['align'];
  bold: boolean;
  color: string;
  content: string;
  fontFamily: string;
  fontSize: number;
  italic: boolean;
  letterSpacing: number;
  lineHeight: number;
  name: string;
}

const TEXT_PREVIEW_LIMIT = 36;

export function textFontLabel(fontFamily: string): string {
  const knownOption = TEXT_FONT_OPTIONS.find((option) => option.value === fontFamily);

  if (knownOption) {
    return knownOption.label;
  }

  return fontFamily.split(',')[0]?.trim().replace(/^["']|["']$/g, '') || 'Custom font';
}

function textStyleLabel(bold: boolean, italic: boolean): string {
  if (bold && italic) {
    return 'Bold italic';
  }

  if (bold) {
    return 'Bold';
  }

  if (italic) {
    return 'Italic';
  }

  return 'Regular';
}

function roundedBounded(value: number, fallback: number, min: number, precision = 1): number {
  if (!Number.isFinite(value)) {
    return fallback;
  }

  return Math.max(min, Math.round(value * precision) / precision);
}

function colorLabel(color: string): string {
  const normalized = normalizeHexColor(color);

  if (normalized) {
    return normalized.toUpperCase();
  }

  return (color.trim() || '#ffffff').toUpperCase();
}

function contentPreview(content: string): string {
  const compact = content.trim().replace(/\s+/g, ' ');

  if (!compact) {
    return 'No text yet';
  }

  if (compact.length <= TEXT_PREVIEW_LIMIT) {
    return '“' + compact + '”';
  }

  // One reserved character, not three: the ellipsis is the single glyph
  // U+2026 that AGENTS.md § Copy conventions binds every elision to.
  return '“' + compact.slice(0, TEXT_PREVIEW_LIMIT - 1).trimEnd() + '…”';
}

export function textLayerSetupSummary({
  align,
  bold,
  color,
  content,
  fontFamily,
  fontSize,
  italic,
  letterSpacing,
  lineHeight,
  name,
}: TextLayerSetupSummaryInput): string {
  const displayName = name.trim() || 'Automatic name';
  const size = Math.round(roundedBounded(fontSize, 24, 1)).toString() + ' px';
  const line = 'Line ' + roundedBounded(lineHeight, 1.25, 0.5, 100).toString();
  const tracking = 'Track ' + roundedBounded(letterSpacing, 0, -20, 10).toString();

  return [
    displayName,
    'Text layer',
    textFontLabel(fontFamily),
    size + ' ' + textStyleLabel(bold, italic),
    TEXT_ALIGN_OPTIONS.find((option) => option.value === align)?.label ?? 'Left',
    line,
    tracking,
    colorLabel(color),
    contentPreview(content),
  ].join(' · ');
}
