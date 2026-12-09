import { describe, expect, it, vi } from 'vitest';
import { adaptResolveMatteForRunner, createSceneModelQueryResolver } from '@/automationRuntime/generalImage/layerProgramFlow';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication, renderNativeLayerProgramPublication } from './layerProgramKeep';
import { createLayerRenderCache, executeLayerProgram } from './layerProgramRunner';
import { spliceLayerProgramRepair } from './layerProgramRepair';
import type { LayerProgram, PartQuery, MatteExpr, PixelRect, Raster, Source } from './layerProgramTypes';
import { sliceRgbaRect } from './areaEdit';
import { groundLayerProgramQueries } from './layerProgramGrounding';
import { containmentFenceOf } from './matteWriteScope';
import { groundNativeChromaticMark } from './nativeMarkGrounding';
import { overlayStrokeFootprint } from './overlayStrokeFootprint';
import { downsampleWholePhotoRgba } from './wholePhotoScale';
import { encodeGeneralImagePixels } from './pixels';
import { buildTier0SceneModel, createScenePartMaskHandle, pixelBoxToNormalizedBox } from './sceneModel';

const size = { width: 1000, height: 1000 };
const rect = (x: number, y: number, width: number, height: number): PixelRect => ({ x, y, width, height });
const box = (area: PixelRect) => pixelBoxToNormalizedBox(area, size);
const caption = rect(260, 450, 36, 30);
const studioProduct = rect(300, 200, 400, 600);

function indices(area: PixelRect) {
  return Array.from({ length: area.width * area.height }, (_, i) =>
    (area.y + Math.floor(i / area.width)) * size.width + area.x + i % area.width);
}

function photo(background: readonly number[] = [250, 250, 250]) {
  const data = new Uint8Array(size.width * size.height * 4);
  for (let i = 0; i < data.length; i += 4) data.set([...background, 255], i);
  return data;
}

function paint(data: Uint8Array, area: PixelRect, rgb: readonly number[]) {
  for (const i of indices(area)) data.set(rgb, i * 4);
}

const rawMask = (alpha: Uint8Array) => ({ ...size, alpha, score: 0.95, scoreKind: 'detector-confidence' as const });

function makeScene(
  data: Uint8Array, strokes?: readonly PixelRect[], within?: Uint8Array, nativeSize = size,
) {
  const alpha = new Uint8Array(size.width * size.height);
  for (const area of strokes ?? []) for (const i of indices(area)) alpha[i] = 255;
  const segmentText = vi.fn(async () => strokes ? [rawMask(alpha)] : []);
  const scene = buildTier0SceneModel({
    pixels: encodeGeneralImagePixels(size.width, size.height, data)!,
    nativeSize, documentRevision: 'mark-scope',
    tools: { segmentText, resolveCapabilityMask: async () => within ? rawMask(within) : null },
  })!;
  const product = scene.getPart('product');
  const backdrop = scene.getPart('backdrop');
  if (product && backdrop) {
    const foreground = new Uint8Array(size.width * size.height);
    for (const i of indices(studioProduct)) foreground[i] = 255;
    for (const [part, workingAlpha] of [[product, foreground], [backdrop, foreground.map(v => 255 - v)]] as const) {
      scene.registerPart({ ...part, mask: createScenePartMaskHandle({ workingAlpha, working: size, native: nativeSize }) });
    }
  }
  return { scene, segmentText };
}

const find = (overrides: Partial<Extract<PartQuery, { kind: 'find' }>> = {}): Extract<PartQuery, { kind: 'find' }> =>
  ({ kind: 'find', noun: 'red overlay text', count: 'all', ...overrides });

async function ground(scene: ReturnType<typeof makeScene>['scene'], query: PartQuery) {
  const result = await scene.groundPartQuery('overlay', query);
  if (result.status !== 'resolved') throw new Error(result.reason);
  return result.parts[0]!.mask.resolveWorkingMask();
}

