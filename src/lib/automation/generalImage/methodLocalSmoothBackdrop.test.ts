import { describe, expect, it } from 'vitest';
import { deriveSmoothBackdropSubject, LOW_CONTRAST_REASON, smoothBackdropMayAnswer, smoothBackdropRefusalReason } from './methodLocalSmoothBackdrop';

const classical = (route: string, reason: string | null, hasAlpha = false) =>
  ({ evidence: { alpha: null, confidence: 0, reason, route, borderContact: 0 }, hasAlpha });

describe('smoothBackdropMayAnswer', () => {
  it('answers only refusals that mean no outline was found', () => {
    const plain = classical('plain-background', 'not-separated');
    expect(smoothBackdropMayAnswer('not-separated', plain, [])).toBe(true);
    expect(smoothBackdropMayAnswer('no-subject', classical('source-alpha', 'no-subject'), [])).toBe(true);
    expect(smoothBackdropMayAnswer('not-separated; model-unsure', plain, ['model-unsure'])).toBe(true);
    expect(smoothBackdropMayAnswer('mask covers 0.0012 of the frame (< 0.002)', plain, [])).toBe(true);
  });

  it('never overturns positive evidence', () => {
    const plain = classical('plain-background', 'not-separated');
    for (const reason of ['not-separated; person-or-animal', 'more-than-one-product', 'cropped-at-source-frame', 'incomplete-pair',
      'margin-text', 'mark-not-on-plain-background', 'capability-subject-mask:no-subject']) {
      expect(smoothBackdropMayAnswer(reason, plain, []), reason).toBe(false);
    }
    expect(smoothBackdropMayAnswer('not-separated', classical('plain-background', 'not-separated', true), [])).toBe(false);
  });

  it('treats the busy-scene reader\'s product count as no outline, but not a model\'s', () => {
    const busy = classical('busy-scene', 'more-than-one-product');
    expect(smoothBackdropMayAnswer('more-than-one-product', busy, [])).toBe(true);
    expect(smoothBackdropMayAnswer('more-than-one-product', busy, ['more-than-one-product'])).toBe(false);
    expect(smoothBackdropMayAnswer('more-than-one-product', classical('plain-background', 'more-than-one-product'), [])).toBe(false);
  });
});

describe('deriveSmoothBackdropSubject', () => {
  const W = 320, H = 320;
  function photo(draw: (x: number, y: number) => [number, number, number] | null) {
    const data = new Uint8Array(W * H * 4);
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
      const fall = 1 - 0.5 * Math.hypot((x - W / 2) / (W / 2), (y - H / 2) / (H / 2)) ** 2;
      const rgb = draw(x, y) ?? [130 * fall, 150 * fall, 200 * fall];
      const p = (y * W + x) * 4;
      data[p] = rgb[0]; data[p + 1] = rgb[1]; data[p + 2] = rgb[2]; data[p + 3] = 255;
    }
    return { width: W, height: H, data };
  }
  const box = (x0: number, y0: number, x1: number, y1: number) => (x: number, y: number) => x >= x0 && x < x1 && y >= y0 && y < y1;

  it('admits one whole product at source size', () => {
    const inside = box(110, 90, 210, 240), working = photo((x, y) => (inside(x, y) ? [215, 210, 200] : null));
    const subject = deriveSmoothBackdropSubject({ width: W * 2, height: H * 2 }, working);
    if (subject.status !== 'admitted') throw new Error(subject.reason);
    expect(subject.alpha.length).toBe(W * 2 * H * 2);
    expect(subject.alpha[(160 * 2) * W * 2 + 160 * 2]).toBe(255);
    expect(subject.alpha[20 * W * 2 + 20]).toBe(0);
  });

  it('holds two products and a product cut by the frame, naming the studio backdrop', () => {
    const left = box(50, 100, 130, 230), right = box(190, 100, 270, 230);
    expect(deriveSmoothBackdropSubject({ width: W, height: H }, photo((x, y) => (left(x, y) || right(x, y) ? [215, 210, 200] : null))))
      .toEqual({ status: 'refused', reason: 'more-than-one-product', quietBackdrop: true });
    const cut = box(110, 150, 210, H);
    const clipped = deriveSmoothBackdropSubject({ width: W, height: H }, photo((x, y) => (cut(x, y) ? [215, 210, 200] : null)));
    expect(clipped.status).toBe('refused');
  });

  it('names a product too close in tone to a quiet backdrop as low contrast, and a cluttered room as not', () => {
    const inside = box(110, 90, 210, 240);
    // Two levels above the vignette it sits on: the outer band is quiet and no outline closes.
    const faint = deriveSmoothBackdropSubject({ width: W, height: H }, photo((x, y) => {
      if (!inside(x, y)) return null;
      const fall = 1 - 0.5 * Math.hypot((x - W / 2) / (W / 2), (y - H / 2) / (H / 2)) ** 2;
      return [130 * fall + 2, 150 * fall + 2, 200 * fall + 2];
    }));
    expect(faint).toMatchObject({ status: 'refused', reason: 'not-separated', quietBackdrop: true, lowContrast: true });
    if (faint.status !== 'refused') throw new Error('admitted');
    expect(smoothBackdropRefusalReason(faint)).toBe(LOW_CONTRAST_REASON);

    // A room: hard-edged objects everywhere, the frame's outer band included.
    let seed = 7;
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    const things = Array.from({ length: 60 }, () => {
      const x = Math.floor(rand() * W), y = Math.floor(rand() * H), w = 8 + Math.floor(rand() * 40), h = 8 + Math.floor(rand() * 40);
      return { test: box(x, y, x + w, y + h), rgb: [rand() * 255, rand() * 255, rand() * 255] as [number, number, number] };
    });
    const room = deriveSmoothBackdropSubject({ width: W, height: H }, photo((x, y) => things.find(thing => thing.test(x, y))?.rgb ?? null));
    expect(room.status).toBe('refused');
    if (room.status !== 'refused') throw new Error('admitted');
    expect(room.lowContrast).toBeUndefined();
    expect(smoothBackdropRefusalReason(room)).toBe('not-separated');
  });

  it('keeps every other refusal and every admission as it was', () => {
    const left = box(50, 100, 130, 230), right = box(190, 100, 270, 230);
    const two = deriveSmoothBackdropSubject({ width: W, height: H }, photo((x, y) => (left(x, y) || right(x, y) ? [215, 210, 200] : null)));
    if (two.status !== 'refused') throw new Error('admitted');
    expect(smoothBackdropRefusalReason(two)).toBe('more-than-one-product');
    const one = box(110, 90, 210, 240);
    expect(deriveSmoothBackdropSubject({ width: W, height: H }, photo((x, y) => (one(x, y) ? [215, 210, 200] : null))).status).toBe('admitted');
  });
});
