import type { EncodeOptions, ExportFormat, PixelBuffer } from './encode';

/** Stratified tiles keep sky, edges and foreground represented without downsampling texture. */
export function exportSampleRects(width: number, height: number, format?: ExportFormat) {
  const edge = Math.min(format === 'png' ? 128 : 256, width, height);
  const grid = format === 'png' ? 4 : 6;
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
  visible: PixelBuffer;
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

export async function encodeExportSample(
  sample: ExportPreviewSample, options: EncodeOptions,
  encode: (pixels: PixelBuffer, options: EncodeOptions) => Promise<Blob>,
): Promise<{ blob: Blob; estimate: number }> {
  const atlas = sample.atlas ?? exportSampleAtlas(sample.tiles!);
  const [blob, measurement] = await Promise.all([encode(sample.visible, options), encode(atlas, options)]);
  // WebP's independent tile boundaries add payload; the 0.96 correction is calibrated on six photographs.
  const payloadRatio = options.format === 'webp' ? 0.96 : 1;
  return { blob, estimate: Math.round(measurement.size * payloadRatio * sample.width * sample.height / (atlas.width * atlas.height)) };
}
