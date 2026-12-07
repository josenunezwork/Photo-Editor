import { createHash } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { resampleRgbaCatmullRom, sliceDestinationRoi } from '@/lib/automation/generalImage/detailTransfer';
import { computeRing } from '@/lib/automation/generalImage/matteExpr';
import { applyRetainedMaskedPatch, resampleRetainedMask } from '@/lib/automation/generalImage/operationPlanRunner';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { buildTier0SceneModel } from '@/lib/automation/generalImage/sceneModel';
import { proposeLayerCandidates, runLayerCompetition } from '@/lib/automation/generalImage/sources/compete';
import type { GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { createGeneralImageProgramWorkerSources } from './generalImageProgramWorkerSources';

type WorkerDispatch = NonNullable<GeneralImageWorkerPort['runLayerSource']>;

function fixture() {
  const size = { width: 64, height: 64 };
  const roi = { x: 0, y: 0, ...size };
  const data = new Uint8Array(size.width * size.height * 4);
  const alpha = new Uint8Array(size.width * size.height);
  for (let y = 0; y < size.height; y++) {
    for (let x = 0; x < size.width; x++) {
      const i = y * size.width + x;
      const tone = y % 8 < 4 ? 165 : 100;
      if (x >= 25 && x < 39 && y >= 24 && y < 38 && !(x === 25 && y === 30)) {
        alpha[i] = 255;
        data.set([225, 28, 32, 255], i * 4);
      } else {
        const color = x === 25 && y === 30 ? [225, 28, 32] : [tone, tone, tone];
        data.set([...color, 255], i * 4);
      }
    }
  }
  const baseRaster = { ...size, data };
  const matte = { roi, alpha, band: computeRing(alpha, size.width, size.height, 12), reliable: true };
  const layer = {
    id: 'mark', kind: 'patch', where: { part: 'mark' },
    source: { op: 'remove-mark', params: { inpaintQualified: false, ventGuard: false } }, detail: 'preserve-hf',
  } as const;
  const proposals = proposeLayerCandidates(layer, { inpaintDonorAvailable: false })
    .filter(proposal => proposal.sourceKind === 'op:remove-mark');
  const source = { id: 'photo', name: 'Photo', role: 'source' as const, ...encodeGeneralImagePixels(size.width, size.height, data)! };
  const controller = new AbortController();
  const runner = (runLayerSource: WorkerDispatch, canInpaint = true, taskId = 'task') => createGeneralImageProgramWorkerSources({
    status: vi.fn(), propose: vi.fn(), experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(), runLayerSource,
  }, {
    source, workingBytes: data, nativeSize: size, assets: [], layerSources: canInpaint ? ['remove-mark', 'lama'] : ['remove-mark'],
    sceneModel: null, taskId, signal: controller.signal, dispatchGenerativeSource: vi.fn(),
  });
  return { baseRaster, matte, layer, proposals, controller, runner, crop: { ...baseRaster, roi }, source };
}

function renderMark(request: Parameters<WorkerDispatch>[0]) {
  if (request.kind !== 'remove-mark') throw new Error('Expected the measured removal worker.');
  const { width, height } = request.crop;
  const bytes = decodeGeneralImagePixels(request.crop)!;
  const alpha = Buffer.from(request.alpha8Base64, 'base64');
  for (let i = 0; i < alpha.length; i++) {
    if (alpha[i]) bytes.set([130, 130, 130, 255], i * 4);
  }
  return { kind: 'pixels' as const, pixels: encodeGeneralImagePixels(width, height, bytes)!, summary: 'Removed', measurements: {} };
}

const hash = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');

it.each([1, 2])('shares worker dispatches at concurrency %i and retains both detail variants', async sandboxConcurrency => {
  const { runner, baseRaster, matte, layer, proposals } = fixture();
  let active = 0;
  let peak = 0;
  const worker = vi.fn<WorkerDispatch>(async request => {
    peak = Math.max(peak, ++active);
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    active--;
    return renderMark(request);
  });
  const runSource = runner(worker);
  const differentRender: typeof runSource = (src, crop, alpha, band, stage) =>
    runSource(src, crop, alpha, band, stage, new AbortController().signal);
  const input = { layer, intent: 'Remove the mark.', baseRaster, matte, proposals, sharePreviews: false, sandboxConcurrency };
  const cold = await runLayerCompetition({ ...input, runSource: differentRender });
  expect(worker).toHaveBeenCalledTimes(2);
  expect(peak).toBeGreaterThan(0);
  worker.mockClear();
  peak = 0;

  const shared = await runLayerCompetition({ ...input, runSource });
  expect(worker).toHaveBeenCalledTimes(1);
  expect(peak).toBe(1);
  expect(shared?.candidates.map(candidate => candidate.proposal.detail)).toEqual(['preserve-hf', 'none']);
  const native = resampleRgbaCatmullRom(baseRaster, 131, 129);
  const nativePermit = resampleRetainedMask(matte.alpha, baseRaster.width, baseRaster.height, native.width, native.height);
  const digest = (result: NonNullable<typeof shared>) => ({
    winner: result.winner.proposal.id,
    refused: result.refused,
    proposals: result.candidates.map(candidate => {
      const kept = applyRetainedMaskedPatch(native, {
        sourceSize: baseRaster, roi: matte.roi, patch: candidate.crop, workingSource: baseRaster,
        mask: candidate.alpha, band: matte.band, detail: candidate.proposal.detail,
        nativeReplay: candidate.nativeReplay, featherPx: 0,
      }, nativePermit);
      expect(candidate.raster.data.every((value, i) => matte.alpha[i >> 2] || value === baseRaster.data[i])).toBe(true);
      expect(kept.data.every((value, i) => nativePermit[i >> 2] || value === native.data[i])).toBe(true);
      return {
        id: candidate.proposal.id, score: candidate.score, raster: hash(candidate.raster.data),
        patch: hash(candidate.crop.data), alpha: hash(candidate.alpha), keep: hash(kept.data),
      };
    }),
  });
  expect(digest(shared!)).toEqual(digest(cold!));
  expect(shared!.candidates[0]!.crop.data).not.toBe(shared!.candidates[1]!.crop.data);
  await runLayerCompetition({ ...input, runSource, intent: 'Remove this mark.' });
  expect(worker).toHaveBeenCalledTimes(1);
});

it('isolates one-pixel changes to writable alpha, target box, source and padded context', async () => {
  const { runner, baseRaster, source, matte, layer } = fixture();
  const worker = vi.fn<WorkerDispatch>(async request => renderMark(request));
  const run = runner(worker).forCompetition!();
  const roi = { x: 8, y: 8, width: 48, height: 48 };
  const crop = { ...roi, roi, data: sliceDestinationRoi(baseRaster, roi) };
  const alpha = Uint8Array.from({ length: roi.width * roi.height }, (_, i) =>
    matte.alpha[(roi.y + Math.floor(i / roi.width)) * baseRaster.width + roi.x + i % roi.width]!);
  const band = computeRing(alpha, roi.width, roi.height, 12);
  const atlas = buildTier0SceneModel({ pixels: source, nativeSize: baseRaster, documentRevision: 'before' })!.toPartAtlas();
  const stage = { raster: baseRaster, atlas, grid: 'working', frame: null } as const;
  const before = await run(layer.source, crop, alpha, band, stage);
  before.data[0] = before.data[0]! ^ 1;
  const reset = await run(layer.source, crop, alpha, band, stage);
  expect(reset.data[0]).toBe(crop.data[0]);
  expect(worker).toHaveBeenCalledOnce();

  const clipped = alpha.slice();
  clipped[clipped.findIndex(value => value > 0)] = 0;
  await run(layer.source, crop, clipped, band, stage);
  const newContext = { ...baseRaster, data: baseRaster.data.slice() };
  newContext.data[0] = newContext.data[0]! ^ 1;
  await run(layer.source, crop, alpha, band, { ...stage, raster: newContext });
  const newCrop = { ...crop, data: crop.data.slice() };
  newCrop.data[0] = newCrop.data[0]! ^ 1;
  await run(layer.source, newCrop, alpha, band, stage);

  const fullAlpha = new Uint8Array(alpha.length).fill(255);
  const box = { ...layer.source.params, left: 4_063, top: 4_688, right: 4_218, bottom: 4_843 };
  await run({ ...layer.source, params: box }, crop, fullAlpha, band, stage);
  await run({ ...layer.source, params: { ...box, right: 4_375 } }, crop, fullAlpha, band, stage);
  expect(worker).toHaveBeenCalledTimes(6);
  expect(new Set(worker.mock.calls.map(([request]) => JSON.stringify(request))).size).toBe(6);
  const [narrow, wide] = worker.mock.calls.slice(-2).map(([request]) => {
    if (request.kind !== 'remove-mark') throw new Error('Expected a mark removal request.');
    return Buffer.from(request.alpha8Base64, 'base64');
  });
  expect(wide!.reduce((count, value, i) => count + Number(value !== narrow![i]), 0)).toBe(1);
});

it('dispatches different solver options concurrently and scopes calls to one worker and task', async () => {
  const { runner, crop, matte, layer } = fixture();
  let active = 0;
  let peak = 0;
  const worker = vi.fn<WorkerDispatch>(async request => {
    peak = Math.max(peak, ++active);
    await new Promise<void>(resolve => setTimeout(resolve, 25));
    active--;
    return renderMark(request);
  });
  const run = runner(worker).forCompetition!();
  const withInpaint = { ...layer.source, params: { ...layer.source.params, inpaintQualified: true } };
  const withGuard = { ...layer.source, params: { ...layer.source.params, ventGuard: true } };
  await run(layer.source, crop, matte.alpha, matte.band);
  await Promise.all([run(withInpaint, crop, matte.alpha, matte.band), run(withGuard, crop, matte.alpha, matte.band)]);
  expect(peak).toBe(2);
  const other = vi.fn<WorkerDispatch>(async request => renderMark(request));
  await runner(other, false, 'next-task').forCompetition!()(withInpaint, crop, matte.alpha, matte.band);
  expect(worker.mock.calls.map(([request]) => request)).toMatchObject([
    { taskId: 'task', inpaintQualified: false, ventGuard: false },
    { taskId: 'task', inpaintQualified: true, ventGuard: false },
    { taskId: 'task', inpaintQualified: false, ventGuard: true },
  ]);
  expect(other.mock.calls[0]![0]).toMatchObject({ taskId: 'next-task', inpaintQualified: false, ventGuard: false });
});

it('retries a refused in-flight call for the other proposal and shares the subsequent success', async () => {
  const { runner, crop, matte, layer } = fixture();
  const worker = vi.fn<WorkerDispatch>(async request => renderMark(request)).mockResolvedValueOnce({
    kind: 'refused', sourceKind: 'op:remove-mark', reason: 'Worker unavailable',
  });
  const run = runner(worker).forCompetition!();
  const attempt = () => run(layer.source, crop, matte.alpha, matte.band);
  const outcomes = await Promise.allSettled([attempt(), attempt()]);
  expect(outcomes.map(outcome => outcome.status)).toEqual(['rejected', 'fulfilled']);
  expect(worker).toHaveBeenCalledTimes(2);
  await attempt();
  expect(worker).toHaveBeenCalledTimes(2);
});

it('evicts timeouts and malformed replies', async () => {
  const { runner, crop, matte, layer } = fixture();
  const timeout = new DOMException('Worker timed out', 'TimeoutError');
  const worker = vi.fn<WorkerDispatch>(async request => renderMark(request))
    .mockRejectedValueOnce(timeout)
    .mockResolvedValueOnce({ kind: 'pixels', pixels: { width: 1, height: 1, rgbaBase64: 'AAAAAA==' }, summary: '', measurements: {} });
  const run = runner(worker).forCompetition!();
  const attempt = () => run(layer.source, crop, matte.alpha, matte.band);
  await expect(attempt()).rejects.toBe(timeout);
  await expect(attempt()).rejects.toThrow('Worker returned an invalid layer source raster.');
  await attempt();
  await attempt();
  expect(worker).toHaveBeenCalledTimes(3);
});

it('discards a late worker result on Stop and dispatches fresh work in a new competition', async () => {
  const { runner, baseRaster, matte, layer, proposals, controller } = fixture();
  let release!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  const worker = vi.fn<WorkerDispatch>(async request => renderMark(request)).mockImplementationOnce(async request => {
    await blocked;
    return renderMark(request);
  });
  const runSource = runner(worker);
  const input = { layer, intent: 'Remove the mark.', baseRaster, matte, proposals, sharePreviews: false, sandboxConcurrency: 2 };
  const interrupted = runLayerCompetition({ ...input, runSource, signal: controller.signal });
  await vi.waitFor(() => expect(worker).toHaveBeenCalledOnce());
  expect(worker.mock.calls[0]![1]).toBe(controller.signal);
  controller.abort();
  release();
  await expect(interrupted).resolves.toBeNull();
  const next = await runLayerCompetition({ ...input, runSource, signal: new AbortController().signal });
  expect(next?.candidates).toHaveLength(2);
  expect(worker).toHaveBeenCalledTimes(2);
});

function croppedMark(worker: WorkerDispatch, width = 200, height = 200) {
  const raster = { width, height, data: new Uint8Array(width * height * 4).fill(255) };
  const roi = { x: width / 2 - 20, y: height / 2 - 20, width: 32, height: 32 };
  const crop = { ...roi, roi, data: sliceDestinationRoi(raster, roi) };
  const alpha = new Uint8Array(roi.width * roi.height).fill(255);
  alpha[0] = 0;
  const band = computeRing(alpha, roi.width, roi.height, 12);
  const source = { id: 'photo', name: 'Photo', role: 'source' as const,
    ...encodeGeneralImagePixels(width, height, raster.data)! };
  const signal = new AbortController().signal;
  const atlas = buildTier0SceneModel({ pixels: source, nativeSize: raster, documentRevision: 'photo' })!.toPartAtlas();
  const run = createGeneralImageProgramWorkerSources({
    status: vi.fn(), propose: vi.fn(), experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(), runLayerSource: worker,
  }, {
    source, workingBytes: raster.data, nativeSize: raster, assets: [], layerSources: ['remove-mark', 'lama'],
    sceneModel: null, taskId: 'task', signal, dispatchGenerativeSource: vi.fn(),
  });
  return {
    roi, alpha,
    execute: (grid: 'working' | 'native-roi' = 'working') => run({
      op: 'remove-mark', params: { inpaintQualified: true, ventGuard: true },
    }, crop, alpha, band, { raster, atlas, grid, frame: null }),
  };
}

const refusedMark = { kind: 'refused', sourceKind: 'op:remove-mark', reason: 'Insufficient backdrop contrast.' } as const;

it('retries a refused padded crop once with photo-sized context and returns the ROI slice', async () => {
  const worker = vi.fn<WorkerDispatch>(async request => renderMark(request)).mockResolvedValueOnce(refusedMark);
  const { execute, roi, alpha } = croppedMark(worker);
  const result = await execute();
  expect(worker).toHaveBeenCalledTimes(2);
  const [first, retry] = worker.mock.calls.map(([request]) => request);
  expect(first).toMatchObject({ crop: { width: 128, height: 128 }, inpaintQualified: true, ventGuard: true });
  expect(retry).toMatchObject({ crop: { width: 200, height: 200 }, inpaintQualified: true, ventGuard: true });
  if (retry?.kind !== 'remove-mark') throw new Error('Expected a mark-removal retry.');
  const expectedMask = new Uint8Array(200 * 200);
  for (let y = 0; y < roi.height; y++) {
    expectedMask.set(alpha.subarray(y * roi.width, (y + 1) * roi.width), (roi.y + y) * 200 + roi.x);
  }
  expect(Buffer.from(retry.alpha8Base64, 'base64')).toEqual(Buffer.from(expectedMask));
  expect(result.roi).toEqual(roi);
  expect(result.data).toEqual(sliceDestinationRoi({
    width: 200, height: 200, data: decodeGeneralImagePixels(renderMark(retry).pixels)!,
  }, roi));
});

it('keeps the first successful padded request and output bytes', async () => {
  const worker = vi.fn<WorkerDispatch>(async request => renderMark(request));
  const { execute, roi, alpha } = croppedMark(worker);
  const result = await execute();
  expect(worker).toHaveBeenCalledOnce();
  const [request] = worker.mock.calls[0]!;
  expect(request).toMatchObject({ crop: { width: 128, height: 128 }, inpaintQualified: true, ventGuard: true });
  const expected = new Uint8Array(roi.width * roi.height * 4).fill(255);
  for (let i = 0; i < alpha.length; i++) {
    if (alpha[i]) expected.set([130, 130, 130, 255], i * 4);
  }
  expect(result).toEqual({ width: roi.width, height: roi.height, roi, data: expected });
});

it.each([
  { width: 1300, height: 1200, grid: 'working' },
  { width: 800, height: 800, grid: 'native-roi' },
  { width: 100, height: 100, grid: 'working' },
] as const)('does not retry a refusal on a $width × $height $grid frame', async ({ width, height, grid }) => {
  const worker = vi.fn<WorkerDispatch>().mockResolvedValue(refusedMark);
  await expect(croppedMark(worker, width, height).execute(grid)).rejects.toThrow(refusedMark.reason);
  expect(worker).toHaveBeenCalledOnce();
});

it('does not retry a transport error', async () => {
  const timeout = new DOMException('Worker timed out', 'TimeoutError');
  const worker = vi.fn<WorkerDispatch>().mockRejectedValue(timeout);
  await expect(croppedMark(worker).execute()).rejects.toBe(timeout);
  expect(worker).toHaveBeenCalledOnce();
});

it('stops after the full-frame retry refuses', async () => {
  const worker = vi.fn<WorkerDispatch>().mockResolvedValue(refusedMark);
  await expect(croppedMark(worker).execute()).rejects.toThrow(refusedMark.reason);
  expect(worker).toHaveBeenCalledTimes(2);
});

it('reports the removal method the worker chose to the outcome hook', async () => {
  const { baseRaster, source, controller, crop, matte, layer } = fixture();
  const outcomes: unknown[] = [];
  const worker = vi.fn<WorkerDispatch>(async request => ({ ...renderMark(request), measurements: { removalMethod: 4, textureTiles: 3 } }));
  const run = createGeneralImageProgramWorkerSources({
    status: vi.fn(), propose: vi.fn(), experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(), runLayerSource: worker,
  }, {
    source, workingBytes: baseRaster.data, nativeSize: baseRaster, assets: [], layerSources: ['remove-mark'],
    sceneModel: null, taskId: 'task', signal: controller.signal, dispatchGenerativeSource: vi.fn(),
    onWorkerSourceOutcome: outcome => outcomes.push(outcome),
  });
  await run(layer.source, crop, matte.alpha, matte.band);
  expect(outcomes).toEqual([expect.objectContaining({ kind: 'remove-mark', refused: false, removalMethod: 4, textureTiles: 3 })]);
});
