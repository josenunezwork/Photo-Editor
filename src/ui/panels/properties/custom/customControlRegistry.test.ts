import { describe, expect, it } from 'vitest';

import { OP_DEFINITIONS, getOpDefinition, type ParamSpec } from '@/engine/ops/registry';
import type { AdjustmentOpType } from '@/model/AdjustmentNode';
import { effectParamDisplaySpec } from '@/lib/effect/effectParamLabels';

import { CHANNEL_TINTS, itemSpecs, opUsesThresholdTrack, planCustomControls, type CustomControlItem } from './customControlRegistry';

const planFor = (type: AdjustmentOpType): CustomControlItem[] =>
  planCustomControls(type, getOpDefinition(type).params.map(spec => effectParamDisplaySpec(type, spec)));
const controls = (type: AdjustmentOpType) => planFor(type).map(item => item.control + ':' + item.id);

describe('planCustomControls', () => {
  it('maps an angle parameter to the dial and leaves its sibling slider alone (Motion Blur)', () => {
    expect(controls('motion-blur')).toEqual(['glyph:distance', 'angle:angle']);
  });

  it('groups Center X/Y into one point pad and gives Amount the fill bar (Radial Blur)', () => {
    const plan = planFor('radial-blur');
    expect(plan.map(item => item.control)).toEqual(['plain', 'fill', 'point']);
    const point = plan[2]!;
    expect(point.control === 'point' && [point.label, point.x.name, point.y.name]).toEqual(['Center', 'centerX', 'centerY']);
  });

  it('groups Temperature and Tint into the white balance pad', () => {
    expect(controls('color-temperature')).toEqual(['whiteBalance:temperature+tint']);
  });

  it('puts the hue ring above the unchanged per-range parameters (Hue/Saturation)', () => {
    expect(controls('hue-saturation')).toEqual(['hueRing:hue:ring', 'plain:hue', 'plain:saturation', 'plain:lightness', 'fill:overlap']);
  });

  it('draws the nine mixer sliders as one matrix and keeps Monochrome a checkbox', () => {
    const plan = planFor('channel-mixer');
    expect(plan.map(item => item.control)).toEqual(['mixer', 'plain']);
    expect(itemSpecs(plan[0]!).map(spec => spec.name)).toEqual(['rr', 'rg', 'rb', 'gr', 'gg', 'gb', 'br', 'bg', 'bb']);
  });

  it('gives Threshold the histogram track only where it is a 0..1 tonal threshold', () => {
    expect(controls('solarize')).toEqual(['threshold:threshold']);
    expect(controls('threshold')).toEqual(['plain:low', 'plain:high']);
  });

  it('gives small whole-number ranges the notch stepper (Comic levels, Kaleidoscope segments)', () => {
    expect(controls('comic')).toEqual(['notch:levels', 'fill:edge']);
    expect(controls('kaleidoscope')).toEqual(['notch:segments', 'angle:angle']);
  });

  it('keeps the slider when the range is not whole numbers or has more than 32 notches', () => {
    const levels = (min: number, max: number, step: number): ParamSpec => ({ name: 'levels', label: 'Levels', kind: 'slider', min, max, step, defaultValue: min });
    expect(planCustomControls('custom', [levels(1, 10.5, 1)])[0]!.control).toBe('plain');
    expect(planCustomControls('custom', [levels(1.5, 9, 1)])[0]!.control).toBe('plain');
    expect(planCustomControls('custom', [levels(1, 9, 0.5)])[0]!.control).toBe('plain');
    expect(planCustomControls('custom', [levels(1, 64, 1)])[0]!.control).toBe('plain');
    // A step that does not divide the span leaves the maximum unreachable by notches.
    expect(planCustomControls('custom', [levels(1, 10, 2)])[0]!.control).toBe('plain');
    expect(planCustomControls('custom', [levels(1, 9, 2)])[0]!.control).toBe('notch');
    expect(planCustomControls('custom', [levels(1, 32, 1)])[0]!.control).toBe('notch');
    expect(controls('posterize')).toEqual(['plain:levels']);
  });

  it('names the ops whose plan uses the histogram threshold track', () => {
    for (const type of ['solarize', 'glow', 'unsharp-mask', 'sharpen'] as const) expect(opUsesThresholdTrack(type), type).toBe(true);
    for (const type of ['threshold', 'motion-blur', 'posterize'] as const) expect(opUsesThresholdTrack(type), type).toBe(false);
  });

  it('groups a size pair and keeps the direction wording (Gaussian Blur)', () => {
    const [item] = planFor('gaussian-blur');
    expect(item).toMatchObject({ control: 'sizePair', label: 'Radius', xLabel: 'Horizontal', yLabel: 'Vertical' });
  });

  it('shows the wave scope for amplitude and wavelength, with Phase and the centre still listed (Waves)', () => {
    const plan = planFor('waves');
    expect(plan.map(item => item.control)).toEqual(['waveScope', 'plain', 'point']);
    expect(plan[0]).toMatchObject({ phase: { name: 'phase' } });
    expect(plan[1]).toMatchObject({ spec: { name: 'phase' } });
  });

  it('maps seed, radius, blur and size scalars', () => {
    expect(controls('noise-rgb')).toContain('seed:seed');
    expect(planFor('film-grain').find(item => item.id === 'size')).toMatchObject({ control: 'glyph', variant: 'size' });
    expect(planFor('tilt-shift').find(item => item.id === 'blur')).toMatchObject({ control: 'glyph', variant: 'blur' });
    expect(planFor('glow').find(item => item.id === 'radius')).toMatchObject({ control: 'glyph', variant: 'radius' });
    expect(planFor('unsharp-mask').find(item => item.id === 'stdDev')).toMatchObject({ control: 'glyph', variant: 'radius' });
  });

  it('keeps offsets that are not sizes out of the size pad, and draws them from the middle', () => {
    expect(controls('brightness-contrast')).toEqual(['bipolar:brightness', 'bipolar:contrast']);
    expect(planFor('pixelize').map(item => item.control + ':' + item.id)).toEqual([
      'sizePair:sizeX+sizeY', 'bipolar:offsetX', 'bipolar:offsetY', 'sizePair:ratioX+ratioY']);
  });

  it('does not treat angle parameters wider than a turn as dials (Twirl)', () => {
    expect(planFor('twirl').find(item => item.id === 'angle')).toMatchObject({ control: 'bipolar' });
  });

  it('covers every parameter of every registered op exactly once', () => {
    let counted = 0;
    for (const definition of OP_DEFINITIONS) {
      const plan = planCustomControls(definition.type, definition.params);
      // Waves' Phase is read by the scope and also keeps its own slider, so it is listed twice by design.
      const seen = [...new Set(plan.filter(item => item.control !== 'hueRing').flatMap(item => itemSpecs(item).map(spec => spec.name)))];
      expect(seen.sort(), definition.type).toEqual(definition.params.map((spec: ParamSpec) => spec.name).sort());
      counted += plan.filter(item => item.control !== 'plain').length;
    }
    // Guard against a plan that silently maps nothing: the rules must actually reach registry ops.
    expect(counted).toBeGreaterThan(30);
  });
});

