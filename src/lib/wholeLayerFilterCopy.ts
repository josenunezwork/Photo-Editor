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

const PHOTO_ACTION_PARAM_LABELS: Readonly<Record<string, Readonly<Record<string, string>> | undefined>> = {
  denoiseImage: DENOISE_PHOTO_ACTION_COPY.params,
};

export function photoActionParamLabel(method: string, name: string): string {
  return PHOTO_ACTION_PARAM_LABELS[method]?.[name] ?? name;
}
