import { describe, expect, it, vi } from 'vitest';
import { deltaE2000Lab, srgb8ToLab } from '@/lib/automation/agent/agentColorDifference';
import { resolveProductReviewRegion } from './productReviewRegion';
import { PRODUCT_REVIEW_COPY } from './productReviewCopy';
import { physicalRecolorSettings, renderPhysicalRecolor, resolveProgramRecolorTargets } from './recolorLayer';
import { extractAutoHardwareMask } from './sceneModelAnalysis';
import { layerSourceVerificationMatte, renderLayerSource } from './sources/layerSourceComposite';
import { SourceUnavailableError } from './sources/types';
import { requestedRecolorTarget } from './targetColorResolver';
import type { Layer, PartAtlas, Raster, ResolvedMatte, Rgb, RgbCrop, RunSourceFn } from './layerProgramTypes';

const width = 128;
const height = 96;
const roi = { x: 0, y: 0, width, height };
const goal = 'Recolour the locker from charcoal to warm tan.';
const layer: Extract<Layer, { kind: 'patch' }> = {
  id: 'paint', kind: 'patch', where: { part: 'product' },
  source: { op: 'recolor-surface', params: { red: 18, green: 24, blue: 70 } },
  detail: 'none',
};
const alpha = new Uint8Array(width * height).fill(255);
const matte: ResolvedMatte = { roi, alpha, band: new Uint8Array(alpha.length), reliable: true, edge: 'bounded' };
const atlas: PartAtlas = {
  workingSize: roi, nativeSize: roi, getMask: () => alpha, isReliable: () => true,
  listParts: () => [], listPicks: () => [],
};
const crop = (): RgbCrop => {
  const data = new Uint8Array(alpha.length * 4);
  for (let i = 0; i < alpha.length; i++) data.set([66, 88, 119, 255], i * 4);
  return { ...roi, roi, data };
};
const unpaired: RunSourceFn = () => { throw new SourceUnavailableError('op:recolor-surface', 'No worker paired.'); };

