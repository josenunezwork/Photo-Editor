import { expect, it } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { createPrepareMarkGuard } from './prepareMarkGuard';

function productWithOutlinedArtwork(separateClusters: boolean) {
  const width = 320, height = 280;
  const data = new Uint8Array(width * height * 4).fill(255);
  function paint(x: number, y: number, w: number, h: number, rgb: readonly number[]) {
    for (let row = y; row < y + h; row++) for (let col = x; col < x + w; col++) {
      data.set(rgb, (row * width + col) * 4);
    }
  }
  paint(30, 45, 260, 190, [132, 145, 172, 255]);
  for (let glyph = 0; glyph < 8; glyph++) {
    const x = 48 + 14 * glyph + (glyph < 4 ? 0 : separateClusters ? 85 : 5);
    paint(x, 178, 12, 11, [24, 24, 24, 255]);
    paint(x + 3, 180, 6, 7, [255, 255, 255, 255]);
  }
  return encodeRgba8Png({ width, height, data });
}

it('does not join widely separated packaging details into an outlined caption', async () => {
  const guard = createPrepareMarkGuard(1);
  await expect(guard.inspect(productWithOutlinedArtwork(true))).resolves.toEqual([]);
});

it('holds an actual outlined caption even when every glyph is inside the product', async () => {
  const guard = createPrepareMarkGuard(1);
  await expect(guard.inspect(productWithOutlinedArtwork(false))).resolves.toMatchObject([{
    stage: 'qc', reason: 'overlay-text', evidence: { kinds: ['outlined-caption'] },
  }]);
});
