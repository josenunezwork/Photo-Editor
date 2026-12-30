import { afterEach, describe, expect, it, vi } from 'vitest';

import { BY_GROUND, PLAIN_DOUBT } from './byGround';
import { knowPhoto } from './photoFacts';
import { plainAside } from './plainAside';
import { cutOnPlainGround, plainTry } from './plainCut';
import type { Pixels } from './types';

const W = 200, H = 200, GROUND = [246, 245, 243] as const, BODY = [40, 70, 120] as const;
/** A dark box with a thin leg, a hole through it, and a soft shadow under it, on a light ground. */
const photo: Pixels = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4).fill(255) }, box = new Uint8Array(W * H), leg = new Uint8Array(W * H), hole = new Uint8Array(W * H);
for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
  const p = y * W + x, shade = 1 - 0.3 * Math.max(0, 1 - Math.hypot((x - 130) / 60, (y - 150) / 22));
  hole[p] = Number(x >= 80 && x < 100 && y >= 70 && y < 90); box[p] = Number(x >= 60 && x < 120 && y >= 50 && y < 120 && !hole[p]); leg[p] = Number(x >= 100 && x < 103 && y >= 120 && y < 160);
  photo.data.set(box[p] || leg[p] ? BODY : GROUND.map((level) => level * shade), p * 4);
}
/** The finder saw the box alone, three pixels too large. */
const seen = Uint8Array.from(box, (_, p) => { const x = p % W, y = (p - x) / W; return x >= 57 && x < 123 && y >= 47 && y < 123 && !hole[p] ? 255 : 0; });

describe('a cut on a plain ground', () => {
  const { cover, faint, made, shade: old } = cutOnPlainGround(photo, seen)!;
  it('gives back a thin part that the finder lost, and leaves the shadow and the holes', () => {
    expect(cover[140 * W + 101]).toBe(255); expect(cover[80 * W + 90]).toBe(0); expect(cover[150 * W + 140]).toBe(0); expect(cover[135 * W + 125]).toBe(0); expect(faint).toBe(0); expect(old).toBeLessThan(0.05);
  });
  it('takes no old ground along, and laid on it gives the photo again', () => {
    expect(cover[80 * W + 58]).toBe(0); expect(cover[80 * W + 60]).toBe(255);
    let off = 0;
    for (let y = 0; y < made.pixels.height; y += 1) for (let x = 0; x < made.pixels.width; x += 1) {
      const at = (y * made.pixels.width + x) * 4, p = (y + made.top) * W + x + made.left, a = made.pixels.data[at + 3]! / 255;
      if (a > 0) for (let c = 0; c < 3; c += 1) off = Math.max(off, Math.abs(made.pixels.data[at + c]! * a + GROUND[c]! * (1 - a) - photo.data[p * 4 + c]!));
    }
    expect(off).toBeLessThan(4);
  });
  it('doubts a shadow with a hard edge that would come back as a part of the thing', () => {
    const hard: Pixels = { ...photo, data: photo.data.slice() };
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) { const p = y * W + x; if (!box[p] && !leg[p]) hard.data.set(GROUND.map((level) => (y >= 120 && y < 132 && x >= 64 && x < 124 ? level * 0.7 : level)), p * 4); }
    expect(cutOnPlainGround(hard, seen)!.shade).toBeGreaterThan(0.5);
  });
  it('says nothing on a ground that is not plain', () => {
    const busy: Pixels = { ...photo, data: photo.data.map((value, at) => (at % 4 === 3 ? value : Math.floor((at % (W * 4)) / 40) % 2 ? value >> 1 : value)) };
    expect(cutOnPlainGround(busy, seen)).toBeNull();
  });
  it('is what a second try of a set takes, and without it the cut stays doubted', async () => {
    const again = (plain?: typeof plainAside) => knowPhoto('a.png', 'a', photo, seen, { even: true }, undefined, plain);
    expect((await again((...all) => Promise.resolve(plainTry(...all)))).facts).toMatchObject({ not: null, doubt: PLAIN_DOUBT });
    // Here no worker can start.
    expect((await again()).facts.doubt).toBe(BY_GROUND);
  });
});

describe('the worker of its own', () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  it('is ended when it breaks, and there is no second cut then', async () => {
    const terminate = vi.fn();
    vi.stubGlobal('Worker', class { onerror: ((event: Event) => void) | null = null; terminate = terminate; postMessage(): void { this.onerror?.(new Event('error', { cancelable: true })); } });
    expect(await plainAside(photo, seen)).toBeNull();
    expect(terminate).toHaveBeenCalledTimes(1);
  });
});