describe('overlay mark scope', () => {
  it('rebinds the overlay alias when the selection changes on the same photo', async () => {
    const data = photo();
    paint(data, studioProduct, [45, 50, 60]);
    paint(data, caption, [230, 30, 40]);
    const { scene } = makeScene(data, [caption]);
    const query = { kind: 'overlay-text', texts: ['red overlay text'] } as const;
    const permissionMask = new Uint8Array(size.width * size.height);
    for (const i of indices(rect(260, 450, 18, 30))) permissionMask[i] = 255;
    await scene.ensurePart(query);
    const [scoped] = await scene.ensurePart({ ...query, permissionMask });
    const mask = scoped!.mask.resolveWorkingMask();
    expect(mask.some(Boolean)).toBe(true);
    expect(mask.every((value, i) => !value || permissionMask[i] === 255)).toBe(true);
  });

  it('keeps direct native mask resolution inside the projected near box', async () => {
    const data = photo();
    paint(data, studioProduct, [45, 50, 60]);
    paint(data, caption, [230, 30, 40]);
    const nativeSize = { width: 2000, height: 2000 };
    const { scene } = makeScene(data, [caption], undefined, nativeSize);
    await ground(scene, find({ near: box(caption) }));
    const left = caption.x * 2, top = caption.y * 2;
    const native = scene.toPartAtlas().getMask({ part: 'overlay' }, 'native-roi', rect(left - 1, top + 12, 2, 1));
    expect(native?.[0]).toBe(0);
    expect(native?.[1]).toBeGreaterThan(0);
  });
});


const doubleSize = { width: 2000, height: 2000 };

function crossingStroke() {
  const data = photo();
  paint(data, studioProduct, [45, 50, 60]);
  const core = rect(275, 450, 65, 30);
  for (let y = 450; y < 480; y++) {
    for (let x = 276; x < 340; x++) {
      const strength = Math.min(0.8, (x - 275) * 0.14);
      const offset = (y * size.width + x) * 4;
      for (let c = 0; c < 3; c++) data[offset + c] = Math.round(data[offset + c]! * (1 - strength) + [230, 30, 40][c]! * strength);
    }
  }
  return { data, core };
}

function doubleRaster(data: Uint8Array): Raster {
  const native = new Uint8Array(doubleSize.width * doubleSize.height * 4);
  for (let y = 0; y < doubleSize.height; y++) {
    for (let x = 0; x < doubleSize.width; x++) {
      const i = (Math.floor(y / 2) * size.width + Math.floor(x / 2)) * 4;
      native.set(data.subarray(i, i + 4), (y * doubleSize.width + x) * 4);
    }
  }
  return { ...doubleSize, data: native };
}

function changedOutside(before: Raster, after: Raster, allowed: (x: number, y: number) => boolean) {
  let count = 0;
  for (let y = 440 * before.height / 1000; y < 490 * before.height / 1000; y++) {
    for (let x = 260 * before.width / 1000; x < 350 * before.width / 1000; x++) {
      const i = (y * before.width + x) * 4;
      if (!allowed(x, y) && (before.data[i] !== after.data[i] || before.data[i + 1] !== after.data[i + 1]
        || before.data[i + 2] !== after.data[i + 2] || before.data[i + 3] !== after.data[i + 3])) count++;
    }
  }
  return count;
}

async function repair(
  data: Uint8Array, scene: ReturnType<typeof makeScene>['scene'], part: string | MatteExpr, say = 'Remove the red mark.',
  permission?: Readonly<{ alpha: Uint8Array; size: typeof size }>, goal = say, source: Source = { fill: 'match-ring' },
  touchPart?: string, replaceParent = false,
) {
  const working = { ...size, data };
  const native = doubleRaster(data);
  const program: LayerProgram = {
    programId: 'scope', sourceSha256: 'a'.repeat(64), steerEpoch: 0, attempts: [], queries: [], reframe: null, post: [],
    intent: [
      { id: 'intent', layerId: 'repair', say },
      ...(touchPart ? [{ id: 'review', layerId: 'touch-up', say: 'Faint red ghost outline.' }] : []),
    ],
    pre: [
      { id: 'repair', kind: 'patch', where: typeof part === 'string' ? { part } : part, source, detail: 'none' },
      ...(touchPart ? [{ id: 'touch-up', kind: 'patch' as const, where: { part: touchPart }, source, detail: 'none' as const,
        over: 'repair' }] : []),
    ],
  };
  const preview = await executeLayerProgram({
    program: replaceParent ? spliceLayerProgramRepair(program, 'repair', [{ ...program.pre[0]!, id: 'replacement' }],
      [], null, { attemptId: 'redo', layerId: 'repair', sourceKind: 'fill', rung: 'model-repair', outcome: 'applied', costMicros: 0 })
      : program,
    atlas: scene.toPartAtlas(native), cache: createLayerRenderCache(), target: 'preview', workingSource: working, goal, userPermissionMask: permission,
    resolveMatte: adaptResolveMatteForRunner(),
    runSource: (_source, crop) => ({ ...crop, data: crop.data.map((v, i) => i % 4 === 3 ? v : 245) }),
  });
  const steps = buildLayerProgramOperationRaster(preview).programSteps!;
  const kept = renderLayerProgramPublication(native, steps).after;
  expect(changedOutside(working, preview.raster, () => false)).toBeGreaterThan(0);
  expect(changedOutside(native, kept, () => false)).toBeGreaterThan(0);
  return { working, native, preview: preview.raster, kept };
}

