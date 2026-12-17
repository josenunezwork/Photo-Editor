export const EXPORT_WIDTH_SET_OWNER_COPY = {
  launch: 'Prepare Widths…',
  retry: 'Retry Widths…',
  loading: 'Loading widths…',
  failed: 'Widths could not load. You can still edit sizes directly.',
  stale: 'Export settings changed while loading. Prepare the widths again.',
  pending: 'Wait for the current export to finish before preparing widths',
  deep: '16-bit TIFF exports at the original size only',
  dimensions: 'Wait for the image size to settle before preparing widths',
  source: 'Check what is being exported before preparing widths',
} as const;
