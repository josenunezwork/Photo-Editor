import { dimensionText } from '@/lib/shell/copyFormat';

export interface DocumentSizePreset {
  label: string;
  width: number;
  height: number;
}

export type DocumentSetupFill = 'transparent' | 'white' | 'foreground' | 'background';

export const DOCUMENT_SIZE_PRESETS: DocumentSizePreset[] = [
  { label: 'HD', width: 1920, height: 1080 },
  { label: 'Print', width: 2550, height: 3300 },
  { label: 'Square', width: 2048, height: 2048 },
];

export function presetSizeLabel(preset: DocumentSizePreset): string {
  return dimensionText(preset.width, preset.height, '');
}

export function presetMatchesSize(preset: DocumentSizePreset, width: number, height: number): boolean {
  return preset.width === Math.round(width) && preset.height === Math.round(height);
}

function fillLabel(fill: DocumentSetupFill): string {
  if (fill === 'foreground') {
    return 'Foreground fill';
  }

  if (fill === 'background') {
    return 'Background fill';
  }

  return fill === 'white' ? 'White background' : 'Transparent background';
}

export function documentSetupSummary(width: number, height: number, dpi: number, fill: DocumentSetupFill): string {
  const resolvedWidth = Math.max(1, Math.round(width));
  const resolvedHeight = Math.max(1, Math.round(height));
  const resolvedDpi = Math.max(1, Math.round(dpi));

  return [
    dimensionText(resolvedWidth, resolvedHeight),
    resolvedDpi.toString() + ' DPI',
    fillLabel(fill),
  ].join(' · ');
}
