import { describe, expect, it } from 'vitest';
import { askSetCropPlacement } from './askSetTilePure';

const W = 240, H = 320;
/** A dim phone photo: a brown thing on beige ground that gets darker downward, in a frame of 3000 by 4000. */
function placementOf(thing: readonly [left: number, top: number, right: number, bottom: number], degrees: number, grain = 0) {
  const data = new Uint8Array(W * H * 4).fill(255);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const inside = x >= thing[0] && x < thing[2] && y >= thing[1] && y < thing[3];
    const light = (inside ? 1 : 1 - y / H / 4) + (Math.floor(x / 6) + Math.floor(y / 6)) % 2 * grain;
    data.set((inside ? [96, 48, 26] : [128, 118, 92]).map(value => Math.round(value * light)), (y * W + x) * 4);
  }
  return askSetCropPlacement({
    workingWidth: W, workingHeight: H, workingRgba: data, sourceSize: { width: 3000, height: 4000 },
    geometry: { subject: null, straighten: { confident: true, angleMillidegrees: degrees * 1000 } },
    operations: [{ kind: 'straighten', angleMillidegrees: degrees * 1000 }],
  } as unknown as Parameters<typeof askSetCropPlacement>[0]);
}

describe('a straightened photo in a set', () => {
  it('says that the turn cuts the product, though no crop was asked for', () => {
    // Its foot stands near the lower edge, which a turn of 8 degrees trims.
    expect(placementOf([80, 60, 170, 306], 8)).toBe('product-cut');
    // It runs out of the photo on the right, as the handle of a mug does.
    expect(placementOf([90, 130, W, 190], 6)).toBe('product-cut');
  });

  it('says nothing of a product that stays whole, or on ground too grainy to tell', () => {
    expect(placementOf([80, 90, 160, 230], 8)).toBeNull();
    expect(placementOf([80, 60, 170, 306], 8, 0.5)).toBeNull();
  });
});
