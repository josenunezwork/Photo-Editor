import { describe, expect, it } from 'vitest';

import { findSpots, readMarks } from './portraitSpots';
import { lookAtSkin, shineOf, type PhotoPixels } from './portraitTones';

const SIZE = 320, MIDDLE = SIZE / 2;

/** A round face on clear ground, with a pale shine in its middle, a red spot to the left and a brown mole to the right. */
function face(): { readonly photo: PhotoPixels; readonly coverage: Float32Array } {
  const data = new Uint8Array(SIZE * SIZE * 4), coverage = new Float32Array(SIZE * SIZE);
  for (let y = 0, i = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE; x += 1, i += 1) {
    if (Math.hypot(x - MIDDLE, y - MIDDLE) > 120) continue;
    const isAt = (cx: number) => Math.hypot(x - cx, y - 200) < 4, shine = 60 * Math.exp(-(((x - MIDDLE) / 18) ** 2 + ((y - 120) / 18) ** 2));
    const [r, g, b] = isAt(110) ? [196, 100, 92] : isAt(210) ? [120, 82, 60] : [200 + shine * 0.7, 152 + shine, 128 + shine];
    data.set([r, g, b, 255], i * 4);
    coverage[i] = 1;
  }
  return { photo: { width: SIZE, height: SIZE, data }, coverage };
}

describe('Touch Up Portrait', () => {
  const { coverage, photo } = face();
  const look = lookAtSkin(photo, { coverage, face: 220, height: SIZE, width: SIZE })!;

  it('takes shine down and leaves the clear ground of a cut-out clear', () => {
    const { most, picture: { columns, data, x, y } } = shineOf(look);
    expect(most).toBeGreaterThan(0.1);
    const covered = Array.from({ length: data.length / 4 }, (_, i) => i).filter((i) => data[i * 4 + 3]);
    expect(covered.length).toBeGreaterThan(100);
    // At this size one pixel of the picture is one of the photo.
    expect(look.step).toBe(1);
    expect(covered.filter((i) => photo.data[((y + Math.floor(i / columns)) * SIZE + x + (i % columns)) * 4 + 3] !== 255)).toEqual([]);
  });

  it('marks a red spot by itself, and leaves a mole to the person', () => {
    const spots = findSpots(readMarks(look));
    expect(spots).toHaveLength(1);
    expect(Math.hypot(spots[0]!.x - 110, spots[0]!.y - 200)).toBeLessThan(4);
  });
});
