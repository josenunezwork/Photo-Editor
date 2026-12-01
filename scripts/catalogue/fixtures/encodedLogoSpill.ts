import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { hash } from '../identity';

// A four-row gap leaves the first product row in the mark's last JPEG block.
export function encodedLogoSpill(isolated = false, anchor: 'top-left' | 'top-right' = 'top-left') {
  const width = 401, height = 403;
  const image = { width, height, data: new Uint8Array(width * height * 4).fill(255) };
  const canvasAlpha = new Float32Array(width * height);
  const top = isolated ? 80 : 79;
  for (let y = top; y < 320; y++) {
    for (let x = 104; x < 304; x++) {
      const pixel = y * width + (anchor === 'top-right' ? width - 1 - x : x);
      const hardware = x % 13 === 0;
      const softEdge = y === top && !hardware;
      const pixelRgb = softEdge ? [231, 234, 240] : hardware ? [23, 52, 97] : [51, 85, 139];
      image.data.set([...pixelRgb, 255], pixel * 4);
      canvasAlpha[pixel] = softEdge ? 0.08 : 1;
    }
  }
  const mark = { width: 112, height: 72, data: new Uint8Array(112 * 72 * 4) };
  for (let y = 0; y < mark.height; y++) {
    for (let x = 0; x < mark.width; x++) {
      const edge = Math.min(x, y, mark.width - x - 1, mark.height - y - 1);
      mark.data.set([23, 52, 97, edge <= 2 ? 255 : 0], (y * mark.width + x) * 4);
    }
  }
  const art = encodeRgba8Png(mark);
  const digest = hash(art);
  const output = { name: 'shop', width, height };
  const options = { anchor, inset: 3, opacity: 100 } as const;
  return { image, canvasAlpha, mark, art, digest, output, options };
}
