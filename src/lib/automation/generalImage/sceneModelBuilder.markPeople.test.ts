import { expect, it, vi } from 'vitest';
import { buildTier0SceneModel } from './sceneModelBuilder';
import { encodeGeneralImagePixels } from './pixels';
import type { SceneModelTools, SceneRawSegmentMask } from './sceneModelTypes';

const size = { width: 64, height: 64 };
function mask(x: number, y: number, value = 255): Uint8Array {
  const alpha = new Uint8Array(size.width * size.height);
  alpha[y * size.width + x] = value;
  return alpha;
}
function detection(x = 3, y = 3, patch: Partial<SceneRawSegmentMask> = {}): SceneRawSegmentMask {
  return { ...size, alpha: mask(x, y), score: 0.95, scoreKind: 'detector-confidence', ...patch };
}
function model(segmentText?: SceneModelTools['segmentText']) {
  const data = new Uint8Array(64 * 64 * 4).fill(255);
  return buildTier0SceneModel({ pixels: encodeGeneralImagePixels(64, 64, data)!, nativeSize: size,
    documentRevision: 'strict-mark-people', tools: { segmentText } })!;
}
it('queries both raw nouns once per signal and leaves filtered protection state unchanged', async () => {
  const segment = vi.fn(async () => [detection()]);
  const scene = model(segment), signal = new AbortController().signal;
  const before = scene.listParts();
  expect(await scene.markClearsPeople([mask(32, 32)], signal)).toBe(true);
  expect(await scene.markClearsPeople([mask(40, 40)], signal)).toBe(true);
  expect(segment.mock.calls.map(call => (call as unknown[])[0])).toEqual(['person', 'human face']);
  expect(scene.listParts()).toEqual(before);
  expect(scene.tierState.peopleChecked).toBe(false);
});
it.each(['person', 'human face'])('refuses an uncertain raw %s beside a reliable distant person', async noun => {
  const segment = vi.fn(async (query: string) => query === noun
    ? [detection(), detection(32, 32, { score: 0.5 })] : [detection()]);
  expect(await model(segment).markClearsPeople([mask(32, 32)], new AbortController().signal)).toBe(false);
  expect(segment.mock.calls.map(call => call[0])).toEqual(['person', 'human face']);
});
it.each([
  { unreliable: true as const }, { cleanupGuarded: true as const }, { score: 0.5 }, { score: Number.NaN },
  { alpha: new Uint8Array(1) }, { width: 0 },
])('refuses incomplete or uncertain raw detections %j even near the target', async patch => {
  const segment = vi.fn(async () => [detection(31, 32, patch)]);
  expect(await model(segment).markClearsPeople([mask(32, 32)], new AbortController().signal)).toBe(false);
  expect(segment).toHaveBeenCalledTimes(2);
});
it.each(['person', 'human face'])('refuses a missing %s response even after a reliable other response', async noun => {
  const segment = vi.fn(async (query: string) => query === noun ? null : [detection()]);
  expect(await model(segment).markClearsPeople([mask(32, 32)], new AbortController().signal)).toBe(false);
  expect(segment).toHaveBeenCalledTimes(2);
});
it('refuses missing SAM and detector rejection', async () => {
  const signal = new AbortController().signal;
  expect(await model().markClearsPeople([mask(32, 32)], signal)).toBe(false);
  const segment = vi.fn(async () => { throw new Error('unavailable'); });
  expect(await model(segment).markClearsPeople([mask(32, 32)], signal)).toBe(false);
  expect(segment).toHaveBeenCalledTimes(2);
});
it.each([1, 128, 255])('refuses a single overlapping pixel at alpha %i', async value => {
  const segment = vi.fn(async () => [detection(32, 32, { alpha: mask(32, 32, value) })]);
  expect(await model(segment).markClearsPeople([mask(32, 32, value)], new AbortController().signal)).toBe(false);
  expect(segment).toHaveBeenCalledTimes(2);
});
it('checks each target against cached raw masks rather than caching clearance', async () => {
  const segment = vi.fn(async () => [detection(32, 32)]);
  const scene = model(segment), signal = new AbortController().signal;
  expect(await scene.markClearsPeople([mask(40, 40)], signal)).toBe(true);
  expect(await scene.markClearsPeople([mask(32, 32)], signal)).toBe(false);
  expect(segment).toHaveBeenCalledTimes(2);
});
it('refreshes raw checks when tools are replaced', async () => {
  const scene = model(async () => []), signal = new AbortController().signal;
  expect(await scene.markClearsPeople([mask(32, 32)], signal)).toBe(true);
  const segment = vi.fn(async () => [detection(32, 32)]);
  scene.attachTools({ segmentText: segment });
  expect(await scene.markClearsPeople([mask(32, 32)], signal)).toBe(false);
  expect(segment).toHaveBeenCalledTimes(2);
});
it.each(['before', 'person', 'human face'])('propagates cancellation at %s without granting clearance', async stage => {
  const controller = new AbortController();
  if (stage === 'before') controller.abort();
  const segment = vi.fn(async (noun: string) => { if (noun === stage) controller.abort(); return []; });
  await expect(model(segment).markClearsPeople([mask(32, 32)], controller.signal)).rejects.toThrow();
  expect(segment).toHaveBeenCalledTimes(stage === 'before' ? 0 : stage === 'person' ? 1 : 2);
});
it('requires nonempty, correctly sized targets before querying', async () => {
  const segment = vi.fn(async () => []), scene = model(segment), signal = new AbortController().signal;
  expect(await scene.markClearsPeople([], signal)).toBe(false);
  expect(await scene.markClearsPeople([new Uint8Array(1)], signal)).toBe(false);
  expect(segment).not.toHaveBeenCalled();
});

it('preserves a single raw protection pixel when reducing the detector grid', async () => {
  const alpha = new Uint8Array(256 * 256);
  alpha[128 * 256 + 128] = 1;
  const segment = vi.fn(async () => [detection(0, 0, { width: 256, height: 256, alpha })]);
  expect(await model(segment).markClearsPeople([mask(32, 32)], new AbortController().signal)).toBe(false);
  expect(segment).toHaveBeenCalledTimes(2);
});
