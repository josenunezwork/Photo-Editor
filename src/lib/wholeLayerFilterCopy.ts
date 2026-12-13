export const BAKED_FILTER_SOURCE_COPY = {
  text: 'Use Rasterize Text Layer first',
  vector: 'Use Rasterize Vector Layer first',
  smartObject: 'Use Rasterize Smart Object first',
};

export const DENOISE_PHOTO_ACTION_COPY = {
  title: 'Denoise (Non-Local Means)',
  params: {
    patchRadius: 'Patch radius',
    searchRadius: 'Search radius',
    h: 'Strength',
  },
};

/**
 * Plain labels for every photo-action parameter, keyed by registry method then param `name`.
 * The `name` keys are the automation contract and never change; only these labels are shown.
 * `wholeLayerFilterParams.test.ts` asserts every declared param has an entry here.
 */
const PHOTO_ACTION_PARAM_LABELS: Readonly<Record<string, Readonly<Record<string, string>> | undefined>> = {
  adaptiveEqualize: { tiles: 'Tiles', clipLimit: 'Clip limit' },
  anisotropicSmooth: { iterations: 'Iterations', kappa: 'Edge threshold', lambda: 'Step size' },
  cannyEdges: { sigma: 'Blur', highPercentile: 'Edge threshold', lowRatio: 'Edge linking' },
  crosshatchImage: { spacing: 'Line spacing', lineWidth: 'Line width' },
  dehazeImage: { patchRadius: 'Patch radius', omega: 'Haze removal', smoothRadius: 'Smoothing' },
  denoiseImage: DENOISE_PHOTO_ACTION_COPY.params,
  ditherImage: { colors: 'Colors' },
  generateNormalMap: { strength: 'Strength' },
  halftoneImage: { cellSize: 'Dot spacing' },
  inkSketch: { sigma: 'Line scale', k: 'Line width', sharpen: 'Sharpen', epsilon: 'Threshold', phi: 'Edge hardness' },
  lowPolyImage: { cellSize: 'Cell size', jitter: 'Jitter', edgePoints: 'Edge points', seed: 'Seed' },
  medianDenoise: { radius: 'Radius' },
  oilPaintImage: { radius: 'Brush size', tensorRadius: 'Stroke smoothing', anisotropy: 'Stroke length' },
  pixelArtImage: { targetSize: 'Grid size', colors: 'Colors' },
  pixelSortImage: { direction: 'Direction', low: 'Dark limit', high: 'Bright limit', ascending: 'Ascending' },
  quantizeColors: { colors: 'Colors' },
  retinexImage: { alpha: 'Color restoration', beta: 'Color gain', clip: 'Clipping' },
  stippleImage: { density: 'Density', iterations: 'Iterations', dotRadius: 'Dot size', seed: 'Seed' },
  superpixelMosaic: { regionSize: 'Cell size', compactness: 'Compactness', iterations: 'Iterations' },
  surfaceBlur: { radius: 'Radius', rangeSigma: 'Edge threshold' },
  tvDenoise: { lambda: 'Strength', iterations: 'Iterations' },
};

export function photoActionParamLabel(method: string, name: string): string {
  return PHOTO_ACTION_PARAM_LABELS[method]?.[name] ?? name;
}

/** How a number parameter is shown: a whole percent of a 0-1 fraction, a pixel count, or a bare number. */
export type PhotoActionParamUnit = 'percent' | 'px';

/**
 * Display units, opted in per method and param `name`. NEVER inferred from a range:
 * `anisotropicSmooth.lambda` lives in 0.05-0.25 and is a diffusion step, not a share of anything,
 * and `inkSketch.k` is labelled 'Line width' but is a ratio between two blurs. Stored values,
 * defaults and automation names are unchanged; a percent param is only shown and typed x100.
 */
const PHOTO_ACTION_PARAM_UNITS: Readonly<Record<string, Readonly<Record<string, PhotoActionParamUnit>> | undefined>> = {
  cannyEdges: { highPercentile: 'percent', lowRatio: 'percent' },
  crosshatchImage: { spacing: 'px', lineWidth: 'px' },
  dehazeImage: { patchRadius: 'px', omega: 'percent', smoothRadius: 'px' },
  denoiseImage: { patchRadius: 'px', searchRadius: 'px' },
  halftoneImage: { cellSize: 'px' },
  inkSketch: { epsilon: 'percent' },
  lowPolyImage: { cellSize: 'px', jitter: 'percent' },
  medianDenoise: { radius: 'px' },
  oilPaintImage: { radius: 'px', tensorRadius: 'px' },
  stippleImage: { density: 'percent', dotRadius: 'px' },
  superpixelMosaic: { regionSize: 'px' },
  surfaceBlur: { radius: 'px' },
};

export function photoActionParamUnit(method: string, name: string): PhotoActionParamUnit | null {
  return PHOTO_ACTION_PARAM_UNITS[method]?.[name] ?? null;
}

/** The short suffix shown after a number field: '%', 'px', or '' for a bare number. */
export function photoActionUnitSuffix(unit: PhotoActionParamUnit | null): string {
  if (unit === 'percent') return '%';
  if (unit === 'px') return 'px';
  return '';
}

/** A stored value as the number the field shows: a percent param reads as a whole percent. */
export function photoActionDisplayNumber(unit: PhotoActionParamUnit | null, value: number, integer: boolean): number {
  if (unit === 'percent') return Math.round(value * 100);
  return integer ? Math.round(value) : parseFloat(value.toFixed(2));
}

/** A typed display number back to the stored value: a whole percent becomes its fraction. */
export function photoActionStoredNumber(unit: PhotoActionParamUnit | null, typed: number, integer: boolean): number {
  if (unit === 'percent') return Math.round(typed) / 100;
  return integer ? Math.round(typed) : typed;
}

/**
 * One parameter value as text, shared by the slider's spoken value, the dialog's History line and
 * the History entry itself: 'Haze removal 80%', 'Radius 6 px', 'Strength 48'. An integer
 * descriptor never prints a decimal point; a float prints at most two places.
 */
export function formatPhotoActionParamValue(method: string, name: string, value: number, integer: boolean): string {
  const unit = photoActionParamUnit(method, name);
  const shown = photoActionDisplayNumber(unit, value, integer).toString();
  if (unit === 'percent') return `${shown}%`;
  if (unit === 'px') return `${shown} px`;
  return shown;
}

/** Label for one enum option; unknown options read capitalised rather than as raw values. */
export function photoActionOptionLabel(option: string): string {
  return option.length === 0 ? option : option.charAt(0).toUpperCase() + option.slice(1);
}
