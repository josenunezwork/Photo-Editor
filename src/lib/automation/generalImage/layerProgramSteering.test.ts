import { describe, expect, it } from 'vitest';
import {
  assetPlacementHonoursBox,
  collectExecutedAssetPlacements,
  createSteerEpochFence,
  diffLayerPrograms,
  isSteerEpochCurrent,
  listSteerableControls,
  steerProgramParam,
  steerProgramStrength,
  steerProgramStrengthFromBase,
} from './layerProgramSteering';
import type { LayerProgram } from './layerProgramTypes';

function makeProgram(overrides?: Partial<LayerProgram>): LayerProgram {
  return {
    programId: 'prog-steer-1',
    sourceSha256: 'a'.repeat(64),
    steerEpoch: 0,
    intent: [],
    queries: [],
    pre: [
      {
        id: 'patch-bg',
        kind: 'patch',
        where: { part: 'backdrop' },
        source: { fill: [255, 255, 255] },
        detail: 'none',
      },
      {
        id: 'adj-exp',
        kind: 'adjust',
        where: { part: 'subject' },
        node: {
          type: 'exposure',
          params: { exposure: 0.6, blackLevel: 0 },
          opacity: 0.8,
        },
      },
    ],
    reframe: {
      kind: 'frame',
      width: 1000,
      height: 1000,
      square: true,
      margin: 0.08,
      marginPixels: 80,
      padding: [255, 255, 255],
    },
    post: [
      {
        id: 'adj-desat',
        kind: 'adjust',
        where: { part: 'subject' },
        node: {
          type: 'desaturate',
          params: { mode: 'luminance' },
          opacity: 1,
        },
      },
    ],
    attempts: [],
    ...overrides,
  };
}

