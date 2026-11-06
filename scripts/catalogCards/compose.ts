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
export async function fittedPhoto(bytes: Buffer, fit: FitPlan): Promise<Uint8Array | null> {
  const source = await decodeSource(bytes), pixels = render(source, fit);
  const target = { id: 'well', ...fit.transform.canvas, background: 'white' as const };
  const check = checkPixels(encode(target.width, target.height, pixels), pixels, source, target, fit);
  return check.nonWhitePixels ? pixels : null;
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
