import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageAsset } from '@/lib/automation/generalImage/types';

/** The person's mark on the photo's working grid. A stroke thinner than one working pixel still counts: the strongest value of a cell wins. */
export function onePictureMarkAsset(mask: Float32Array, documentWidth: number, documentHeight: number, width: number, height: number): GeneralImageAsset | null {
  if (mask.length !== documentWidth * documentHeight || width < 1 || height < 1) return null;
  const strongest = new Float32Array(width * height);
  const column = new Int32Array(documentWidth);
  for (let x = 0; x < documentWidth; x += 1) column[x] = Math.min(width - 1, Math.floor(x * width / documentWidth));
  for (let y = 0; y < documentHeight; y += 1) {
    const row = Math.min(height - 1, Math.floor(y * height / documentHeight)) * width;
    const from = y * documentWidth;
    for (let x = 0; x < documentWidth; x += 1) {
      const at = row + column[x]!, value = mask[from + x]!;
      if (value > strongest[at]!) strongest[at] = value;
    }
  }
  const rgba = new Uint8Array(width * height * 4);
  let marked = false;
  for (let i = 0; i < strongest.length; i += 1) {
    const alpha = Math.round(Math.min(1, strongest[i]!) * 255);
    if (alpha === 0) continue;
    marked = true;
    rgba.fill(255, i * 4, i * 4 + 3);
    rgba[i * 4 + 3] = alpha;
  }
  const pixels = marked ? encodeGeneralImagePixels(width, height, rgba) : null;
  return pixels && { ...pixels, id: 'direct-picture-mark', name: 'Marked area', role: 'mask' };
}
