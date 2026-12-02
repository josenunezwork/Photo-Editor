import { readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { PNG } from 'pngjs';
import { afterEach, expect, it, vi } from 'vitest';
import { resampleRgbaCatmullRom, sliceDestinationRoi } from '@/lib/automation/generalImage/detailTransfer';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication } from '@/lib/automation/generalImage/layerProgramKeep';
import { createLayerRenderCache, executeLayerProgram } from '@/lib/automation/generalImage/layerProgramRunner';
import type { CandidateRankerFn, LayerProgram, Raster, RunSourceFn } from '@/lib/automation/generalImage/layerProgramTypes';
import { projectWriteScope, resolveMatte } from '@/lib/automation/generalImage/matteExpr';
import * as verification from '@/lib/automation/generalImage/measuredVerification';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { buildTier0SceneModel } from '@/lib/automation/generalImage/sceneModel';
import { adaptResolveMatteForRunner, createSceneModelQueryResolver, runLayerProgramFlow } from './layerProgramFlow';

afterEach(() => vi.restoreAllMocks());

function readDevelopmentCapture(name: 'source' | 'gemini-pass'): Raster {
  const path = resolve('scripts/generalImageWorker/__fixtures__/overlay-structure/T3-mailbox-text-02', name + '.png');
  if (/holdout|heldout/i.test(path)) throw new Error('Expected a development fixture.');
  const physicalPath = realpathSync(path);
  if (/holdout|heldout/i.test(physicalPath)) throw new Error('Expected a development fixture.');
  const { width, height, data } = PNG.sync.read(readFileSync(physicalPath));
  return { width, height, data: new Uint8Array(data) };
}

function captureTargets() {
  const source = readDevelopmentCapture('source');
  const archived = readDevelopmentCapture('gemini-pass');
  const { width, height } = source;
  const overlay = new Uint8Array(width * height);
  const watermark = new Uint8Array(width * height);
  const partial = { ...source, data: source.data.slice() };
  const complete = { ...source, data: source.data.slice() };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const o = i * 4;
      const r = source.data[o]!;
      const g = source.data[o + 1]!;
      const b = source.data[o + 2]!;
      if (x >= 307 && x < 695 && y >= 244 && y < 574 && r > g + 24 && r > b + 24) {
        overlay[i] = 255;
        partial.data.set(archived.data.subarray(o, o + 4), o);
        complete.data.set(archived.data.subarray(o, o + 4), o);
      }
      if (x >= 750 && x < 984 && y >= 925 && y < 984 && Math.min(r, g, b) < 247) {
        watermark[i] = 255;
        complete.data.set([255, 255, 255, 255], o);
      }
    }
  }
  return { source, overlay, watermark, partial, complete };
}

