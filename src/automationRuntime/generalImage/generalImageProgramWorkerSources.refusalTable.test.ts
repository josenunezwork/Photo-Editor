import { describe, expect, it, vi } from 'vitest';
import { renderNativeLayerRoi } from '@/lib/automation/generalImage/layerProgramRunner';
import type { GeneralImageLayerSourceRequest } from '@/lib/automation/generalImage/layerSourceProtocol';
import { computeRing } from '@/lib/automation/generalImage/matteExpr';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { downsampleWholePhotoRgba } from '@/lib/automation/generalImage/wholePhotoScale';
import { proposeLayerCandidates, runLayerCompetition } from '@/lib/automation/generalImage/sources';
import type { RunLayerCompetitionInput } from '@/lib/automation/generalImage/sources/compete';
import {
  LAMA_EMPTY_TARGET_MASK, LAMA_NO_UNMASKED_CONTEXT, LAMA_UNCHANGED_TARGET, MARK_REMOVAL_NEEDS_OPAQUE_REGION,
  MARK_REMOVAL_NO_MARK_FOUND,
} from '@/lib/automation/generalImage/sources/workerRefusalReasons';
import { createGeneralImageProgramWorkerSources } from './generalImageProgramWorkerSources';

type Dispatch = NonNullable<GeneralImageWorkerPort['runLayerSource']>;
type Kind = 'remove-mark' | 'lama';

// Same synthetic 2x-native fixture as generalImageProgramWorkerSources.refusalCascade.test.ts.
/** A working photo at 160 px whose native original is twice the size, with one dark mark on a striped surround. */
function twoTimesNativeFixture() {
  const native = { width: 320, height: 320 };
  const data = new Uint8Array(native.width * native.height * 4);
  const nativeMask = new Uint8Array(native.width * native.height);
  let state = 77;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000 - 0.5;
  };
  for (let y = 0; y < native.height; y++) for (let x = 0; x < native.width; x++) {
    const index = y * native.width + x;
    const mark = x >= 128 && x < 160 && y >= 128 && y < 160;
    // A striped surround keeps the measured removal off the flat-ring shortcut, so it reaches the worker.
    const value = mark ? 60 : Math.round((x % 8 < 4 ? 160 : 220) + (random() + random()) * 4);
    data.set([value, value, value, 255], index * 4);
    nativeMask[index] = mark ? 255 : 0;
  }
  const size = { width: 160, height: 160 };
  const working = { ...size, data: downsampleWholePhotoRgba(data, native.width, native.height, size.width, size.height) };
  const workingMask = Uint8Array.from({ length: size.width * size.height },
    (_, i) => nativeMask[2 * Math.floor(i / size.width) * native.width + 2 * (i % size.width)]!);
  const roi = { x: 56, y: 56, width: 32, height: 32 };
  const crop = (mask: Uint8Array, width: number, r: typeof roi) => Uint8Array.from({ length: r.width * r.height },
    (_, i) => mask[(r.y + Math.floor(i / r.width)) * width + r.x + i % r.width]!);
  const alpha = crop(workingMask, size.width, roi);
  const matte = { roi, alpha, band: computeRing(alpha, roi.width, roi.height, 6), reliable: true };
  const nativeRoi = { x: 112, y: 112, width: 64, height: 64 };
  const nativeAlpha = crop(nativeMask, native.width, nativeRoi);
  const nativeMatte = { roi: nativeRoi, alpha: nativeAlpha,
    band: computeRing(nativeAlpha, nativeRoi.width, nativeRoi.height, 12), reliable: true };
  const atlas = {
    workingSize: size, nativeSize: native,
    getMask: (_ref: unknown, grid: string) => grid === 'working' ? workingMask : nativeMask,
    isReliable: () => true, listParts: () => ['mark'], listPicks: () => [],
  };
  return { native: { ...native, data }, working, matte, nativeMatte, atlas };
}

