/** Deterministic, allocation-bounded RGBA8 cover crop used before Studio publication. */
export interface Rgba8PixelsV1 { readonly width: number; readonly height: number; readonly pixels: Uint8Array; }

function bytesFor(width: number, height: number): number | null {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) return null;
  const pixels = width * height;
  return Number.isSafeInteger(pixels) && Number.isSafeInteger(pixels * 4) ? pixels * 4 : null;
}

/** Bilinear cover sampling at pixel centres; all arithmetic is deterministic RGBA8 rounding. */
export function coverCropRgba8V1(source: Rgba8PixelsV1, width: number, height: number, maximumBytes = 64 * 1024 * 1024): Uint8Array | null {
  const sourceBytes = bytesFor(source.width, source.height);
  const outputBytes = bytesFor(width, height);
  if (sourceBytes === null || outputBytes === null || source.pixels.byteLength !== sourceBytes || outputBytes > maximumBytes) return null;
  const scale = Math.max(width / source.width, height / source.height);
  const cropWidth = width / scale;
  const cropHeight = height / scale;
  const left = (source.width - cropWidth) / 2;
  const top = (source.height - cropHeight) / 2;
  const output = new Uint8Array(outputBytes);
  for (let y = 0; y < height; y += 1) {
    const fy = Math.min(source.height - 1, Math.max(0, top + ((y + 0.5) / scale) - 0.5)); const y0 = Math.floor(fy); const y1 = Math.min(source.height - 1, y0 + 1); const wy = fy - y0;
    for (let x = 0; x < width; x += 1) {
      const fx = Math.min(source.width - 1, Math.max(0, left + ((x + 0.5) / scale) - 0.5)); const x0 = Math.floor(fx); const x1 = Math.min(source.width - 1, x0 + 1); const wx = fx - x0;
      const to = (y * width + x) * 4;
      for (let channel = 0; channel < 4; channel += 1) { const a = source.pixels[(y0 * source.width + x0) * 4 + channel]!; const b = source.pixels[(y0 * source.width + x1) * 4 + channel]!; const c = source.pixels[(y1 * source.width + x0) * 4 + channel]!; const d = source.pixels[(y1 * source.width + x1) * 4 + channel]!; output[to + channel] = Math.round((a * (1 - wx) + b * wx) * (1 - wy) + (c * (1 - wx) + d * wx) * wy); }
    }
  }
  return output;
}