it.each(['A', 'B'] as const)('routes the retained development candidate %s through grounding, competition, and Keep', async winner => {
  const { source, overlay, watermark, partial, complete } = captureTargets();
  const { width, height } = source;
  const size = { width, height };
  const goal = 'Retouch the photo annotations.';
  const model = buildTier0SceneModel({
    pixels: encodeGeneralImagePixels(width, height, source.data)!,
    nativeSize: size,
    documentRevision: 'grouped-removal-development',
    tools: {
      segmentText: async noun => noun === 'annotations' ? [overlay, watermark].map((alpha, index) => ({
        width, height, alpha, score: 0.98 - index * 0.02, scoreKind: 'detector-confidence',
      })) : [],
    },
  })!;
  const program: LayerProgram = {
    programId: 'grouped-removal', sourceSha256: model.sourceSha256, steerEpoch: 0,
    queries: [{ id: 'marks', query: { kind: 'find', noun: 'annotations', count: 'all' } }],
    pre: [{ id: 'remove', kind: 'patch', where: { part: 'marks' }, source: { inpaint: 'donor' }, detail: 'none' }],
    intent: [{ id: 'remove-marks', layerId: 'remove', say: goal }],
    post: [], reframe: null, attempts: [],
  };
  const runSource = vi.fn<RunSourceFn>((method, crop) => ({
    ...crop, data: sliceDestinationRoi('inpaint' in method && method.inpaint === 'donor' ? partial : complete, crop.roi),
  }));
  const chosenKind = winner === 'A' ? 'inpaint:donor' : 'inpaint:lama';
  const rank = vi.fn<CandidateRankerFn>(async ({ candidates }) => {
    const pick = candidates.find(candidate => candidate.sourceKind === chosenKind)!.label;
    return { winner: pick, ranking: [pick, pick === 'A' ? 'B' : 'A'], rejected: [],
      reason: 'Replay the selected candidate.', defectBox: null };
  });
  const onDraftArrived = vi.fn<NonNullable<Parameters<typeof runLayerProgramFlow>[0]['onDraftArrived']>>();
  const propose = vi.fn(async () => null);
  const score = vi.spyOn(verification, 'scoreLayerCandidate');
  const result = await runLayerProgramFlow({
    programId: program.programId, sourceSha256: program.sourceSha256, existingProgram: program,
    goal, workingSource: source, atlas: model.toPartAtlas(source),
    writePermissionMask: { size, alpha: overlay.map((value, i) => Math.max(value, watermark[i]!)) },
    scene: { native: size, working: size, backdrop: 'plain', subject: null, tilt: null, corners: [],
      logoReference: false, upscale: false, inpaintDonorAvailable: true, inpaintLamaAvailable: true, parts: [] },
    groundQuery: createSceneModelQueryResolver(model), runSource, propose, onDraftArrived, rankLayerCandidates: rank,
    pace: 'until-complete', sharePreviews: true, imageServicesAllowed: false,
    competitionConfig: { maxCandidates: 2, planCandidatesByLayerId: { remove: [{ inpaint: 'lama' }] } },
    steerEpoch: 0, isSteerEpochCurrent: () => true, signal: new AbortController().signal,
    review: async () => ({ state: 'clean', doubts: [] }),
  });
  const scores = score.mock.results.flatMap(item => item.type === 'return' ? [{
    failure: item.value.hardFailureReason,
    coverage: item.value.targetCoverage?.map(({ id, admittedPixels, changedPixels }) => ({ id, admittedPixels, changedPixels })),
  }] : []);
  const firstFinalists = rank.mock.calls[0]?.[0].candidates;
  expect(firstFinalists).toHaveLength(2);
  const confirmation = firstFinalists?.[0]?.sourceKind !== chosenKind;
  expect(rank).toHaveBeenCalledTimes(confirmation ? 2 : 1);
  if (confirmation) expect(rank.mock.calls[1]?.[0].candidates.map(candidate => candidate.candidateId))
    .toEqual(firstFinalists?.map(candidate => candidate.candidateId).reverse());
  const expectedCoverage = (label: 'A' | 'B') => [
    { id: 'marks:0', admittedPixels: 34_839, changedPixels: 34_839 },
    { id: 'marks:1', admittedPixels: 6_378, changedPixels: label === 'A' ? 0 : 6_378 },
  ];
  expect(scores).toEqual([
    { failure: null, coverage: expectedCoverage('A') },
    { failure: null, coverage: expectedCoverage('B') },
  ]);
  expect(propose).not.toHaveBeenCalled();
  expect(result.status).toBe('completed');
  if (result.status !== 'completed') throw new Error('Expected a keepable draft.');
  const expected = winner === 'A' ? partial : complete;
  expect(result.execution.retainedPatches[0]?.targetCoverage).toMatchObject(expectedCoverage(winner));
  expect(Buffer.from(result.execution.raster.data).equals(expected.data)).toBe(true);
  const kept = renderLayerProgramPublication(source, buildLayerProgramOperationRaster(result.execution).programSteps!).after;
  expect(Buffer.from(kept.data).equals(expected.data)).toBe(true);
  expect(onDraftArrived).toHaveBeenCalledTimes(confirmation ? 2 : 1);
  if (confirmation) expect(onDraftArrived.mock.calls[0]?.[0].rankingPending).toBe(true);
  const finalArrival = onDraftArrived.mock.calls.at(-1)?.[0];
  expect(finalArrival?.measuredChecksPassed).toBe(true);
  const missed = winner === 'A' ? [expect.objectContaining({
    groundedMarkTargetId: 'marks:1', primitive: 'edit-effect', from: 'measured', gating: false,
  })] : [];
  expect(result.verdict.doubts).toEqual(missed);
  expect(finalArrival?.verdict?.doubts).toEqual(missed);
  expect(result.verdict.doubts.every(doubt => doubt.suggestedFix === undefined)).toBe(true);
});