describe('named paint recolour regressions', () => {
  it('measures against the requested warm tan instead of the planner RGB', () => {
    const region = resolveProductReviewRegion(layer, atlas, crop(), matte, [], goal);
    expect(region?.target).toEqual([210, 180, 140]);
  });

  it('reaches the named-swatch solver on a matte with an authored edge', async () => {
    const image = crop();
    const scoped = alpha.slice();
    scoped.fill(0, 0, width * 8);
    const stage = { raster: image, atlas, grid: 'working' as const, frame: null, recolorTarget: requestedRecolorTarget(goal) };
    const outcome = await renderLayerSource(layer.source, image, { ...matte, alpha: scoped }, stage,
      unpaired, image, 'none');
    expect(outcome.changedPixels).toBeGreaterThan(0);
    expect(outcome.nativeReplay?.kind).toBe('recolor');
    expect(outcome.raster.data.slice(0, width * 8 * 4)).toEqual(image.data.slice(0, width * 8 * 4));
  });

  it('distinguishes closed metal and plastic fittings from a gradual paint crease', () => {
    const image = crop();
    const placed = [
      { x: 20, y: 10, w: 12, h: 12, rgb: [168, 122, 55, 255] },
      { x: 20, y: 30, w: 12, h: 12, rgb: [123, 73, 40, 255] },
      { x: 20, y: 50, w: 12, h: 12, rgb: [35, 35, 35, 255] },
      { x: 0, y: 70, w: 7, h: 15, rgb: [135, 130, 125, 255] },
    ];
    for (const { x, y, w, h, rgb } of placed) {
      for (let row = y; row < y + h; row++) for (let col = x; col < x + w; col++) {
        image.data.set(rgb, (row * width + col) * 4);
      }
    }
    for (let y = 0; y < height; y++) for (let x = 73; x <= 107; x++) {
      const shade = 0.13 + Math.abs(x - 90) * 0.05;
      image.data.set([66 * shade, 88 * shade, 119 * shade, 255], (y * width + x) * 4);
    }
    const hardware = Reflect.apply(extractAutoHardwareMask, undefined, [image, alpha, 'material']) as Uint8Array | null;
    expect(hardware?.[48 * width + 90]).toBe(0);
    for (const { x, y, w, h } of placed) {
      expect(hardware?.[(y + h / 2 | 0) * width + (x + w / 2 | 0)]).toBe(255);
    }
  });

  it('does not protect a modest neutral bevel highlight as a separate fitting', () => {
    const image = crop();
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const shade = x >= 32 && x <= 47 && y >= 30 && y <= 37 ? 171 : 138;
      image.data.set([shade, shade, shade, 255], (y * width + x) * 4);
    }
    const hardware = extractAutoHardwareMask(image, alpha, 'material');
    expect(hardware?.[34 * width + 35] ?? 0).toBe(0);
  });

  it('follows paint chroma across sharp relief and preserves contrasting or compact metal', () => {
    const image = crop();
    for (let p = 0; p < image.data.length; p += 4) image.data.set([158, 153, 148, 255], p);
    const draw = (x: number, y: number, w: number, h: number, rgb: readonly number[]) => {
      for (let row = y; row < y + h; row++) {
        for (let col = x; col < x + w; col++) image.data.set(rgb, (row * width + col) * 4);
      }
    };
    draw(24, 17, 67, 2, [103, 97, 93, 255]); // Shadowed louver.
    draw(14, 28, 2, 50, [232, 227, 222, 255]); // Highlight on painted relief.
    draw(25, 48, 11, 12, [33, 33, 33, 255]); // Compact, dark fitting.
    draw(43, 50, 58, 3, [141, 88, 37, 255]); // Contrasting metallic trim.
    draw(0, 28, 2, 50, [232, 227, 222, 255]); // Adjacent paint on one side only.
    const hardware = extractAutoHardwareMask(image, alpha, 'material');
    const sample = (x: number, y: number) => hardware?.[y * width + x] ?? 0;
    expect(sample(55, 17)).toBe(0);
    expect(sample(14, 48)).toBe(0);
    expect(sample(30, 54)).toBe(255);
    expect(sample(63, 51)).toBe(255);
    expect(sample(0, 48)).toBe(255);
  });

  it('recolours a jagged paint shadow and retains compact hardware and bright glints', () => {
    const image = crop();
    for (let p = 0; p < image.data.length; p += 4) image.data.set([128, 125, 122, 255], p);
    const jagged = [[0, 0], [0, 1], [1, 1], [2, 1], [2, 2], [2, 3], [3, 3]] as const;
    for (const [x, y] of jagged) {
      image.data.set([81, 78, 75, 255], ((y + 20) * width + x + 22) * 4);
      image.data.set([225, 225, 225, 255], ((y + 20) * width + x + 42) * 4);
    }
    for (let y = 20; y < 23; y++) for (let x = 61; x < 63; x++) {
      image.data.set([81, 78, 75, 255], (y * width + x) * 4);
    }
    const hardware = extractAutoHardwareMask(image, alpha, 'material');
    expect(hardware?.[20 * width + 22]).toBe(0);
    expect(hardware?.[20 * width + 42]).toBe(255);
    expect(hardware?.[20 * width + 61]).toBe(255);
  });

  it('sends one dark blue swatch to the worker within the authored matte', async () => {
    const image = crop();
    const recolorTarget = requestedRecolorTarget('Make this locker dark blue.')!;
    const stage = { raster: image, atlas, grid: 'working' as const, frame: null, recolorTarget };
    const source = { op: 'recolor-surface' as const,
      params: { red: 0, green: 0, blue: 255, protectHardware: false, unmixEdges: true, featherPx: 0.5 } };
    const data = image.data.slice();
    for (let i = 0; i < data.length; i += 4) data.set([...recolorTarget.rgb, 255], i);
    const patch = { ...image, data };
    const runSource = vi.fn<RunSourceFn>(() => patch);
    const [red, green, blue] = recolorTarget.rgb;
    const openMatte = { ...matte, edge: 'open' as const };
    const result = await renderLayerSource(source, image, openMatte, stage, runSource, image, 'none');
    expect(runSource).toHaveBeenCalledExactlyOnceWith({ op: 'recolor-surface',
      params: { ...source.params, red, green, blue } }, image, matte.alpha, matte.band, stage);
    expect(result.patch).toBe(patch);
    expect(result.raster.data).toEqual(patch.data);
    expect(result.nativeReplay).toBeUndefined();
    expect(layerSourceVerificationMatte(source, openMatte, recolorTarget)).toBe(openMatte);

    const scoped = { ...openMatte, alpha: openMatte.alpha.slice() };
    scoped.alpha[0] = 0;
    const protectedPatch = { ...patch, data: patch.data.slice() };
    protectedPatch.data.set(image.data.subarray(4, 8), 4);
    const bounded = await renderLayerSource(source, image, scoped, stage, () => protectedPatch, image, 'none');
    expect(bounded.raster.data.slice(0, 4)).toEqual(image.data.slice(0, 4));
    expect(bounded.raster.data.slice(4, 8)).toEqual(image.data.slice(4, 8));
    expect(bounded.raster.data.slice(8)).toEqual(patch.data.slice(8));
    expect([...bounded.alpha.slice(0, 3)]).toEqual([0, 0, 255]);

    const { applyRetainedMaskedPatch } = await import('./operationPlanRunner');
    const native = { width: width * 2, height: height * 2, data: new Uint8Array(width * height * 16) };
    for (let i = 0; i < native.data.length; i += 4) native.data.set(image.data.subarray(0, 4), i);
    const step = {
      sourceSize: image, roi, patch: protectedPatch, mask: bounded.alpha, band: matte.band,
      featherPx: 0, detail: 'none' as const, workingSource: image,
    };
    const kept = applyRetainedMaskedPatch(native, step);
    for (const row of [0, 1]) {
      const offset = row * native.width * 4;
      expect(kept.data.slice(offset, offset + 16)).toEqual(native.data.slice(offset, offset + 16));
    }
    expect(kept.data).not.toEqual(native.data);
    const unguarded = applyRetainedMaskedPatch(native, { ...step, mask: scoped.alpha });
    expect(unguarded.data.slice(12, 16)).not.toEqual(native.data.slice(12, 16));
  });

  it.each(['dark blue', '#0000ff'])('uses the host solver for %s when the worker is unavailable and propagates other errors', async swatch => {
    const image = crop();
    const recolorTarget = requestedRecolorTarget(`Make this locker ${swatch}.`)!;
    const stage = { raster: image, atlas, grid: 'working' as const, frame: null, recolorTarget };
    const settings = physicalRecolorSettings(layer.source, recolorTarget, true)!;
    const { allowed, ...original } = renderPhysicalRecolor(image, image, matte.alpha, settings);
    const unavailable = vi.fn(unpaired);
    expect(await renderLayerSource(layer.source, image, matte, stage, unavailable, image, 'none'))
      .toEqual({ ...original, nativeReplay: { kind: 'recolor', settings, allowed } });
    expect(unavailable).toHaveBeenCalledTimes(1);
    const failure = new Error('Worker failed');
    await expect(renderLayerSource(layer.source, image, matte, stage, () => { throw failure; }, image, 'none')).rejects.toBe(failure);
  });

  it.each([
    ['exact hex', '#0000ff', [0, 0, 255]],
    ['rgb()', 'rgb(35, 48, 90)', [35, 48, 90]],
    ['RAL', 'RAL 6005', [47, 69, 56]],
  ] as const)('sends an %s swatch to the worker within the authored matte', async (_, swatch, rgb) => {
    const image = crop();
    const recolorTarget = requestedRecolorTarget(`Make this locker ${swatch}.`)!;
    const stage = { raster: image, atlas, grid: 'working' as const, frame: null, recolorTarget };
    const data = image.data.slice();
    for (let i = 0; i < data.length; i += 4) data.set([...rgb, 255], i);
    const patch = { ...image, data };
    const runSource = vi.fn<RunSourceFn>(() => patch);
    const [red, green, blue] = rgb;
    const openMatte = { ...matte, edge: 'open' as const };
    const source = { op: 'recolor-surface' as const, params: { red: 18, green: 24, blue: 70, targetRgb: [18, 24, 70] } };
    const result = await renderLayerSource(source, image, openMatte, stage, runSource, image, 'none');
    expect(runSource).toHaveBeenCalledExactlyOnceWith({
      ...source, params: { red, green, blue, targetRgb: rgb },
    }, image, openMatte.alpha, openMatte.band, stage);
    expect(result.patch).toBe(patch);
    expect(result.raster.data).toEqual(patch.data);
    expect(result.nativeReplay).toBeUndefined();
    expect(layerSourceVerificationMatte(source, openMatte, recolorTarget)).toBe(openMatte);
  });

  it.each([
    'Recolor the grey wood-grain locker doors to a warm golden oak stain (#B68246), keeping the natural wood grain texture, black base plinth, and dark locks unchanged.',
    'Make this locker (#B85D3B).',
  ])('passes through the original planner call for %s', async goal => {
    const image = crop();
    const recolorTarget = requestedRecolorTarget(goal);
    expect(recolorTarget).toBeNull();
    const stage = { raster: image, atlas, grid: 'working' as const, frame: null, recolorTarget };
    const source = { op: 'recolor-surface' as const, params: { red: 184, green: 93, blue: 59, unmixEdges: false } };
    const runSource = vi.fn<RunSourceFn>(() => image);
    await renderLayerSource(source, image, matte, stage, runSource, image, 'none');
    expect(runSource).toHaveBeenCalledExactlyOnceWith(source, image, matte.alpha, matte.band, stage);
  });
});

