import { describe, expect, it, vi } from 'vitest';
import { PNG } from 'pngjs';
import { judgePairwise, preparePairwise, type PairDispatch } from './pairwiseJudge';

const signal = new AbortController().signal;

function image(width: number, height: number) {
  const data = new Uint8Array(width * height * 4);
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  return { width, height, data };
}

function tinyChange() {
  const left = image(640, 320);
  const right = image(640, 320);
  right.data[4 * (250 * 640 + 500) + 1] = 30;
  return { request: 'Remove the green mark.', source: left, left, right };
}

describe('order-balanced pairwise evidence', () => {
  it('keeps a sub-thumbnail change in an amplified map and synchronized zoom after swapping slots', () => {
    const result = preparePairwise(tinyChange());
    expect(result.kind).toBe('compare');
    if (result.kind !== 'compare') throw new Error('Expected two sheets.');
    expect(result.peak).toEqual({ x: 391, y: 141, width: 110, height: 110 });
    const ab = PNG.sync.read(Buffer.from(result.AB.images[0]!.bytes));
    const ba = PNG.sync.read(Buffer.from(result.BA.images[0]!.bytes));
    const slice = (sheet: PNG, x: number, y: number, w: number, h: number) =>
      Buffer.concat(Array.from({ length: h }, (_, row) =>
        sheet.data.subarray(4 * ((y + row) * sheet.width + x), 4 * ((y + row) * sheet.width + x + w))));
    const heat = slice(ab, 6, 212, 400, 200);
    expect(heat).toEqual(slice(ba, 6, 212, 400, 200));
    expect(heat.includes(Buffer.from([0, 180, 0, 255]))).toBe(true);
    const zoom = slice(ab, 818, 212, 400, 200);
    expect(zoom).toEqual(slice(ba, 412, 212, 400, 200));
    expect(zoom.includes(Buffer.from([0, 30, 0, 255]))).toBe(true);
    expect(slice(ab, 818, 6, 400, 200)).toEqual(slice(ba, 412, 6, 400, 200));
  });

  it('treats exact native RGBA identity as a tie with no dispatch and abstains on incompatible dimensions', async () => {
    const input = tinyChange();
    const dispatch = vi.fn<PairDispatch>();
    expect(await judgePairwise(preparePairwise({ ...input, right: image(640, 320) }), dispatch, signal))
      .toEqual({ preference: 'tie', basis: 'identical', numericScore: 0, votes: [] });
    expect(await judgePairwise(preparePairwise({ ...input, right: image(320, 160) }), dispatch, signal))
      .toEqual({ preference: null, basis: 'unaligned', numericScore: null, votes: [] });
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('does not short-circuit alpha changes or declare equality outside a diagnostic crop', async () => {
    const input = tinyChange();
    const prepared = preparePairwise({ ...input, focus: { x: 0, y: 0, width: 120, height: 120 } });
    const dispatch = vi.fn<PairDispatch>();
    expect(await judgePairwise(prepared, dispatch, signal)).toEqual({ preference: null, basis: 'no-focus-difference', numericScore: null, votes: [] });
    expect(dispatch).not.toHaveBeenCalled();
    const alphaOnly = image(640, 320);
    alphaOnly.data[3] = 254;
    expect(preparePairwise({ ...input, right: alphaOnly }).kind).toBe('compare');
  });

  it.each([
    ['B', 'A', 'right', 'agreement', 1],
    ['A', 'B', 'left', 'agreement', -1],
    ['TIE', 'TIE', 'tie', 'agreement', 0],
    ['A', 'A', null, 'split', 0],
    ['B', 'B', null, 'split', 0],
    ['A', 'TIE', null, 'split', -0.5],
    ['B', 'TIE', null, 'split', 0.5],
    ['B', '?', null, 'incomplete', null],
  ])('maps AB %s and BA %s to %s with basis %s', async (ab, ba, preference, basis, numericScore) => {
    const prepared = preparePairwise(tinyChange());
    if (prepared.kind !== 'compare') throw new Error('Expected two sheets.');
    const answer = (winner: string) => JSON.stringify({ winner, reason: 'Look at the mark.' });
    const dispatch = vi.fn<PairDispatch>().mockResolvedValueOnce(answer(ab)).mockResolvedValueOnce(answer(ba));
    const result = await judgePairwise(prepared, dispatch, signal);
    expect(result).toMatchObject({ preference, basis, numericScore });
    expect(dispatch.mock.calls.map(([evidence]) => evidence)).toEqual([prepared.AB, prepared.BA]);
    expect(prepared.AB.prompt).toBe(prepared.BA.prompt);
  });
});