describe('removal publication scope', () => {
  it('keeps edge fitting and replay inside near on a stroke crossing the scope edge', async () => {
    const { data, core } = crossingStroke();
    const { scene } = makeScene(data, [core], undefined, doubleSize);
    await ground(scene, find({ noun: 'red sticker', near: box(rect(280, 445, 65, 40)) }));
    const { working, native, preview, kept } = await repair(data, scene, 'overlay');
    expect([changedOutside(working, preview, x => x >= 280), changedOutside(native, kept, x => x >= 560)]).toEqual([0, 0]);
  });

  it('protects product pixels underneath a backdrop-scoped removal', async () => {
    const { data, core } = crossingStroke();
    const { scene } = makeScene(data, [core], undefined, doubleSize);
    await ground(scene, find({ noun: 'red sticker', within: { part: 'backdrop' } }));
    const { working, native, preview, kept } = await repair(data, scene, 'overlay');
    expect([changedOutside(working, preview, x => x < 300), changedOutside(native, kept, x => x < 600)]).toEqual([0, 0]);
  });

  it('rejects within coverage below 128 in preview and native Keep', async () => {
    const { data, core } = crossingStroke();
    const within = new Uint8Array(size.width * size.height).fill(127);
    for (const i of indices(rect(280, 440, 65, 50))) within[i] = 128;
    const { scene } = makeScene(data, [core], within, doubleSize);
    await ground(scene, { kind: 'capability-mask', capabilityId: 'scope' });
    await scene.groundPartQuery('mark', find({ noun: 'red stickers', within: { part: 'overlay' } }));
    const { working, native, preview, kept } = await repair(data, scene, 'mark');
    expect([changedOutside(working, preview, x => x >= 280), changedOutside(native, kept, x => x >= 560)]).toEqual([0, 0]);
  });

  it('keeps publication inside the native selection when the preview grid differs', async () => {
    const { data, core } = crossingStroke();
    const { scene } = makeScene(data, [core], undefined, doubleSize);
    const alpha = new Uint8Array(doubleSize.width * doubleSize.height);
    for (let y = 0; y < doubleSize.height; y++) alpha.fill(255, y * doubleSize.width + 561, (y + 1) * doubleSize.width);
    await ground(scene, find({ noun: 'red sticker' }));
    const { working, native, preview, kept } = await repair(data, scene, 'overlay', undefined, { alpha, size: doubleSize });
    expect([changedOutside(working, preview, x => x >= 281), changedOutside(native, kept, x => x >= 561)]).toEqual([0, 0]);
  });

  it('does not let fitting bypass an alias permission mask', async () => {
    const { data, core } = crossingStroke();
    const { scene } = makeScene(data, [core], undefined, doubleSize);
    const permissionMask = new Uint8Array(size.width * size.height);
    for (const i of indices(rect(280, 445, 65, 40))) permissionMask[i] = 255;
    await scene.ensurePart({ kind: 'overlay-text', texts: ['red overlay text'], permissionMask });
    const { working, native, preview, kept } = await repair(data, scene, 'text:overlay');
    expect([changedOutside(working, preview, x => x >= 280), changedOutside(native, kept, x => x >= 560)]).toEqual([0, 0]);
  });

  it('binds plural red stickers to the same near scope as singular stickers', async () => {
    const { data, core } = crossingStroke();
    const { scene } = makeScene(data, [core], undefined, doubleSize);
    await ground(scene, find({ noun: 'red stickers', near: box(rect(280, 445, 65, 40)) }));
    const { working, native, preview, kept } = await repair(data, scene, 'overlay');
    expect([changedOutside(working, preview, x => x >= 280 && x < 345),
      changedOutside(native, kept, x => x >= 560 && x < 690)]).toEqual([0, 0]);
    expect(scene.toPartAtlas().getMarkCore?.({ part: 'overlay' }, 'working')).not.toBeNull();
  });

  it('rounds a fractional near edge inward on the native grid', async () => {
    const data = photo();
    paint(data, studioProduct, [45, 50, 60]);
    paint(data, caption, [230, 30, 40]);
    const { scene } = makeScene(data, [caption], undefined, doubleSize);
    await ground(scene, find({ near: { left: 2605, top: 4500, right: 2800, bottom: 4800 } }));
    const first = scene.toPartAtlas().getMask({ part: 'overlay' }, 'native-roi', rect(520, 925, 2, 1));
    expect(first?.[0]).toBe(0);
    expect(first?.[1]).toBeGreaterThan(0);
    await ground(scene, find({ near: { left: 2607, top: 4500, right: 2800, bottom: 4800 } }));
    const second = scene.toPartAtlas().getMask({ part: 'overlay' }, 'native-roi', rect(521, 925, 2, 1));
    expect(second?.[0]).toBe(0);
    expect(second?.[1]).toBeGreaterThan(0);
  });
});

