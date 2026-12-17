import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computeSubjectCutout, resetRetainedSubjectCutoutRuntime } from './subjectCutout';
import * as plainCutout from '@/lib/marketplace/plainBackgroundCutout';
import * as contrastCutout from '@/lib/marketplace/contrastSubjectCutout';
import * as busyCutout from '@/lib/marketplace/busySceneCutout';
import type { FaceConfidenceGridV1 } from '@/lib/automation/agent/creativePartner/regions/faceRegionMask';
import { assessCutout } from '@/lib/marketplace/plainBackgroundCutout';
import * as refinement from '@/lib/automation/agent/creativePartner/regions/subjectCutoutRefinement';
import { subjectCutoutGrid, refineSubjectCutout } from '@/lib/automation/agent/creativePartner/regions/subjectCutoutRefinement';
import { isModelStartFailure } from '@/lib/segmentation/modelStart';

const runtime = vi.hoisted(() => ({ instances: 0, initialize: vi.fn(), segmentSelectionSet: vi.fn(), dispose: vi.fn(), face: null as FaceConfidenceGridV1 | null, both: false, alpha: null as Uint8Array | null }));
vi.mock('@/ui/canvas/segmentation-lazy/localSegmentationRuntime', () => ({ LocalSegmentationRuntime: class {
  constructor() { runtime.instances += 1; }
  get segmentSubjectAndFace() { return runtime.both ? async () => ({ face: runtime.face, subject: runtime.alpha ? {} : null }) : undefined; }
  initialize = runtime.initialize; segmentSelectionSet = runtime.segmentSelectionSet; dispose = runtime.dispose;
} }));
vi.mock('@/lib/automation/spatial/localSegmentation', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/automation/spatial/localSegmentation')>(),
  readLocalSegmentationSelectionCandidateAlpha8: () => runtime.alpha,
}));
const source = { documentId: 'photo', width: 20, height: 20,
  rgba: Uint8Array.from({ length: 1600 }, (_, i) => i % 4 === 3 ? 255 : (Math.floor(i / 4) % 2) * 255) };
beforeEach(() => { resetRetainedSubjectCutoutRuntime(); vi.clearAllMocks(); runtime.instances = 0; runtime.alpha = null; runtime.face = null; runtime.both = false; runtime.initialize.mockResolvedValue(undefined); runtime.segmentSelectionSet.mockResolvedValue([]); });

