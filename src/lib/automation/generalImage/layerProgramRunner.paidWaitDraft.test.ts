import { describe, expect, it, vi } from 'vitest';
import { adaptResolveMatteForRunner } from '@/automationRuntime/generalImage/layerProgramFlow';
import {
  createLayerRenderCache,
  executeLayerProgram,
  paidWaitDraftFrom,
  type LayerProgramExecutionResult,
  type LayerProgramPartialFrame,
} from './layerProgramRunner';
import type { LayerProgram, PartAtlas, PixelRect, Raster, RunSourceFn, Source } from './layerProgramTypes';
import { registerPaidMarkSource } from './paidMarkFootprint';
import { decodeGeneralImagePixels } from './pixels';

const size = { width: 48, height: 40 };
const mark: PixelRect = { x: 12, y: 10, width: 20, height: 14 };

function photo(): Raster {
  const data = new Uint8Array(size.width * size.height * 4);
  for (let y = 0; y < size.height; y++) for (let x = 0; x < size.width; x++) {
    const inMark = x >= mark.x && x < mark.x + mark.width && y >= mark.y && y < mark.y + mark.height;
    data.set(inMark ? [20, 24, 30, 255] : [120 + (x % 7), 130 + (y % 5), 140, 255], (y * size.width + x) * 4);
  }
  return { ...size, data };
}

function rectMask(rect: PixelRect): Uint8Array {
  const mask = new Uint8Array(size.width * size.height);
  for (let y = rect.y; y < rect.y + rect.height; y++) mask.fill(255, y * size.width + rect.x, y * size.width + rect.x + rect.width);
  return mask;
}

const markMask = rectMask(mark);
const atlas: PartAtlas = {
  workingSize: size, nativeSize: size, isReliable: () => true, listParts: () => ['mark'], listPicks: () => [],
  getMask: (_ref, _grid, roi) => roi
    ? Uint8Array.from({ length: roi.width * roi.height }, (_, i) =>
      markMask[(roi.y + Math.floor(i / roi.width)) * size.width + roi.x + (i % roi.width)]!)
    : markMask,
};

const LOCAL_TONE = [90, 95, 100, 255] as const;
const PAID_TONE = [130, 135, 140, 255] as const;
/** Paints every crop pixel inside the alpha with one tone: the local fill or the paid result. */
const paint = (tone: readonly number[]): RunSourceFn => (_source, crop, alpha) => {
  const data = crop.data.slice();
  for (let i = 0; i < alpha.length; i++) if (alpha[i]) data.set(tone, i * 4);
  return { ...crop, data };
};

const localSource: Source = { fill: [90, 95, 100] };
const paidSource = { generative: { kind: 'remove' as const, prompt: 'Remove the mark.', refs: [] } };
const markMatte = adaptResolveMatteForRunner()({ part: 'mark' }, undefined, atlas, 'working');
registerPaidMarkSource(paidSource, { roi: markMatte.roi, alpha: markMatte.alpha.slice() });

const program = (source: Source, steerEpoch = 0): LayerProgram => ({
  programId: 'paid-wait', sourceSha256: 'a'.repeat(64), steerEpoch, intent: [], attempts: [], queries: [], reframe: null, post: [],
  pre: [{ id: 'mark', kind: 'patch', where: { part: 'mark' }, source, detail: 'none' }],
});

async function localDraft(source = photo()): Promise<LayerProgramExecutionResult> {
  return executeLayerProgram({ program: program(localSource), atlas, cache: createLayerRenderCache(), target: 'preview',
    workingSource: source, resolveMatte: adaptResolveMatteForRunner(), runSource: paint(LOCAL_TONE) });
}

/** A paid source that resolves only when the test says so, the way an image-service call holds for 20-40 s. */
function delayedPaid() {
  let release = (): void => undefined;
  let fail = (_error: Error): void => undefined;
  let dispatched = 0;
  const gate = new Promise<void>((resolve, reject) => { release = resolve; fail = reject; });
  gate.catch(() => undefined);
  const runSource: RunSourceFn = async (source, crop, alpha, band, stage) => {
    dispatched += 1;
    await gate;
    return paint(PAID_TONE)(source, crop, alpha, band, stage);
  };
  return { runSource, release: () => release(), fail: (error: Error) => fail(error), get dispatched() { return dispatched; } };
}

