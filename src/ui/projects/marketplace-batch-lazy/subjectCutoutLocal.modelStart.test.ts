import { afterEach, expect, it, vi } from 'vitest';
import { isModelStartFailure } from '@/lib/segmentation/modelStart';

// The runtime that every subject cut-out starts: here it cannot load, as offline before its files were stored.
const runtime = vi.hoisted(() => ({ initialize: vi.fn() }));
vi.mock('@/ui/canvas/segmentation-lazy/localSegmentationRuntime', () => ({
  LocalSegmentationRuntime: class { initialize = runtime.initialize; dispose() {} },
}));

afterEach(() => { runtime.initialize.mockReset(); });

/** A flat grey photo: no fallback finds a subject in it, so the cut-out has only the model to answer with. */
const flat = () => ({ width: 64, height: 64, rgba: new Uint8Array(64 * 64 * 4).fill(128), documentId: 'photo' });

it('rejects with the model-start failure when the model could not load and no fallback answers', async () => {
  runtime.initialize.mockRejectedValue(new TypeError('Failed to fetch'));
  const { computeSubjectCutout } = await import('./subjectCutoutLocal');
  const error = await computeSubjectCutout(flat(), new AbortController().signal).then(() => null, (reason: unknown) => reason);
  expect(isModelStartFailure(error)).toBe(true);
  expect(String(error)).toContain('Failed to fetch');
});

it('reports a failed warm-up as a model-start failure', async () => {
  runtime.initialize.mockRejectedValue(new WebAssembly.CompileError('WebAssembly.instantiate(): Refused to compile'));
  const { warmSubjectCutoutRuntime } = await import('./subjectCutoutLocal');
  await expect(warmSubjectCutoutRuntime(new AbortController().signal)).rejects.toSatisfy(isModelStartFailure);
});
