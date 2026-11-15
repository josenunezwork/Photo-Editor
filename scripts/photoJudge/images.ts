import { PNG } from 'pngjs';
import type { PixelImage } from './metrics';
/** Report thumbnails only; the editor's WebGL renderer supplies the photo pixels. */
export function thumbnail(bytes: Buffer, edge = 512, aspect?: { width: number; height: number }): PixelImage & { png: Buffer } {
  const source = PNG.sync.read(bytes), scale = Math.min(1, edge / Math.max(source.width, source.height));
  const targetScale = aspect ? edge / Math.max(aspect.width, aspect.height) : scale;
  const width = Math.max(1, Math.round((aspect?.width ?? source.width) * targetScale)), height = Math.max(1, Math.round((aspect?.height ?? source.height) * targetScale));
  const out = new PNG({ width, height });
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const sx = Math.min(source.width - 1, (x + .5) * source.width / width - .5), sy = Math.min(source.height - 1, (y + .5) * source.height / height - .5);
    const x0 = Math.max(0, Math.floor(sx)), y0 = Math.max(0, Math.floor(sy));
    const x1 = Math.min(source.width - 1, x0 + 1), y1 = Math.min(source.height - 1, y0 + 1), fx = Math.max(0, sx - x0), fy = Math.max(0, sy - y0);
    for (let c = 0; c < 4; c++) out.data[(y * width + x) * 4 + c] = Math.round(
      source.data[(y0 * source.width + x0) * 4 + c]! * (1 - fx) * (1 - fy) + source.data[(y0 * source.width + x1) * 4 + c]! * fx * (1 - fy)
      + source.data[(y1 * source.width + x0) * 4 + c]! * (1 - fx) * fy + source.data[(y1 * source.width + x1) * 4 + c]! * fx * fy);
  }
  return { width, height, data: out.data, png: PNG.sync.write(out) };
}
