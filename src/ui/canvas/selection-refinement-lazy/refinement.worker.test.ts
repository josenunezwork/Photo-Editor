import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { refineSubjectCutout } from '@/lib/automation/agent/creativePartner/regions/subjectCutoutRefinement';
import { edgeRefinementGrid, edgeRefinementSeed, limitEdgeRefinement, refinementMask } from '@/lib/selection/refinementMask';
import { createSelectionFromMask, createSelectionFromNormalizedMask, type Selection } from '@/model/Selection';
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
  // The source moves only by what the image adds over the refiner's answer on a featureless image.
  const featureless = refineSubjectCutout({ width: 19, height: 13, rgba: new Uint8Array(19 * 13 * 4) }, seed, edgeRefinementGrid(19, 13, 8));
  const coverage = Float32Array.from(source.data, (value, index) => {
    const evidence = alpha[index]! - featureless[index]!;
    return Math.abs(evidence) <= 2 ? value : Math.min(1, Math.max(0, value + evidence / 255));
  });
  const result = area ? limitEdgeRefinement(source, index => coverage[index]!, area) : createSelectionFromNormalizedMask(19, 13, coverage);
  expect(send({ type: 'finish-edge', requestId: 1, sourceId: source.id, alpha, area })).toEqual({
    type: 'result', requestId: 1, result: { ...result, id: expect.any(String) }, summary: ensureSelectionBlockSummary(result),
  });
  // A finishing pass is used once, and only for the request that prepared it.
  expect(send({ type: 'finish-edge', requestId: 1, sourceId: source.id, alpha, area })).toEqual({ type: 'result', requestId: 1, result: null });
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

it('Refine Edge at 0 px returns the selection itself and never asks the edge refiner', () => {
  const reply = send({ requestId: 4, sourceId: source.id, source, kind: 'edge', radius: 0 }) as { type: string; result: Selection };
  expect(reply.type).toBe('result');
  expect(reply.result.data).toEqual(source.data);
  expect(reply.result.bounds).toEqual(source.bounds);
});

// A hard rectangle selection on a synthetic image. The edge refiner is the CPU twin of the GPU pass
// (`subjectCutoutGpuRefine.browser.test.ts` holds them within 1 level), on the grid the GPU pass gets.
const W = 120, H = 90, RECT = { x: 30, y: 20, w: 60, h: 40 };
const inside = (x: number, y: number, r = RECT) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
const rectangle = createSelectionFromMask(W, H, Float32Array.from({ length: W * H }, (_, i) => (inside(i % W, Math.floor(i / W)) ? 1 : 0)), 0);
function image(colourEdge: typeof RECT | null) {
  const rgba = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i += 1) {
    const subject = colourEdge !== null && inside(i % W, Math.floor(i / W), colourEdge);
    rgba.set(colourEdge === null ? [120, 140, 160, 255] : subject ? [220, 60, 40, 255] : [30, 90, 200, 255], i * 4);
  }
  return { width: W, height: H, rgba };
}
function refineEdgeInWorker(rgba: ReturnType<typeof image>, radius: number, requestId: number): Selection {
  const reply = send({ requestId, sourceId: rectangle.id, source: rectangle, kind: 'edge', radius }) as { type: string; seed: Uint8Array };
  expect(reply.type).toBe('edge-seed');
  const alpha = refineSubjectCutout(rgba, reply.seed, edgeRefinementGrid(W, H, radius));
  const finished = send({ type: 'finish-edge', requestId, sourceId: rectangle.id, alpha, area: null }) as { result: Selection };
  return finished.result;
}

it.each([1, 4, 8, 20, 50])('Refine Edge at %i px leaves a hard rectangle on a flat-colour image within 1 px', (radius) => {
  const result = refineEdgeInWorker(image(null), radius, 10 + radius);
  const b = result.bounds!, s = rectangle.bounds!;
  expect(Math.abs(b.x - s.x) <= 1 && Math.abs(b.y - s.y) <= 1 && Math.abs(b.w - s.w) <= 2 && Math.abs(b.h - s.h) <= 2,
    `bounds ${JSON.stringify(b)} vs ${JSON.stringify(s)}`).toBe(true);
  // No shrink either: every pixel more than 1 px inside the edge stays fully selected.
  for (let y = s.y + 1; y < s.y + s.h - 1; y += 1) for (let x = s.x + 1; x < s.x + s.w - 1; x += 1) {
    if (result.data[y * W + x] !== 1) throw new Error(`shrunk at ${x},${y}: ${result.data[y * W + x]}`);
  }
});

it('Refine Edge still pulls the edge in to a colour edge inside the selection', () => {
  const colourEdge = { x: RECT.x + 3, y: RECT.y + 3, w: RECT.w - 6, h: RECT.h - 6 };
  const result = refineEdgeInWorker(image(colourEdge), 8, 99);
  const row = (RECT.y + 20) * W;
  // Selected pixels the colour shows to be background are dropped; the subject and the outside stay as they were.
  expect(result.data[row + RECT.x + 1]).toBeLessThan(0.5);
  expect(result.data[row + RECT.x + 2]).toBeLessThan(0.5);
  expect(result.data[row + RECT.x + 5]).toBe(1);
  expect(result.data[row + RECT.x - 1]).toBe(0);
});
