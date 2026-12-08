import { describe, expect, it, vi } from 'vitest';
import { renderNativeLayerRoi } from '@/lib/automation/generalImage/layerProgramRunner';
import { GENERAL_IMAGE_DONOR_PHASE_REFUSAL, type GeneralImageLayerSourceRequest } from '@/lib/automation/generalImage/layerSourceProtocol';
import { computeRing } from '@/lib/automation/generalImage/matteExpr';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { downsampleWholePhotoRgba } from '@/lib/automation/generalImage/wholePhotoScale';
import { proposeLayerCandidates, runLayerCompetition } from '@/lib/automation/generalImage/sources';
import type { RunLayerCompetitionInput } from '@/lib/automation/generalImage/sources/compete';
import { createGeneralImageProgramWorkerSources } from './generalImageProgramWorkerSources';

type Dispatch = NonNullable<GeneralImageWorkerPort['runLayerSource']>;

const NO_SUPPORTED_REMOVAL = 'The available methods could not establish a supported removal.';
const TOO_LITTLE_CONTEXT = 'There is too little opaque context around the mark.';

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

/** Runs one remove-mark competition (measured removal and donor) through the real worker-source wrapper. */
async function compete(dispatch: Dispatch, options: { native?: boolean } = {}) {
  const { native, working, matte, nativeMatte, atlas } = twoTimesNativeFixture();
  const pixels = encodeGeneralImagePixels(working.width, working.height, working.data)!;
  const signal = new AbortController().signal;
  const sources = createGeneralImageProgramWorkerSources({
    status: vi.fn(), propose: vi.fn(), experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(), runLayerSource: dispatch,
  }, {
    source: { id: 'photo', name: 'Photo', role: 'source', ...pixels }, workingBytes: working.data, nativeSize: native,
    assets: [], layerSources: ['remove-mark', 'donor'], sceneModel: null, taskId: 'refusal-cascade', signal,
    dispatchGenerativeSource: vi.fn(),
  });
  const layer = { id: 'mark', kind: 'patch', where: { part: 'mark' },
    source: { op: 'remove-mark', params: {} }, detail: 'none' } as const;
  const proposals = proposeLayerCandidates(layer, { markRemovalAvailable: true, inpaintDonorAvailable: true,
    inpaintLamaAvailable: false }).filter(({ id }) => id === 'mark:baseline' || id === 'mark:donor');
  expect(proposals.map(({ sourceKind }) => sourceKind).sort()).toEqual(['inpaint:donor', 'op:remove-mark']);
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
    runSource, stage: { atlas, grid: 'working', frame: null }, sharePreviews: false,
    ...(options.native === false ? {} : { renderNative }) });
  return { result, nativeOutcomes: nativeOutcomes.sort() };
}

function recordingWorker(reasonFor: (request: GeneralImageLayerSourceRequest) => string) {
  const requests: GeneralImageLayerSourceRequest[] = [];
  const dispatch = vi.fn<Dispatch>(async request => {
    requests.push(request);
    return { kind: 'refused', sourceKind: request.kind === 'donor' ? 'inpaint:donor' : 'op:remove-mark', reason: reasonFor(request) };
  });
  const count = (kind: GeneralImageLayerSourceRequest['kind']) => requests.filter(request => request.kind === kind).length;
  const sizes = (kind: GeneralImageLayerSourceRequest['kind']) => requests.filter(request => request.kind === kind)
    .map(request => 'crop' in request ? `${request.crop.width}x${request.crop.height}` : `${request.fullPhoto.width}x${request.fullPhoto.height}`);
  return { dispatch, count, sizes };
}

describe('deterministic worker refusals on a photo larger than the working grid', () => {
  it('dispatches a region refusal once per source instead of native, working grid and full photo', async () => {
    const worker = recordingWorker(request => request.kind === 'donor' ? GENERAL_IMAGE_DONOR_PHASE_REFUSAL : NO_SUPPORTED_REMOVAL);
    const { result, nativeOutcomes } = await compete(worker.dispatch);
    // Main: remove-mark 3 (native ROI, working crop, whole working photo), donor 2 (native ROI, working photo).
    expect({ removeMark: worker.count('remove-mark'), donor: worker.count('donor') }).toEqual({ removeMark: 1, donor: 1 });
    expect(worker.sizes('remove-mark')).toEqual(['320x320']);
    // The new branch in renderNativeLayerRoi: each region refusal ends the layer's attempt instead of falling through.
    expect(nativeOutcomes).toEqual([
      `inpaint:donor: refused (${GENERAL_IMAGE_DONOR_PHASE_REFUSAL})`,
      `op:remove-mark: refused (${NO_SUPPORTED_REMOVAL})`,
    ]);
    expect(result).toBeNull();
  });

  it('still widens a context-starved removal to the whole working photo', async () => {
    const worker = recordingWorker(request => request.kind === 'donor' ? GENERAL_IMAGE_DONOR_PHASE_REFUSAL : TOO_LITTLE_CONTEXT);
    const { nativeOutcomes } = await compete(worker.dispatch);
    expect(nativeOutcomes).toEqual([`inpaint:donor: refused (${GENERAL_IMAGE_DONOR_PHASE_REFUSAL})`, 'op:remove-mark: fell through']);
    // Native ROI, the padded working crop, then the whole 160 px working photo: as on main.
    expect(worker.sizes('remove-mark')).toEqual(['320x320', '128x128', '160x160']);
    expect(worker.count('donor')).toBe(1);
  });

  it.each([
    ['an unlisted refusal', 'Insufficient backdrop contrast.'],
    ['a sandbox refusal', 'Worker source refused (sandbox:timeout).'],
  ])('treats %s as transient, exactly as on main', async (_label, reason) => {
    const worker = recordingWorker(() => reason);
    const { nativeOutcomes } = await compete(worker.dispatch);
    expect(nativeOutcomes).toEqual(['inpaint:donor: fell through', 'op:remove-mark: fell through']);
    expect(worker.sizes('remove-mark')).toEqual(['320x320', '128x128', '160x160']);
    expect(worker.count('donor')).toBe(2);
  });

  it('leaves a transport failure to the competition, exactly as on main', async () => {
    const dispatch = vi.fn<Dispatch>(async () => { throw new Error('Worker connection reset.'); });
    await expect(compete(dispatch)).rejects.toThrow('Worker connection reset.');
    expect(dispatch).toHaveBeenCalledOnce();
  });

  it('without a native render, a region refusal skips the full-photo widening', async () => {
    const worker = recordingWorker(request => request.kind === 'donor' ? GENERAL_IMAGE_DONOR_PHASE_REFUSAL : NO_SUPPORTED_REMOVAL);
    await compete(worker.dispatch, { native: false });
    expect(worker.sizes('remove-mark')).toEqual(['128x128']);
    expect(worker.count('donor')).toBe(1);
  });
});
