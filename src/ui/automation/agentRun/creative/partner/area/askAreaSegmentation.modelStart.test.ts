// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { modelStartError } from '@/lib/segmentation/modelStart';
import type { PixelBuffer } from '@/tools/select/fuzzy';

const worker = vi.hoisted(() => ({ pick: vi.fn() }));
vi.mock('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient', () => ({ runPointObjectWorker: worker.pick }));
vi.mock('@/ui/projects/marketplace-batch-lazy/pointObjectCutout', () => ({ isolatePointedObjectMask: vi.fn(async () => new Float32Array(16).fill(1)) }));

afterEach(() => { vi.unstubAllGlobals(); worker.pick.mockReset(); });

const sample = (): PixelBuffer => ({ width: 4, height: 4, data: new Uint8ClampedArray(64).fill(200) }) as PixelBuffer;
const pick = async (warnings: string[]) => {
  vi.stubGlobal('Worker', class {});
  const { pickObjectAtPoint } = await import('./askAreaSegmentation');
  return pickObjectAtPoint({ sample, docWidth: 4, docHeight: 4, docX: 1, docY: 1, documentId: 'photo', signal: new AbortController().signal,
    onPickWarning: warning => warnings.push(warning) });
};

it('says a Point pick ran without its model when the model could not start offline, and still answers on this thread', async () => {
  worker.pick.mockRejectedValueOnce(modelStartError('offline', 'Failed to fetch dynamically imported module'));
  const warnings: string[] = [];
  const mask = await pick(warnings);
  expect(warnings).toEqual(['needs-connection']);
  expect(mask).toHaveLength(16);
});

it('asks for no connection when the model failed for another reason (a missing or damaged file, a start that timed out)', async () => {
  for (const end of ['failed', 'timed-out'] as const) {
    worker.pick.mockRejectedValueOnce(modelStartError(end, 'litert_wasm_internal.wasm: HTTP 404'));
    const warnings: string[] = [];
    expect(await pick(warnings)).toHaveLength(16);
    expect(warnings).toEqual([]);
  }
});

it('adds nothing for a worker that crashed after it started', async () => {
  worker.pick.mockRejectedValueOnce(new Error('subject-cutout-unavailable'));
  const warnings: string[] = [];
  expect(await pick(warnings)).toHaveLength(16);
  expect(warnings).toEqual([]);
});
