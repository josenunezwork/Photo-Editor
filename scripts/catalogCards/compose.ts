import { PNG } from 'pngjs';
import { decodeSource } from '../graphicsPack/decode';
import { render, checkPixels, decodedOutput, type FitPlan } from '../graphicsPack/render';
import { requireThat, type Rect } from './contract';
import type { MasterRaster } from './upstream';

export function whiteWell(master: MasterRaster, box: Rect): void {
  requireThat(box.x + box.width <= master.width && box.y + box.height <= master.height, 'box-outside-card');
  for (let y = box.y; y < box.y + box.height; y++) for (let x = box.x; x < box.x + box.width; x++) {
    const i = (y * master.width + x) * 4;
    requireThat(master.data[i] === 255 && master.data[i + 1] === 255 && master.data[i + 2] === 255
      && master.data[i + 3] === 255, 'entire-original-well-must-be-opaque-white');
  }
}
export function encode(width: number, height: number, data: Uint8Array): Buffer {
  const image = new PNG({ width, height }); image.data = Buffer.from(data);
  return PNG.sync.write(image, { colorType: 6, inputColorType: 6, bitDepth: 8 });
}
export async function fittedPhoto(bytes: Buffer, fit: FitPlan, metrics?: (value: { discernible: number; nonWhite: number; maxDeficit: number; total: number }) => void): Promise<Uint8Array | null> {
  const source = await decodeSource(bytes), pixels = render(source, fit);
  const target = { id: 'well', ...fit.transform.canvas, background: 'white' as const };
  const check = checkPixels(encode(target.width, target.height, pixels), pixels, source, target, fit);
  let discernible = 0, maxDeficit = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const deficit = Math.max(255 - pixels[i]!, 255 - pixels[i + 1]!, 255 - pixels[i + 2]!);
    maxDeficit = Math.max(maxDeficit, deficit);
    if (deficit >= 8) discernible++;
  }
  metrics?.({ discernible, nonWhite: check.nonWhitePixels, maxDeficit, total: pixels.length / 4 });
  return check.nonWhitePixels && discernible >= 9 ? pixels : null;
}
export function compose(master: MasterRaster, pixels: Uint8Array, box: Rect, fit: FitPlan): { png: Buffer; pixels: Buffer } {
  whiteWell(master, box);
  const expected = Buffer.from(master.data), placed = fit.transform.placedBox;
  for (let y = 0; y < box.height; y++) for (let x = 0; x < box.width; x++) {
    if (x + 0.5 < placed.left || x + 0.5 >= placed.right || y + 0.5 < placed.top || y + 0.5 >= placed.bottom) continue;
    const from = (y * box.width + x) * 4, to = ((box.y + y) * master.width + box.x + x) * 4;
    for (let c = 0; c < 4; c++) expected[to + c] = pixels[from + c]!;
  }
  const png = encode(master.width, master.height, expected);
  const decoded = decodedOutput(png, { id: 'card', width: master.width, height: master.height, background: 'white' });
  requireThat(decoded.equals(expected), 'composed-pixel-mismatch');
  for (let y = 0; y < master.height; y++) for (let x = 0; x < master.width; x++) {
    if (x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height) continue;
    const i = (y * master.width + x) * 4;
    for (let c = 0; c < 4; c++) requireThat(decoded[i + c] === master.data[i + c], 'outside-well-pixel-mismatch');
  }
  return { png, pixels: decoded };
}

export function thumbnailName(output: string): string { return `thumb-${output}`; }
export function thumbnailDimensions(sourceWidth: number, sourceHeight: number): { width: number; height: number } {
  const scale = Math.min(1, 320 / Math.max(sourceWidth, sourceHeight));
  return { width: Math.max(1, Math.round(sourceWidth * scale)), height: Math.max(1, Math.round(sourceHeight * scale)) };
}
export function thumbnail(png: Buffer): Buffer {
  const source = PNG.sync.read(png);
  const { width, height } = thumbnailDimensions(source.width, source.height);
  const pixels = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const x0 = Math.floor(x * source.width / width), x1 = Math.floor((x + 1) * source.width / width);
    const y0 = Math.floor(y * source.height / height), y1 = Math.floor((y + 1) * source.height / height);
    let red = 0, green = 0, blue = 0, alpha = 0;
    for (let sy = y0; sy < y1; sy++) for (let sx = x0; sx < x1; sx++) {
      const i = (sy * source.width + sx) * 4;
      red += source.data[i]!; green += source.data[i + 1]!; blue += source.data[i + 2]!; alpha += source.data[i + 3]!;
    }
    const count = (x1 - x0) * (y1 - y0), out = (y * width + x) * 4;
    pixels[out] = Math.round(red / count); pixels[out + 1] = Math.round(green / count);
    pixels[out + 2] = Math.round(blue / count); pixels[out + 3] = Math.round(alpha / count);
  }
  return encode(width, height, pixels);
}
