import { PNG } from 'pngjs';
import { inspectSource, decodeSource } from '../../graphicsPack/decode';
import { checkPixels, planFit, render } from '../../graphicsPack/render';
import { sha256 } from '../../graphicsPack/contract';
import { CAPS, LayoutHold, invariant, type Box } from './policy';

export function encode(width: number, height: number, data: Uint8Array): Buffer {
  const image = new PNG({ width, height });
  image.data = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  return PNG.sync.write(image, { colorType: 6, inputColorType: 6, bitDepth: 8 });
}
export function planPhoto(bytes: Buffer, expectedSha: string, well: Box) {
  invariant(Buffer.isBuffer(bytes) && bytes.length <= CAPS.photoBytes, 'photo byte cap');
  invariant(/^[a-f0-9]{64}$/u.test(expectedSha) && sha256(bytes) === expectedSha, 'photo SHA-256 mismatch');
  let source;
  try { source = inspectSource(bytes); }
  catch (error) {
    if (error instanceof Error && /^(png-|jpeg-|source-(byte|format|dimensions))/u.test(error.message)) {
      throw new LayoutHold(`photo: ${error.message}`);
    }
    throw error;
  }
  try { return planFit(source, { id: 'photo', width: well.width, height: well.height, background: 'white' }); }
  catch (error) {
    if (error instanceof Error && ['upscale-required', 'projected-frame-below-one-pixel', 'resample-work-or-memory-limit'].includes(error.message)) {
      throw new LayoutHold(`photo: ${error.message}`);
    }
    throw error;
  }
}
export async function paintPhoto(output: Buffer, width: number, bytes: Buffer, well: Box, plan: ReturnType<typeof planPhoto>): Promise<Box> {
  const source = await decodeSource(bytes), pixels = render(source, plan);
  const target = { id: 'photo', width: well.width, height: well.height, background: 'white' as const };
  checkPixels(encode(well.width, well.height, pixels), pixels, source, target, plan);
  let discernible = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if (Math.max(255 - pixels[i]!, 255 - pixels[i + 1]!, 255 - pixels[i + 2]!) >= 8) discernible++;
  }
  const placed = plan.transform.placedBox;
  const area = (placed.right - placed.left) * (placed.bottom - placed.top);
  if (discernible < Math.max(9, Math.ceil(area * 0.0001))) throw new LayoutHold('photo: insufficient visible detail on white');
  for (let y = 0; y < well.height; y++) {
    const from = y * well.width * 4, to = ((well.y + y) * width + well.x) * 4;
    output.set(pixels.subarray(from, from + well.width * 4), to);
  }
  return { x: well.x + placed.left, y: well.y + placed.top,
    width: placed.right - placed.left, height: placed.bottom - placed.top };
}
