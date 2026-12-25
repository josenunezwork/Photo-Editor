import type { EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';

import { growMarks, startDefaults } from './filterPatternSize';

export interface FilterDialogPreset {
  readonly label: string;
  /** Laid over the settings the filter starts with; empty is the start itself. */
  readonly values: EditorCommandParameters;
  /** How much larger its pieces are than at the start, for a filter whose pieces follow the photo. */
  readonly pieces?: number;
}

const STANDARD: FilterDialogPreset = { label: 'Standard', values: {} };
const colors = (count: number): FilterDialogPreset => ({ label: `${String(count)} colors`, values: { colors: count } });

/** Starting points, mildest first. A filter with one short control has none. */
const PRESETS: Readonly<Record<string, readonly FilterDialogPreset[]>> = {
  adaptiveEqualize: [{ label: 'Gentle', values: { clipLimit: 1.5 } }, STANDARD, { label: 'Strong', values: { clipLimit: 5 } }, { label: 'Local', values: { tiles: 16, clipLimit: 4 } }],
  anisotropicSmooth: [{ label: 'Subtle', values: { iterations: 8, kappa: 12 } }, STANDARD, { label: 'Smooth', values: { iterations: 25, kappa: 30 } }, { label: 'Painted', values: { iterations: 30, kappa: 70, lambda: 0.25 } }],
  cannyEdges: [{ label: 'Detailed', values: { sigma: 0.8, highPercentile: 0.8 } }, STANDARD, { label: 'Clean', values: { sigma: 2, highPercentile: 0.92, lowRatio: 0.5 } }, { label: 'Outline', values: { sigma: 3.5, highPercentile: 0.94, lowRatio: 0.5 } }],
  crosshatchImage: [{ label: 'Fine', values: { spacing: 3, lineWidth: 0.8 } }, STANDARD, { label: 'Bold', values: { spacing: 8, lineWidth: 2 } }, { label: 'Open', values: { spacing: 14, lineWidth: 1.5 } }],
  dehazeImage: [STANDARD, { label: 'Medium', values: { omega: 0.7 } }, { label: 'Strong', values: { omega: 0.85 } }, { label: 'Full', values: { omega: 0.98 } }],
  denoiseImage: [{ label: 'Light', values: { h: 15 } }, STANDARD, { label: 'Strong', values: { h: 60 } }, { label: 'Smooth', values: { h: 100 } }],
  ditherImage: [colors(2), colors(4), colors(16), colors(64)],
  generateNormalMap: [{ label: 'Soft', values: { strength: 1 } }, STANDARD, { label: 'Strong', values: { strength: 5 } }, { label: 'Deep', values: { strength: 10 } }],
  halftoneImage: [{ label: 'Fine', values: { cellSize: 4 } }, STANDARD, { label: 'Coarse', values: { cellSize: 12 } }, { label: 'Poster', values: { cellSize: 24 } }],
  inkSketch: [{ label: 'Pencil', values: { sharpen: 10, epsilon: 0.6, phi: 3 } }, { label: 'Fine', values: { sigma: 0.7 } }, STANDARD, { label: 'Bold', values: { sigma: 2.5, sharpen: 22 } }],
  lowPolyImage: [{ label: 'Fine', pieces: 0.5, values: {} }, STANDARD, { label: 'Bold', pieces: 2, values: {} }, { label: 'Regular', values: { jitter: 0, edgePoints: 0 } }],
  oilPaintImage: [{ label: 'Fine', values: { radius: 3 } }, { label: 'Medium', values: { radius: 5 } }, STANDARD, { label: 'Flowing', values: { radius: 8, tensorRadius: 5, anisotropy: 6 } }],
  pixelArtImage: [{ label: 'Chunky', values: { targetSize: 48, colors: 16 } }, { label: 'Retro', values: { targetSize: 96, colors: 6 } }, STANDARD, { label: 'Fine', values: { targetSize: 256, colors: 48 } }],
  pixelSortImage: [{ label: 'Across', values: {} }, { label: 'Down', values: { direction: 'vertical' } }, { label: 'Highlights', values: { low: 140, high: 255 } }, { label: 'Streaks', values: { direction: 'vertical', low: 10, high: 245 } }],
  quantizeColors: [colors(4), colors(8), colors(16), colors(64)],
  retinexImage: [{ label: 'Natural', values: { alpha: 60, beta: 30, clip: 1 } }, STANDARD, { label: 'Vivid', values: { alpha: 180, beta: 60, clip: 2 } }, { label: 'Punchy', values: { alpha: 125, beta: 46, clip: 5 } }],
  stippleImage: [{ label: 'Light', values: { dotRadius: 1.8 } }, STANDARD, { label: 'Open', values: { density: 0.08, dotRadius: 3.6 } }, { label: 'Bold', values: { density: 0.04, dotRadius: 5 } }],
  superpixelMosaic: [{ label: 'Fine', pieces: 0.3, values: {} }, { label: 'Medium', pieces: 0.6, values: {} }, STANDARD, { label: 'Organic', values: { compactness: 3 } }],
  surfaceBlur: [{ label: 'Subtle', values: { radius: 3, rangeSigma: 20 } }, STANDARD, { label: 'Smooth', values: { rangeSigma: 65 } }, { label: 'Flat', values: { rangeSigma: 95 } }],
  tvDenoise: [{ label: 'Light', values: { lambda: 6 } }, STANDARD, { label: 'Strong', values: { lambda: 28, iterations: 60 } }, { label: 'Flat', values: { lambda: 50, iterations: 80 } }],
};

export function filterDialogPresets(method: string): readonly FilterDialogPreset[] {
  return PRESETS[method] ?? [];
}

/** Every value the preset sets, its marks as large as the photo asks for (`markGrowth`). The seed stays the person's: it is which roll, not how it looks. */
export function filterDialogPresetValues(method: string, preset: FilterDialogPreset, current: EditorCommandParameters, growth = 1): EditorCommandParameters {
  return {
    ...growMarks(method, { ...startDefaults(method, growth, preset.pieces), ...preset.values }, growth),
    ...(current.seed === undefined ? {} : { seed: current.seed }),
  };
}

/** Filters whose result depends on the whole photo, so a preset's picture shows all of it, not a detail. */
export const WHOLE_PICTURE_PRESETS: ReadonlySet<string> = new Set([
  'adaptiveEqualize', 'dehazeImage', 'pixelArtImage', 'pixelSortImage', 'quantizeColors', 'retinexImage', 'stippleImage',
]);
