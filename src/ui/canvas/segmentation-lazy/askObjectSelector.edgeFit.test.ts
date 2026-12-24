import { describe, expect, it, vi } from 'vitest';
import { selectAskObject } from './askObjectSelector';
import type { PromptMask, PromptOutcome } from './promptSegmentationClient';

type SelectArgs = Parameters<NonNullable<Parameters<typeof selectAskObject>[0]['client']>['select']>[0];

/** A client whose mask is a filled box in the requested output space. */
function boxClient(box: { x0: number; y0: number; x1: number; y1: number }) {
  return {
    select: vi.fn(async (args: SelectArgs): Promise<PromptOutcome<PromptMask>> => {
      const { width, height } = args.output;
      const alpha = new Uint8Array(width * height);
      for (let y = box.y0; y < box.y1; y++) alpha.fill(255, y * width + box.x0, y * width + box.x1);
      return { ok: true, value: { width, height, alpha, decodes: 1, decodeMs: 6 } };
    }),
  };
}

describe('the outline of a marked object', () => {
  it('fits the photo, so a recolour reaches its edge and stops at the backdrop', async () => {
    // A white box on beige; the coarse model outline sits two pixels outside it on the left and top.
    const width = 120, height = 80, box = { x0: 30, y0: 20, x1: 90, y1: 60 };
    const data = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      const x = i % width, y = Math.floor(i / width);
      const inside = x >= box.x0 && x < box.x1 && y >= box.y0 && y < box.y1;
      data.set(inside ? [246, 246, 244, 255] : [196, 176, 150, 255], i * 4);
    }
    const client = boxClient({ x0: box.x0 - 2, y0: box.y0 - 2, x1: box.x1, y1: box.y1 });
    const result = await selectAskObject({
      sampleKey: 'photo:edge', read: () => ({ width, height, data: data.slice() }), docWidth: width, docHeight: height,
      points: [{ x: 60, y: 40 }], mode: 'click', signal: new AbortController().signal, featherRadiusPx: 4, client,
    });
    const mask = (result as { mask: Float32Array }).mask;
    const at = (x: number, y: number) => mask[y * width + x]!;
    for (const [x, y] of [[box.x0 + 1, 40], [box.x1 - 2, 40], [60, box.y0 + 1], [60, box.y1 - 2]] as const) expect(at(x, y)).toBeGreaterThan(0.95);
    for (const [x, y] of [[box.x0 - 3, 40], [box.x1 + 2, 40], [60, box.y0 - 3], [60, box.y1 + 2]] as const) expect(at(x, y)).toBeLessThan(0.05);
  });

  it('is fitted at the full size of a large photo, read once after the outline arrives', async () => {
    const readAt = vi.fn((maxEdge: number) => ({ width: 3000, height: 2000, data: new Uint8Array(3000 * 2000 * 4), maxEdge }));
    const result = await selectAskObject({
      sampleKey: 'photo:large', read: () => ({ width: 8, height: 4, data: new Uint8Array(128) }), readAt, docWidth: 3000, docHeight: 2000,
      points: [{ x: 600, y: 600 }], mode: 'click', signal: new AbortController().signal, feather: mask => mask, featherRadiusPx: 12,
      client: boxClient({ x0: 100, y0: 100, x1: 400, y1: 300 }),
    });
    expect(result.ok).toBe(true);
    expect(readAt.mock.calls).toEqual([[3000]]);
  });
});