describe('shared subject inference outcomes', () => {
  it('refines an admitted model mask but leaves plain-background fallback on its own path', async () => {
    const alpha = Uint8Array.from({ length: 400 }, (_, i) => i % 20 >= 6 && i % 20 < 14 && i >= 100 && i < 300 ? 255 : 0);
    runtime.alpha = alpha;
    runtime.segmentSelectionSet.mockResolvedValueOnce([{ candidate: {} }]);
    const selected = await computeSubjectCutout(source, new AbortController().signal);
    expect(selected?.method).toBe('portrait');
    expect(selected?.alpha).toEqual(refineSubjectCutout(source, alpha));
    expect(selected?.alpha).toEqual(alpha);
    expect(alpha.every(value => value === 0 || value === 255)).toBe(true);
    runtime.alpha = null;
    const plain = { ...source, rgba: new Uint8Array(1600).fill(255) };
    for (let y = 5; y < 15; y++) for (let x = 6; x < 14; x++) plain.rgba.set([0, 0, 0, 255], (y * 20 + x) * 4);
    expect((await computeSubjectCutout(plain, new AbortController().signal))?.method).toBe('plain-background');
  });
  it('retains a recovered attachment as a working-size Keep seed', async () => {
    const width = 100, height = 100, rgba = new Uint8Array(40000).fill(255), alpha = new Uint8Array(10000);
    for (let y = 15; y < 85; y++) for (let x = 20; x < 70; x++) {
      rgba.set([80, 80, 80, 255], (y * width + x) * 4); alpha[y * width + x] = 255;
    }
    for (let y = 42; y < 48; y++) for (let x = 70; x < 75; x++) rgba.set([20, 20, 20, 255], (y * width + x) * 4);
    runtime.alpha = alpha;
    runtime.segmentSelectionSet.mockResolvedValueOnce([{ candidate: {} }]);
    const selected = await computeSubjectCutout({ documentId: 'tag', width, height, rgba }, new AbortController().signal);
    expect(selected?.method).toBe('portrait');
    expect(selected?.alpha[45 * width + 73]).toBe(255);
    expect(selected?.seedAlpha?.[45 * width + 73]).toBe(0);
    expect(selected?.details?.alpha[45 * width + 73]).toBe(255);
    expect(alpha[45 * width + 73]).toBe(0);
  });
  it('retains the plain-background fallback when model edge refinement is inadmissible', async () => {
    const width = 100, height = 100, rgba = new Uint8Array(40000).fill(255), alpha = new Uint8Array(10000);
    for (let y = 15; y < 85; y++) for (let x = 20; x < 70; x++) {
      rgba.set([80, 80, 80, 255], (y * width + x) * 4); alpha[y * width + x] = 255;
    }
    runtime.alpha = alpha;
    runtime.segmentSelectionSet.mockResolvedValueOnce([{ candidate: {} }]);
    const spy = vi.spyOn(refinement, 'refineSubjectCutout').mockReturnValue(new Uint8Array(alpha.length));
    try {
      const selected = await computeSubjectCutout({ documentId: 'fallback', width, height, rgba }, new AbortController().signal);
      expect(selected?.method).toBe('plain-background');
      expect(selected?.alpha[50 * width + 45]).toBe(255);
    } finally { spy.mockRestore(); }
  });
  it('rechecks refined edges against the unchanged cutout validity rules', async () => {
    const width = 3000, height = 1000, grid = subjectCutoutGrid(width, height);
    const alpha = new Uint8Array(width * height), rgba = new Uint8Array(width * height * 4);
    const centers = new Uint8Array(alpha.length);
    for (let y = 0; y < grid.height; y++) for (let x = 0; x < grid.width; x++) {
      centers[Math.floor((y + 0.5) * height / grid.height) * width + Math.floor((x + 0.5) * width / grid.width)] = 1;
    }
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const i = y * width + x, inside = x >= 1480 && x < 1520 && y >= 50 && y < 950;
      alpha[i] = inside ? 255 : 0;
      const near = (Math.min(Math.abs(x - 1480), Math.abs(x - 1520)) < 15 && y >= 35 && y < 965)
        || (Math.min(Math.abs(y - 50), Math.abs(y - 950)) < 15 && x >= 1465 && x < 1535);
      const subject = near && !centers[i] ? Math.floor(x / 4) % 2 === Math.floor(y / 4) % 2 : inside;
      rgba.set(subject ? [0, 0, 0, 255] : [255, 255, 255, 255], i * 4);
    }
    for (let x = 0; x < width; x++) { const value = x % 2 ? 255 : 0; rgba.set([value, value, value, 255], x * 4); }
    const source = { documentId: 'fragmented-edge', width, height, rgba };
    expect(assessCutout(alpha, width, height).valid).toBe(true);
    expect(assessCutout(refineSubjectCutout(source, alpha), width, height).valid).toBe(false);
    runtime.alpha = alpha;
    runtime.segmentSelectionSet.mockResolvedValueOnce([{ candidate: {} }]);
    await expect(computeSubjectCutout(source, new AbortController().signal)).resolves.toBeNull();
  });
  it('distinguishes successful empty inference from temporary model failure', async () => {
    await expect(computeSubjectCutout(source, new AbortController().signal)).resolves.toBeNull();
    expect(runtime.segmentSelectionSet).toHaveBeenCalledWith(expect.objectContaining({ kinds: ['subject'] }));
    expect(runtime.dispose).toHaveBeenCalledOnce();
    // A model that never loaded says so (modelStart.ts), so callers can say it needs a connection once.
    runtime.initialize.mockRejectedValueOnce(new Error('unavailable'));
    await expect(computeSubjectCutout(source, new AbortController().signal)).rejects.toSatisfy(isModelStartFailure);
  });
  it('keeps a genuine inference failure retryable', async () => {
    runtime.segmentSelectionSet.mockRejectedValueOnce(new Error('device unavailable'));
    await expect(computeSubjectCutout(source, new AbortController().signal)).rejects.toThrow('subject-cutout-unavailable');
    await expect(computeSubjectCutout(source, new AbortController().signal)).resolves.toBeNull();
    expect(runtime.dispose).toHaveBeenCalledTimes(2);
  });
  it('retains a warm runtime across calls when requested and resets it on failure', async () => {
    const signal = new AbortController().signal;
    await expect(computeSubjectCutout(source, signal, undefined, { retainRuntime: true })).resolves.toBeNull();
    await expect(computeSubjectCutout(source, signal, undefined, { retainRuntime: true })).resolves.toBeNull();
    expect(runtime.instances).toBe(1);
    expect(runtime.dispose).not.toHaveBeenCalled();

    runtime.segmentSelectionSet.mockRejectedValueOnce(new Error('delegate lost'));
    await expect(computeSubjectCutout(source, signal, undefined, { retainRuntime: true })).rejects.toThrow('subject-cutout-unavailable');
    expect(runtime.dispose).toHaveBeenCalledOnce();

    await expect(computeSubjectCutout(source, signal, undefined, { retainRuntime: true })).resolves.toBeNull();
    expect(runtime.instances).toBe(2);
  });
});


