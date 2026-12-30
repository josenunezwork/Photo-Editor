import { describe, expect, it } from 'vitest';

import { wholePart } from '@/lib/automation/askChain/part';
import { blank } from '@/lib/automation/askChain/picture';
import { roomy } from '@/lib/automation/askChain/shown';
import type { Box, Pixels } from '@/lib/automation/askChain/types';

import { sentWindow, withoutFrame } from './aroundPaint';

const sizeOf = ({ bottom, left, right, top }: Box) => ({ width: right - left, height: bottom - top });

/** Soft ground; with a dark sticker at the upper edge, and with a white frame. */
function scene({ frame = 0, hasSticker = false }: { frame?: number; hasSticker?: boolean } = {}): Pixels {
  const out = blank(200, 160);
  for (let y = 0; y < 160; y += 1) for (let x = 0; x < 200; x += 1) {
    const isFrame = x < frame || y < frame || x >= 200 - frame || y >= 160 - frame, light = isFrame ? 255 : hasSticker && x >= 100 && x < 130 && y < 30 ? 20 : 100 + x / 4 + y / 8;
    out.data.set([light, light, light, 255], (y * 200 + x) * 4);
  }
  return out;
}
function mostApart(one: Pixels, other: Pixels): number {
  let most = 0;
  one.data.forEach((value, at) => { most = Math.max(most, Math.abs(value - other.data[at]!)); });
  return most;
}

describe('what is sent for one place', () => {
  it('shows a small place at the edge with enough around it, where today a stamp of 140 pixels is sent', () => {
    const photo = { width: 4000, height: 3000 }, sticker = { left: 3900, top: 1500, right: 3960, bottom: 1560 };
    expect(sizeOf(roomy(sticker, photo, 0.5))).toEqual({ width: 140, height: 140 });
    expect(sentWindow(sticker, photo)).toEqual({ left: 3488, top: 1274, right: 4000, bottom: 1786 });
  });

  it('slides aside so that the thing beside the place is not sliced', () => {
    const photo = { width: 3000, height: 2000 }, place = { left: 1400, top: 900, right: 1500, bottom: 1000 }, jar = { left: 1650, top: 850, right: 1850, bottom: 1050 };
    expect(sentWindow(place, photo)).toEqual({ left: 1194, top: 694, right: 1706, bottom: 1206 });
    expect(sentWindow(place, photo, [jar])).toEqual({ left: 1138, top: 694, right: 1650, bottom: 1206 });
  });

  it('has a shape the model draws in, so that nothing is squeezed', () => {
    const photo = { width: 4000, height: 3000 }, place = { left: 1500, top: 1400, right: 2400, bottom: 1600 }, now = sizeOf(sentWindow(place, photo)), today = sizeOf(roomy(place, photo, 0.5));
    expect(wholePart(now)?.size).toEqual(now);
    expect(wholePart(today)?.size).not.toEqual(today);
  });
});

describe('a frame nobody asked for', () => {
  it('goes, and under it stands the photo, but not the sticker that was taken off', () => {
    const got = withoutFrame(scene({ frame: 6 }), scene({ hasSticker: true }), 'Take the sticker off.');
    expect(got?.inside).toEqual({ left: 7, top: 7, right: 193, bottom: 153 });
    expect(mostApart(scene({ frame: 6 }), scene())).toBeGreaterThan(100);
    expect(mostApart(got!.picture, scene())).toBeLessThanOrEqual(3);
  });

  it('leaves alone a drawing without one, one that was asked for, and one the photo has', () => {
    expect(withoutFrame(scene(), scene({ hasSticker: true }), 'Take the sticker off.')).toBeNull();
    expect(withoutFrame(scene({ frame: 6 }), scene(), 'Put a white border around it.')).toBeNull();
    expect(withoutFrame(scene({ frame: 6 }), scene({ frame: 6 }), 'Take the sticker off.')).toBeNull();
  });
});