it.each([
  ['Make the locker red, and the mailbox blue', 'locker', 'mailbox', true],
  ['Make the top door red, and the bottom door blue', 'top-door', 'bottom-door', true],
  ['Make the locker red, and the mailbox blue', 'l0', 'l1', false],
  ['Make the locker red, and the mailbox blue', 'locker', 'l1', false],
] as const)('replays and verifies the distinct targets in %s (%s, %s)', async (goal, left, right, named) => {
  const { executeLayerProgram, createLayerRenderCache } = await import('./layerProgramRunner');
  const { buildLayerProgramOperationRaster, renderLayerProgramPublication } = await import('./layerProgramKeep');
  const { adaptResolveMatteForRunner, measureLayerProgramExecution } = await import('@/automationRuntime/generalImage/layerProgramFlow');
  const nativeSize = { width: width * 2 + 1, height: height * 2 + 1 };
  const make = (size: typeof nativeSize): Raster => {
    const data = new Uint8Array(size.width * size.height * 4);
    for (let i = 0; i < data.length; i += 4) data.set([110, 110, 112, 255], i);
    return { ...size, data };
  };
  const working = make(roi), native = make(nativeSize);
  const leftEnd = (w: number) => Math.floor(w * 0.37);
  const rightStart = (w: number) => Math.floor(w * 0.63);
  const scopedAtlas: PartAtlas = {
    ...atlas, nativeSize, listParts: () => [left, right],
    getMask(part, grid, region) {
      const id = 'part' in part ? part.part : undefined;
      if (id !== left && id !== right) return null;
      const size = grid === 'working' ? roi : nativeSize;
      const rect = region ?? { x: 0, y: 0, ...size };
      return Uint8Array.from({ length: rect.width * rect.height }, (_, i) => {
        const x = rect.x + i % rect.width;
        return (id === left ? x < leftEnd(size.width) : x >= rightStart(size.width)) ? 255 : 0;
      });
    },
  };
  const plannerLeft: Rgb = [200, 30, 30], plannerRight: Rgb = [30, 40, 200];
  const paint = (part: string, [red, green, blue]: Rgb): Extract<Layer, { kind: 'patch' }> => ({
    id: part, kind: 'patch', where: { part }, detail: 'none',
    source: { op: 'recolor-surface', params: { red, green, blue, protectHardware: false, unmixEdges: false } },
  });
  const program = {
    programId: 'two-colours', sourceSha256: 'a'.repeat(64),
    pre: [paint(right, plannerRight), paint(left, plannerLeft)], post: [],
    queries: [], reframe: null, intent: [], attempts: [], steerEpoch: 0,
  };
  const resolveMatte = adaptResolveMatteForRunner();
  const cache = createLayerRenderCache();
  const plannerSource: RunSourceFn = (source, crop) => {
    if (!('op' in source) || source.op !== 'recolor-surface') throw new Error('Expected planner recolour.');
    const { red, green, blue } = source.params as { red: number; green: number; blue: number };
    const data = crop.data.slice();
    for (let i = 0; i < data.length; i += 4) data.set([red, green, blue], i);
    return { ...crop, data };
  };
  const run = (goal?: string) => executeLayerProgram({
    program, target: 'preview', goal, workingSource: working, atlas: scopedAtlas, cache,
    resolveMatte, runSource: plannerSource,
  });
  const draft = await run(goal);
  const kept = renderLayerProgramPublication(native, buildLayerProgramOperationRaster(draft).programSteps!).after;
  const expected: readonly [Rgb, Rgb] = named ? [[161, 87, 80], [76, 96, 133]] : [plannerLeft, plannerRight];
  for (const [before, after] of [[working, draft.raster], [native, kept]] as const) {
    const counts = [0, 0, 0];
    const leftEdge = leftEnd(before.width), rightEdge = rightStart(before.width);
    for (let y = 0; y < before.height; y++) for (let x = 0; x < before.width; x++) {
      const i = (y * before.width + x) * 4;
      const part = x < leftEdge ? 0 : x >= rightEdge ? 1 : 2;
      const rgb = part === 2 ? [110, 110, 112] : expected[part];
      if (before === native && (x === leftEdge - 1 || x === rightEdge)
        && before.data.subarray(i, i + 4).every((value, c) => value === after.data[i + c])) continue;
      // A planner patch can feather half a working pixel inward from the projected boundary.
      if (before === native && part !== 2 && after.data[i + 3] === 255) {
        const workingX = (x + 0.5) * width / before.width;
        const boundary = part === 0 ? leftEnd(width) : rightStart(width);
        if (Math.abs(workingX - boundary) < 0.5 && rgb.every((target, c) => {
          const original = before.data[i + c]!, actual = after.data[i + c]!;
          return actual >= Math.min(original, target) && actual <= Math.max(original, target);
        })) continue;
      }
      if ([...rgb, 255].some((value, c) => value !== after.data[i + c])) counts[part]!++;
    }
    expect(counts).toEqual([0, 0, 0]);
  }

  const scene = {
    native: nativeSize, working: roi, backdrop: 'plain' as const, subject: null,
    tilt: null, corners: [], logoReference: false, upscale: false, parts: [],
  };
  if (named) {
    expect(draft.retainedPatches.map(patch => patch.nativeReplay)).toEqual([undefined, undefined]);
    const { proposeLayerCandidates, runLayerCompetition } = await import('./sources/compete');
    const rightLayer = program.pre[0]!;
    const competition = await runLayerCompetition({
      layer: rightLayer, intent: 'Recolour the right subject.', goal,
      recolorTarget: resolveProgramRecolorTargets(program, scopedAtlas, () => goal).get(right),
      baseRaster: working, matte: resolveMatte(rightLayer.where, undefined, scopedAtlas, 'working'),
      runSource: plannerSource, stage: { atlas: scopedAtlas, frame: null, grid: 'working' },
      proposals: proposeLayerCandidates(rightLayer, { maxCandidates: 2 }), sandboxConcurrency: 3, sharePreviews: false,
    });
    expect(competition?.winner.nativeReplay).toBeUndefined();
    expect(competition?.winner.score.recolor?.medianTargetDeltaE).toBeCloseTo(0);
  } else {
    const planner = await run();
    expect(draft.raster.data).toEqual(planner.raster.data);
    expect(kept.data).toEqual(renderLayerProgramPublication(native, buildLayerProgramOperationRaster(planner).programSteps!).after.data);
  }

  const measure = (execution: typeof draft) => measureLayerProgramExecution({
    program, goal, execution, workingSource: working, atlas: scopedAtlas, scene, resolveMatte,
  }).measured.productFacts.filter(fact => fact.measurement === 'paint');
  const leftSamples = leftEnd(width) * height, rightSamples = (width - rightStart(width)) * height;
  expect(measure(draft)).toEqual([
    expect.objectContaining({ layerId: right, note: PRODUCT_REVIEW_COPY.swatch(0, rightSamples) }),
    expect.objectContaining({ layerId: left, note: PRODUCT_REVIEW_COPY.swatch(0, leftSamples) }),
  ]);
  const mispainted = draft.raster.data.slice();
  for (let y = 0; y < height; y++) for (let x = rightStart(width); x < width; x++) {
    mispainted.set([...expected[0], 255], (y * width + x) * 4);
  }
  const wrongColorError = deltaE2000Lab(srgb8ToLab(...expected[1]), srgb8ToLab(...expected[0]));
  expect(measure({ ...draft, raster: { ...draft.raster, data: mispainted } })).toEqual([
    expect.objectContaining({ layerId: right, note: PRODUCT_REVIEW_COPY.swatch(wrongColorError, rightSamples) }),
    expect.objectContaining({ layerId: left, note: PRODUCT_REVIEW_COPY.swatch(0, leftSamples) }),
  ]);
});

