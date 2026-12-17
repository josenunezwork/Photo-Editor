import { describe, expect, it } from 'vitest';
import { deriveClassicalSubject, deriveLocalSubjectEvidence, setAsideCornerMarkPieces } from './methodLocalSubject';

// A detached corner badge below the significant-piece share (2% of the product) is set aside on a Look that sets
// corner marks aside, instead of staying uncounted in the matte. Synthetic pixels only.
const W = 400, H = 300;
// Product 120x190 = 22,800 px; the frame is 120,000 px, so the 0.2%-of-frame floor is 240 px.
const PRODUCT = { x: 140, y: 60, w: 120, h: 190 } as const;

function photo() {
  const rgba = new Uint8Array(W * H * 4).fill(255);
  return { width: W, height: H, rgba };
}
function paint(p: ReturnType<typeof photo>, x0: number, y0: number, w: number, h: number, rgb: readonly [number, number, number]) {
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) p.rgba.set([...rgb, 255], (y * W + x) * 4);
}
function maskRect(x0: number, y0: number, w: number, h: number, mask = new Uint8Array(W * H)) {
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) mask[y * W + x] = 255;
  return mask;
}
const productMask = () => maskRect(PRODUCT.x, PRODUCT.y, PRODUCT.w, PRODUCT.h);
const studio = (badge?: { x: number; y: number; w: number; h: number }) => {
  const p = photo();
  paint(p, PRODUCT.x, PRODUCT.y, PRODUCT.w, PRODUCT.h, [40, 70, 110]);
  if (badge) paint(p, badge.x, badge.y, badge.w, badge.h, [200, 30, 40]);
  return p;
};
const at = (alpha: Uint8Array, x: number, y: number) => alpha[y * W + x]!;

// 18x19 = 342 px = 1.50% of the product; 21x21 = 441 px = 1.93%.
const SIZES = [{ label: '1.5%', w: 18, h: 19 }, { label: '1.9%', w: 21, h: 21 }] as const;
const corners = (w: number, h: number) => [
  { label: 'top-left', x: 10, y: 10 }, { label: 'top-right', x: W - 10 - w, y: 10 },
  { label: 'bottom-left', x: 10, y: H - 10 - h }, { label: 'bottom-right', x: W - 10 - w, y: H - 10 - h },
];

describe('a detached corner badge under 2% of the product is set aside', () => {
  for (const size of SIZES) for (const corner of corners(size.w, size.h)) {
    it(`classical route: ${size.label} badge ${corner.label}`, () => {
      const badge = { x: corner.x, y: corner.y, w: size.w, h: size.h };
      const evidence = deriveClassicalSubject(studio(badge), false, null, undefined, undefined, true).evidence;
      expect(evidence.reason).toBeNull();
      expect(evidence.cornerMarksSetAside).toBe(1);
      expect(at(evidence.alpha!, badge.x + (badge.w >> 1), badge.y + (badge.h >> 1))).toBe(0);
      expect(at(evidence.alpha!, 200, 150)).toBe(255);
      // Before: the same photo kept the badge in the matte (a keep Look still does).
      const kept = deriveClassicalSubject(studio(badge)).evidence;
      expect(kept.cornerMarksSetAside).toBeUndefined();
      expect(at(kept.alpha!, badge.x + (badge.w >> 1), badge.y + (badge.h >> 1))).toBeGreaterThan(0);
    });
  }

  it('admitted-matte route sets the same badge aside', () => {
    const badge = { x: 10, y: 10, w: 21, h: 21 };
    const mask = maskRect(badge.x, badge.y, badge.w, badge.h, productMask());
    const evidence = deriveLocalSubjectEvidence(studio(badge), { alpha: mask, confidence: 0.99, reason: null, route: 'local-object-model', borderContact: 0 }, false, null, true);
    expect(evidence.reason).toBeNull();
    expect(evidence.cornerMarksSetAside).toBe(1);
    expect(at(evidence.alpha!, 20, 20)).toBe(0);
    expect(at(evidence.alpha!, 200, 150)).toBe(255);
    const keep = deriveLocalSubjectEvidence(studio(badge), { alpha: mask, confidence: 0.99, reason: null, route: 'local-object-model', borderContact: 0 }, false, null, false);
    expect(keep.cornerMarksSetAside).toBeUndefined();
    expect(at(keep.alpha!, 20, 20)).toBeGreaterThan(0);
  });

  it('sweeps a speck beside the badge along with it', () => {
    const mask = maskRect(10, 10, 21, 21, productMask());
    maskRect(33, 12, 2, 2, mask);
    const out = setAsideCornerMarkPieces(mask, W, H)!;
    expect(out.pieces).toBe(1);
    expect(out.alpha[13 * W + 34]).toBe(0);
  });
});

describe('pieces that are not badges stay in the matte (same instance: null)', () => {
  const cases: Array<[string, Uint8Array]> = [
    // 48x8 = 384 px (1.7% of the product, 0.32% of the frame), aspect 6.
    ['a thin strap end', maskRect(10, 10, 48, 8, productMask())],
    // 13x13 = 169 px = 0.14% of the frame, under the 0.2% floor.
    ['a 0.15%-of-frame piece', maskRect(10, 10, 13, 13, productMask())],
    // 8x8 = 64 px = 0.05% of the frame.
    ['a 0.05% fleck', maskRect(10, 10, 8, 8, productMask())],
    ['a piece touching the frame', maskRect(0, 0, 21, 21, productMask())],
    ['no badge at all', productMask()],
    ['a badge-sized piece away from the corners', maskRect(10, 140, 21, 21, productMask())],
  ];
  for (const [label, mask] of cases) {
    it(label, () => { expect(setAsideCornerMarkPieces(mask, W, H)).toBeNull(); });
  }

  it('a piece within the gap of the product', () => {
    // Product reaching into the corner; a 20x20 piece 3 px from its pixels (gap is 6 px at this size).
    const mask = maskRect(160, 40, 200, 210);
    maskRect(363, 17, 20, 20, mask);
    expect(setAsideCornerMarkPieces(mask, W, H)).toBeNull();
  });

  it('a two-product set still runs the significant-piece branch and stays held', () => {
    const mask = maskRect(60, 60, 110, 180);
    maskRect(230, 60, 110, 180, mask);
    maskRect(10, 10, 21, 21, mask);
    expect(setAsideCornerMarkPieces(mask, W, H)).toBeNull();
    const p = photo();
    paint(p, 60, 60, 110, 180, [40, 70, 110]);
    paint(p, 230, 60, 110, 180, [110, 70, 40]);
    paint(p, 10, 10, 21, 21, [200, 30, 40]);
    expect(deriveClassicalSubject(p, false, null, undefined, undefined, true).evidence.reason).toBe('more-than-one-product');
  });

  it('a photo with no badge gives the same matte bytes whether or not marks are set aside', () => {
    const a = deriveClassicalSubject(studio(), false, null, undefined, undefined, true).evidence;
    const b = deriveClassicalSubject(studio()).evidence;
    expect(a.cornerMarksSetAside).toBeUndefined();
    expect(Buffer.from(a.alpha!).equals(Buffer.from(b.alpha!))).toBe(true);
  });
});
