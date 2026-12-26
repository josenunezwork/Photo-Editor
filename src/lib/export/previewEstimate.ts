import type { EncodeOptions, ExportFormat, PixelBuffer } from './exportFormats';

/** Stratified tiles keep sky, edges and foreground represented without downsampling texture. */
export function exportSampleRects(width: number, height: number, format?: ExportFormat) {
  const lossless = format === 'png' || format === 'pdf';
  const edge = Math.min(lossless ? 128 : 256, width, height);
  const grid = lossless ? 4 : 6;
  return Array.from({ length: grid * grid }, (_, index) => {
    const column = index % grid, row = Math.floor(index / grid);
    // Different offsets in each cell avoid repeatedly sampling the same horizon or texture band.
    const jitterX = ((index + 1) * 0.7548776662466927) % 1;
    const jitterY = ((index + 1) * 0.5698402909980532) % 1;
    return {
      x: Math.max(0, Math.min(width - edge, Math.round(width * (column + jitterX) / grid - edge / 2))),
      y: Math.max(0, Math.min(height - edge, Math.round(height * (row + jitterY) / grid - edge / 2))), w: edge, h: edge,
    };
  });
}

export interface ExportPreviewSample {
  visible?: PixelBuffer;
  tiles?: PixelBuffer[];
  atlas?: PixelBuffer;
  width: number;
  height: number;
}

/** One atlas amortizes codec headers while retaining native-resolution local detail. */
export function exportSampleAtlas(tiles: PixelBuffer[]): PixelBuffer {
  const edge = tiles[0]!.width;
  const grid = Math.sqrt(tiles.length);
  const data = new Uint8Array(edge * edge * tiles.length * 4);
  for (let index = 0; index < tiles.length; index += 1) {
    const tile = tiles[index]!;
    for (let y = 0; y < edge; y += 1) {
      data.set(tile.data.subarray(y * edge * 4, (y + 1) * edge * 4), ((Math.floor(index / grid) * edge + y) * edge * grid + index % grid * edge) * 4);
    }
  }
  return { width: edge * grid, height: edge * grid, data };
}

/** Edge of the probe encode that measures per-file bytes (headers, tables, ICC, metadata). */
const FIXED_PROBE_EDGE = 8;

function cropTopLeft(pixels: PixelBuffer, edge: number): PixelBuffer {
  const data = new Uint8Array(edge * edge * 4);
  for (let y = 0; y < edge; y += 1) data.set(pixels.data.subarray(y * pixels.width * 4, (y * pixels.width + edge) * 4), y * edge * 4);
  return { width: edge, height: edge, data };
}

/** Edge of the plain tile that measures what a square export's empty bars add per pixel. */
const BAR_PROBE_EDGE = 256;

/**
 * Sampled pixels stand for part of the photo, so a square export encodes them at the scale that fits
 * the photo inside the square, and the bars are counted on their own.
 */
function squareBars(sample: ExportPreviewSample, options: EncodeOptions): { options: EncodeOptions; barPixels: number } {
  const { squareSize } = options;
  if (squareSize === undefined) return { options, barPixels: 0 };
  const scale = squareSize / Math.max(sample.width, sample.height);
  const photo = Math.max(1, Math.round(sample.width * scale)) * Math.max(1, Math.round(sample.height * scale));
  return { options: { ...options, resize: undefined, scale, squareSize: undefined }, barPixels: squareSize * squareSize - photo };
}

async function encodedBarBytes(
  barPixels: number, options: EncodeOptions, encode: (pixels: PixelBuffer, options: EncodeOptions) => Promise<Blob>,
): Promise<number> {
  if (barPixels === 0) return 0;
  // Clear pixels become the fill color in the encoder, exactly as the saved file's bars are.
  const plain = (edge: number) => encode({ width: edge, height: edge, data: new Uint8Array(edge * edge * 4) }, { ...options, scale: 1 });
  const [large, small] = await Promise.all([plain(BAR_PROBE_EDGE), plain(FIXED_PROBE_EDGE)]);
  return Math.max(0, large.size - small.size) * barPixels / (BAR_PROBE_EDGE ** 2 - FIXED_PROBE_EDGE ** 2);
}

export async function encodeExportSample(
  sample: ExportPreviewSample, fileOptions: EncodeOptions,
  encode: (pixels: PixelBuffer, options: EncodeOptions) => Promise<Blob>,
): Promise<{ blob: Blob; estimate: number }> {
  const { options, barPixels } = squareBars(sample, fileOptions);
  const atlas = sample.atlas ?? exportSampleAtlas(sample.tiles!);
  const atlasArea = atlas.width * atlas.height;
  const probeArea = FIXED_PROBE_EDGE * FIXED_PROBE_EDGE;
  const canProbe = atlas.width >= FIXED_PROBE_EDGE && atlas.height >= FIXED_PROBE_EDGE && atlasArea > probeArea;
  const [blob, measurement, probe, barBytes] = await Promise.all([
    sample.visible ? encode(sample.visible, options) : Promise.resolve(new Blob()),
    encode(atlas, options),
    canProbe ? encode(cropTopLeft(atlas, FIXED_PROBE_EDGE), options) : Promise.resolve(null),
    encodedBarBytes(barPixels, options, encode),
  ]);
  // WebP's independent tile boundaries add payload; the 0.96 correction is calibrated on six photographs.
  const payloadRatio = options.format === 'webp' ? 0.96 : 1;
  const area = sample.width * sample.height;
  if (!probe) return { blob, estimate: Math.round(measurement.size * payloadRatio * area / atlasArea + barBytes) };
  // Two points (probe, atlas) separate per-file bytes from per-pixel payload, so only the payload scales with area.
  const perPixel = Math.max(0, measurement.size - probe.size) / (atlasArea - probeArea);
  const fixed = Math.min(probe.size, Math.max(0, probe.size - perPixel * probeArea));
  return { blob, estimate: Math.round(fixed + Math.max(0, measurement.size - fixed) * payloadRatio * area / atlasArea + barBytes) };
}
