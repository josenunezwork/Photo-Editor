import { describe, expect, it, vi } from 'vitest';
import { renderNativeLayerRoi } from '@/lib/automation/generalImage/layerProgramRunner';
import type { GeneralImageLayerSourceRequest, GeneralImageLayerSourceResult } from '@/lib/automation/generalImage/layerSourceProtocol';
import { computeRing } from '@/lib/automation/generalImage/matteExpr';
import { decodeGeneralImageBytes, decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_LIMITS, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { downsampleWholePhotoRgba } from '@/lib/automation/generalImage/wholePhotoScale';
import { proposeLayerCandidates, runLayerCompetition } from '@/lib/automation/generalImage/sources';
import type { RunLayerCompetitionInput } from '@/lib/automation/generalImage/sources/compete';
import {
  LAMA_NO_UNMASKED_CONTEXT, LAMA_UNCHANGED_TARGET,
} from '@/lib/automation/generalImage/sources/workerRefusalReasons';
import { createGeneralImageProgramWorkerSources } from './generalImageProgramWorkerSources';

type Dispatch = NonNullable<GeneralImageWorkerPort['runLayerSource']>;
type Rect = { x: number; y: number; width: number; height: number };

/**
 * A working photo whose native original is twice the size, striped, with square dark marks. The native ROI is the marks'
 * bounding box plus `margin` native pixels; the working matte is the same box on the working grid.
 */
function twoTimesNativeFixture(native: { width: number; height: number }, marks: readonly Rect[], margin: number) {
  const data = new Uint8Array(native.width * native.height * 4);
  const nativeMask = new Uint8Array(native.width * native.height);
  let state = 77;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000 - 0.5;
  };
  for (let y = 0; y < native.height; y++) for (let x = 0; x < native.width; x++) {
    const index = y * native.width + x;
    const mark = marks.some(r => x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height);
    const value = mark ? 60 : Math.round((x % 8 < 4 ? 160 : 220) + (random() + random()) * 4);
    data.set([value, value, value, 255], index * 4);
    nativeMask[index] = mark ? 255 : 0;
  }
  const size = { width: native.width / 2, height: native.height / 2 };
  const working = { ...size, data: downsampleWholePhotoRgba(data, native.width, native.height, size.width, size.height) };
  const workingMask = Uint8Array.from({ length: size.width * size.height },
    (_, i) => nativeMask[2 * Math.floor(i / size.width) * native.width + 2 * (i % size.width)]!);
  const x0 = Math.min(...marks.map(r => r.x)) - margin;
  const y0 = Math.min(...marks.map(r => r.y)) - margin;
  const x1 = Math.max(...marks.map(r => r.x + r.width)) + margin;
  const y1 = Math.max(...marks.map(r => r.y + r.height)) + margin;
  const nativeRoi = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
  const roi = { x: x0 / 2, y: y0 / 2, width: nativeRoi.width / 2, height: nativeRoi.height / 2 };
  const crop = (mask: Uint8Array, width: number, r: Rect) => Uint8Array.from({ length: r.width * r.height },
    (_, i) => mask[(r.y + Math.floor(i / r.width)) * width + r.x + i % r.width]!);
  const alpha = crop(workingMask, size.width, roi);
  const matte = { roi, alpha, band: computeRing(alpha, roi.width, roi.height, 6), reliable: true };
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

/** Runs one LaMa competition through the real worker sources, with or without the native-ROI render. */
async function competeLama(fixture: ReturnType<typeof twoTimesNativeFixture>, dispatch: Dispatch, withNative: boolean) {
  const { native, working, matte, nativeMatte, atlas } = fixture;
  const pixels = encodeGeneralImagePixels(working.width, working.height, working.data)!;
  const signal = new AbortController().signal;
  const sources = createGeneralImageProgramWorkerSources({
    status: vi.fn(), propose: vi.fn(), experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(), runLayerSource: dispatch,
  }, {
    source: { id: 'photo', name: 'Photo', role: 'source', ...pixels }, workingBytes: working.data, nativeSize: native,
    assets: [], layerSources: ['lama'], sceneModel: null, taskId: 'refusal-tile', signal,
    dispatchGenerativeSource: vi.fn(),
  });
  const layer = { id: 'mark', kind: 'patch', where: { part: 'mark' },
    source: { op: 'remove-mark', params: {} }, detail: 'none' } as const;
  const proposals = proposeLayerCandidates(layer, { markRemovalAvailable: true, inpaintDonorAvailable: false,
    inpaintLamaAvailable: true }).filter(proposal => proposal.id === 'mark:lama');
  expect(proposals.map(({ sourceKind }) => sourceKind)).toEqual(['inpaint:lama']);
  const runSource = sources.forCompetition!(signal);
  const nativeOutcomes: string[] = [];
  const renderNative: NonNullable<RunLayerCompetitionInput['renderNative']> = (proposal, resolved, competitionSource, limit) =>
    renderNativeLayerRoi({ ...layer, source: proposal.source, detail: proposal.detail },
      { window: { ...native, roi: { x: 0, y: 0, width: native.width, height: native.height } }, matte: nativeMatte },
      working, resolved, atlas, competitionSource, limit, signal).then(rendered => {
      nativeOutcomes.push(rendered ? 'rendered' : 'fell through');
      return rendered;
    }, (error: unknown) => {
      nativeOutcomes.push(`refused (${error instanceof Error ? error.message : String(error)})`);
      throw error;
    });
  const result = await runLayerCompetition({ layer, intent: 'Remove the mark.', baseRaster: working, matte, proposals,
    runSource, stage: { atlas, grid: 'working', frame: null }, sharePreviews: false,
    ...(withNative ? { renderNative } : {}) });
  return { result, nativeOutcomes };
}

/** Paints every masked pixel of the request's crop mid-grey: a LaMa answer that changes the target. */
function paintedReply(request: GeneralImageLayerSourceRequest): GeneralImageLayerSourceResult {
  if (request.kind !== 'lama') throw new Error(`unexpected ${request.kind}`);
  const { width, height } = request.crop;
  const rgba = decodeGeneralImagePixels(request.crop)!.slice();
  const mask = decodeGeneralImageBytes(request.alpha8Base64, width * height)!;
  for (let i = 0; i < mask.length; i++) if (mask[i]) rgba.set([190, 190, 190], i * 4);
  return { kind: 'pixels', pixels: encodeGeneralImagePixels(width, height, rgba)!, summary: 'LaMa', measurements: {} };
}

/** Counts every worker job by crop size; `answer` picks each reply by its 0-based job index. */
function countingWorker(answer: (request: GeneralImageLayerSourceRequest, job: number) => GeneralImageLayerSourceResult) {
  const sizes: string[] = [];
  const dispatch = vi.fn<Dispatch>(async request => {
    sizes.push('crop' in request ? `${request.crop.width}x${request.crop.height}` : request.kind);
    return answer(request, sizes.length - 1);
  });
  return { dispatch, sizes };
}

const refuse = (reason: string): GeneralImageLayerSourceResult => ({ kind: 'refused', sourceKind: 'inpaint:lama', reason });

describe('a refusal from one tile of a native ROI', () => {
  // 2200x2000 native (4.4 MP, above the 4,194,304 px wire limit), 1100x1000 working. Two marks in opposite corners,
  // so the padded native ROI is the whole photo and is cut into tiles; exactly two tiles hold mask pixels.
  const tiled = () => twoTimesNativeFixture({ width: 2200, height: 2000 },
    [{ x: 200, y: 200, width: 64, height: 64 }, { x: 1900, y: 1700, width: 64, height: 64 }], 16);

  it('falls through to the working grid, which renders the layer as one crop', async () => {
    const fixture = tiled();
    expect(fixture.native.width * fixture.native.height).toBeGreaterThan(GENERAL_IMAGE_LIMITS.maxPixels);
    const worker = countingWorker((request, job) => job === 1 ? refuse(LAMA_UNCHANGED_TARGET) : paintedReply(request));
    const { result, nativeOutcomes } = await competeLama(fixture, worker.dispatch, true);
    // Main: two tile jobs, then the layer refuses ('refused (LaMa did not change the target pixels.)', result null).
    expect(nativeOutcomes).toEqual(['fell through']);
    expect(worker.sizes).toHaveLength(3);
    const [tileA, tileB, workingCrop] = worker.sizes;
    expect([tileA, tileB].every(size => Number(size!.split('x')[0]) < fixture.native.width)).toBe(true);
    expect(workingCrop).toBe('994x894');
    expect(result).not.toBeNull();
  });

  it('still refuses the layer when the same reason answers an untiled native crop', async () => {
    const fixture = twoTimesNativeFixture({ width: 320, height: 320 }, [{ x: 128, y: 128, width: 32, height: 32 }], 16);
    const worker = countingWorker(() => refuse(LAMA_UNCHANGED_TARGET));
    const { result, nativeOutcomes } = await competeLama(fixture, worker.dispatch, true);
    expect(worker.sizes).toEqual(['320x320']);
    expect(nativeOutcomes).toEqual([`refused (${LAMA_UNCHANGED_TARGET})`]);
    expect(result).toBeNull();
  });
});

describe('LaMa on the working grid', () => {
  // 160x160 working photo, 32x32 working matte, padded LaMa crop 128x128.
  const small = () => twoTimesNativeFixture({ width: 320, height: 320 }, [{ x: 128, y: 128, width: 32, height: 32 }], 16);

  it('widens once to the whole photo after a context refusal, and renders from the wider crop', async () => {
    const worker = countingWorker((request, job) => job === 0 ? refuse(LAMA_NO_UNMASKED_CONTEXT) : paintedReply(request));
    const { result } = await competeLama(small(), worker.dispatch, false);
    // Main: ['128x128'] and the candidate refuses.
    expect(worker.sizes).toEqual(['128x128', '160x160']);
    expect(result).not.toBeNull();
  });

  it('widens at most once', async () => {
    const worker = countingWorker(() => refuse(LAMA_NO_UNMASKED_CONTEXT));
    const { result } = await competeLama(small(), worker.dispatch, false);
    expect(worker.sizes).toEqual(['128x128', '160x160']);
    expect(result).toBeNull();
  });

  it.each([
    LAMA_UNCHANGED_TARGET,
    'LaMa returned a tile with the wrong dimensions.',
  ])('sends any other refusal once: %s', async reason => {
    const worker = countingWorker(() => refuse(reason));
    await competeLama(small(), worker.dispatch, false);
    expect(worker.sizes).toEqual(['128x128']);
  });

  it('does not widen when the padded crop already holds the whole photo', async () => {
    // 100x100 working photo: the 48 px pad around the centred 32x32 matte reaches every edge.
    const fixture = twoTimesNativeFixture({ width: 200, height: 200 }, [{ x: 84, y: 84, width: 32, height: 32 }], 16);
    const worker = countingWorker(() => refuse(LAMA_NO_UNMASKED_CONTEXT));
    await competeLama(fixture, worker.dispatch, false);
    expect(worker.sizes).toEqual(['100x100']);
  });
});
