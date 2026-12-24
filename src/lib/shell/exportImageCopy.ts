export const EXPORT_IMAGE_COPY = {
  menu: 'Export Image…',
  title: 'Export Image',
  close: 'Close Export Image',
  /** Visible label of the format cards; also their radiogroup's accessible name. */
  formatLabel: 'Format',
  /** One short trait under each format card: the four web formats, which compare on size and exactness. */
  formatTraits: {
    png: 'Exact',
    jpeg: 'Small',
    webp: 'Web',
    avif: 'Smallest',
  },
  /** The Select under the cards for the print and archive formats the cards leave out. */
  otherFormat: 'Other format',
  otherFormatPrompt: 'Other formats…',
  formatNames: { png: 'PNG', jpeg: 'JPEG', webp: 'WebP', avif: 'AVIF', tiff: 'TIFF', bmp: 'BMP', pdf: 'PDF' },
  qualityLabel: 'Quality',
  fileNameLabel: 'File name',
  outputLabel: 'Output',
} as const;
