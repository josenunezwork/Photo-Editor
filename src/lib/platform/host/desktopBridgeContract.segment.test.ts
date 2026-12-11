import { describe, expect, it } from 'vitest';

import { DESKTOP_MAX_TRANSFER_BYTES, parseRequest, parseResponse } from './desktopBridgeContract';

// desk-samcontract: `models.segment` takes an optional pixel box and answers SAM's alternatives (up to four) beside
// the best `alpha`. Both additions are optional, so an older page or shell still parses as before.
const W = 8, H = 6;
const base = () => ({ model: 'sam31', width: W, height: H, rgba: new Uint8Array(W * H * 4) });
const request = (extra: Record<string, unknown>) => parseRequest('models.segment', { ...base(), ...extra });
const mask = (score: unknown, length = W * H) => ({ alpha: new Uint8Array(length), score });
const reply = (extra: Record<string, unknown>) => parseResponse('models.segment', { ok: true, value: { width: W, height: H, alpha: new Uint8Array(W * H), ...extra } });

describe('models.segment request box', () => {
  it('admits an integer box inside the image, alone or with points, and copies it', () => {
    const box = { x0: 0, y0: 1, x1: W, y1: H };
    const alone = request({ box });
    expect(alone.ok && alone.value).toStrictEqual({ ...base(), box });
    expect(alone.ok && alone.value.box).not.toBe(box);
    const withPoints = request({ box: { x0: 2, y0: 2, x1: 3, y1: 3 }, points: [{ x: 2.5, y: 2.5, positive: true }] });
    expect(withPoints.ok && withPoints.value).toStrictEqual({ ...base(), box: { x0: 2, y0: 2, x1: 3, y1: 3 }, points: [{ x: 2.5, y: 2.5, positive: true }] });
  });

  it('refuses a box outside, inverted, empty, non-integer, partial or with extra keys', () => {
    const bad: unknown[] = [
      { x0: -1, y0: 0, x1: 2, y1: 2 }, { x0: 0, y0: 0, x1: W + 1, y1: 2 }, { x0: 0, y0: 0, x1: 2, y1: H + 1 },
      { x0: 4, y0: 0, x1: 2, y1: 2 }, { x0: 0, y0: 3, x1: 2, y1: 1 }, { x0: 2, y0: 0, x1: 2, y1: 2 }, { x0: 0, y0: 2, x1: 2, y1: 2 },
      { x0: 0.5, y0: 0, x1: 2, y1: 2 }, { x0: 0, y0: 0, x1: 2, y1: Number.NaN }, { x0: '0', y0: 0, x1: 2, y1: 2 },
      { x0: 0, y0: 0, x1: 2 }, { x0: 0, y0: 0, x1: 2, y1: 2, label: 'a' }, [0, 0, 2, 2], null,
      { left: 0, top: 0, right: 2, bottom: 2 },
    ];
    for (const box of bad) expect(request({ box }).ok, JSON.stringify(box)).toBe(false);
  });

  it('parses an old-shape request exactly as before, adding no box key', () => {
    const plain = request({});
    expect(plain.ok && plain.value).toStrictEqual(base());
    expect(plain.ok && Object.prototype.hasOwnProperty.call(plain.value, 'box')).toBe(false);
    const points = request({ points: [{ x: 1, y: 1, positive: false }] });
    expect(points.ok && points.value).toStrictEqual({ ...base(), points: [{ x: 1, y: 1, positive: false }] });
    expect(request({ boxes: [] }).ok).toBe(false);
  });
});

describe('models.segment reply alternatives', () => {
  it('admits 1 to 4 masks with finite scores in 0..1 and keeps their order', () => {
    for (const count of [1, 4]) {
      const masks = Array.from({ length: count }, (_, at) => mask(at / 4));
      const parsed = reply({ masks });
      expect(parsed.ok, String(count)).toBe(true);
      expect(parsed.ok && parsed.value.masks?.map(entry => entry.score)).toEqual(masks.map(entry => entry.score));
    }
    expect(reply({ masks: [mask(0), mask(1)] }).ok).toBe(true);
  });

  it('refuses 0 or 5 masks, a wrong alpha length, a bad score or an extra key', () => {
    const bad: unknown[] = [
      [], Array.from({ length: 5 }, () => mask(0.5)), [mask(0.5, W * H - 1)], [mask(0.5, W * H + 1)],
      [mask(Number.NaN)], [mask(1.5)], [mask(-0.1)], [mask(Number.POSITIVE_INFINITY)], [mask('0.5')], [{ alpha: new Uint8Array(W * H) }],
      [{ alpha: Array.from(new Uint8Array(W * H)), score: 0.5 }], [{ ...mask(0.5), scoreKind: 'predicted-iou' }], null, mask(0.5),
    ];
    for (const masks of bad) expect(reply({ masks }).ok, JSON.stringify(masks)).toBe(false);
    expect(reply({ masks: [mask(0.5)], score: 0.5 }).ok).toBe(false);
  });

  it('refuses a reply whose alpha and masks together exceed the transfer cap', () => {
    // Views onto one shared buffer keep the test small while each still reports a full-frame length.
    const edge = 16_384, height = DESKTOP_MAX_TRANSFER_BYTES / edge / 4;
    const shared = new Uint8Array(edge * height);
    const view = (score: number) => ({ alpha: shared, score });
    const at = (count: number) => parseResponse('models.segment', { ok: true, value: { width: edge, height, alpha: shared, masks: Array.from({ length: count }, (_, i) => view(i / 4)) } });
    expect(at(3).ok).toBe(true);
    expect(at(4).ok).toBe(false);
  });

  it('parses an old-shape reply exactly as before, adding no masks key', () => {
    const alpha = new Uint8Array(W * H).fill(9);
    const parsed = parseResponse('models.segment', { ok: true, value: { width: W, height: H, alpha } });
    expect(parsed).toStrictEqual({ ok: true, value: { width: W, height: H, alpha } });
    expect(parsed.ok && parsed.value.alpha).toBe(alpha);
  });
});
