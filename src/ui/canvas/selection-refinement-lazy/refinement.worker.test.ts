import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { edgeRefinementMask, edgeRefinementSeed, refinementMask } from '@/lib/selection/refinementMask';
import { createSelectionFromMask } from '@/model/Selection';
import { ensureSelectionBlockSummary } from '@/model/selectionBlockSummary';

const replies: unknown[] = [];
const worker = {
  onmessage: (_event: MessageEvent) => {},
  postMessage: (response: unknown, options?: StructuredSerializeOptions) => {
    replies.push(structuredClone(response, options));
  },
};

beforeAll(async () => {
  vi.stubGlobal('self', worker);
  await import('./refinement.worker');
});
beforeEach(() => {
  replies.length = 0;
  send({ type: 'release' });
});
afterAll(() => vi.unstubAllGlobals());

function send(data: object) {
  worker.onmessage(new MessageEvent('message', { data: structuredClone(data) }));
  return replies.shift();
}

const source = createSelectionFromMask(19, 13, Float32Array.from({ length: 19 * 13 }, (_, i) => {
  const x = i % 19, y = Math.floor(i / 19);
  return x >= 4 && x < 15 && y >= 2 && y <= 9 ? (x % 3 === 0 ? 0.65 : 1) : 0;
}), 2.5);

it.each([null, { x: -0.25, y: 1.25, w: 10.5, h: 12 }])('prepares and finishes exact edge coverage in the worker for area %j', (area) => {
  const seed = edgeRefinementSeed(refinementMask(source, 'feather', 8));
  expect(send({ requestId: 1, sourceId: source.id, source, kind: 'edge', radius: 8 })).toEqual({
    type: 'edge-seed', requestId: 1, seed,
  });

  const alpha = Uint8Array.from(seed, (value, index) => (value + index) % 256);
  const result = edgeRefinementMask(source, alpha, area);
  expect(send({ type: 'finish-edge', requestId: 1, sourceId: source.id, alpha, area })).toEqual({
    type: 'result', requestId: 1, result: { ...result, id: expect.any(String) }, summary: ensureSelectionBlockSummary(result),
  });
});

it('keeps the cached source reusable after delivering zero-radius and ordinary refinements', () => {
  for (const [kind, radius] of [['feather', 0], ['grow', 2]] as const) {
    const expected = refinementMask(source, kind, radius);
    expect(send({ requestId: radius, sourceId: source.id, source: radius === 0 ? source : undefined, kind, radius })).toEqual({
      type: 'result', requestId: radius, result: { ...expected, id: expect.any(String) }, summary: ensureSelectionBlockSummary(expected),
    });
  }
  send({ type: 'release' });
  expect(send({ type: 'finish-edge', requestId: 3, sourceId: source.id, alpha: new Uint8Array(source.data.length) })).toEqual({
    type: 'result', requestId: 3, result: null,
  });
});

it('Refine Edge at 0 px still hands the unfeathered selection to the edge refiner', () => {
  expect(send({ requestId: 4, sourceId: source.id, source, kind: 'edge', radius: 0 })).toEqual({
    type: 'edge-seed', requestId: 4, seed: edgeRefinementSeed(refinementMask(source, 'feather', 0)),
  });
  // The source stays cached for the finishing pass.
  const alpha = new Uint8Array(source.data.length).fill(200);
  const result = edgeRefinementMask(source, alpha, null);
  expect(send({ type: 'finish-edge', requestId: 4, sourceId: source.id, alpha, area: null })).toEqual({
    type: 'result', requestId: 4, result: { ...result, id: expect.any(String) }, summary: ensureSelectionBlockSummary(result),
  });
});
