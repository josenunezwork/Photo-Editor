import { describe, expect, it } from 'vitest';

import { OP_DEFINITIONS, getOpDefinition, type ParamSpec } from '@/engine/ops/registry';
import type { AdjustmentOpType } from '@/model/AdjustmentNode';
import { effectParamDisplaySpec } from '@/lib/effect/effectParamLabels';

import { CHANNEL_TINTS, itemSpecs, opUsesThresholdTrack, planCustomControls, type CustomControlItem } from './customControlRegistry';

const planFor = (type: AdjustmentOpType): CustomControlItem[] =>
  planCustomControls(type, getOpDefinition(type).params.map(spec => effectParamDisplaySpec(type, spec)));
const controls = (type: AdjustmentOpType) => planFor(type).map(item => item.control + ':' + item.id);

describe('planCustomControls', () => {
  it('maps an angle parameter to the dial and gives its sibling the shared row (Motion Blur)', () => {
    expect(controls('motion-blur')).toEqual(['row:distance', 'angle:angle']);
  });

  it('groups Center X/Y into one point pad beside the shared row (Radial Blur)', () => {
    const plan = planFor('radial-blur');
    expect(plan.map(item => item.control)).toEqual(['plain', 'row', 'point']);
    const point = plan[2]!;
    expect(point.control === 'point' && [point.label, point.x.name, point.y.name]).toEqual(['Center', 'centerX', 'centerY']);
  });

  it('groups Temperature and Tint into the white balance pad', () => {
    expect(controls('color-temperature')).toEqual(['whiteBalance:temperature+tint']);
  });

  it('puts the hue ring above the unchanged per-range parameters (Hue/Saturation)', () => {
    expect(controls('hue-saturation')).toEqual(['hueRing:hue:ring', 'plain:hue', 'plain:saturation', 'plain:lightness', 'row:overlap']);
  });

  it('draws the nine mixer sliders as one matrix and keeps Monochrome a checkbox', () => {
    const plan = planFor('channel-mixer');
    expect(plan.map(item => item.control)).toEqual(['mixer', 'plain']);
    expect(itemSpecs(plan[0]!).map(spec => spec.name)).toEqual(['rr', 'rg', 'rb', 'gr', 'gg', 'gb', 'br', 'bg', 'bb']);
  });

  it('gives Threshold the histogram track only where it is a 0..1 tonal threshold', () => {
    expect(controls('solarize')).toEqual(['threshold:threshold']);
    expect(controls('threshold')).toEqual(['row:low', 'row:high']);
  });

  it('previews the tones of a tone count, and only of a tone count', () => {
    const banded = OP_DEFINITIONS.flatMap(({ type }) => planFor(type).filter(item => item.control === 'row' && item.bands).map(item => type + '.' + item.id));
    expect(banded.sort()).toEqual(['comic.levels', 'dither.levels', 'posterize.levels']);
  });

  it('lists the setting an effect is named for first (Exposure before Black level)', () => {
    expect(controls('exposure')).toEqual(['row:exposure', 'row:blackLevel']);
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
    expect(plan.map(item => item.control)).toEqual(['waveScope', 'row', 'point']);
    expect(plan[0]).toMatchObject({ phase: { name: 'phase' } });
    expect(plan[1]).toMatchObject({ spec: { name: 'phase' } });
  });

  it('maps seed, radius, blur and size scalars', () => {
    expect(controls('noise-rgb')).toContain('seed:seed');
    expect(planFor('film-grain').find(item => item.id === 'size')).toMatchObject({ control: 'row', mark: 'size' });
    expect(planFor('tilt-shift').find(item => item.id === 'blur')).toMatchObject({ control: 'row', mark: 'blur' });
    expect(planFor('glow').find(item => item.id === 'radius')).toMatchObject({ control: 'row', mark: 'radius' });
    expect(planFor('unsharp-mask').find(item => item.id === 'stdDev')).toMatchObject({ control: 'row', mark: 'radius' });
  });

  it('keeps offsets that are not sizes out of the size pad', () => {
    expect(controls('brightness-contrast')).toEqual(['row:brightness', 'row:contrast']);
    expect(planFor('pixelize').map(item => item.control + ':' + item.id)).toEqual([
      'sizePair:sizeX+sizeY', 'row:offsetX', 'row:offsetY', 'sizePair:ratioX+ratioY']);
  });

  it('does not treat angle parameters wider than a turn as dials (Twirl)', () => {
    expect(planFor('twirl').find(item => item.id === 'angle')).toMatchObject({ control: 'row' });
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

describe('control census', () => {
  it('draws every scalar slider with the shared row or a purpose-built control, never as a bare parameter', () => {
    const bare = OP_DEFINITIONS.flatMap(({ type }) => planFor(type).flatMap(item => (
      item.control === 'plain' && item.spec.kind === 'slider' && typeof item.spec.defaultValue === 'number' ? [type + '.' + item.id] : [])));
    expect(bare).toEqual([]);
  });

  it('tints channel amounts in their channel color', () => {
    for (const name of ['red', 'green', 'blue']) {
      expect(planFor('noise-rgb').find(item => item.id === name), name).toMatchObject({ control: 'row', tint: CHANNEL_TINTS[name] });
    }
    expect(new Set(['red', 'green', 'blue'].map(name => CHANNEL_TINTS[name])).size).toBe(3);
    expect(planFor('black-white').find(item => item.id === 'red')).toMatchObject({ control: 'row', tint: CHANNEL_TINTS.red });
    expect(planFor('noise-rgb').find(item => item.id === 'alpha')).not.toHaveProperty('tint');
  });

  it('gives directions the dial, and amounts of hue the row', () => {
    expect(planFor('emboss').find(item => item.id === 'azimuth')).toMatchObject({ control: 'angle' });
    expect(planFor('noise-hsv').find(item => item.id === 'hueDistance')).toMatchObject({ control: 'row', spec: { suffix: '°' } });
  });
});