it('keeps the hole and adjacent type unchanged across an odd-sized native grid', async () => {
  const size = { width: 81, height: 67 };
  const nativeSize = { width: 163, height: 137 };
  const source: Raster = { ...size, data: new Uint8Array(size.width * size.height * 4) };
  const edited = { ...size, data: new Uint8Array(source.data.length) };
  const large = new Uint8Array(size.width * size.height);
  const small = new Uint8Array(large.length);
  for (let y = 0; y < size.height; y++) {
    for (let x = 0; x < size.width; x++) {
      const i = y * size.width + x;
      const hole = x >= 15 && x < 21 && y >= 19 && y < 25;
      const sticker = x >= 10 && x < 27 && y >= 13 && y < 31 && !hole;
      const print = x >= 41 && x < 46 && y >= 34 && y < 44;
      const adjacent = x === 46 && y >= 34 && y < 44;
      large[i] = sticker ? 255 : 0;
      small[i] = print ? 255 : 0;
      const level = print || adjacent ? 157 : 160;
      edited.data.set([level, level, level, 255], i * 4);
      source.data.set(sticker ? [210, 32, 39, 255] : edited.data.subarray(i * 4, i * 4 + 4), i * 4);
    }
  }
  const model = buildTier0SceneModel({
    pixels: encodeGeneralImagePixels(size.width, size.height, source.data)!,
    nativeSize, documentRevision: 'odd-native-group',
    tools: { segmentText: async () => [large, small].map(alpha => ({ ...size, alpha, score: 0.95, scoreKind: 'detector-confidence' })) },
  })!;
  expect((await model.groundPartQuery('marks', { kind: 'find', noun: 'annotations', count: 'all' })).status).toBe('resolved');
  const program: LayerProgram = {
    programId: 'odd-native-group', sourceSha256: model.sourceSha256, steerEpoch: 0, queries: [], attempts: [],
    pre: [{ id: 'remove', kind: 'patch', where: { part: 'marks' }, source: { inpaint: 'donor' }, detail: 'none' }],
    intent: [{ id: 'intent', layerId: 'remove', say: 'Retouch the photo annotations.' }], post: [], reframe: null,
  };
  const permission = large.map((value, i) => Math.max(value, small[i]!));
  const native = resampleRgbaCatmullRom(source, nativeSize.width, nativeSize.height);
  const execution = await executeLayerProgram({
    program, atlas: model.toPartAtlas(native), cache: createLayerRenderCache(), target: 'preview', workingSource: source,
    writePermissionMask: { alpha: permission, size },
    resolveMatte: adaptResolveMatteForRunner(resolveMatte),
    runSource: (_method, crop) => ({ ...crop, data: sliceDestinationRoi(edited, crop.roi) }),
  });
  expect(execution.retainedPatches[0]?.targetCoverage).toMatchObject([
    { id: 'marks:0', changedPixels: 270 },
    { id: 'marks:1', changedPixels: 0 },
  ]);
  expect(Buffer.from(execution.raster.data).equals(edited.data)).toBe(true);
  const kept = renderLayerProgramPublication(native, buildLayerProgramOperationRaster(execution).programSteps!).after;
  const nativeRoi = { x: 0, y: 0, ...nativeSize };
  const nativeAllowed = projectWriteScope(permission, size, nativeSize, nativeRoi);
  const nativeSticker = projectWriteScope(large, size, nativeSize, nativeRoi);
  let inside = 0;
  let outside = 0;
  for (let i = 0; i < nativeAllowed.length; i++) {
    const o = i * 4;
    if (kept.data[o] === native.data[o] && kept.data[o + 1] === native.data[o + 1]
      && kept.data[o + 2] === native.data[o + 2] && kept.data[o + 3] === native.data[o + 3]) continue;
    if (nativeSticker[i]) inside++;
    if (!nativeAllowed[i]) outside++;
  }
  expect(inside).toBeGreaterThan(0);
  expect(outside).toBe(0);
});