it('recovers contrast-backed drafts after empty or unavailable person inference without changing successful plain cutouts', async () => {
  const width = 240, height = 180, rgba = new Uint8Array(width * height * 4);
  for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;
  for (let y = 35; y < 145; y += 1) for (let x = 90; x < 180; x += 1) rgba.set([44, 39, 32, 255], (y * width + x) * 4);
  for (let y = 70; y < 130; y += 1) rgba.set([130, 120, 110, 255], (y * width + width - 1) * 4);
  const pixels = { width, height, rgba, documentId: 'dark-product' }, original = rgba.slice();
  const cutout = await computeSubjectCutout(pixels, new AbortController().signal);
  expect(cutout?.method).toBe('contrast');
  expect(cutout?.alpha[90 * width + 130]).toBe(255);
  expect(cutout?.seedAlpha).toEqual(cutout?.alpha);
  expect(rgba).toEqual(original);
  runtime.initialize.mockRejectedValueOnce(new Error('device unavailable'));
  expect((await computeSubjectCutout(pixels, new AbortController().signal))?.method).toBe('contrast');
});


it('tries image evidence when the person model selects an off-centre bystander instead of the central product', async () => {
  const width = 240, height = 180, rgba = new Uint8Array(width * height * 4), alpha = new Uint8Array(width * height);
  for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;
  for (let y = 15; y < 165; y += 1) for (let x = 0; x < 30; x += 1) {
    rgba.set([150, 160, 180, 255], (y * width + x) * 4); alpha[y * width + x] = 255;
  }
  for (let y = 45; y < 145; y += 1) for (let x = 90; x < 175; x += 1) rgba.set([150, 30, 20, 255], (y * width + x) * 4);
  runtime.alpha = alpha; runtime.segmentSelectionSet.mockResolvedValueOnce([{ candidate: {} }]);
  const cutout = await computeSubjectCutout({ width, height, rgba, documentId: 'bystander' }, new AbortController().signal);
  expect(cutout?.method).toBe('contrast');
  expect(cutout?.alpha[90 * width + 130]).toBe(255);
  expect(cutout?.alpha[90 * width + 10]).toBe(0);
});

it('refuses a multi-product shelf with more-than-one-product and isolates the chosen product when hinted', async () => {
  const width = 300, height = 200, rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const rail = (y >= 88 && y < 98) || (y >= 170 && y < 182);
      const rgb = rail ? [162, 145, 118] : y < 24 ? [84, 66, 46] : [42, 36, 32];
      rgba.set([rgb[0]!, rgb[1]!, rgb[2]!, 255], (y * width + x) * 4);
    }
  }
  for (let y = 38; y < 166; y += 1) {
    for (let x = 44; x < 96; x += 1) rgba.set([212, 46, 40, 255], (y * width + x) * 4);
    for (let x = 124; x < 176; x += 1) rgba.set([36, 140, 218, 255], (y * width + x) * 4);
    for (let x = 204; x < 256; x += 1) rgba.set([228, 174, 28, 255], (y * width + x) * 4);
  }
  let refusal: string | null = null;
  const unseeded = await computeSubjectCutout(
    { width, height, rgba, documentId: 'shelf' },
    new AbortController().signal,
    undefined,
    { onRefusalReason: reason => { refusal = reason; } },
  );
  expect(unseeded).toBeNull();
  expect(refusal).toBe('more-than-one-product');

  let clickRefusal: string | null = 'stale';
  const clicked = await computeSubjectCutout(
    { width, height, rgba, documentId: 'shelf', hint: { point: { x: 150 / width, y: 100 / height } } },
    new AbortController().signal,
    undefined,
    { onRefusalReason: reason => { clickRefusal = reason; } },
  );
  expect(clickRefusal).toBeNull();
  expect(clicked?.method).toBe('contrast');
  expect(clicked?.alpha[100 * width + 150]).toBe(255);
  expect(clicked?.alpha[100 * width + 70]).toBe(0);
  expect(clicked?.alpha[100 * width + 230]).toBe(0);
});


