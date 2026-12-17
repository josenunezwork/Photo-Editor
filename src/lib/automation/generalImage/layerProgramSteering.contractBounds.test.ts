import { describe, expect, it } from 'vitest';
import type { AdjustmentParamValue } from '@/model/AdjustmentNode';
import {
  LAYER_PROGRAM_ADJUST_OPS,
  LAYER_PROGRAM_PARSED_ADJUST_OPS,
  parseLayerProgram,
} from './layerProgramContract';
import {
  listSteerableControls,
  steerProgramParam,
  steerProgramStrength,
  type ProgramParameterSteerEdit,
  type SteerableProgramControl,
} from './layerProgramSteering';
import type { LayerProgram, ReframeSpec } from './layerProgramTypes';

/** A wire-valid program, canonicalised by the contract's own parser (compiled ops get their editor shape). */
function parsedProgram(post: readonly unknown[], reframe: unknown = null): LayerProgram {
  const program = parseLayerProgram({
    programId: 'prog-bounds',
    sourceSha256: 'b'.repeat(64),
    steerEpoch: 0,
    intent: [],
    queries: [],
    pre: [],
    reframe,
    post,
    attempts: [],
  });
  if (!program) throw new Error('fixture program does not parse');
  return program;
}

function adjustLayer(op: string, id = 'adj-1'): unknown {
  return { id, kind: 'adjust', where: { part: 'subject' }, node: { type: op, params: {} } };
}

function fill(control: Extract<SteerableProgramControl, { kind: 'adjust-param' }>, value: number): AdjustmentParamValue {
  return Array.isArray(control.defaultValue) ? control.defaultValue.map(() => value) : value;
}

/** The min, middle and max a person can drag a control to, as edits. */
function editsFor(control: SteerableProgramControl): ProgramParameterSteerEdit[] {
  const triple = (min: number, max: number) => [min, (min + max) / 2, max];
  switch (control.kind) {
    case 'adjust-param': {
      const base = { kind: 'adjust-param' as const, layerId: control.layerId, paramName: control.paramName };
      if (control.paramKind === 'slider' || control.paramKind === 'angle') {
        return triple(control.min!, control.max!).map(value => ({ ...base, value: fill(control, value) }));
      }
      if (control.paramKind === 'choice') {
        const options = control.options ?? [];
        return [options[0], options[Math.floor(options.length / 2)], options[options.length - 1]]
          .filter(option => option !== undefined).map(option => ({ ...base, value: option.value }));
      }
      if (control.paramKind === 'checkbox') return [false, true].map(value => ({ ...base, value }));
      return [{ ...base, value: control.value }, { ...base, value: control.defaultValue }];
    }
    case 'adjust-opacity':
      return triple(control.min, control.max).map(opacity => ({ kind: 'adjust-opacity' as const, layerId: control.layerId, opacity }));
    case 'reframe-margin':
      return triple(control.min, control.max).map(margin => ({ kind: 'reframe-margin' as const, margin }));
    case 'reframe-rotation':
      return triple(control.min, control.max).map(rotationDegrees => ({ kind: 'reframe-rotation' as const, rotationDegrees }));
    default:
      return [];
  }
}

function controlName(control: SteerableProgramControl): string {
  return control.kind === 'adjust-param' ? `${control.opType}.${control.paramName}`
    : control.kind === 'adjust-opacity' ? `${control.opType}.opacity` : control.kind;
}

/** Every listed control steered to min, middle and max; returns the ones whose steered program the wire refuses. */
function wireRefusals(program: LayerProgram): string[] {
  const failures: string[] = [];
  for (const control of listSteerableControls(program)) {
    for (const edit of editsFor(control)) {
      const steered = steerProgramParam(program, edit);
      const label = `${controlName(control)}=${JSON.stringify('value' in edit ? edit.value : edit)}`;
      if (!steered) failures.push(`${label} refused`);
      else if (!parseLayerProgram(JSON.parse(JSON.stringify(steered)))) failures.push(`${label} fails parseLayerProgram`);
    }
  }
  return failures;
}