describe('layerProgramSteering', () => {
  it('enforces monotonic steer epoch fences', () => {
    const fence = createSteerEpochFence(2);
    expect(fence.current()).toBe(2);
    expect(fence.isCurrent(2)).toBe(true);
    expect(fence.advance()).toBe(3);
    expect(fence.isCurrent(2)).toBe(false);
    expect(fence.isCurrent(3)).toBe(true);
    // Sync only advances monotonically; lower or non-integer values are ignored.
    expect(fence.sync(1)).toBe(3);
    expect(fence.sync(3.5)).toBe(3);
    expect(fence.sync(7)).toBe(7);
    expect(fence.isCurrent(7)).toBe(true);

    expect(createSteerEpochFence(-5).current()).toBe(0);
    expect(isSteerEpochCurrent(7, 7)).toBe(true);
    expect(isSteerEpochCurrent(7, 6)).toBe(false);
    expect(isSteerEpochCurrent(Number.NaN, Number.NaN)).toBe(false);
  });

  it('lists steerable controls across pre adjust, reframe (frame/straighten), and post adjust while skipping patch layers', () => {
    const frameControls = listSteerableControls(makeProgram());
    expect(frameControls.some(c => c.kind === 'adjust-param' && c.layerId === 'patch-bg')).toBe(false);
    expect(frameControls.some(c => c.kind === 'adjust-param' && c.section === 'pre' && c.layerId === 'adj-exp' && c.paramName === 'exposure' && c.value === 0.6)).toBe(true);
    expect(frameControls.some(c => c.kind === 'adjust-opacity' && c.section === 'pre' && c.layerId === 'adj-exp' && c.value === 0.8)).toBe(true);
    expect(frameControls.some(c => c.kind === 'reframe-margin' && c.value === 0.08)).toBe(true);
    expect(frameControls.some(c => c.kind === 'adjust-param' && c.section === 'post' && c.layerId === 'adj-desat' && c.paramKind === 'choice')).toBe(true);

    const straightenControls = listSteerableControls(makeProgram({
      reframe: { kind: 'straighten', width: 1000, height: 1000, rotationDegrees: 2.5 },
    }));
    expect(straightenControls.some(c => c.kind === 'reframe-rotation' && c.value === 2.5 && c.suffix === '°')).toBe(true);
  });

  it('applies valid parametric edits immutably with steerEpoch + 1 and rejects invalid edits', () => {
    const base = makeProgram();

    // Pre slider edit clamps to op bounds and preserves sibling patch object reference.
    const steeredExp = steerProgramParam(base, {
      kind: 'adjust-param',
      layerId: 'adj-exp',
      paramName: 'exposure',
      value: 99,
    });
    expect(steeredExp).not.toBeNull();
    expect(steeredExp!.steerEpoch).toBe(1);
    expect(steeredExp!.pre[0]).toBe(base.pre[0]);
    const expLayer = steeredExp!.pre[1];
    expect(expLayer?.kind).toBe('adjust');
    if (expLayer?.kind === 'adjust') {
      expect(typeof expLayer.node.params.exposure).toBe('number');
      expect(expLayer.node.params.exposure as number).toBeLessThan(99);
    }
    // Original program is untouched.
    expect(base.steerEpoch).toBe(0);

    // Adjust opacity edit.
    const steeredOpacity = steerProgramParam(steeredExp!, {
      kind: 'adjust-opacity',
      layerId: 'adj-exp',
      opacity: 0.45,
    });
    expect(steeredOpacity?.steerEpoch).toBe(2);
    expect(steeredOpacity?.pre[1]?.kind === 'adjust' && steeredOpacity.pre[1].node.opacity).toBe(0.45);

    // Post choice edit.
    const steeredChoice = steerProgramParam(base, {
      kind: 'adjust-param',
      layerId: 'adj-desat',
      paramName: 'mode',
      value: 'average',
    });
    expect(steeredChoice?.steerEpoch).toBe(1);
    expect(steeredChoice?.post[0]?.kind === 'adjust' && steeredChoice.post[0].node.params.mode).toBe('average');

    // Reframe margin clears marginPixels; straighten edits rotationDegrees.
    const steeredMargin = steerProgramParam(base, { kind: 'reframe-margin', margin: 0.12 });
    expect(steeredMargin?.reframe?.kind === 'frame' && steeredMargin.reframe.margin).toBe(0.12);
    expect(steeredMargin?.reframe?.kind === 'frame' && steeredMargin.reframe.marginPixels).toBeNull();

    const straightenBase = makeProgram({
      reframe: { kind: 'straighten', width: 1000, height: 1000, rotationDegrees: 0 },
    });
    const steeredRot = steerProgramParam(straightenBase, { kind: 'reframe-rotation', rotationDegrees: -4.2 });
    expect(steeredRot?.reframe?.kind === 'straighten' && steeredRot.reframe.rotationDegrees).toBe(-4.2);

    // Color param normalization and checkbox param validation.
    const colorProgram = makeProgram({
      post: [{
        id: 'adj-filter',
        kind: 'adjust',
        where: { part: 'subject' },
        node: { type: 'photo-filter', params: { color: '#3b82f6', density: 0.25, preserveLuminosity: true } },
      }],
    });
    const steeredColor = steerProgramParam(colorProgram, {
      kind: 'adjust-param',
      layerId: 'adj-filter',
      paramName: 'color',
      value: ' #ABCDEF ',
    });
    expect(steeredColor?.post[0]?.kind === 'adjust' && steeredColor.post[0].node.params.color).toBe('#abcdef');
    const steeredBool = steerProgramParam(colorProgram, {
      kind: 'adjust-param',
      layerId: 'adj-filter',
      paramName: 'preserveLuminosity',
      value: false,
    });
    expect(steeredBool?.post[0]?.kind === 'adjust' && steeredBool.post[0].node.params.preserveLuminosity).toBe(false);

    // Invalid edits return null.
    expect(steerProgramParam(base, { kind: 'adjust-param', layerId: 'missing', paramName: 'exposure', value: 0.2 })).toBeNull();
    expect(steerProgramParam(base, { kind: 'adjust-param', layerId: 'patch-bg', paramName: 'exposure', value: 0.2 })).toBeNull();
    expect(steerProgramParam(base, { kind: 'adjust-param', layerId: 'adj-exp', paramName: 'unknown', value: 0.2 })).toBeNull();
    expect(steerProgramParam(base, { kind: 'adjust-param', layerId: 'adj-exp', paramName: 'exposure', value: 'bad' })).toBeNull();
    expect(steerProgramParam(base, { kind: 'adjust-param', layerId: 'adj-desat', paramName: 'mode', value: 'bogus' })).toBeNull();
    expect(steerProgramParam(colorProgram, { kind: 'adjust-param', layerId: 'adj-filter', paramName: 'color', value: 'red' })).toBeNull();
    expect(steerProgramParam(base, { kind: 'adjust-opacity', layerId: 'adj-exp', opacity: 1.5 })).toBeNull();
    expect(steerProgramParam(base, { kind: 'reframe-margin', margin: 0.9 })).toBeNull();
    expect(steerProgramParam(base, { kind: 'reframe-rotation', rotationDegrees: 5 })).toBeNull();
    expect(steerProgramParam(straightenBase, { kind: 'reframe-rotation', rotationDegrees: 60 })).toBeNull();
  });

  it('scales adjustment strength around neutral defaults without drift and falls back to opacity when no sliders deviate', () => {
    const base = makeProgram();

    // Dragging to 0.5 then back to 1.0 from base reproduces exact base exposure with advancing steerEpoch.
    const half = steerProgramStrengthFromBase(base, 0, 0.5, 'adj-exp');
    expect(half?.steerEpoch).toBe(1);
    expect(half?.pre[1]?.kind === 'adjust' && half.pre[1].node.params.exposure).toBeCloseTo(0.3, 6);
    const back = steerProgramStrengthFromBase(base, half!.steerEpoch, 1.0, 'adj-exp');
    expect(back?.steerEpoch).toBe(2);
    expect(back?.pre[1]?.kind === 'adjust' && back.pre[1].node.params.exposure).toBeCloseTo(0.6, 6);

    // Post desaturate has no numeric sliders, so strength scaling adjusts its opacity.
    const scaledDesat = steerProgramStrength(base, 0.4, 'adj-desat');
    expect(scaledDesat?.post[0]?.kind === 'adjust' && scaledDesat.post[0].node.opacity).toBeCloseTo(0.4, 6);

    // Rejects invalid factor, invalid epoch, or missing target adjust layer.
    expect(steerProgramStrength(base, -0.1)).toBeNull();
    expect(steerProgramStrength(base, 3.5)).toBeNull();
    expect(steerProgramStrengthFromBase(base, -1, 1)).toBeNull();
    expect(steerProgramStrength(base, 0.5, 'patch-bg')).toBeNull();
  });

  it('computes minimal structural diffs for cache-preserving replay', () => {
    const base = makeProgram();

    const same = diffLayerPrograms(base, { ...base });
    expect(same).toEqual({
      earliestStage: 'none',
      earliestLayerIndex: -1,
      changedLayerIds: [],
      reframeChanged: false,
      steerEpochDelta: 0,
    });

    const postEdited = steerProgramParam(base, {
      kind: 'adjust-param',
      layerId: 'adj-desat',
      paramName: 'mode',
      value: 'value',
    })!;
    expect(diffLayerPrograms(base, postEdited)).toEqual({
      earliestStage: 'post',
      earliestLayerIndex: 0,
      changedLayerIds: ['adj-desat'],
      reframeChanged: false,
      steerEpochDelta: 1,
    });

    const reframeEdited = steerProgramParam(base, { kind: 'reframe-margin', margin: 0.1 })!;
    expect(diffLayerPrograms(base, reframeEdited)).toEqual({
      earliestStage: 'reframe',
      earliestLayerIndex: 0,
      changedLayerIds: [],
      reframeChanged: true,
      steerEpochDelta: 1,
    });

    const preEdited = steerProgramParam(base, {
      kind: 'adjust-param',
      layerId: 'adj-exp',
      paramName: 'exposure',
      value: 1.2,
    })!;
    expect(diffLayerPrograms(base, preEdited)).toEqual({
      earliestStage: 'pre',
      earliestLayerIndex: 1,
      changedLayerIds: ['adj-exp'],
      reframeChanged: false,
      steerEpochDelta: 1,
    });
  });
});