/** Every scalar slider a registry op still draws as a plain slider, as `op.param`. */
function plainScalarSliders(): string[] {
  const out: string[] = [];
  for (const definition of OP_DEFINITIONS) {
    for (const item of planCustomControls(definition.type, definition.params.map(spec => effectParamDisplaySpec(definition.type, spec)))) {
      if (item.control !== 'plain') continue;
      const spec = item.spec;
      if ((spec.kind === 'slider' || spec.kind === 'angle') && typeof spec.defaultValue === 'number') out.push(definition.type + '.' + spec.name);
    }
  }
  return out.sort();
}

describe('control census', () => {
  /** Plain on purpose: no meaning in the rules fits them (paired range ends, positions, a phase, a 64-step count). */
  const LEFT_PLAIN = [
    'posterize.levels', 'threshold.high', 'threshold.low', 'tilt-shift.center', 'waves.phase',
  ];

  it('leaves plain only the sliders no meaning fits', () => {
    expect(plainScalarSliders()).toEqual(LEFT_PLAIN.slice().sort());
  });

  it('maps RGB Noise channels to tinted fill bars with percentages', () => {
    const items = planFor('noise-rgb');
    for (const name of ['red', 'green', 'blue', 'alpha']) {
      expect(items.find(item => item.id === name), name).toMatchObject({ control: 'fill', percent: true, tint: CHANNEL_TINTS[name] });
    }
    expect(new Set(['red', 'green', 'blue'].map(name => CHANNEL_TINTS[name])).size).toBe(3);
  });

  it('maps ranges that cross zero to bipolar bars, and channel mixes that cross zero keep their tint', () => {
    expect(controls('exposure')).toEqual(['bipolar:blackLevel', 'bipolar:exposure']);
    expect(controls('vibrance')).toEqual(['bipolar:vibrance', 'bipolar:saturation']);
    expect(planFor('black-white').find(item => item.id === 'red')).toMatchObject({ control: 'fill', tint: CHANNEL_TINTS.red, percent: false });
  });

  it('maps lengths, counts and soft edges by meaning', () => {
    expect(planFor('vignette').find(item => item.id === 'feather')).toMatchObject({ control: 'glyph', variant: 'blur' });
    expect(planFor('halftone').find(item => item.id === 'dotSize')).toMatchObject({ control: 'glyph', variant: 'size' });
    expect(planFor('noise-hsv').find(item => item.id === 'holdness')).toMatchObject({ control: 'notch' });
    expect(planFor('emboss').find(item => item.id === 'azimuth')).toMatchObject({ control: 'angle' });
    expect(planFor('photo-filter').find(item => item.id === 'density')).toMatchObject({ control: 'fill', percent: true });
  });

  it('keeps names that are not registry effects on the short name list (the photo-action dialog)', () => {
    const spec = (name: string): ParamSpec => ({ name, label: name, kind: 'slider', min: -1, max: 1, step: 0.01, defaultValue: 0 });
    expect(planCustomControls('retinexImage', [spec('gain'), spec('red')]).map(item => item.control)).toEqual(['plain', 'plain']);
    expect(planCustomControls('noise-rgb', [spec('gain')]).map(item => item.control)).toEqual(['bipolar']);
  });
});