describe('compound removal scope', () => {
  const target = rect(275, 450, 20, 15);
  const near = box(rect(260, 434, 134, 100));
  it('keeps a sub-threshold capability intersection outside the patch', async () => {
    const data = photo();
    paint(data, target, [230, 20, 35]);
    paint(data, caption, [230, 20, 35]);
    const cap = new Uint8Array(size.width * size.height).fill(255);
    for (const i of indices(rect(275, 434, 50, 100))) cap[i] = 127;
    const { scene } = makeScene(data, [rect(260, 450, 36, 30)], cap, doubleSize);
    await ground(scene, find({ near }));
    await scene.groundPartQuery('cap', { kind: 'capability-mask', capabilityId: 'intersection' });
    const { working, native, preview, kept } = await repair(data, scene, { intersect: [{ part: 'overlay' }, { part: 'cap' }] });
    expect(changedOutside(working, preview, x => x < 275)).toBe(0);
    expect(changedOutside(native, kept, x => x < 550)).toBe(0);
  });
});

it('inherits the original removal write scope for a review-driven touch-up', async () => {
  const data = photo();
  const target = rect(275, 452, 20, 18);
  const markNear = rect(282, 440, 70, 45);
  const printing = rect(318, 453, 24, 24);
  paint(data, studioProduct, [115, 125, 135]);
  paint(data, target, [230, 20, 35]);
  paint(data, printing, [230, 20, 35]);
  const { scene } = makeScene(data, [target], undefined, doubleSize);
  await ground(scene, find({ noun: 'red sticker', near: box(markNear) }));
  const grounded = await scene.groundPartQuery('touch', { kind: 'mark-stroke', near: box(rect(267, 443, 80, 40)) });
  expect(grounded.status).toBe('resolved');
  const intent = 'Remove the red sticker from the backdrop.';
  const { working, native, preview, kept } = await repair(data, scene, 'overlay', intent, undefined, intent,
    { fill: 'match-ring' }, 'touch');
  expect(changedOutside(working, preview, x => x >= 282)).toBe(0);
  expect(changedOutside(native, kept, x => x >= 564)).toBe(0);
});

it('projects the complete native selection footprint for a colloquial removal request', async () => {
  const { data, core } = crossingStroke();
  const { scene } = makeScene(data, [core], undefined, doubleSize);
  const alpha = new Uint8Array(doubleSize.width * doubleSize.height);
  for (let y = 0; y < doubleSize.height; y++) alpha.fill(255, y * doubleSize.width + 565, (y + 1) * doubleSize.width);
  await ground(scene, find({ noun: 'red sticker' }));
  const { working, native, preview, kept } = await repair(data, scene, 'overlay', 'Get rid of the red sticker.',
    { alpha, size: doubleSize });
  expect(changedOutside(working, preview, x => x >= 283)).toBe(0);
  expect(changedOutside(native, kept, x => x >= 565)).toBe(0);
});

it('uses the crop replay grid for near bounds rather than the full document dimensions', async () => {
  const data = photo();
  paint(data, caption, [230, 30, 40]);
  const { scene } = makeScene(data, [caption], undefined, { width: 4000, height: 3000 });
  await ground(scene, find({ near: box(caption) }));
  const scope = scene.toPartAtlas().getWriteScope?.({ part: 'overlay' });
  const roi = rect(519, 920, 2, 1);
  expect(scope?.('native-roi', roi, doubleSize)).toEqual(Uint8Array.of(0, 255));
  expect(scope?.('native-roi', roi)).toEqual(Uint8Array.of(0, 0));
});

