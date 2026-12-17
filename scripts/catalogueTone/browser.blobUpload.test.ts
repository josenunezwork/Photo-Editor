// Process test: launches real Chromium. The tone renderer's result reaches Node as one Blob body on its own loopback
// origin (not base64 through page.evaluate), byte for byte, and other origins stay unreachable.
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { startRenderer, toneTransferStats } from './browser';

const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

/** Opaque synthetic pixels: with no operations the sRGB composite reads back the source exactly. */
function pattern(width: number, height: number): Uint8Array {
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    const x = i % width, y = Math.floor(i / width);
    rgba.set([(x * 7 + y) & 255, (y * 13) & 255, (x ^ y) & 255, 255], i * 4);
  }
  return rgba;
}

describe('catalogue tone renderer transfer', () => {
  it('posts each rendered result once as a Blob body with sha256-equal bytes and posts nothing without output', async () => {
    const renderer = await startRenderer();
    try {
      for (const [width, height] of [[64, 48], [640, 480]] as const) {
        const rgba = pattern(width, height);
        const before = toneTransferStats().blobUploads;
        const rendered = await renderer.render({ width, height, rgba }, [], true);
        expect(toneTransferStats().blobUploads - before).toBe(1);
        expect(rendered.rgba).not.toBe(rgba);
        expect(rendered.rgba?.byteLength).toBe(width * height * 4);
        expect(sha(rendered.rgba!)).toBe(sha(rgba));

        const mask = Uint8Array.from({ length: width * height }, (_, i) => (i % width) < width / 2 ? 255 : 0);
        const masked = await renderer.render({ width, height, rgba }, [], true, undefined,
          [{ id: 'subject', operations: [{ kind: 'exposure', exposureMilliEv: 500 }], mask }]);
        expect(toneTransferStats().blobUploads - before).toBe(2);
        // The masked half brightened and the other half kept its bytes: the mask arrived intact.
        const left = (width * (height >> 1) + 2) * 4, right = (width * (height >> 1) + width - 3) * 4;
        expect(masked.rgba![left]! + masked.rgba![left + 1]! + masked.rgba![left + 2]!)
          .toBeGreaterThan(rgba[left]! + rgba[left + 1]! + rgba[left + 2]!);
        expect([...masked.rgba!.subarray(right, right + 4)]).toEqual([...rgba.subarray(right, right + 4)]);

        const statsOnly = await renderer.render({ width, height, rgba }, [], false);
        expect(statsOnly.rgba).toBeNull();
        expect(statsOnly.statistics).toEqual(rendered.statistics);
        expect(toneTransferStats().blobUploads - before).toBe(2);
      }
    } finally {
      await renderer.close();
    }
  }, 120_000);
});