it('recolours a groove at preview and native Keep while preserving adjacent and protected pixels', async () => {
  const nativeSize = { width: width * 2 + 1, height: height * 2 + 1 };
  const groove = (w: number, h: number, x: number, y: number) =>
    x >= Math.floor(w / 5) && y >= Math.floor(h * 0.55) && y < Math.floor(h * 0.57);
  const fitting = (w: number, h: number, x: number, y: number) =>
    x >= Math.floor(w * 0.28) && x < Math.floor(w * 0.36)
    && y >= Math.floor(h * 0.28) && y < Math.floor(h * 0.39);
  const make = (size: typeof nativeSize) => {
    const data = new Uint8Array(size.width * size.height * 4);
    for (let y = 0; y < size.height; y++) for (let x = 0; x < size.width; x++) {
      const rgb = groove(size.width, size.height, x, y) ? [103, 97, 93, 255]
        : fitting(size.width, size.height, x, y) ? [33, 33, 33, 255] : [158, 153, 148, 255];
      data.set(rgb, (y * size.width + x) * 4);
    }
    return { ...size, data };
  };
  const working = make(roi);
  const native = make(nativeSize);
  const ref = (id: string, w: number, h: number, x: number, y: number) => {
    if (id === 'product') return x < Math.floor(w / 2) ? 255 : 0;
    if (id === 'label') return x >= 9 && x < 15 && y >= 12 && y < 20 ? 255 : 0;
    if (id === 'exclusion') return x < Math.floor(w / 4) && groove(w, h, x, y) ? 255 : 0;
    return w === nativeSize.width && x === 80 && y === Math.floor(h * 0.55) ? 255 : 0;
  };
  const scopedAtlas: PartAtlas = {
    ...atlas, nativeSize,
    getMask(part, grid, region) {
      if (!('part' in part)) return null;
      const size = grid === 'working' ? roi : nativeSize;
      const rect = region ?? { ...size, x: 0, y: 0 };
      return Uint8Array.from({ length: rect.width * rect.height }, (_, i) => ref(part.part, size.width, size.height,
        rect.x + i % rect.width, rect.y + Math.floor(i / rect.width)));
    },
    listPartMeta: () => (['label', 'person'] as const).map(id => ({
      id, kind: id, label: id, reliable: true, coverage: 0.01,
      dominantRgb: [66, 88, 119], box: { left: 800, top: 1100, right: 1500, bottom: 1900 },
    })),
  };
  const { executeLayerProgram, createLayerRenderCache } = await import('./layerProgramRunner');
  const { buildLayerProgramOperationRaster, renderLayerProgramPublication } = await import('./layerProgramKeep');
  const { adaptResolveMatteForRunner } = await import('@/automationRuntime/generalImage/layerProgramFlow');
  const draft = await executeLayerProgram({
    program: { programId: 'recolor-protection', sourceSha256: 'a'.repeat(64),
      pre: [{ ...layer, protect: { part: 'exclusion' } }], post: [],
      queries: [], reframe: null, intent: [], attempts: [], steerEpoch: 0 },
    target: 'preview', goal, workingSource: working, atlas: scopedAtlas, cache: createLayerRenderCache(),
    resolveMatte: adaptResolveMatteForRunner(), runSource: unpaired,
  });
  const steps = buildLayerProgramOperationRaster(draft).programSteps!;
  expect(draft.retainedPatches[0]?.nativeReplay?.kind).toBe('recolor');
  expect(renderLayerProgramPublication(working, steps).after.data).toEqual(draft.raster.data);
  const kept = renderLayerProgramPublication(native, steps).after;
  for (const [before, after] of [[working, draft.raster], [native, kept]]) {
    let outside = 0, protectedPixels = 0, painted = 0, groovePaint = 0;
    for (let i = 0; i < before!.width * before!.height; i++) {
      const w = before!.width, h = before!.height, x = i % w, y = Math.floor(i / w), p = i * 4;
      if ([0, 1, 2, 3].every(c => before!.data[p + c] === after!.data[p + c])) continue;
      if (!ref('product', w, h, x, y)) outside++;
      if (ref('label', w, h, x, y) || ref('person', w, h, x, y)
        || ref('exclusion', w, h, x, y) || fitting(w, h, x, y)) protectedPixels++;
      if (groove(w, h, x, y)) groovePaint++;
      painted++;
    }
    expect({ outside, protectedPixels }).toEqual({ outside: 0, protectedPixels: 0 });
    expect(painted).toBeGreaterThan(100);
    expect(groovePaint).toBeGreaterThan(10);
  }
});