it.each(['not', 'derive'] as const)('keeps the positive write bound when intersecting with a %s', async operation => {
  const data = photo();
  const other = rect(740, 450, 30, 26);
  paint(data, caption, [230, 30, 40]);
  paint(data, other, [30, 80, 210]);
  const { scene, segmentText } = makeScene(data, [caption], undefined, doubleSize);
  await ground(scene, find({ noun: 'red sticker', near: box(caption) }));
  const blue = new Uint8Array(size.width * size.height);
  for (const i of indices(other)) blue[i] = 255;
  segmentText.mockResolvedValue([rawMask(blue)]);
  await scene.groundPartQuery('blue', find({ noun: 'blue badge', near: box(other) }));
  let excluded: MatteExpr = { not: { part: 'blue' } };
  if (operation === 'derive') {
    await scene.ensurePart({ kind: 'derive', name: 'not-blue', partKind: 'custom', operation: 'invert', sourceParts: ['blue'] });
    excluded = { part: 'not-blue' };
  }
  const { working, native, preview, kept } = await repair(data, scene, { intersect: [{ part: 'overlay' }, excluded] });
  expect(changedOutside(working, preview, (x, y) => x >= caption.x && x < caption.x + caption.width
    && y >= caption.y && y < caption.y + caption.height)).toBe(0);
  expect(changedOutside(native, kept, (x, y) => x >= caption.x * 2 && x < (caption.x + caption.width) * 2
    && y >= caption.y * 2 && y < (caption.y + caption.height) * 2)).toBe(0);
});

it('admits the soft within rim of a recolour in a compound request', async () => {
  const data = photo();
  paint(data, caption, [230, 30, 40]);
  const within = new Uint8Array(size.width * size.height);
  for (const i of indices(caption)) within[i] = 100;
  for (const i of indices(rect(caption.x + 4, caption.y, caption.width - 4, caption.height))) within[i] = 255;
  const { scene } = makeScene(data, [caption], within, doubleSize);
  await scene.groundPartQuery('surface', { kind: 'capability-mask', capabilityId: 'surface' });
  await ground(scene, find({ noun: 'red badge', within: { part: 'surface' } }));
  const { working, native, preview, kept } = await repair(data, scene, 'overlay', 'Recolor the badge to blue.', undefined,
    'Remove the corner sticker and recolor the badge to blue.', { op: 'recolor-surface', params: { targetRgb: [30, 90, 220] } });
  expect(changedOutside(working, preview, (x, y) => within[y * size.width + x] !== 100)).toBeGreaterThan(0);
  expect(changedOutside(native, kept, (x, y) => within[Math.floor(y / 2) * size.width + Math.floor(x / 2)] !== 100)).toBeGreaterThan(0);
  expect(changedOutside(working, preview, (x, y) => Boolean(within[y * size.width + x]))).toBe(0);
  expect(changedOutside(native, kept, (x, y) => Boolean(within[Math.floor(y / 2) * size.width + Math.floor(x / 2)]))).toBe(0);
});

it.each(['Wipe off', 'Paint out', 'Heal', 'Help me clean up', 'Make this photo without'])(
  'caps writes for the goal phrasing “%s”', async verb => {
    const { data, core } = crossingStroke();
    const { scene } = makeScene(data, [core], undefined, doubleSize);
    await ground(scene, find({ noun: 'red sticker', near: box(rect(280, 445, 65, 40)) }));
    const { working, native, preview, kept } = await repair(data, scene, 'overlay', 'Remove the sticker.', undefined, `${verb} the sticker.`);
    expect([changedOutside(working, preview, x => x >= 280), changedOutside(native, kept, x => x >= 560)]).toEqual([0, 0]);
  },
);

it.each(['blemish', 'decal', 'price tag', 'smudge'])('bounds writes and retains a grounded core for a %s', async noun => {
  const { data, core } = crossingStroke();
  const { scene } = makeScene(data, [core], undefined, doubleSize);
  await ground(scene, find({ noun, count: 'one', near: box(rect(280, 445, 65, 40)), within: { part: 'backdrop' } }));
  const { working, native, preview, kept } = await repair(data, scene, 'overlay', `Remove the ${noun}.`);
  expect([changedOutside(working, preview, x => x >= 280 && x < 300),
    changedOutside(native, kept, x => x >= 560 && x < 600)]).toEqual([0, 0]);
  expect(scene.toPartAtlas().getMarkCore?.({ part: 'overlay' }, 'working')?.[460 * size.width + 285]).toBe(255);
});