afterEach(() => vi.restoreAllMocks());

it('keeps raw face safety for distant people and pets and never swaps them to a busy matte', async () => {
  const width = 100, height = 100, rgba = new Uint8Array(40_000).fill(255), alpha = new Uint8Array(10_000);
  for (let y = 20; y < 80; y += 1) for (let x = 30; x < 70; x += 1) {
    alpha[y * width + x] = 255; rgba.set([40, 40, 40, 255], (y * width + x) * 4);
  }
  runtime.both = true; runtime.alpha = alpha;
  runtime.face = { grid: new Float32Array(256 * 256), portraitEvidence: false,
    preprocess: { kind: 'rgba8-aspect-fit-letterbox-256-v1', sourceWidth: width, sourceHeight: height, padLeft: 0, padTop: 0, resizedWidth: 256, resizedHeight: 256 } };
  const choose = vi.spyOn(plainCutout, 'chooseMarketplaceCutout');
  const busy = vi.spyOn(busyCutout, 'segmentBusySceneSubject');
  vi.spyOn(contrastCutout, 'contrastSubjectCutout').mockReturnValue(null);
  vi.spyOn(refinement, 'assessSubjectMattePlacementV1').mockReturnValue('low');
  const cutout = await computeSubjectCutout({ width, height, rgba, documentId: 'distant-person' }, new AbortController().signal);
  expect(choose).toHaveBeenCalledWith(expect.anything(), alpha, { hasFace: true });
  expect(busy).not.toHaveBeenCalled();
  expect(cutout?.method).toBe('portrait');
  expect(cutout?.alpha).toEqual(alpha);
});

it('retains a sane old contrast matte when busy recovery has no result, but respects an explicit ambiguity', async () => {
  const width = 100, height = 100, rgba = new Uint8Array(40_000).fill(255), alpha = new Uint8Array(10_000);
  for (let y = 20; y < 80; y += 1) for (let x = 30; x < 70; x += 1) alpha[y * width + x] = 255;
  vi.spyOn(plainCutout, 'chooseMarketplaceCutout').mockReturnValue(null);
  vi.spyOn(contrastCutout, 'contrastSubjectCutout').mockReturnValue({ alpha, width, height, coverage: 0.24, borderContact: 0, paletteShare: 0.5 });
  vi.spyOn(busyCutout, 'isBusySceneOrMultiObject').mockReturnValue(true);
  const busy = vi.spyOn(busyCutout, 'segmentBusySceneSubject').mockReturnValue(null);
  vi.spyOn(refinement, 'refineSubjectCutout').mockReturnValue(alpha);
  const pixels = { width, height, rgba, documentId: 'contrast-fallback' };
  expect(await computeSubjectCutout(pixels, new AbortController().signal)).toMatchObject({ alpha, seedAlpha: alpha, method: 'contrast' });
  busy.mockReturnValue({ status: 'ambiguous', reason: 'more-than-one-product', candidateCount: 3, runnerUpRatio: 1 });
  const refusal = vi.fn();
  expect(await computeSubjectCutout(pixels, new AbortController().signal, undefined, { onRefusalReason: refusal })).toBeNull();
  expect(refusal).toHaveBeenCalledWith('more-than-one-product');
});