const at = (raster: Raster, x: number, y: number) => Array.from(raster.data.subarray((y * raster.width + x) * 4, (y * raster.width + x) * 4 + 4));
const decode = (frame: LayerProgramPartialFrame) => {
  const pixels = decodeGeneralImagePixels(frame.pixels)!;
  return { ...size, data: pixels } as Raster;
};
const plain = (value: unknown): unknown => typeof value === 'function' ? 'function'
  : ArrayBuffer.isView(value) ? Array.from(value as Uint8Array)
  : Array.isArray(value) ? value.map(plain)
  : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, plain(item)])) : value;
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

describe('on-device draft while the image service works', () => {
  it('shows the local draft before the paid call resolves, then the paid step, with identical results to a run with no listener', async () => {
    const source = photo();
    const local = await localDraft(source);
    const draft = paidWaitDraftFrom(local, 'mark', 'pre');
    expect(draft?.patches).toHaveLength(1);

    const paid = delayedPaid();
    const frames: LayerProgramPartialFrame[] = [];
    const running = executeLayerProgram({ program: program(paidSource), atlas, cache: createLayerRenderCache(), target: 'preview',
      workingSource: source, resolveMatte: adaptResolveMatteForRunner(), runSource: paid.runSource,
      paidWaitDraft: draft, onPartialPreview: frame => frames.push(frame) });
    await vi.waitFor(() => expect(paid.dispatched).toBe(1));
    await settle();
    // Before the paid source resolves: exactly one frame, the on-device draft, under the paid layer's id.
    expect(frames).toHaveLength(1);
    expect(frames[0]).toMatchObject({ layerId: 'mark', index: 0, total: 1, steerEpoch: 0 });
    const waitFrame = decode(frames[0]!);
    expect(Array.from(waitFrame.data)).toEqual(Array.from(local.raster.data));
    expect(at(waitFrame, mark.x + 2, mark.y + 2)).toEqual([...LOCAL_TONE]);
    paid.release();
    const withListener = await running;
    expect(frames.map(frame => frame.layerId)).toEqual(['mark', 'mark']);
    expect(at(decode(frames[1]!), mark.x + 2, mark.y + 2)).toEqual([...PAID_TONE]);

    const quiet = delayedPaid();
    quiet.release();
    const withoutListener = await executeLayerProgram({ program: program(paidSource), atlas, cache: createLayerRenderCache(),
      target: 'preview', workingSource: source, resolveMatte: adaptResolveMatteForRunner(), runSource: quiet.runSource });
    expect(withListener.outputDigest).toBe(withoutListener.outputDigest);
    expect(withListener.raster.data).toEqual(withoutListener.raster.data);
    // Native replay limits are closures made per run; everything else is compared byte for byte.
    expect(plain(withListener.retainedPatches)).toEqual(plain(withoutListener.retainedPatches));
    expect(withListener.traces).toEqual(withoutListener.traces);
    expect({ hits: withListener.cacheHits, misses: withListener.cacheMisses })
      .toEqual({ hits: withoutListener.cacheHits, misses: withoutListener.cacheMisses });
  });

  it('keeps every pixel outside the write permission at the photo in the draft frame', async () => {
    const source = photo();
    const local = await localDraft(source);
    const permitted = { x: mark.x, y: mark.y, width: 10, height: mark.height };
    const paid = delayedPaid();
    const frames: LayerProgramPartialFrame[] = [];
    const running = executeLayerProgram({ program: program(paidSource), atlas, cache: createLayerRenderCache(), target: 'preview',
      workingSource: source, resolveMatte: adaptResolveMatteForRunner(), runSource: paid.runSource,
      writePermissionMask: { alpha: rectMask(permitted), size },
      paidWaitDraft: paidWaitDraftFrom(local, 'mark', 'pre'), onPartialPreview: frame => frames.push(frame) });
    await vi.waitFor(() => expect(paid.dispatched).toBe(1));
    expect(frames).toHaveLength(1);
    const frame = decode(frames[0]!);
    let changedOutside = 0, changedInside = 0;
    for (let y = 0; y < size.height; y++) for (let x = 0; x < size.width; x++) {
      const inside = x >= permitted.x && x < permitted.x + permitted.width && y >= permitted.y && y < permitted.y + permitted.height;
      const changed = at(frame, x, y).some((byte, c) => byte !== at(source, x, y)[c]);
      if (changed && inside) changedInside++;
      if (changed && !inside) changedOutside++;
    }
    expect(changedOutside).toBe(0);
    expect(changedInside).toBe(permitted.width * permitted.height);
    paid.release();
    await running;
  });

  it('leaves the draft frame as the last one when the paid call fails', async () => {
    const source = photo();
    const local = await localDraft(source);
    const paid = delayedPaid();
    const frames: LayerProgramPartialFrame[] = [];
    const running = executeLayerProgram({ program: program(paidSource), atlas, cache: createLayerRenderCache(), target: 'preview',
      workingSource: source, resolveMatte: adaptResolveMatteForRunner(), runSource: paid.runSource,
      paidWaitDraft: paidWaitDraftFrom(local, 'mark', 'pre'), onPartialPreview: frame => frames.push(frame) });
    await vi.waitFor(() => expect(paid.dispatched).toBe(1));
    paid.fail(new Error('The image service declined.'));
    await expect(running).rejects.toThrow('The image service declined.');
    // No new frame and no clearing here: the request-end path clears the partial preview.
    expect(frames.map(frame => frame.layerId)).toEqual(['mark']);
  });

  it('emits nothing when the steer epoch is stale or the run was aborted', async () => {
    const source = photo();
    const local = await localDraft(source);
    const stale: LayerProgramPartialFrame[] = [];
    const staleRun = await executeLayerProgram({ program: program(paidSource, 3), atlas, cache: createLayerRenderCache(),
      target: 'preview', workingSource: source, resolveMatte: adaptResolveMatteForRunner(), runSource: paint(PAID_TONE),
      paidWaitDraft: paidWaitDraftFrom(local, 'mark', 'pre'), onPartialPreview: frame => stale.push(frame),
      isSteerEpochCurrent: epoch => epoch !== 3 });
    expect(staleRun.aborted).toBe(true);
    expect(stale).toEqual([]);

    const abort = new AbortController();
    abort.abort();
    const aborted: LayerProgramPartialFrame[] = [];
    await executeLayerProgram({ program: program(paidSource), atlas, cache: createLayerRenderCache(), target: 'preview',
      workingSource: source, resolveMatte: adaptResolveMatteForRunner(), runSource: paint(PAID_TONE), signal: abort.signal,
      paidWaitDraft: paidWaitDraftFrom(local, 'mark', 'pre'), onPartialPreview: frame => aborted.push(frame) });
    expect(aborted).toEqual([]);
  });

  it('shows nothing extra with no local draft, on a cached paid layer, or for another layer', async () => {
    const source = photo();
    const local = await localDraft(source);
    const draft = paidWaitDraftFrom(local, 'mark', 'pre');
    const run = (extra: Partial<Parameters<typeof executeLayerProgram>[0]>, frames: LayerProgramPartialFrame[]) =>
      executeLayerProgram({ program: program(paidSource), atlas, cache: createLayerRenderCache(), target: 'preview',
        workingSource: source, resolveMatte: adaptResolveMatteForRunner(), runSource: paint(PAID_TONE),
        onPartialPreview: frame => frames.push(frame), ...extra });

    const none: LayerProgramPartialFrame[] = [];
    await run({ paidWaitDraft: null }, none);
    expect(none.map(frame => at(decode(frame), mark.x + 2, mark.y + 2))).toEqual([[...PAID_TONE]]);

    const cache = createLayerRenderCache();
    await run({ cache }, []);
    const cached: LayerProgramPartialFrame[] = [];
    await run({ cache, paidWaitDraft: draft }, cached);
    expect(cached.map(frame => at(decode(frame), mark.x + 2, mark.y + 2))).toEqual([[...PAID_TONE]]);

    const other: LayerProgramPartialFrame[] = [];
    await run({ paidWaitDraft: draft && { ...draft, layerId: 'elsewhere' } }, other);
    expect(other).toHaveLength(1);

    expect(paidWaitDraftFrom(null, 'mark', 'pre')).toBeNull();
    expect(paidWaitDraftFrom(local, 'mark', 'post')).toBeNull();
    expect(paidWaitDraftFrom(local, 'print', 'pre')).toBeNull();
  });

  it('sends the draft to a separate listener while the step partials stay withheld', async () => {
    const source = photo();
    const local = await localDraft(source);
    const wait: LayerProgramPartialFrame[] = [];
    await executeLayerProgram({ program: program(paidSource), atlas, cache: createLayerRenderCache(), target: 'preview',
      workingSource: source, resolveMatte: adaptResolveMatteForRunner(), runSource: paint(PAID_TONE),
      paidWaitDraft: paidWaitDraftFrom(local, 'mark', 'pre'), onPaidWaitPreview: frame => wait.push(frame) });
    expect(wait.map(frame => at(decode(frame), mark.x + 2, mark.y + 2))).toEqual([[...LOCAL_TONE]]);
  });
});