it('fits a mixed edge inside the authorised mask without painting its neighbour', async () => {
  const { encodeLinear, SRGB8_TO_LINEAR } = await import('@/lib/marketplace/color');
  const im = crop(), mask = new Uint8Array(alpha.length);
  const backdrop = [230, 240, 245], paint = [60, 75, 85];
  const mix = (front: readonly number[], back: readonly number[]) => front.map((v, i) => encodeLinear(
    0.55 * SRGB8_TO_LINEAR[v]! + 0.45 * SRGB8_TO_LINEAR[back[i]!]!,
  ));
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    mask[i] = x < 24 ? 0 : 255;
    im.data.set([...(x < 24 ? backdrop : x === 24 ? mix(paint, backdrop) : paint), 255], i * 4);
  }
  const stage = { raster: im, atlas, grid: 'working' as const, frame: null, recolorTarget: requestedRecolorTarget(goal) };
  const bound = { ...matte, alpha: mask };
  const common = { red: 18, green: 24, blue: 70, protectHardware: false };
  const render = (unmixEdges: boolean) => renderLayerSource({
    op: 'recolor-surface', params: { ...common, unmixEdges },
  }, im, bound, stage, unpaired, im, 'none');
  const [refined, raw] = await Promise.all([render(true), render(false)]);
  const expected = mix([210, 180, 140], backdrop);
  const p = (48 * width + 24) * 4;
  const error = (data: Uint8Array) => expected.reduce((sum, c, i) => sum + Math.abs(data[p + i]! - c), 0);
  expect(error(refined.raster.data)).toBeLessThan(error(raw.raster.data));
  expect(refined.raster.data.slice(p - 4, p)).toEqual(im.data.slice(p - 4, p));
});
