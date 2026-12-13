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

/** Label for one enum option; unknown options read capitalised rather than as raw values. */
export function photoActionOptionLabel(option: string): string {
  return option.length === 0 ? option : option.charAt(0).toUpperCase() + option.slice(1);
}
