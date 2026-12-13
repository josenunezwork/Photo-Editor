import { describe, expect, it } from 'vitest';
import {
  OP_DEFINITIONS,
  createAdjustmentNode,
  effectsHash,
  getOpDefinition,
  hasOp,
  opDefinitionsByCategory,
  opUsesSeed,
} from './registry';
import type { OpDefinition, SliderParamSpec } from './registry';
import { getPreset, opPresetButtonMeta, OP_PRESETS } from './presets';

const SEEDED_OPS = new Set(['noise-rgb', 'noise-hsv', 'film-grain', 'clouds', 'glitch', 'spread']);

describe('OP_DEFINITIONS integrity', () => {
  it('has unique op types', () => {
    const types = OP_DEFINITIONS.map((d) => d.type);
    expect(new Set(types).size).toBe(types.length);
  });

  it('every definition has valid, internally-consistent param specs', () => {
    for (const def of OP_DEFINITIONS) {
      const names = def.params.map((p) => p.name);
      expect(new Set(names).size, `${def.type} has duplicate param names`).toBe(names.length);

      for (const spec of def.params) {
        expect(spec.label, `${def.type}.${spec.name} missing label`).toBeTruthy();
        if (spec.kind === 'slider' || spec.kind === 'angle') {
          expect(typeof spec.min, `${def.type}.${spec.name} min`).toBe('number');
          expect(typeof spec.max, `${def.type}.${spec.name} max`).toBe('number');
          expect(spec.max).toBeGreaterThan(spec.min);
          expect(spec.step).toBeGreaterThan(0);
          // a slider default is a single number, or an array of numbers for multi-band sliders
          const def_ = spec.defaultValue;
          const ok = typeof def_ === 'number' || (Array.isArray(def_) && def_.every((n) => typeof n === 'number'));
          expect(ok, `${def.type}.${spec.name} default must be number or number[]`).toBe(true);
        } else if (spec.kind === 'choice') {
          expect(Array.isArray(spec.options) && spec.options.length > 0).toBe(true);
          const values = spec.options.map((o) => o.value);
          expect(values).toContain(String(spec.defaultValue));
        } else if (spec.kind === 'color') {
          expect(typeof spec.defaultValue, `${def.type}.${spec.name} color default`).toBe('string');
          expect(spec.defaultValue).toMatch(/^#[0-9a-fA-F]{6}$/);
        } else if (spec.kind === 'checkbox') {
          expect(typeof spec.defaultValue).toBe('boolean');
        }
      }
    }
  });
});

describe('opDefinitionsByCategory', () => {
  it('includes EVERY op (no op dropped by the hardcoded category order)', () => {
    // Regression guard: adding a new OpCategory without listing it in opDefinitionsByCategory()
    // would silently hide those ops from the Filter/Image menus.
    const grouped = opDefinitionsByCategory();
    const groupedTypes = grouped.flatMap((g) => g.ops.map((o) => o.type)).sort();
    const allTypes = OP_DEFINITIONS.map((d) => d.type).sort();
    expect(groupedTypes).toEqual(allTypes);
  });

  it('produces only non-empty categories actually used by definitions', () => {
    const grouped = opDefinitionsByCategory();
    for (const group of grouped) {
      expect(group.ops.every((o) => o.category === group.category)).toBe(true);
    }
  });
});

describe('createAdjustmentNode', () => {
  it('produces a valid node for every defined op', () => {
    for (const def of OP_DEFINITIONS) {
      const node = createAdjustmentNode(def.type);
      expect(node.type).toBe(def.type);
      expect(node.enabled).toBe(true);
      expect(node.opacity).toBe(1);
      // every declared param gets a default value
      for (const spec of def.params) {
        expect(node.params[spec.name], `${def.type} missing default for ${spec.name}`).toBeDefined();
      }
      // seeded ops get a numeric seed; others must not gain a spurious one
      if (SEEDED_OPS.has(def.type)) {
        expect(typeof node.params.seed, `${def.type} should have a seed`).toBe('number');
      } else {
        expect(node.params.seed, `${def.type} should not have a seed`).toBeUndefined();
      }
    }
  });

  it('assigns unique ids', () => {
    const a = createAdjustmentNode('levels');
    const b = createAdjustmentNode('levels');
    expect(a.id).not.toBe(b.id);
  });

  it('randomizes the seed per instance for seeded ops', () => {
    // With 10000 possible seeds, a few draws being identical is astronomically unlikely.
    const seeds = new Set(Array.from({ length: 8 }, () => createAdjustmentNode('film-grain').params.seed));
    expect(seeds.size).toBeGreaterThan(1);
  });
});

describe('opUsesSeed', () => {
  it('flags exactly the ops that spawn with a random seed', () => {
    for (const def of OP_DEFINITIONS) {
      expect(opUsesSeed(def), `${def.type}`).toBe(SEEDED_OPS.has(def.type));
    }
  });

  it('auto-detects a newly added op that declares a seed param (future-proofing)', () => {
    const hypothetical = {
      type: 'brightness-contrast',
      label: 'Test',
      category: 'Noise',
      params: [{ name: 'seed', label: 'Seed', kind: 'slider', min: 0, max: 100, step: 1, defaultValue: 0 }],
    } as unknown as OpDefinition;
    expect(opUsesSeed(hypothetical)).toBe(true);
  });
});

describe('effectsHash', () => {
  it('is stable for identical input', () => {
    const node = createAdjustmentNode('brightness-contrast');
    expect(effectsHash([node])).toBe(effectsHash([node]));
  });

  it('changes when opacity, enabled, or params change', () => {
    const node = createAdjustmentNode('brightness-contrast');
    const base = effectsHash([node]);
    expect(effectsHash([{ ...node, opacity: 0.5 }])).not.toBe(base);
    expect(effectsHash([{ ...node, enabled: false }])).not.toBe(base);
    expect(effectsHash([{ ...node, params: { ...node.params, contrast: 0.42 } }])).not.toBe(base);
  });

  it('treats a missing opacity as 1 (backward compatibility)', () => {
    const node = createAdjustmentNode('brightness-contrast');
    const withExplicitOne = effectsHash([{ ...node, opacity: 1 }]);
    const withoutOpacity = effectsHash([{ ...node, opacity: undefined }]);
    expect(withoutOpacity).toBe(withExplicitOne);
  });
});

describe('hasOp / getOpDefinition', () => {
  it('recognizes defined ops and rejects unknown', () => {
    expect(hasOp('levels')).toBe(true);
    expect(hasOp('does-not-exist')).toBe(false);
    expect(getOpDefinition('levels').type).toBe('levels');
    expect(() => getOpDefinition('does-not-exist' as never)).toThrow(
      'Unknown adjustment op "does-not-exist".',
    );
  });
});

describe('OP_PRESETS integrity', () => {
  it('has unique preset ids', () => {
    const ids = OP_PRESETS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('includes the Portra Soft portrait preset as an editable node stack', () => {
    const preset = getPreset('portra-soft');
    expect(preset?.label).toBe('Portra Soft');
    expect(preset?.nodes.map((node) => node.type)).toEqual([
      'exposure',
      'color-temperature',
      'vibrance',
      'clarity',
      'film-grain',
      'vignette',
    ]);
  });

  it('describes built-in preset buttons with editable node counts', () => {
    const preset = getPreset('portra-soft');
    if (!preset) {
      throw new Error('Expected Portra Soft preset');
    }

    expect(opPresetButtonMeta(preset, true)).toEqual({
      ariaLabel: 'Apply Portra Soft look preset, 6 editable adjustment nodes',
      tooltip: 'Apply Portra Soft - appends 6 editable adjustment nodes to the active layer',
    });
  });

  it('explains why preset buttons are disabled without a compatible layer', () => {
    const preset = getPreset('vivid');
    if (!preset) {
      throw new Error('Expected Vivid preset');
    }

    expect(opPresetButtonMeta(preset, false)).toEqual({
      ariaLabel: 'Select a raster or adjustment layer to apply Vivid',
      tooltip: 'Select a raster or adjustment layer to apply Vivid as editable layer effects',
    });
  });

  it('every preset node references a real op with valid param keys and opacity', () => {
    for (const preset of OP_PRESETS) {
      expect(preset.nodes.length, `${preset.id} has no nodes`).toBeGreaterThan(0);
      for (const node of preset.nodes) {
        expect(hasOp(node.type), `${preset.id} references unknown op ${node.type}`).toBe(true);
        const def = getOpDefinition(node.type);
        const validNames = new Set(def.params.map((p) => p.name));
        for (const key of Object.keys(node.params ?? {})) {
          expect(validNames.has(key), `${preset.id}/${node.type} sets unknown param "${key}"`).toBe(true);
        }
        if (typeof node.opacity === 'number') {
          expect(node.opacity).toBeGreaterThanOrEqual(0);
          expect(node.opacity).toBeLessThanOrEqual(1);
        }
      }
    }
  });
});

describe('slider display units', () => {
  const sliders = OP_DEFINITIONS.flatMap((definition) => definition.params
    .filter((spec): spec is SliderParamSpec => spec.kind === 'slider' || spec.kind === 'angle')
    .map((spec) => ({ op: definition.type, spec })));
  const key = (op: string, name: string) => op + '.' + name;

  it('scales only unit-range params, and every scaled range maps to whole display numbers', () => {
    const scaled = sliders.filter(({ spec }) => spec.display);
    expect(scaled.length).toBeGreaterThanOrEqual(25);
    for (const { op, spec } of scaled) {
      const display = spec.display!;
      expect(spec.suffix, key(op, spec.name)).toBeUndefined();
      expect([spec.min, spec.max], key(op, spec.name)).toEqual(expect.arrayContaining([1]));
      expect(spec.min === -1 || spec.min >= 0, key(op, spec.name)).toBe(true);
      expect(display.signed === true, key(op, spec.name)).toBe(spec.min < 0);
      expect(Number((spec.max * display.scale).toPrecision(12)) % 1, key(op, spec.name)).toBe(0);
    }
    for (const name of ['brightness-contrast.brightness', 'brightness-contrast.contrast', 'vibrance.vibrance', 'color-temperature.temperature',
      'color-balance.cyanRed', 'hue-saturation.saturation', 'hue-saturation.overlap', 'threshold.low', 'vignette.amount']) {
      expect(scaled.map(({ op, spec }) => key(op, spec.name))).toContain(name);
    }
  });

  it('labels pixel sizes in px and spells Center consistently', () => {
    const px = ['gaussian-blur.stdDevX', 'gaussian-blur.stdDevY', 'unsharp-mask.stdDev', 'sharpen.stdDev', 'box-blur.radiusX',
      'box-blur.radiusY', 'pixelize.sizeX', 'pixelize.sizeY', 'glow.radius'];
    for (const name of px) {
      expect(sliders.find(({ op, spec }) => key(op, spec.name) === name)?.spec.suffix, name).toBe(' px');
    }
    expect(OP_DEFINITIONS.flatMap((definition) => definition.params.map((spec) => spec.label)).filter((label) => /centre/i.test(label))).toEqual([]);
  });
});
