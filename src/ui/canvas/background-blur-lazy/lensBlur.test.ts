import { describe, expect, it } from 'vitest';

import type { BlurPhoto, Depth } from './groundLine';
import { readBackground, softBackground } from './lensBlur';

const WIDTH = 240, HEIGHT = 160, goOn = () => Promise.resolve(true);

/** A red disc before gray and white stripes. */
function redDisc(): BlurPhoto {
  const rgba = new Uint8Array(WIDTH * HEIGHT * 4), sharp = new Uint8Array(WIDTH * HEIGHT);
  for (let y = 0, at = 0; y < HEIGHT; y += 1) for (let x = 0; x < WIDTH; x += 1, at += 1) {
    const isThing = Math.hypot(x - 120, y - 80) < 40, stripe = x % 24 < 12 ? 90 : 200;
    rgba.set(isThing ? [220, 20, 20, 255] : [stripe, stripe, stripe, 255], at * 4);
    sharp[at] = isThing ? 255 : 0;
  }
  return { width: WIDTH, height: HEIGHT, rgba, sharp };
}

describe('the soft background', () => {
  it('leaves every pixel of the thing alone and takes none of its color', async () => {
    const photo = redDisc(), everythingFar: Depth = { ground: null };
    const layer = (await softBackground(readBackground(photo)!, everythingFar, 1, goOn))!;
    let stripes = 0;
    for (let at = 0; at < photo.sharp.length; at += 1) {
      const [red, green, blue, alpha] = layer.subarray(at * 4, at * 4 + 4) as unknown as [number, number, number, number];
      if (photo.sharp[at]) expect(alpha).toBe(0);
      else if (alpha) { stripes += 1; expect(Math.max(Math.abs(red - green), Math.abs(red - blue))).toBeLessThanOrEqual(3); }
    }
    expect(stripes).toBeGreaterThan(WIDTH * HEIGHT / 2);
  });

  it('gives nothing when it is stopped, and nothing for a photo without a background', async () => {
    const photo = redDisc();
    expect(await softBackground(readBackground(photo)!, { ground: null }, 1, () => Promise.resolve(false))).toBeNull();
    expect(readBackground({ ...photo, sharp: new Uint8Array(WIDTH * HEIGHT).fill(255) })).toBeNull();
  });
});
