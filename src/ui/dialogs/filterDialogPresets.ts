import type { EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import { WHOLE_LAYER_FILTER_PARAMS } from '@/lib/wholeLayerFilterParams';

import { growMarks } from './filterPatternSize';

export interface FilterDialogPreset {
  readonly label: string;
  /** Laid over the filter's defaults; empty is the default itself. */
  readonly values: EditorCommandParameters;
}

const STANDARD: FilterDialogPreset = { label: 'Standard', values: {} };
const colors = (count: number): FilterDialogPreset => ({ label: `${String(count)} colors`, values: { colors: count } });

/** Starting points, mildest first. A filter with one short control has none. */
const PRESETS: Readonly<Record<string, readonly FilterDialogPreset[]>> = {
  adaptiveEqualize: [{ label: 'Gentle', values: { clipLimit: 1.5 } }, STANDARD, { label: 'Strong', values: { clipLimit: 5 } }, { label: 'Local', values: { tiles: 16, clipLimit: 4 } }],
  anisotropicSmooth: [{ label: 'Subtle', values: { iterations: 8, kappa: 12 } }, STANDARD, { label: 'Smooth', values: { iterations: 25, kappa: 30 } }, { label: 'Painted', values: { iterations: 30, kappa: 70, lambda: 0.25 } }],
  cannyEdges: [{ label: 'Detailed', values: { sigma: 0.8, highPercentile: 0.6 } }, STANDARD, { label: 'Clean', values: { sigma: 2, highPercentile: 0.8, lowRatio: 0.5 } }, { label: 'Outline', values: { sigma: 3.5, highPercentile: 0.88, lowRatio: 0.5 } }],
  crosshatchImage: [{ label: 'Fine', values: { spacing: 3, lineWidth: 0.8 } }, STANDARD, { label: 'Bold', values: { spacing: 8, lineWidth: 2 } }, { label: 'Open', values: { spacing: 14, lineWidth: 1.5 } }],
  dehazeImage: [{ label: 'Light', values: { omega: 0.6 } }, { label: 'Medium', values: { omega: 0.8 } }, STANDARD, { label: 'Soft', values: { patchRadius: 11, omega: 0.9, smoothRadius: 40 } }],
  denoiseImage: [{ label: 'Light', values: { h: 15 } }, STANDARD, { label: 'Strong', values: { h: 60 } }, { label: 'Smooth', values: { h: 100 } }],
  ditherImage: [colors(2), colors(4), colors(16), colors(64)],
  generateNormalMap: [{ label: 'Soft', values: { strength: 1 } }, STANDARD, { label: 'Strong', values: { strength: 5 } }, { label: 'Deep', values: { strength: 10 } }],
  halftoneImage: [{ label: 'Fine', values: { cellSize: 4 } }, STANDARD, { label: 'Coarse', values: { cellSize: 12 } }, { label: 'Poster', values: { cellSize: 24 } }],
  inkSketch: [{ label: 'Pencil', values: { sharpen: 10, epsilon: 0.6, phi: 3 } }, { label: 'Fine', values: { sigma: 0.7 } }, STANDARD, { label: 'Bold', values: { sigma: 2.5, sharpen: 22 } }],
  lowPolyImage: [{ label: 'Fine', values: { cellSize: 20 } }, STANDARD, { label: 'Bold', values: { cellSize: 80 } }, { label: 'Regular', values: { jitter: 0, edgePoints: 0 } }],
  oilPaintImage: [{ label: 'Fine', values: { radius: 3 } }, STANDARD, { label: 'Broad', values: { radius: 8, tensorRadius: 3 } }, { label: 'Flowing', values: { radius: 8, tensorRadius: 5, anisotropy: 6 } }],
  pixelArtImage: [{ label: 'Chunky', values: { targetSize: 48, colors: 16 } }, { label: 'Retro', values: { targetSize: 96, colors: 6 } }, STANDARD, { label: 'Fine', values: { targetSize: 256, colors: 48 } }],
  pixelSortImage: [{ label: 'Across', values: {} }, { label: 'Down', values: { direction: 'vertical' } }, { label: 'Highlights', values: { low: 140, high: 255 } }, { label: 'Streaks', values: { direction: 'vertical', low: 10, high: 245 } }],
  quantizeColors: [colors(4), colors(8), colors(16), colors(64)],
  retinexImage: [{ label: 'Natural', values: { alpha: 60, beta: 30 } }, STANDARD, { label: 'Vivid', values: { alpha: 180, beta: 60 } }, { label: 'Punchy', values: { clip: 4 } }],
  stippleImage: [{ label: 'Fine', values: { density: 0.1, dotRadius: 0.9 } }, STANDARD, { label: 'Dense', values: { density: 0.16, dotRadius: 1.2 } }, { label: 'Bold', values: { density: 0.03, dotRadius: 2.6 } }],
  superpixelMosaic: [{ label: 'Fine', values: { regionSize: 12 } }, STANDARD, { label: 'Large', values: { regionSize: 56 } }, { label: 'Organic', values: { compactness: 3 } }],
  surfaceBlur: [{ label: 'Subtle', values: { radius: 2, rangeSigma: 15 } }, STANDARD, { label: 'Smooth', values: { radius: 6, rangeSigma: 45 } }, { label: 'Flat', values: { radius: 6, rangeSigma: 90 } }],
  tvDenoise: [{ label: 'Light', values: { lambda: 6 } }, STANDARD, { label: 'Strong', values: { lambda: 28, iterations: 60 } }, { label: 'Flat', values: { lambda: 50, iterations: 80 } }],
};

export function filterDialogPresets(method: string): readonly FilterDialogPreset[] {
  return PRESETS[method] ?? [];
}

/** Every value the preset sets, its marks as large as the photo asks for (`markGrowth`). The seed stays the person's: it is which roll, not how it looks. */
export function filterDialogPresetValues(method: string, preset: FilterDialogPreset, current: EditorCommandParameters, growth = 1): EditorCommandParameters {
  return {
    ...growMarks(method, { ...WHOLE_LAYER_FILTER_PARAMS[method]?.defaults, ...preset.values }, growth),
    ...(current.seed === undefined ? {} : { seed: current.seed }),
  };
}

/** Filters whose result depends on the whole photo, so a preset's picture shows all of it, not a detail. */
export const WHOLE_PICTURE_PRESETS: ReadonlySet<string> = new Set([
  'adaptiveEqualize', 'dehazeImage', 'pixelArtImage', 'pixelSortImage', 'quantizeColors', 'retinexImage',
]);