it('keeps touch-up writes inside the parent bound after repair replaces its id', async () => {
  const { data, core } = crossingStroke();
  const { scene } = makeScene(data, [core], undefined, doubleSize);
  await ground(scene, find({ noun: 'red sticker', near: box(rect(282, 440, 25, 45)), within: { part: 'backdrop' } }));
  await scene.groundPartQuery('touch', { kind: 'mark-stroke', near: box(rect(270, 445, 70, 35)) });
  const { working, native, preview, kept } = await repair(data, scene, 'overlay', undefined, undefined, undefined,
    { fill: 'match-ring' }, 'touch', true);
  expect([changedOutside(working, preview, x => x >= 282 && x < 300),
    changedOutside(native, kept, x => x >= 564 && x < 600)]).toEqual([0, 0]);
});

it('gives picked alternatives their own within bound without changing the original picks', async () => {
  const data = photo();
  paint(data, studioProduct, [45, 50, 60]);
  const cap = new Uint8Array(size.width * size.height);
  const left = rect(280, 450, 24, 30);
  for (const i of indices(rect(290, 440, 100, 48))) cap[i] = 255;
  const { scene } = makeScene(data, undefined, cap, doubleSize);
  const product = scene.getPart('product')!;
  for (const [name, area] of [['left-pin', left], ['right-pin', rect(340, 450, 24, 30)]] as const) {
    const alpha = new Uint8Array(cap.length);
    for (const i of indices(area)) alpha[i] = 255;
    scene.registerPart({ ...product, name, kind: 'hardware', label: 'positioning pin',
      mask: createScenePartMaskHandle({ workingAlpha: alpha, working: size, native: doubleSize }) });
  }
  await scene.groundPartQuery('surface', { kind: 'capability-mask', capabilityId: 'surface' });
  const outcome = await scene.groundPartQuery('pin', find({ noun: 'positioning pin', count: 'one', within: { part: 'surface' } }));
  expect(outcome.status).toBe('ambiguous');
  if (outcome.status !== 'ambiguous') throw new Error('Expected numbered alternatives');
  const atlas = scene.toPartAtlas();
  for (const candidate of outcome.candidates) {
    const pick = scene.getPickForPart(candidate.name)!;
    expect(atlas.getWriteScope?.({ pick })?.('working', rect(289, 460, 2, 1))).toEqual(Uint8Array.of(0, 255));
  }
  expect(atlas.getWriteScope?.({ part: 'left-pin' })).toBeUndefined();
});

it('rebinds a named segmenter part after its near box changes twice', async () => {
  const data = photo();
  const { scene } = makeScene(data, [caption]);
  const query = { kind: 'sam-text', name: 'target', partKind: 'custom', text: 'a print mark' } as const;
  const roi = rect(260, 460, 2, 1);
  for (const left of [260, 261, 260]) {
    await scene.ensurePart({ ...query, near: box(rect(left, 445, 50, 42)) });
    const scope = scene.toPartAtlas().getWriteScope?.({ part: 'target' });
    expect(scope?.('working', roi)).toEqual(Uint8Array.of(left === 260 ? 255 : 0, 255));
  }
});

it('marks a near box as a hint and a within part as the containment fence of a write scope', async () => {
  const { data, core } = crossingStroke();
  const hinted = makeScene(data, [core], undefined, doubleSize).scene;
  await ground(hinted, find({ noun: 'red sticker', near: box(rect(280, 445, 65, 40)) }));
  const hintOnly = hinted.toPartAtlas().getWriteScope?.({ part: 'overlay' });
  expect(hintOnly).toBeDefined();
  expect(containmentFenceOf(hintOnly!), 'a near box alone fences nothing').toBeNull();
  const fenced = makeScene(data, [core], undefined, doubleSize).scene;
  await ground(fenced, find({ noun: 'red sticker', near: box(rect(280, 445, 65, 40)), within: { part: 'backdrop' } }));
  const scope = fenced.toPartAtlas().getWriteScope?.({ part: 'overlay' });
  if (!scope) throw new Error('The fenced find has no write scope.');
  const fence = containmentFenceOf(scope)!;
  // Left of the near box, on the backdrop: outside the hint, inside the fence.
  const outsideHint = rect(275, 460, 1, 1);
  expect([scope('working', outsideHint)[0], fence('working', outsideHint)[0]]).toEqual([0, 255]);
  // Off the backdrop (on the product) the fence holds.
  const backdrop = fenced.toPartAtlas().getMask({ part: 'backdrop' }, 'working')!;
  const off = backdrop.findIndex(value => !value);
  expect(off).toBeGreaterThanOrEqual(0);
  expect(fence('working', rect(off % size.width, Math.floor(off / size.width), 1, 1))[0]).toBe(0);
});