it.each([false, true])('reports actual region guidance only for a valid region (%s)', async valid => {
  const width = 100, height = 100, rgba = new Uint8Array(40_000).fill(255), alpha = new Uint8Array(10_000), regionMask = new Uint8Array(10_000);
  for (let y = 20; y < 80; y += 1) for (let x = 30; x < 70; x += 1) alpha[y * width + x] = 255;
  if (valid) for (let y = 10; y < 90; y += 1) for (let x = 20; x < 80; x += 1) regionMask[y * width + x] = 255;
  vi.spyOn(plainCutout, 'chooseMarketplaceCutout').mockReturnValue({ alpha, method: 'plain-background' });
  const cutout = await computeSubjectCutout({ width, height, rgba, documentId: 'region', hint: { regionMask } }, new AbortController().signal);
  expect(Boolean(cutout?.guidedByRegion)).toBe(valid);
});


it.each([false, true])('limits weak-face enclosure upgrades to a compact detached product (%s)', async compact => {
  const width = 100, height = 100, rgba = new Uint8Array(40_000).fill(255), alpha = new Uint8Array(10_000), enclosing = new Uint8Array(10_000);
  for (let y = 35; y < 65; y += 1) for (let x = 35; x < 65; x += 1) alpha[y * width + x] = 255;
  for (let y = 25; y < 75; y += 1) for (let x = 25; x < 75; x += 1) enclosing[y * width + x] = 255;
  if (!compact) for (let y = 0; y < 25; y += 1) enclosing[y * width + 50] = 255;
  runtime.both = true; runtime.alpha = alpha;
  runtime.face = { grid: new Float32Array(256 * 256), portraitEvidence: false,
    preprocess: { kind: 'rgba8-aspect-fit-letterbox-256-v1', sourceWidth: width, sourceHeight: height, padLeft: 0, padTop: 0, resizedWidth: 256, resizedHeight: 256 } };
  vi.spyOn(plainCutout, 'chooseMarketplaceCutout').mockReturnValue({ alpha, method: 'portrait' });
  vi.spyOn(contrastCutout, 'contrastSubjectCutout').mockReturnValue({ alpha: enclosing, width, height, coverage: 0.25, borderContact: 0, paletteShare: 0.8 });
  vi.spyOn(refinement, 'refineSubjectCutout').mockImplementation((_source, candidate) => candidate);
  vi.spyOn(refinement, 'assessSubjectMattePlacementV1').mockReturnValue('low');
  const result = await computeSubjectCutout({ width, height, rgba, documentId: 'enclosure' }, new AbortController().signal);
  expect(result?.method).toBe(compact ? 'contrast' : 'portrait');
  expect(result?.alpha).toEqual(compact ? enclosing : alpha);
});


it('does not claim guidance when the busy solver discards the region at its working scale', async () => {
  const width = 100, height = 100, rgba = new Uint8Array(40_000).fill(255), alpha = new Uint8Array(10_000), regionMask = new Uint8Array(10_000);
  for (let y = 20; y < 80; y += 1) for (let x = 30; x < 70; x += 1) alpha[y * width + x] = 255;
  regionMask[0] = 255;
  vi.spyOn(plainCutout, 'chooseMarketplaceCutout').mockReturnValue(null);
  vi.spyOn(busyCutout, 'segmentBusySceneSubject').mockReturnValue({ status: 'cutout', alpha, width, height,
    coverage: 0.24, borderContact: 0, candidateCount: 1, runnerUpRatio: 0, guidedByRegion: false });
  const cutout = await computeSubjectCutout({ width, height, rgba, documentId: 'vanished-region', hint: { regionMask } }, new AbortController().signal);
  expect(cutout?.method).toBe('contrast');
  expect(Boolean(cutout?.guidedByRegion)).toBe(false);
});

it('falls through to point-guided busy-scene isolation when the person model bridges multiple products into one weak blob', async () => {
  const width = 300, height = 200, rgba = new Uint8Array(width * height * 4), bridged = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const rail = (y >= 88 && y < 98) || (y >= 170 && y < 182);
      const rgb = rail ? [162, 145, 118] : y < 24 ? [84, 66, 46] : [42, 36, 32];
      rgba.set([rgb[0]!, rgb[1]!, rgb[2]!, 255], (y * width + x) * 4);
    }
  }
  for (let y = 38; y < 166; y += 1) {
    for (let x = 44; x < 96; x += 1) rgba.set([212, 46, 40, 255], (y * width + x) * 4);
    for (let x = 124; x < 176; x += 1) rgba.set([36, 140, 218, 255], (y * width + x) * 4);
    for (let x = 36; x < 184; x += 1) bridged[y * width + x] = 255;
  }
  runtime.alpha = bridged;
  runtime.segmentSelectionSet.mockResolvedValueOnce([{ candidate: {} }]);
  const clicked = await computeSubjectCutout(
    { width, height, rgba, documentId: 'bridged-shelf', hint: { point: { x: 150 / width, y: 100 / height } } },
    new AbortController().signal,
  );
  expect(clicked?.method).toBe('contrast');
  expect(clicked?.alpha[100 * width + 150]).toBe(255);
  expect(clicked?.alpha[100 * width + 70]).toBe(0);
});

