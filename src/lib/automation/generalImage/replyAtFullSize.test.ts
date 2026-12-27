import { describe, expect, it } from 'vitest';
import type { RgbaImage } from '@/lib/marketplace/types';
import { renderOwnDetail } from './replyAtFullSize';

type Color = readonly [number, number, number];

const WIDE = 480, HIGH = 360, BY = 3;

function draw(at: (x: number, y: number) => Color): RgbaImage {
  const data = new Uint8Array(WIDE * HIGH * 4);
  for (let y = 0, i = 0; y < HIGH; y += 1) for (let x = 0; x < WIDE; x += 1, i += 4) data.set([...at(x, y), 255], i);
  return { width: WIDE, height: HIGH, data };
}

/** The small copy a model is sent and paints. */
function small({ data }: RgbaImage): RgbaImage {
  const width = WIDE / BY, height = HIGH / BY, out = new Uint8Array(width * height * 4);
  for (let y = 0, i = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, i += 4) for (let c = 0; c < 4; c += 1) {
    let sum = 0;
    for (let dy = 0; dy < BY; dy += 1) for (let dx = 0; dx < BY; dx += 1) sum += data[((y * BY + dy) * WIDE + x * BY + dx) * 4 + c]!;
    out[i + c] = Math.round(sum / BY ** 2);
  }
  return { width, height, data: out };
}

const everywhere = () => new Uint8Array(WIDE * HIGH).fill(255);
const green = ({ data }: RgbaImage, x: number, y: number) => data[(y * WIDE + x) * 4 + 1]!;
/** Cloth: folds a small copy still shows, and threads one pixel wide that it cannot. */
const cloth = (x: number, y: number) => 120 + 45 * Math.sin(x / 17) * Math.cos(y / 23) + (x % 2 === 0 ? 14 : -14);

describe('a reply carried to the size of the photo', () => {
  it('gives a cloth its new color and keeps every thread, which the small reply no longer has', () => {
    const photo = draw((x, y) => { const v = cloth(x, y); return [v, v, v]; }), wished = draw((x, y) => { const v = cloth(x, y); return [v * 0.5, v * 0.7, v * 1.1]; });
    const out = renderOwnDetail({ photo, cover: everywhere(), before: small(photo), after: small(wished), grain: null });
    let off = 0, threads = 0, count = 0;
    for (let y = 40; y < HIGH - 40; y += 7) for (let x = 40; x < WIDE - 40; x += 2, count += 1) {
      off += Math.abs(green(out, x, y) - green(wished, x, y));
      threads += green(out, x, y) - green(out, x + 1, y);
    }
    expect(off / count).toBeLessThan(3);
    // 28 levels in the photo, 0.7 of them in the new color; the reply enlarged has none.
    expect(threads / count).toBeGreaterThan(15);
  });

  it('shows nothing of a thing that was taken away, and leaves alone what the reply does not cover', () => {
    const wall: Color = [180, 176, 170], inside = (x: number, y: number) => x >= 180 && x < 300 && y >= 120 && y < 240;
    const photo = draw((x, y) => (inside(x, y) ? [(x >> 3) % 2 ? 60 : 110, 50, 40] : wall)), cover = everywhere().map((_, i) => (i % WIDE < WIDE / 8 ? 0 : 255));
    const out = renderOwnDetail({ photo, cover, before: small(photo), after: small(draw(() => wall)), grain: null });
    let most = 0;
    for (let y = 0; y < HIGH; y += 1) for (let x = WIDE / 8; x < WIDE; x += 1) most = Math.max(most, Math.abs(green(out, x, y) - wall[1]));
    expect(most).toBeLessThanOrEqual(4);
    expect(out.data[3]).toBe(0);
  });
});