it.each(['query box', 'mirrored selection', 'protected part'] as const)(
  'recovers a sub-preview mark from %s and retains its exact writes through Keep',
  async scope => {
    const native = { width: 4003, height: 3201, data: new Uint8Array(4003 * 3201 * 4).fill(255) };
    const workingSize = { width: 1000, height: 800 };
    const mirrored = scope === 'mirrored selection';
    const protect = scope === 'protected part';
    const neighbor = 1086;
    const xAt = (x: number) => mirrored ? native.width - 1 - x : x;
    const ink = new Set<number>();
    const paintGlyph = (left: number, top: number, target: boolean) => {
      for (let y = top; y < top + 20; y++) {
        for (let x = left; x < left + 12; x++) {
          if (x !== left && y !== top && y !== top + 19) continue;
          const i = y * native.width + xAt(x);
          native.data.set([213, 30, 30, 255], i * 4);
          if (target) ink.add(i);
        }
      }
    };
    for (const x of [1009, 1033, 1057]) paintGlyph(x, 1407, true);
    paintGlyph(neighbor, 1407, false);
    // This native pixel shares a preview sample with the stamp. Keeping the projected
    // preview mask alone would bleach it even though the native detector sees no ink.
    native.data.set([74, 74, 74, 255], (1408 * native.width + xAt(1010)) * 4);
    const clean = new Uint8Array(native.data.length).fill(255);
    const near = mirrored ? { left: 7300, top: 4330, right: 7520, bottom: 4490 }
      : { left: 2480, top: 4330, right: protect ? 2795 : 2700, bottom: 4490 };
    const permission = mirrored ? new Uint8Array(native.width * native.height) : undefined;
    if (permission) {
      for (let y = 1391; y < 1434; y++) {
        permission.fill(255, y * native.width + xAt(1077), y * native.width + xAt(994) + 1);
      }
    }
    const working = { ...workingSize, data: downsampleWholePhotoRgba(native.data, native.width, native.height,
      workingSize.width, workingSize.height) };
    expect(overlayStrokeFootprint(working.data, working.width, working.height, 'red')).toBeNull();
    const protectedAlpha = new Uint8Array(working.width * working.height);
    if (protect) {
      for (let y = 348; y < 359; y++) protectedAlpha.fill(255, y * working.width + 271, y * working.width + 275);
    }
    const scene = buildTier0SceneModel({
      pixels: encodeGeneralImagePixels(working.width, working.height, working.data)!,
      nativeSize: native, documentRevision: 'native-micro-glyph',
      tools: { resolveCapabilityMask: async () => ({
        alpha: protectedAlpha, width: working.width, height: working.height, score: 1, scoreKind: 'detector-confidence',
      }) },
    })!;
    if (protect) {
      const result = await scene.groundPartQuery('printing', { kind: 'capability-mask', capabilityId: 'printing' });
      if (result.status !== 'resolved' || !result.parts[0]) throw Error('Could not register the protected printing');
      scene.registerPart({ ...result.parts[0], kind: 'label' });
    }
    const read = vi.fn(async (roi: PixelRect) => sliceRgbaRect(native.data, native.width, roi));
    const program: LayerProgram = {
      programId: 'native-mark', sourceSha256: 'a'.repeat(64), steerEpoch: 0, attempts: [], reframe: null, post: [],
      queries: [{ id: 'stamp', query: find({ noun: 'red stamp', ...(permission ? {} : { near }) }) }],
      intent: [{ id: 'intent', layerId: 'remove', say: 'Remove the tiny red stamp.' }],
      pre: [{ id: 'remove', kind: 'patch', where: { part: 'stamp' }, source: { inpaint: 'donor' }, detail: 'none',
        ...(protect ? { protect: { part: 'printing' } } : {}) }],
    };
    const signal = new AbortController().signal;
    const resolveQuery = createSceneModelQueryResolver(scene, {
      size: native, read, ...(permission ? { permission, selectionBounds: () => near } : {}),
    });
    const grounded = await groundLayerProgramQueries(program, resolveQuery, signal, program.intent[0]!.say);
    expect(read).toHaveBeenCalledTimes(1);
    expect(grounded.resolvedIds).toEqual(['stamp']);
    expect(scene.toPartAtlas().getPartMeta?.({ part: 'stamp' })?.nativeMarkGrounded).toBe(true);
    const [crop] = read.mock.calls[0]!;
    expect(crop.width).toBeLessThanOrEqual(192);
    expect(crop.height).toBeLessThanOrEqual(192);

    const preview = await executeLayerProgram({
      program, atlas: scene.toPartAtlas(), cache: createLayerRenderCache(), target: 'preview', workingSource: working,
      goal: program.intent[0]!.say, resolveMatte: adaptResolveMatteForRunner(),
      ...(permission ? { writePermissionMask: { alpha: permission, size: native } } : {}),
      runSource: (_source, crop) => ({ ...crop, data: new Uint8Array(crop.data.length).fill(255) }),
    });
    const previewInk = new Set([...ink].map(i => Math.floor((Math.floor(i / native.width) + 0.5) * working.height / native.height)
      * working.width + Math.floor((i % native.width + 0.5) * working.width / native.width)));
    let previewChanges = 0;
    for (let i = 0; i < working.data.length; i++) {
      if (working.data[i] === preview.raster.data[i]) continue;
      expect(previewInk.has(Math.floor(i / 4))).toBe(true);
      expect(i % 4).not.toBe(3);
      previewChanges++;
    }
    expect(previewChanges).toBeGreaterThan(0);
    const kept = (await renderNativeLayerProgramPublication(
      native, buildLayerProgramOperationRaster(preview).programSteps!, signal, permission,
    )).after;
    let keptChanges = 0;
    for (let i = 0; i < native.data.length; i++) {
      if (native.data[i] === kept.data[i]) continue;
      expect(ink.has(Math.floor(i / 4))).toBe(true);
      expect(kept.data[i]).toBe(clean[i]);
      keptChanges++;
    }
    expect(keptChanges).toBe(ink.size * 3);
  },
);

