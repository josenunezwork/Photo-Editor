import type { EncodeOptions } from './exportFormats';
import { exportOutputDimensions } from './exportOptions';
import type { ExportBackground } from './summary';

/** One file's settings as the dialog, presets and export requests state them: a fill color, not encoder flags. */
export type ExportFileEncoding = Omit<EncodeOptions, 'flattenAlpha' | 'matte' | 'omitColorProfile' | 'padToCanvas' | 'padToSquare' | 'quickPng' | 'resolution'> & {
  background?: ExportBackground;
};

/**
 * The encoder options for one exported file. The preview, the size estimate and the saved file all
 * take theirs from here, so a setting added for one reaches the others. Never list encoder options
 * by hand at one of those places: that is how the preview came to show a size the file did not have.
 */
export function exportEncodeOptions(
  { aiMade, background, format, jpegCompression, metadata, metadataPolicy, preset, quality, resize, scale, squareSize }: ExportFileEncoding,
  resolution: number | undefined,
): EncodeOptions {
  return {
    aiMade, format, jpegCompression, metadata, metadataPolicy, preset, quality, resize, resolution, scale, squareSize,
    flattenAlpha: background === 'white' || background === 'black',
    matte: background === 'black' ? [0, 0, 0] : [255, 255, 255],
  };
}

/** The pixel size of the file those options write. */
export function exportEncodedSize(width: number, height: number, options: EncodeOptions): { width: number; height: number } {
  return options.squareSize === undefined ? exportOutputDimensions(width, height, options)
    : { width: options.squareSize, height: options.squareSize };
}