/** Runs one competition with a single worker candidate (measured removal or LaMa) through the real worker sources. */
async function compete(kind: Kind, dispatch: Dispatch) {
  const { native, working, matte, nativeMatte, atlas } = twoTimesNativeFixture();
  const pixels = encodeGeneralImagePixels(working.width, working.height, working.data)!;
  const signal = new AbortController().signal;
  const sources = createGeneralImageProgramWorkerSources({
    status: vi.fn(), propose: vi.fn(), experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(), runLayerSource: dispatch,
  }, {
    source: { id: 'photo', name: 'Photo', role: 'source', ...pixels }, workingBytes: working.data, nativeSize: native,
    assets: [], layerSources: [kind], sceneModel: null, taskId: 'refusal-table', signal,
    dispatchGenerativeSource: vi.fn(),
  });
  const layer = { id: 'mark', kind: 'patch', where: { part: 'mark' },
    source: { op: 'remove-mark', params: {} }, detail: 'none' } as const;
  const id = kind === 'lama' ? 'mark:lama' : 'mark:baseline';
  const proposals = proposeLayerCandidates(layer, { markRemovalAvailable: true, inpaintDonorAvailable: false,
    inpaintLamaAvailable: kind === 'lama' }).filter(proposal => proposal.id === id);
  expect(proposals.map(({ sourceKind }) => sourceKind)).toEqual([kind === 'lama' ? 'inpaint:lama' : 'op:remove-mark']);
  const runSource = sources.forCompetition!(signal);
  const nativeOutcomes: string[] = [];
  const renderNative: NonNullable<RunLayerCompetitionInput['renderNative']> = (proposal, resolved, competitionSource, limit) =>
    renderNativeLayerRoi({ ...layer, source: proposal.source, detail: proposal.detail },
      { window: { ...native, roi: { x: 0, y: 0, width: native.width, height: native.height } }, matte: nativeMatte },
      working, resolved, atlas, competitionSource, limit, signal).then(rendered => {
      nativeOutcomes.push(`${proposal.sourceKind}: ${rendered ? 'rendered' : 'fell through'}`);
      return rendered;
    }, (error: unknown) => {
      nativeOutcomes.push(`${proposal.sourceKind}: refused (${error instanceof Error ? error.message : String(error)})`);
      throw error;
    });
  const result = await runLayerCompetition({ layer, intent: 'Remove the mark.', baseRaster: working, matte, proposals,
    runSource, stage: { atlas, grid: 'working', frame: null }, sharePreviews: false, renderNative });
  return { result, nativeOutcomes };
}

function refusingWorker(reason: string) {
  const requests: GeneralImageLayerSourceRequest[] = [];
  const dispatch = vi.fn<Dispatch>(async request => {
    requests.push(request);
    return { kind: 'refused', sourceKind: request.kind === 'lama' ? 'inpaint:lama' : `op:${request.kind}`, reason };
  });
  const sizes = () => requests.map(request => 'crop' in request ? `${request.crop.width}x${request.crop.height}` : request.kind);
  return { dispatch, sizes };
}

describe('the refusal table rows added after the cascade', () => {
  it.each([
    LAMA_UNCHANGED_TARGET,
    LAMA_EMPTY_TARGET_MASK,
  ])('dispatches a LaMa region refusal once: %s', async reason => {
    const worker = refusingWorker(reason);
    const { result, nativeOutcomes } = await compete('lama', worker.dispatch);
    // Main: twice (native ROI, then the padded working crop).
    expect(worker.sizes()).toEqual(['320x320']);
    expect(nativeOutcomes).toEqual([`inpaint:lama: refused (${reason})`]);
    expect(result).toBeNull();
  });

  it('still retries a context-starved LaMa refusal on the working grid', async () => {
    const worker = refusingWorker(LAMA_NO_UNMASKED_CONTEXT);
    const { nativeOutcomes } = await compete('lama', worker.dispatch);
    expect(nativeOutcomes).toEqual(['inpaint:lama: fell through']);
    // The working crop widens once to the whole working photo (tl6-refusaltile). Main: ['320x320', '128x128'].
    expect(worker.sizes()).toEqual(['320x320', '128x128', '160x160']);
  });

  it.each([
    MARK_REMOVAL_NEEDS_OPAQUE_REGION,
    MARK_REMOVAL_NO_MARK_FOUND,
  ])('dispatches a measured-removal region refusal once: %s', async reason => {
    const worker = refusingWorker(reason);
    const { result, nativeOutcomes } = await compete('remove-mark', worker.dispatch);
    // Main: three times (native ROI, padded working crop, whole working photo).
    expect(worker.sizes()).toEqual(['320x320']);
    expect(nativeOutcomes).toEqual([`op:remove-mark: refused (${reason})`]);
    expect(result).toBeNull();
  });

  it.each([
    ['an unlisted LaMa reason', 'lama', 'LaMa returned a tile with the wrong dimensions.', ['320x320', '128x128']],
    ['a LaMa tile refusal', 'lama', 'LaMa tile 1 refused (sandbox:timeout).', ['320x320', '128x128']],
    ['an unlisted removal reason', 'remove-mark', 'Insufficient backdrop contrast.', ['320x320', '128x128', '160x160']],
  ] as const)('treats %s as transient, exactly as on main', async (_label, kind, reason, sizes) => {
    const worker = refusingWorker(reason);
    const { nativeOutcomes } = await compete(kind, worker.dispatch);
    expect(nativeOutcomes).toEqual([`${kind === 'lama' ? 'inpaint:lama' : 'op:remove-mark'}: fell through`]);
    expect(worker.sizes()).toEqual(sizes);
  });

  it.each(['lama', 'remove-mark'] as const)('leaves a %s transport failure to the competition, exactly as on main', async kind => {
    const dispatch = vi.fn<Dispatch>(async () => { throw new Error('Worker connection reset.'); });
    await expect(compete(kind, dispatch)).rejects.toThrow('Worker connection reset.');
    expect(dispatch).toHaveBeenCalledOnce();
  });
});