it.each([
  { name: 'no scope', near: undefined, mark: false, reads: 0 },
  { name: 'oversized scope', near: { left: 0, top: 0, right: 10000, bottom: 10000 }, mark: false, reads: 0 },
  { name: 'no mark', near: { left: 2460, top: 4350, right: 2680, bottom: 4490 }, mark: false, reads: 1 },
  { name: 'a continuous stroke crossing the edge', near: { left: 2460, top: 4350, right: 2680, bottom: 4490 }, mark: true, reads: 1 },
])('declines native grounding for $name', async ({ near, mark, reads }) => {
  const native = { width: 4003, height: 3201 };
  const read = vi.fn(async (roi: PixelRect) => {
    const rgba = new Uint8Array(roi.width * roi.height * 4).fill(255);
    if (mark) {
      // Same-colour printing joined to the requested stroke and continuing out of bounds.
      const row = 1410 - roi.y;
      for (let x = 1020 - roi.x; x < 1078 - roi.x; x++) rgba.set([213, 30, 30, 255], (row * roi.width + x) * 4);
    }
    return rgba;
  });
  const grounded = await groundNativeChromaticMark({
    port: { size: native, read }, near, colour: 'red', working: { width: 1000, height: 800 },
    writeScope: near ? (grid, roi) => Uint8Array.from({ length: roi.width * roi.height }, (_, i) =>
      roi.x + i % roi.width < (grid === 'working' ? 268 : 1072) ? 255 : 0) : undefined,
    signal: new AbortController().signal,
  });
  expect(read).toHaveBeenCalledTimes(reads);
  expect(grounded).toBeNull();
});

it('bounds a stalled native read even when the canvas callback misses cancellation', async () => {
  vi.useFakeTimers();
  try {
    const read = vi.fn(() => new Promise<Uint8Array>(() => undefined));
    const grounding = groundNativeChromaticMark({
      port: { size: { width: 4000, height: 3200 }, read },
      near: { left: 2460, top: 4350, right: 2680, bottom: 4490 },
      colour: 'red', working: { width: 1000, height: 800 }, signal: new AbortController().signal,
    });
    await vi.advanceTimersByTimeAsync(250);
    expect(read).toHaveBeenCalledTimes(1);
    await expect(grounding).resolves.toBeNull();
  } finally {
    vi.useRealTimers();
  }
});
