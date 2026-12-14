export const EXPORT_IMAGE_COPY = {
  menu: 'Export Image…',
  title: 'Export Image',
  close: 'Close Export Image',
  /** Visible label of the format cards; also their radiogroup's accessible name. */
  formatLabel: 'Format',
  /** One short trait under each format card. */
  formatTraits: {
    png: 'Lossless',
    jpeg: 'Small photos',
    webp: 'Small, web',
    avif: 'Smallest',
    tiff: 'Print',
    bmp: 'Uncompressed',
    pdf: 'Document',
  },
  formatNames: { png: 'PNG', jpeg: 'JPEG', webp: 'WebP', avif: 'AVIF', tiff: 'TIFF', bmp: 'BMP', pdf: 'PDF' },
  qualityLabel: 'Quality',
  fileNameLabel: 'File name',
  outputLabel: 'Output',
} as const;
