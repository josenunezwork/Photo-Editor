import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { refineSubjectCutout } from '@/lib/automation/agent/creativePartner/regions/subjectCutoutRefinement';
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import { refinementMask } from '@/lib/selection/refinementMask';
import { edgeRefinementGrid, edgeRefinementMask, edgeRefinementSeed } from '@/lib/selection/edgeRefinementMask';
import { createSelectionFromMask, type Selection } from '@/model/Selection';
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
    type: 'edge-seed', requestId: 1, seed, hard: edgeRefinementSeed(source),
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

it('Refine Edge at 0 px returns the selection itself and never asks the edge refiner', () => {
  const reply = send({ requestId: 4, sourceId: source.id, source, kind: 'edge', radius: 0 }) as { type: string; result: Selection };
  expect(reply.type).toBe('result');
  expect(reply.result.data).toEqual(source.data);
  expect(reply.result.bounds).toEqual(source.bounds);
});

// Synthetic images and selections; the edge refiner is the CPU twin of the GPU pass
// (`subjectCutoutGpuRefine.browser.test.ts` holds them within 1 level), on the grid the GPU pass gets.
const W = 120, H = 90, RECT = { x: 30, y: 20, w: 60, h: 40 };
type Box = typeof RECT;
const inside = (x: number, y: number, r: Box) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
const selection = (box: Box) => createSelectionFromMask(W, H, Float32Array.from({ length: W * H }, (_, i) => (inside(i % W, Math.floor(i / W), box) ? 1 : 0)), 0);
const rectangle = selection(RECT);
function paint(alphaAt: (x: number, y: number) => number, fg = [220, 60, 40], bg = [30, 90, 200]) {
  // Mixed in linear light, so `alphaAt` is the true coverage the refiner's colour line measures.
  const rgba = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i += 1) {
    const a = alphaAt(i % W, Math.floor(i / W));
    for (let c = 0; c < 3; c += 1) {
      rgba[i * 4 + c] = Math.round(linearToSrgbChannel(a * srgbToLinearChannel(fg[c]! / 255) + (1 - a) * srgbToLinearChannel(bg[c]! / 255)) * 255);
    }
    rgba[i * 4 + 3] = 255;
  }
  return { width: W, height: H, rgba };
}
function refineEdgeInWorker(rgba: ReturnType<typeof paint>, held: Selection, radius: number, requestId: number, hold = true): Selection {
  const reply = send({ requestId, sourceId: held.id, source: held, kind: 'edge', radius }) as { type: string; seed: Uint8Array; hard: Uint8Array };
  expect(reply.type).toBe('edge-seed');
  const grid = { ...edgeRefinementGrid(W, H, radius), ...(hold ? { hardCoverage: reply.hard } : {}) };
  const alpha = refineSubjectCutout(rgba, reply.seed, grid);
  const finished = send({ type: 'finish-edge', requestId, sourceId: held.id, alpha, area: null }) as { result: Selection };
  return finished.result;
}

it.each([1, 4, 8, 20, 50])('Refine Edge at %i px leaves a hard rectangle on a flat-colour image exactly as it was', (radius) => {
  const result = refineEdgeInWorker(paint(() => 0), rectangle, radius, 10 + radius);
  expect(result.bounds).toEqual(rectangle.bounds);
  expect(result.data).toEqual(rectangle.data);
});

// The refiner's own accuracy on a soft edge, unchanged by holding the selection where the photo is flat.
const RAMP_NUMBERS: Array<{ offset: number; radius: number; maxError: number; maxStep: number }> = [];
it.each([[0, 8], [3, 8], [-3, 8], [0, 4], [0, 20]])('a soft edge %i px from the selection edge at %i px keeps the refiner\'s own answer', (offset, radius) => {
  const halfPlane = selection({ x: 50, y: 0, w: 70, h: H });
  const truth = (x: number) => Math.max(0, Math.min(1, (x + 0.5 - (50 + offset)) / 6 + 0.5));
  const image = paint(truth);
  const held = refineEdgeInWorker(image, halfPlane, radius, 200 + radius + offset);
  const plain = refineEdgeInWorker(image, halfPlane, radius, 300 + radius + offset, false);
  const row = 45 * W;
  let maxError = 0, maxStep = 0, plainError = 0, plainStep = 0;
  for (let x = 40; x < 60; x += 1) {
    maxError = Math.max(maxError, Math.abs(held.data[row + x]! - truth(x)));
    maxStep = Math.max(maxStep, Math.abs(held.data[row + x]! - held.data[row + x - 1]!));
    plainError = Math.max(plainError, Math.abs(plain.data[row + x]! - truth(x)));
    plainStep = Math.max(plainStep, Math.abs(plain.data[row + x]! - plain.data[row + x - 1]!));
  }
  RAMP_NUMBERS.push({ offset, radius, maxError, maxStep });
  expect(maxError).toBeLessThanOrEqual(plainError + 0.01);
  expect(maxStep).toBeLessThanOrEqual(plainStep + 0.01);
});
afterAll(() => { if (process.env.REFINE_RAMP_NUMBERS) console.log(JSON.stringify(RAMP_NUMBERS)); });

it.each([1, 4, 8])('a selection 3 px loose around a subject on a flat background snaps in at %i px', (radius) => {
  const subject = { x: RECT.x + 3, y: RECT.y + 3, w: RECT.w - 6, h: RECT.h - 6 };
  const result = refineEdgeInWorker(paint((x, y) => (inside(x, y, subject) ? 1 : 0), [200, 70, 40], [235, 235, 235]), rectangle, radius, 400 + radius);
  const row = (RECT.y + 20) * W;
  // The loose band drops out; the pixel touching the subject keeps the refiner's 1 px anti-aliasing feather.
  for (const x of [RECT.x, RECT.x + 1]) expect(result.data[row + x]).toBeLessThan(0.1);
  expect(result.data[row + RECT.x + 2]).toBeLessThanOrEqual(0.26);
  expect(result.data[row + subject.x + 3]).toBeGreaterThan(0.95);
  expect(result.data[row + RECT.x - 1]).toBeLessThan(0.1);
});
