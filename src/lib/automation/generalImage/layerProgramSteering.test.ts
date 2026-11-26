import { describe, expect, it } from 'vitest';
import {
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
