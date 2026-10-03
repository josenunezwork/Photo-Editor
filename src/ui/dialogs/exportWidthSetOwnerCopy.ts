export const EXPORT_WIDTH_SET_OWNER_COPY = {
  launch: 'Prepare Width Set…',
  retry: 'Retry Width Set…',
  loading: 'Loading width-set review…',
  failed: 'Width-set review could not load. Ordinary size editing remains available.',
  stale: 'The export source or settings changed while loading. Prepare a fresh width set.',
  pending: 'Wait for the active export before preparing a width set',
  deep: '16-bit TIFF uses one native-size target',
  dimensions: 'Wait for settled export-source dimensions before preparing a width set',
  source: 'Review the current export source before preparing a width set',
} as const;