it('separates two touching products when pointed even when model or plain-background cutout connects them', async () => {
  const width = 240, height = 180;
  const shelfRgba = new Uint8Array(width * height * 4);
  const plainRgba = new Uint8Array(width * height * 4).fill(255);
  const connected = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const rail = (y >= 82 && y < 92) || (y >= 152 && y < 162);
      const rgb = rail ? [162, 145, 118] : y < 22 ? [84, 66, 46] : [42, 36, 32];
      shelfRgba.set([rgb[0]!, rgb[1]!, rgb[2]!, 255], (y * width + x) * 4);
    }
  }
  for (let y = 34; y < 150; y += 1) {
    for (let x = 44; x < 108; x += 1) {
      shelfRgba.set([212, 46, 40, 255], (y * width + x) * 4);
      plainRgba.set([212, 46, 40, 255], (y * width + x) * 4);
      connected[y * width + x] = 255;
    }
    for (let x = 108; x < 172; x += 1) {
      shelfRgba.set([36, 140, 218, 255], (y * width + x) * 4);
      plainRgba.set([36, 140, 218, 255], (y * width + x) * 4);
      connected[y * width + x] = 255;
    }
  }

  runtime.alpha = connected;
  runtime.segmentSelectionSet.mockResolvedValueOnce([{ candidate: {} }]);
  const fromModel = await computeSubjectCutout(
    { width, height, rgba: shelfRgba, documentId: 'touching-model', hint: { point: { x: 76 / width, y: 92 / height } } },
    new AbortController().signal,
  );
  expect(fromModel?.alpha[92 * width + 76]).toBe(255);
  expect(fromModel?.alpha[92 * width + 140]).toBe(0);

  runtime.alpha = null;
  const fromPlain = await computeSubjectCutout(
    { width, height, rgba: plainRgba, documentId: 'touching-plain', hint: { point: { x: 76 / width, y: 92 / height } } },
    new AbortController().signal,
  );
  expect(fromPlain?.alpha[92 * width + 76]).toBe(255);
  expect(fromPlain?.alpha[92 * width + 140]).toBe(0);
});

it('preserves the whole pale bottle on a studio backdrop instead of shrinking to its vivid label when clicked', async () => {
  const width = 200, height = 260;
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      // Slight studio backdrop variation with a subtle rim reflection so plain-background flood defers to contrast recovery.
      const edgeRim = y >= 90 && y < 170 && x === width - 1;
      const bg = edgeRim ? 182 : 246;
      rgba.set([bg, bg, bg, 255], (y * width + x) * 4);
    }
  }
  // Pale frosted/clear bottle body (x 72..128, y 28..232) with a dark cap and a vivid red central label.
  for (let y = 48; y < 232; y += 1) {
    for (let x = 72; x < 128; x += 1) {
      rgba.set([222, 224, 226, 255], (y * width + x) * 4);
    }
  }
  for (let y = 24; y < 48; y += 1) {
    for (let x = 88; x < 112; x += 1) {
      rgba.set([188, 24, 28, 255], (y * width + x) * 4);
    }
  }
  for (let y = 104; y < 156; y += 1) {
    for (let x = 72; x < 128; x += 1) {
      rgba.set([196, 22, 26, 255], (y * width + x) * 4);
    }
  }

  const clicked = await computeSubjectCutout(
    { width, height, rgba, documentId: 'pale-bottle', hint: { point: { x: 0.5, y: 0.5 } } },
    new AbortController().signal,
  );
  expect(clicked).not.toBeNull();
  // Label centre AND pale glass above and below the label stay opaque.
  expect(clicked?.alpha[130 * width + 100]).toBe(255);
  expect(clicked?.alpha[72 * width + 100]).toBe(255);
  expect(clicked?.alpha[196 * width + 100]).toBe(255);
});
