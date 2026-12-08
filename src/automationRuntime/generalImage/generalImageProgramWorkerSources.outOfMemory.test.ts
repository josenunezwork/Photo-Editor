import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { GeneralImageLayerSourceRequest } from '@/lib/automation/generalImage/layerSourceProtocol';
import { computeRing } from '@/lib/automation/generalImage/matteExpr';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { proposeLayerCandidates, runLayerCompetition } from '@/lib/automation/generalImage/sources';
import {
  MARK_REMOVAL_NO_SUPPORTED_REMOVAL, MARK_REMOVAL_TOO_LITTLE_CONTEXT,
} from '@/lib/automation/generalImage/sources/workerRefusalReasons';
import { createGeneralImageProgramWorkerSources, WORKER_SANDBOX_MEMORY_REFUSAL } from './generalImageProgramWorkerSources';

type Dispatch = NonNullable<GeneralImageWorkerPort['runLayerSource']>;

/** A 160 px striped working photo with one dark 16 px mark; the matte's padded crop (128 px) is smaller than the photo. */
function fixture() {
  const size = { width: 160, height: 160 };
  const data = new Uint8Array(size.width * size.height * 4);
  const mask = new Uint8Array(size.width * size.height);
  for (let y = 0; y < size.height; y++) for (let x = 0; x < size.width; x++) {
    const index = y * size.width + x;
    const mark = x >= 64 && x < 80 && y >= 64 && y < 80;
    const value = mark ? 60 : x % 8 < 4 ? 160 : 220;
    data.set([value, value, value, 255], index * 4);
    mask[index] = mark ? 255 : 0;
  }
  const roi = { x: 56, y: 56, width: 32, height: 32 };
  const alpha = Uint8Array.from({ length: roi.width * roi.height },
    (_, i) => mask[(roi.y + Math.floor(i / roi.width)) * size.width + roi.x + i % roi.width]!);
  const matte = { roi, alpha, band: computeRing(alpha, roi.width, roi.height, 6), reliable: true };
  const atlas = {
    workingSize: size, nativeSize: size, getMask: () => mask,
    isReliable: () => true, listParts: () => ['mark'], listPicks: () => [],
  };
  return { working: { ...size, data }, matte, atlas };
}

/** One set of worker sources; `compete` runs a measured-removal-only competition on the working grid. */
function harness(dispatch: Dispatch, signal: AbortSignal) {
  const { working, matte, atlas } = fixture();
  const pixels = encodeGeneralImagePixels(working.width, working.height, working.data)!;
  const sources = createGeneralImageProgramWorkerSources({
    status: vi.fn(), propose: vi.fn(), experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(), runLayerSource: dispatch,
  }, {
    source: { id: 'photo', name: 'Photo', role: 'source', ...pixels }, workingBytes: working.data, nativeSize: working,
    assets: [], layerSources: ['remove-mark'], sceneModel: null, taskId: 'out-of-memory', signal,
    dispatchGenerativeSource: vi.fn(),
  });
  const layer = { id: 'mark', kind: 'patch', where: { part: 'mark' },
    source: { op: 'remove-mark', params: {} }, detail: 'none' } as const;
  const proposals = proposeLayerCandidates(layer, { markRemovalAvailable: true, inpaintDonorAvailable: false,
    inpaintLamaAvailable: false }).filter(({ id }) => id === 'mark:baseline');
  expect(proposals.map(({ sourceKind }) => sourceKind)).toEqual(['op:remove-mark']);
  const runSource = sources.forCompetition!(signal);
  return () => runLayerCompetition({ layer, intent: 'Remove the mark.', baseRaster: working, matte, proposals,
    runSource, stage: { atlas, grid: 'working', frame: null }, sharePreviews: false });
}

function refusingWorker(reason: string) {
  const sizes: string[] = [];
  const dispatch = vi.fn<Dispatch>(async (request: GeneralImageLayerSourceRequest) => {
    sizes.push('crop' in request ? `${request.crop.width}x${request.crop.height}` : request.kind);
    return { kind: 'refused', sourceKind: `op:${request.kind}`, reason };
  });
  return { dispatch, sizes };
}

describe('a mark removal that ran the worker out of memory', () => {
  it('pins the reason to the worker copy it is compared against', () => {
    const runner = readFileSync(resolve(process.cwd(), 'scripts/generalImageWorker/dockerRunner.ts'), 'utf8');
    expect(runner).toContain(`export const IMAGE_SANDBOX_MEMORY_MESSAGE = '${WORKER_SANDBOX_MEMORY_REFUSAL}';`);
  });

  it('is sent once, not again on a crop the size of the photo', async () => {
    const worker = refusingWorker(WORKER_SANDBOX_MEMORY_REFUSAL);
    await expect(harness(worker.dispatch, new AbortController().signal)()).resolves.toBeNull();
    // Main: ['128x128', '160x160'], the retry crop being the photo's long edge.
    expect(worker.sizes).toEqual(['128x128']);
  });

  it('is answered from memory after one refusal', async () => {
    const worker = refusingWorker(WORKER_SANDBOX_MEMORY_REFUSAL);
    const compete = harness(worker.dispatch, new AbortController().signal);
    await compete();
    await compete();
    // Main: ['128x128', '160x160', '128x128', '160x160'] (an unlisted refusal is remembered only on its second sighting).
    expect(worker.sizes).toEqual(['128x128']);
  });

  it('still throws on an aborted render', async () => {
    const worker = refusingWorker(WORKER_SANDBOX_MEMORY_REFUSAL);
    const controller = new AbortController();
    const compete = harness(worker.dispatch, controller.signal);
    await compete();
    controller.abort(new Error('superseded'));
    await expect(compete()).rejects.toThrow('superseded');
    expect(worker.sizes).toEqual(['128x128']);
  });

  it.each([
    ['a context refusal widens once', MARK_REMOVAL_TOO_LITTLE_CONTEXT, ['128x128', '160x160']],
    ['a region refusal does not widen', MARK_REMOVAL_NO_SUPPORTED_REMOVAL, ['128x128']],
    ['an unlisted refusal widens, as on main', 'Worker source refused (sandbox:timeout).', ['128x128', '160x160']],
  ] as const)('leaves the rest of the table alone: %s', async (_label, reason, sizes) => {
    const worker = refusingWorker(reason);
    await expect(harness(worker.dispatch, new AbortController().signal)()).resolves.toBeNull();
    expect(worker.sizes).toEqual(sizes);
  });

  it('remembers an unlisted refusal only on its second sighting, as on main', async () => {
    const worker = refusingWorker('Insufficient backdrop contrast.');
    const compete = harness(worker.dispatch, new AbortController().signal);
    await compete();
    await compete();
    await compete();
    expect(worker.sizes).toEqual(['128x128', '160x160', '128x128', '160x160']);
  });
});
