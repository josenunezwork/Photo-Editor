import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readHandPlan } from '@/lib/hand/contract';
import { createDocument } from '@/model/Document';
import { findHandThings } from './handThings';

const W = 60, H = 40;
const finder = vi.hoisted(() => ({ here: true, asked: [] as string[], marks: {} as Record<string, (x: number, y: number) => boolean> }));
vi.mock('@/ui/canvas/segmentation-lazy/promptSegmentationClient', () => ({ promptSegmentationClient: () => ({ isCached: () => Promise.resolve(finder.here) }) }));
vi.mock('@/ui/canvas/segmentation-lazy/askObjectSelector', () => ({ ASK_OBJECT_SELECTOR_EDGE: 1024, selectAskObject: ({ mode }: { mode: string }) => {
  finder.asked.push(mode);
  const inside = finder.marks[mode];
  return Promise.resolve(inside ? { ok: true, mask: Float32Array.from({ length: W * H }, (_, i) => (inside(i % W, Math.floor(i / W)) ? 1 : 0)) } : { ok: false, reason: 'no-object' });
} }));

/** A cup that is open at its top, and a spoon beside it. */
const cup = (x: number, y: number) => x >= 10 && x < 30 && y >= 10 && y < 30 && !(x >= 14 && x < 26 && y < 26), spoon = (x: number, y: number) => x >= 34 && x < 40 && y >= 10 && y < 30;
const find = async (stroke: object) => {
  const read = readHandPlan({ strokes: [{ tool: 'heal', thing: true, path: [[12, 12]], ...stroke }] }, { width: W, height: H });
  if ('wrong' in read) throw new Error(read.wrong);
  return (await findHandThings(read.plan, createDocument({ name: 'Photo', width: W, height: H, layers: [] }), { captureCompositeSampleAsync: () => Promise.resolve(null) } as never, new AbortController().signal))[0]!;
};
beforeEach(() => { finder.here = true; finder.asked = []; });

describe('a stroke that touches a thing', () => {
  it('takes all that hangs together under the touch and leaves the thing beside it', async () => {
    finder.marks = { click: (x, y) => cup(x, y) || spoon(x, y) };
    const { on } = (await find({}))!, { rect, data } = on[0]!;
    expect(rect).toEqual({ x: 10, y: 10, w: 20, h: 20 });
    expect(data.reduce((sum, v) => sum + v, 0)).toBe(20 * 20 - 12 * 16);
  });
  it('takes the one that is as large as the program said, and only what can be told from what it left out', async () => {
    finder.marks = { click: (x, y) => cup(x, y) || spoon(x, y) || y === 29, part: cup };
    expect((await find({ size: 20 }))!.on[0]!.rect.w).toBe(20);
    expect(await find({ not: [[12, 28]] })).toBeNull();
  });
  it('downloads nothing: without the finder on this device it finds nothing', async () => {
    finder.here = false;
    expect(await find({})).toBeNull();
    expect(finder.asked).toEqual([]);
  });
});
