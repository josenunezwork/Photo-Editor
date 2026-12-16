import { describe, expect, it } from 'vitest';

import { OP_DEFINITIONS, getOpDefinition, type ParamSpec } from '@/engine/ops/registry';
import type { AdjustmentOpType } from '@/model/AdjustmentNode';
import { effectParamDisplaySpec } from '@/lib/effect/effectParamLabels';

import { itemSpecs, planCustomControls, type CustomControlItem } from './customControlRegistry';

const planFor = (type: AdjustmentOpType): CustomControlItem[] =>
  planCustomControls(type, getOpDefinition(type).params.map(spec => effectParamDisplaySpec(type, spec)));
const controls = (type: AdjustmentOpType) => planFor(type).map(item => item.control + ':' + item.id);

describe('planCustomControls', () => {
  it('maps an angle parameter to the dial and leaves its sibling slider alone (Motion Blur)', () => {
    expect(controls('motion-blur')).toEqual(['plain:distance', 'angle:angle']);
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
    expect(controls('hue-saturation')).toEqual(['hueRing:hue:ring', 'plain:hue', 'plain:saturation', 'plain:lightness', 'plain:overlap']);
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

  it('gives small whole-number ranges the notch stepper (Posterize, Kaleidoscope segments)', () => {
    expect(controls('posterize')).toEqual(['notch:levels']);
    expect(controls('kaleidoscope')).toEqual(['notch:segments', 'angle:angle']);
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

  it('keeps today\'s control for parameters no rule names, and for offsets that are not sizes', () => {
    expect(controls('brightness-contrast')).toEqual(['plain:brightness', 'plain:contrast']);
    expect(planFor('pixelize').map(item => item.control + ':' + item.id)).toEqual([
      'sizePair:sizeX+sizeY', 'plain:offsetX', 'plain:offsetY', 'sizePair:ratioX+ratioY']);
  });

  it('does not treat angle parameters wider than a turn as dials (Twirl)', () => {
    expect(planFor('twirl').find(item => item.id === 'angle')).toMatchObject({ control: 'plain' });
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
