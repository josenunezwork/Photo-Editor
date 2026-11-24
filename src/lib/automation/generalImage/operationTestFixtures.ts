import { encodeGeneralImagePixels } from './pixels';
import type { GeneralImageOperationScene } from './operationRegistry';

export const allDevOperationTestScene: GeneralImageOperationScene = {
  native: { width: 320, height: 300 }, working: { width: 320, height: 300 },
  backdrop: 'plain', subject: { x: 74, y: 36, width: 116, height: 186 }, tilt: -6,
  corners: ['bottom-right'], logoReference: true, upscale: true,
};

export function operationTestPhoto(hasMark: boolean) {
  const width = 320, height = 300;
  const pixels = new Uint8Array(width * height * 4);
  pixels.fill(255);
  for (let y = 36; y < 222; y++) for (let x = 74; x < 190; x++) {
    const variation = Math.floor((x - 74) / 25) * 6;
    pixels.set([45 + variation, 68 + variation, 110 + variation, 255], (y * width + x) * 4);
  }
  if (hasMark) {
    for (let y = 269; y < 284; y++) for (let x = 244; x < 303; x++) {
      if (x % 8 >= 1 && x % 8 <= 5) pixels.set([18, 56, 143, 255], (y * width + x) * 4);
    }
  }
  return { ...encodeGeneralImagePixels(width, height, pixels)!, id: 'source', name: 'Product', role: 'source' as const };
}