describe('layerProgramSteering placed graphics', () => {
  const markBox = { left: 3000, top: 4000, right: 5000, bottom: 5000 };
  function assetProgram(): LayerProgram {
    return makeProgram({
      pre: [
        { id: 'adj-exp', kind: 'adjust', where: { part: 'subject' }, node: { type: 'exposure', params: { exposure: 0.6 } } },
        { id: 'mark-boxed', kind: 'patch', where: { part: 'panel' }, source: { asset: 'logo', fit: 'mark', box: markBox }, detail: 'none' },
        { id: 'mark-free', kind: 'patch', where: { part: 'panel' }, source: { asset: 'logo', fit: 'mark', finish: 'decal' }, detail: 'none' },
        { id: 'contain-boxed', kind: 'patch', where: { part: 'panel' }, source: { asset: 'logo', fit: 'contain', box: markBox }, detail: 'none' },
        { id: 'contain-free', kind: 'patch', where: { part: 'panel' }, source: { asset: 'logo', fit: 'contain' }, detail: 'none' },
        { id: 'corner', kind: 'patch', where: { part: 'panel' }, source: { asset: 'logo', fit: 'corner-inset' }, detail: 'none' },
        { id: 'native', kind: 'patch', where: { part: 'panel' }, source: { asset: 'logo', fit: 'native', opacity: 100 }, detail: 'none' },
        { id: 'gen', kind: 'patch', where: { part: 'panel' }, source: { generative: { prompt: 'a badge', refs: [] } }, detail: 'none' },
      ],
      reframe: null,
      post: [],
    });
  }
  const kindsFor = (controls: ReturnType<typeof listSteerableControls>, layerId: string) =>
    controls.filter(c => 'layerId' in c && c.layerId === layerId).map(c => c.kind);

  it('lists size, position and finish for marks and boxed contain, finish only for box-less contain, nothing for corner-inset, native or generative', () => {
    const controls = listSteerableControls(assetProgram());
    expect(kindsFor(controls, 'mark-boxed')).toEqual(['asset-scale', 'asset-offset-x', 'asset-offset-y', 'asset-finish']);
    expect(kindsFor(controls, 'contain-boxed')).toEqual(['asset-scale', 'asset-offset-x', 'asset-offset-y', 'asset-finish']);
    expect(kindsFor(controls, 'contain-free')).toEqual(['asset-finish']);
    expect(kindsFor(controls, 'corner')).toEqual([]);
    expect(kindsFor(controls, 'native')).toEqual([]);
    expect(kindsFor(controls, 'gen')).toEqual([]);
    // A box-less mark shows position only from the placement its draft reported, never a guess.
    expect(kindsFor(controls, 'mark-free')).toEqual(['asset-finish']);
    const seeded = listSteerableControls(assetProgram(), { assetPlacements: { 'mark-free': { left: 6000, top: 2000, right: 8000, bottom: 3000 } } });
    expect(kindsFor(seeded, 'mark-free')).toEqual(['asset-scale', 'asset-offset-x', 'asset-offset-y', 'asset-finish']);
    const free = seeded.filter(c => 'layerId' in c && c.layerId === 'mark-free');
    expect(free.map(c => c.value)).toEqual([0.2, 0.7, 0.25, 'decal']);
    // A reported placement never adds geometry to a box-less contain.
    expect(kindsFor(listSteerableControls(assetProgram(), { assetPlacements: { 'contain-free': markBox } }), 'contain-free')).toEqual(['asset-finish']);
    const boxed = controls.filter(c => 'layerId' in c && c.layerId === 'mark-boxed');
    expect(boxed.map(c => c.value)).toEqual([0.2, 0.4, 0.45, 'print']);
  });

  it('rewrites only the steered box, clamped to the frame grid, and leaves every other layer deep-equal', () => {
    const base = assetProgram();
    const moved = steerProgramParam(base, { kind: 'asset-offset-x', layerId: 'mark-boxed', centerX: 0.99 })!;
    expect(moved.steerEpoch).toBe(1);
    const layer = moved.pre[1]!;
    expect(layer.kind === 'patch' && layer.source).toEqual({ asset: 'logo', fit: 'mark', box: { left: 8000, top: 4000, right: 10000, bottom: 5000 } });
    moved.pre.forEach((entry, index) => {
      if (index === 1) return;
      expect(entry).toBe(base.pre[index]);
      expect(entry).toEqual(base.pre[index]);
    });
    expect(moved.post).toBe(base.post);
    expect(moved.reframe).toBe(base.reframe);
    expect({ ...moved, pre: [], steerEpoch: 0 }).toEqual({ ...base, pre: [] });

    const up = steerProgramParam(base, { kind: 'asset-offset-y', layerId: 'mark-boxed', centerY: 0 })!;
    expect(up.pre[1]?.kind === 'patch' && 'asset' in up.pre[1].source && up.pre[1].source.box).toEqual({ left: 3000, top: 0, right: 5000, bottom: 1000 });

    // Scale keeps the centre and aspect; the widest box keeps its taller side inside the frame.
    const grown = steerProgramParam(base, { kind: 'asset-scale', layerId: 'mark-boxed', width: 0.4 })!;
    expect(grown.pre[1]?.kind === 'patch' && 'asset' in grown.pre[1].source && grown.pre[1].source.box).toEqual({ left: 2000, top: 3500, right: 6000, bottom: 5500 });
    const huge = steerProgramParam(base, { kind: 'asset-scale', layerId: 'mark-boxed', width: 1 })!;
    expect(huge.pre[1]?.kind === 'patch' && 'asset' in huge.pre[1].source && huge.pre[1].source.box).toEqual({ left: 0, top: 2000, right: 10000, bottom: 7000 });
    for (const program of [moved, up, grown, huge]) {
      const box = program.pre[1]?.kind === 'patch' && 'asset' in program.pre[1].source && 'box' in program.pre[1].source ? program.pre[1].source.box : null;
      expect(box && [box.left, box.top, box.right, box.bottom].every(v => Number.isInteger(v) && v >= 0 && v <= 10000)).toBe(true);
    }

    const finish = steerProgramParam(base, { kind: 'asset-finish', layerId: 'contain-free', finish: 'decal' })!;
    expect(finish.pre[4]?.kind === 'patch' && finish.pre[4].source).toEqual({ asset: 'logo', fit: 'contain', finish: 'decal' });

    // Invalid or out-of-scope edits.
    expect(steerProgramParam(base, { kind: 'asset-offset-x', layerId: 'mark-boxed', centerX: 1.2 })).toBeNull();
    expect(steerProgramParam(base, { kind: 'asset-scale', layerId: 'mark-boxed', width: Number.NaN })).toBeNull();
    expect(steerProgramParam(base, { kind: 'asset-scale', layerId: 'contain-free', width: 0.3 })).toBeNull();
    expect(steerProgramParam(base, { kind: 'asset-finish', layerId: 'corner', finish: 'decal' })).toBeNull();
    expect(steerProgramParam(base, { kind: 'asset-offset-x', layerId: 'native', centerX: 0.5 })).toBeNull();
    expect(steerProgramParam(base, { kind: 'asset-offset-x', layerId: 'gen', centerX: 0.5 })).toBeNull();
    expect(steerProgramParam(base, { kind: 'asset-offset-x', layerId: 'adj-exp', centerX: 0.5 })).toBeNull();
    expect(steerProgramParam(base, { kind: 'asset-finish', layerId: 'mark-boxed', finish: 'gloss' as 'print' })).toBeNull();
  });

  it('seeds a box-less mark from the executed placement and refuses without one', () => {
    const base = assetProgram();
    expect(steerProgramParam(base, { kind: 'asset-offset-x', layerId: 'mark-free', centerX: 0.5 })).toBeNull();
    const placements = collectExecutedAssetPlacements([
      { layerId: 'mark-free', nativeReplay: { kind: 'flat-asset', asset: { width: 1, height: 1, data: new Uint8Array(4) }, fit: 'mark', finish: 'decal', insetPx: 2, placedBox: { left: 6000, top: 2000, right: 8000, bottom: 3000 } } },
      { layerId: 'contain-free', nativeReplay: { kind: 'flat-asset', asset: { width: 1, height: 1, data: new Uint8Array(4) }, fit: 'contain', finish: 'print', insetPx: 2 } },
      { layerId: 'other' },
    ]);
    expect(placements).toEqual({ 'mark-free': { left: 6000, top: 2000, right: 8000, bottom: 3000 } });
    const steered = steerProgramParam(base, { kind: 'asset-offset-x', layerId: 'mark-free', centerX: 0.5 }, { assetPlacements: placements })!;
    expect(steered.pre[2]?.kind === 'patch' && steered.pre[2].source).toEqual({
      asset: 'logo', fit: 'mark', finish: 'decal', box: { left: 4000, top: 2000, right: 6000, bottom: 3000 },
    });
  });

  it('accepts a placement that lands on its box and refuses one the fitter moved elsewhere', () => {
    const box = { left: 2000, top: 2000, right: 4000, bottom: 4000 };
    expect(assetPlacementHonoursBox(box, { left: 2100, top: 2100, right: 3900, bottom: 3700 })).toBe(true);
    expect(assetPlacementHonoursBox(box, { left: 3000, top: 2000, right: 5000, bottom: 4000 })).toBe(true);
    expect(assetPlacementHonoursBox(box, { left: 3500, top: 2000, right: 5500, bottom: 4000 })).toBe(false);
    expect(assetPlacementHonoursBox(box, { left: 7000, top: 7000, right: 9000, bottom: 9000 })).toBe(false);
    expect(assetPlacementHonoursBox(box, undefined)).toBe(false);
  });
});
