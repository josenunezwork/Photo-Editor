import { describe, expect, it } from 'vitest';
import { subjectMatteInteriorHoleFraction } from './subjectCutoutRefinement';

const W = 120, H = 120;

/** A dark product on white whose matte encloses one small gap. Gap pixels carry JPEG-like ringing beside the dark edge. */
function scene(gap: { x: number; y: number }, ringing: readonly (readonly [number, number, number])[]) {
  const rgba = new Uint8Array(W * H * 4).fill(255);
  const alpha = new Uint8Array(W * H);
  const product = (x: number, y: number) => x >= 30 && x < 90 && y >= 20 && y < 100;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    if (product(x, y)) { rgba.set([20, 70, 100, 255], i * 4); alpha[i] = 255; }
  }
  // A 3x3 white gap inside the matte, with a few noisy pixels.
  let k = 0;
  for (let y = gap.y; y < gap.y + 3; y++) for (let x = gap.x; x < gap.x + 3; x++) {
    const i = y * W + x;
    alpha[i] = 0;
    rgba.set([...(ringing[k++ % ringing.length] ?? [253, 253, 253]), 255], i * 4);
  }
  return { rgba, alpha };
}

const RINGING = [[244, 248, 255], [245, 255, 255], [253, 252, 253], [252, 254, 252], [255, 252, 255], [250, 254, 255]] as const;

describe('interior hole fraction: backdrop gaps pinched off by the matte', () => {
  it('treats a noisy backdrop gap beside the exterior as backdrop', () => {
    // The gap sits one pixel inside the product's bottom edge, as a gap between legs pinched by the closing.
    const { rgba, alpha } = scene({ x: 50, y: 96 }, RINGING);
    expect(subjectMatteInteriorHoleFraction(W, H, alpha, rgba)).toBe(0);
  });

  it('still counts the same white patch deep inside the product (a label, not backdrop)', () => {
    const { rgba, alpha } = scene({ x: 58, y: 58 }, RINGING);
    expect(subjectMatteInteriorHoleFraction(W, H, alpha, rgba)).toBeGreaterThan(0);
  });

  it('keeps a clean deep white patch counted as backdrop exactly as before (unchanged strict rule)', () => {
    const { rgba, alpha } = scene({ x: 58, y: 58 }, [[254, 254, 254]]);
    expect(subjectMatteInteriorHoleFraction(W, H, alpha, rgba)).toBe(0);
  });
});
