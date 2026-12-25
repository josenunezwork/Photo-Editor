import { afterEach, describe, expect, it, vi } from 'vitest';

import { HealScratchStroke } from './healScratchStroke';
import type { PixelRegionRect } from './regionTileHistory';

const run = vi.hoisted(() => vi.fn());
vi.mock('./selectionFillWorkerFactory', () => ({ createSelectionFillWorker: vi.fn(), runSelectionFillWorker: run }));

const SIZE = { width: 400, height: 400 };
const DAB = { x: 140, y: 140, w: 121, h: 121 };
const flat = (rect: PixelRegionRect, value: number) => new Uint8Array(rect.w * rect.h * 4).map((_, i) => i % 4 === 3 ? 255 : value);

/** One click with a 100 px ring at 200,200 that turned its place from 90 to 160. */
function click(score: number | undefined, radius = 50) {
  const stroke = new HealScratchStroke(radius);
  stroke.dab({ x: 200.5, y: 200.5 }, score);
  if (score !== undefined) stroke.keep(DAB, flat(DAB, 90));
  return stroke;
}

const read = (rect: PixelRegionRect) => {
  const data = flat(rect, 90);
  for (let y = 0; y < rect.h; y += 1) for (let x = 0; x < rect.w; x += 1) {
    if (Math.hypot(rect.x + x - 200, rect.y + y - 200) < 48) data.fill(160, (y * rect.w + x) * 4, (y * rect.w + x) * 4 + 3);
  }
  return { width: rect.w, height: rect.h, data };
};

describe('healing a stroke again', () => {
  afterEach(() => run.mockReset());

  it('goes over a large click only when its source fitted half', () => {
    expect(click(5_000).doubtful()).toBe(true);
    expect(click(900).doubtful()).toBe(false);
    // Nothing fitted: the photo is untouched and stays so.
    expect(click(undefined).doubtful()).toBe(false);
    expect(click(5_000, 24).doubtful()).toBe(false);
  });

  it('fills the disc of such a click from the photo as it was, and nothing beside it', async () => {
    run.mockImplementation((_make: unknown, job: { pixels: Uint8ClampedArray }) => Promise.resolve({
      kind: 'ok', pixels: job.pixels.map((value, i) => i % 4 === 3 ? value : 200),
    }));
    const done = await click(5_000).heal({
      rest: [{ x: 200, y: 200 }], size: SIZE, read, strengthAt: (x) => x < 200 ? 1 : 0.5, signal: new AbortController().signal,
    });
    const job = run.mock.calls[0]![1] as { pixels: Uint8ClampedArray };
    expect(job.pixels.every((value, i) => value === (i % 4 === 3 ? 255 : 90))).toBe(true);
    const { rect, healed } = done!;
    const at = (x: number, y: number) => healed[((y - rect.y) * rect.w + x - rect.x) * 4];
    expect([at(180, 200), at(220, 200), at(260, 200), at(145, 145)]).toEqual([200, 145, 90, 90]);
  });
});
