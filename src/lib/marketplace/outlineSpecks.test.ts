import { describe, expect, it } from 'vitest';
import { dropOutlineSpecks } from './outlineSpecks';

function fill(mask: Uint8Array, width: number, x0: number, y0: number, w: number, h: number, value = 255): void {
  for (let y = y0; y < y0 + h; y += 1) for (let x = x0; x < x0 + w; x += 1) mask[y * width + x] = value;
}

const W = 400, H = 300;
/** A 100x100 product (area 10,000) in the middle of a 400x300 frame. */
function product(): Uint8Array {
  const mask = new Uint8Array(W * H);
  fill(mask, W, 150, 100, 100, 100);
  return mask;
}

describe('dropOutlineSpecks', () => {
  it('drops a small detached speck and its faint fringe, keeping the product', () => {
    const mask = product();
    fill(mask, W, 20, 20, 5, 5); // 25 px: 0.25% of the product, far away
    mask[19 * W + 22] = 20; // faint fringe pixel touching the speck
    const result = dropOutlineSpecks(mask, W, H);
    expect(result.dropped).toBe(1);
    expect(result.droppedArea).toBe(25);
    expect(result.mask).not.toBe(mask);
    expect(result.mask[22 * W + 22]).toBe(0);
    expect(result.mask[19 * W + 22]).toBe(0);
    expect(result.mask[150 * W + 200]).toBe(255);
    expect(result.mask.reduce((s, v) => s + (v ? 1 : 0), 0)).toBe(10_000);
    // The input is not changed.
    expect(mask[22 * W + 22]).toBe(255);
  });

  it('keeps a detached part of 3% of the product', () => {
    const mask = product();
    fill(mask, W, 20, 20, 15, 20); // 300 px = 3%
    const result = dropOutlineSpecks(mask, W, H);
    expect(result.mask).toBe(mask);
    expect(result.dropped).toBe(0);
  });

  it('keeps a small fragment 2 px from the product (an edge fragment, not a speck)', () => {
    const mask = product();
    fill(mask, W, 252, 140, 10, 10); // 1%, 2 px right of the product's edge at x = 249
    const result = dropOutlineSpecks(mask, W, H);
    expect(result.mask).toBe(mask);
  });

  it('refuses when a candidate touches the frame', () => {
    const mask = product();
    fill(mask, W, 20, 20, 5, 5);
    fill(mask, W, 0, 280, 4, 4);
    const result = dropOutlineSpecks(mask, W, H);
    expect(result.mask).toBe(mask);
    expect(result.dropped).toBe(0);
  });

  it('refuses when the specks together exceed 0.5% of the product', () => {
    const mask = product();
    // Each under 2% (200 px), together 85 px > 0.5% (50 px).
    fill(mask, W, 20, 20, 7, 7);
    fill(mask, W, 40, 250, 6, 6);
    const result = dropOutlineSpecks(mask, W, H);
    expect(result.mask).toBe(mask);
    expect(result.dropped).toBe(0);
  });

  it('returns the same instance with no pieces or one piece', () => {
    const empty = new Uint8Array(W * H);
    expect(dropOutlineSpecks(empty, W, H).mask).toBe(empty);
    const one = product();
    expect(dropOutlineSpecks(one, W, H).mask).toBe(one);
    // Faint pixels under alpha 31 are not pieces.
    const faint = product();
    fill(faint, W, 20, 20, 5, 5, 30);
    expect(dropOutlineSpecks(faint, W, H).mask).toBe(faint);
  });

  it('labels a 4000x3000 outline within budget', () => {
    const width = 4000, height = 3000, mask = new Uint8Array(width * height);
    fill(mask, width, 800, 500, 2400, 2000);
    fill(mask, width, 100, 100, 20, 20);
    const start = performance.now();
    const result = dropOutlineSpecks(mask, width, height);
    const ms = performance.now() - start;
    expect(result.dropped).toBe(1);
    console.info(`dropOutlineSpecks 4000x3000: ${ms.toFixed(1)} ms`);
    // Loose bound so a busy machine does not flake; the report quotes the measured figure.
    expect(ms).toBeLessThan(1000);
  });
});