const FRAME: ReframeSpec = { kind: 'frame', width: 1000, height: 1000, square: true, margin: 0.08, marginPixels: null, padding: [255, 255, 255] };
const STRAIGHTEN = { kind: 'straighten', width: 0, height: 0, rotationDegrees: 4 };

describe('layerProgramSteering stays inside the wire contract', () => {
  it('every listed control, steered to its min, middle and max, yields a program parseLayerProgram accepts', () => {
    const failures: string[] = [];
    let controls = 0;
    for (const op of LAYER_PROGRAM_PARSED_ADJUST_OPS) {
      const program = parsedProgram([adjustLayer(op)]);
      controls += listSteerableControls(program).length;
      failures.push(...wireRefusals(program));
    }
    for (const reframe of [FRAME, STRAIGHTEN]) {
      const program = parsedProgram([], reframe);
      const listed = listSteerableControls(program);
      expect(listed).toHaveLength(1);
      controls += listed.length;
      failures.push(...wireRefusals(program));
    }
    // Every offered op lists at least its Strength control, so the walk cannot pass by listing nothing.
    console.info(`steer-bounds walk: ${controls} controls over ${LAYER_PROGRAM_PARSED_ADJUST_OPS.length} ops plus frame and straighten`);
    expect(controls).toBeGreaterThan(LAYER_PROGRAM_ADJUST_OPS.length * 2);
    expect(failures).toEqual([]);
  });

  it('offers a parameter only when the contract admits it for that op, with the intersected range', () => {
    const byName = (op: string) => new Map(listSteerableControls(parsedProgram([adjustLayer(op)]))
      .filter(control => control.kind === 'adjust-param')
      .map(control => [control.paramName, control] as const));
    const vignette = byName('vignette');
    expect([...vignette.keys()].sort()).toEqual(['amount', 'feather', 'midpoint', 'roundness']);
    expect(vignette.get('roundness')).toMatchObject({ min: 0, max: 1 });
    expect(vignette.get('feather')).toMatchObject({ min: 0.01, max: 1 });
    expect(byName('clarity').get('radius')).toMatchObject({ min: 1, max: 64 });
    expect(byName('posterize').get('levels')).toMatchObject({ min: 1, max: 64 });
    // Compiled ops keep their editor-shaped parameters, which the contract parses as compiled nodes.
    expect([...byName('hue-saturation').keys()].sort()).toEqual(['hue', 'lightness', 'overlap', 'saturation']);
    expect([...byName('color-balance').keys()].sort()).toEqual(['cyanRed', 'magentaGreen', 'preserveLuminosity', 'yellowBlue']);
    expect([...byName('levels').keys()].sort()).toEqual(['levels', 'space']);

    const angle = listSteerableControls(parsedProgram([], STRAIGHTEN))[0]!;
    expect(angle).toMatchObject({ kind: 'reframe-rotation', min: -15, max: 15 });
  });

  it('refuses or clamps edits past the contract and never writes a parameter the contract does not admit', () => {
    const vignette = parsedProgram([adjustLayer('vignette')]);
    expect(steerProgramParam(vignette, { kind: 'adjust-param', layerId: 'adj-1', paramName: 'centerX', value: 0.3 })).toBeNull();
    expect(steerProgramParam(vignette, { kind: 'adjust-param', layerId: 'adj-1', paramName: 'radiusY', value: 1 })).toBeNull();

    const clarity = steerProgramParam(parsedProgram([adjustLayer('clarity')]), { kind: 'adjust-param', layerId: 'adj-1', paramName: 'radius', value: 100 });
    expect(clarity?.post[0]?.kind === 'adjust' && clarity.post[0].node.params.radius).toBe(64);

    const posterize = steerProgramParam(parsedProgram([adjustLayer('posterize')]), { kind: 'adjust-param', layerId: 'adj-1', paramName: 'levels', value: 7.4 });
    expect(posterize?.post[0]?.kind === 'adjust' && posterize.post[0].node.params.levels).toBe(7);

    const straighten = parsedProgram([], STRAIGHTEN);
    expect(steerProgramParam(straighten, { kind: 'reframe-rotation', rotationDegrees: 30 })).toBeNull();
    expect(steerProgramParam(straighten, { kind: 'reframe-rotation', rotationDegrees: -15 })).not.toBeNull();
    expect(steerProgramParam(straighten, { kind: 'reframe-rotation', rotationDegrees: 15.1 })).toBeNull();

    const levels = parsedProgram([adjustLayer('levels')]);
    const node = levels.post[0]?.kind === 'adjust' ? levels.post[0].node : null;
    const badLevels = JSON.parse(JSON.stringify(node!.params.levels)) as Record<string, Record<string, unknown>>;
    badLevels.value!.gamma = 40;
    expect(steerProgramParam(levels, { kind: 'adjust-param', layerId: 'adj-1', paramName: 'levels', value: badLevels as never })).toBeNull();
  });

  it('keeps strength steering inside the contract at the top of its range', () => {
    const clarity = parsedProgram([{ ...adjustLayer('clarity') as object, node: { type: 'clarity', params: { amount: 0.5, radius: 60 } } }]);
    const strong = steerProgramStrength(clarity, 3);
    expect(strong?.post[0]?.kind === 'adjust' && strong.post[0].node.params.radius).toBe(64);
    expect(parseLayerProgram(JSON.parse(JSON.stringify(strong)))).not.toBeNull();

    const posterize = parsedProgram([{ ...adjustLayer('posterize') as object, node: { type: 'posterize', params: { levels: 9 } } }]);
    const scaled = steerProgramStrength(posterize, 1.5);
    expect(parseLayerProgram(JSON.parse(JSON.stringify(scaled)))).not.toBeNull();
  });

  it('a program already holding an out-of-contract value still lists and steers its other controls', () => {
    // Built by hand: a planner reply or a pre-change steer could leave these values; the wire refuses them today.
    const base = parsedProgram([adjustLayer('vignette', 'adj-v'), adjustLayer('clarity', 'adj-c')], STRAIGHTEN);
    const stale: LayerProgram = {
      ...base,
      reframe: { kind: 'straighten', width: 0, height: 0, rotationDegrees: 30 },
      post: base.post.map(layer => layer.kind !== 'adjust' ? layer
        : layer.id === 'adj-v' ? { ...layer, node: { ...layer.node, params: { ...layer.node.params, centerX: 0.3 } } }
          : { ...layer, node: { ...layer.node, params: { ...layer.node.params, radius: 80 } } }),
    };
    const controls = listSteerableControls(stale);
    const names = controls.map(controlName);
    expect(names).toEqual(expect.arrayContaining([
      'reframe-rotation', 'vignette.amount', 'vignette.midpoint', 'vignette.roundness', 'vignette.feather', 'vignette.opacity',
      'clarity.amount', 'clarity.radius', 'clarity.opacity',
    ]));
    expect(names).not.toContain('vignette.centerX');
    // The affected control shows the stored value; its range is the contract's, so the next drag writes a legal value.
    expect(controls.find(control => controlName(control) === 'clarity.radius')).toMatchObject({ value: 80, min: 1, max: 64 });
    expect(controls.find(control => control.kind === 'reframe-rotation')).toMatchObject({ value: 30, min: -15, max: 15 });

    const amount = steerProgramParam(stale, { kind: 'adjust-param', layerId: 'adj-v', paramName: 'amount', value: -0.2 });
    expect(amount?.post[0]?.kind === 'adjust' && amount.post[0].node.params).toMatchObject({ amount: -0.2, centerX: 0.3 });
    const radius = steerProgramParam(stale, { kind: 'adjust-param', layerId: 'adj-c', paramName: 'radius', value: 50 });
    expect(radius?.post[1]?.kind === 'adjust' && radius.post[1].node.params.radius).toBe(50);
    expect(steerProgramParam(stale, { kind: 'reframe-rotation', rotationDegrees: 10 })?.reframe).toMatchObject({ rotationDegrees: 10 });
  });
});
