import { decodeSource } from '../../graphicsPack/decode';
import { checkDiskPixels, decodedOutput, oraclePixel } from '../../graphicsPack/render';
import { checkDetail, type planPhoto } from './photo';
import { invariant, overlaps, type Box } from './policy';
import type { Design } from './design';
import type { RenderedChannel } from '../types';

/** Recheck current geometry, opaque output, padding, visible detail and the ordinary nine source samples. */
export async function checkReused(bytes: Buffer, photo: Buffer, design: Design, fit: ReturnType<typeof planPhoto>,
  photoBox: Box, textBoxes: Record<string, Box>, previous: Pick<RenderedChannel, 'photoBox' | 'textBoxes'>): Promise<void> {
  invariant(JSON.stringify(previous.photoBox) === JSON.stringify(photoBox)
    && Object.keys(previous.textBoxes).sort().join(',') === Object.keys(textBoxes).sort().join(',')
    && Object.entries(textBoxes).every(([name, box]) => JSON.stringify(previous.textBoxes[name]) === JSON.stringify(box)), 'reused geometry differs from current fit');
  const all = [photoBox, ...Object.values(textBoxes)];
  for (const [i, box] of all.entries()) invariant(!all.slice(i + 1).some(other => overlaps(box, other)), 'actual ink overlap');
  const decoded = decodedOutput(bytes, { id: 'reused', width: design.width, height: design.height, background: 'white' });
  const well = design.photo, pixels = Buffer.allocUnsafe(well.width * well.height * 4);
  for (let y = 0; y < well.height; y++) {
    const start = ((well.y + y) * design.width + well.x) * 4;
    decoded.copy(pixels, y * well.width * 4, start, start + well.width * 4);
  }
  checkDiskPixels(pixels, { id: 'photo', width: well.width, height: well.height, background: 'white' }, fit);
  checkDetail(pixels, fit);
  const source = await decodeSource(photo), box = fit.transform.placedBox;
  const xs = [Math.ceil(box.left), Math.floor((box.left + box.right) / 2), Math.max(0, Math.ceil(box.right - 0.5) - 1)];
  const ys = [Math.ceil(box.top), Math.floor((box.top + box.bottom) / 2), Math.max(0, Math.ceil(box.bottom - 0.5) - 1)];
  for (const y of ys) for (const x of xs) {
    const expected = oraclePixel(source, fit.transform, x, y), offset = (y * well.width + x) * 4;
    for (let c = 0; c < 3; c++) invariant(Math.abs(pixels[offset + c]! - expected[c]!) <= 1, 'reused photo oracle mismatch');
  }
}
