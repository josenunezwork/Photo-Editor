import { describe, expect, it } from 'vitest';
import {
  HUE_RANGE_LABELS,
  OP_DEFINITIONS,
  SELECTIVE_COLOR_RANGES,
  createAdjustmentNode,
  effectsHash,
  getOpDefinition,
  hasOp,
  opDefinitionsByCategory,
  opUsesSeed,
  opVersionedParam,
} from './registry';
import type { OpDefinition } from './registry';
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

  it('uses plain-language Tone math labels for Levels and Curves space param', () => {
    for (const type of ['levels', 'curves'] as const) {
      const space = getOpDefinition(type).params.find((p) => p.name === 'space');
      expect(space, `${type} missing space param`).toBeDefined();
      expect(space?.kind).toBe('choice');
      if (space?.kind === 'choice') {
        expect(space.label).not.toBe('TRC');
        expect(space.label).toBe('Tone math');
        expect(space.defaultValue).toBe('perceptual');
        expect(space.options).toEqual([
          { value: 'perceptual', label: 'Perceptual' },
          { value: 'linear', label: 'Linear light' },
        ]);
      }
    }
  });

  it('uses plain-language plural Hue-Saturation range labels in fixed shader order', () => {
    expect(HUE_RANGE_LABELS).toHaveLength(7);
    expect(HUE_RANGE_LABELS[0]).toBe('All colors');
    expect(HUE_RANGE_LABELS).toEqual([
      'All colors',
      'Reds',
      'Yellows',
      'Greens',
      'Cyans',
      'Blues',
      'Magentas',
    ]);
    expect(HUE_RANGE_LABELS.slice(1)).toEqual(SELECTIVE_COLOR_RANGES.slice(0, 6));
  });
});

describe('blur axis labels', () => {
  // Registry labels are Ask goal words (see registry.policy.test.ts). The Inspector and History
  // say "Horizontal/Vertical radius" through effectParamLabels instead. Param names are persisted.
  it.each([
    ['gaussian-blur', 'stdDevX', 'Size X', 'stdDevY', 'Size Y'],
    ['box-blur', 'radiusX', 'Radius X', 'radiusY', 'Radius Y'],
  ] as const)('%s keeps its goal-word labels', (type, x, xLabel, y, yLabel) => {
    const params = getOpDefinition(type).params;
    expect(params.find((p) => p.name === x)?.label).toBe(xLabel);
    expect(params.find((p) => p.name === y)?.label).toBe(yLabel);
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
        for (const [key, value] of Object.entries(node.params ?? {})) {
          // A hidden versioned setting is valid only at the one value a node made now carries.
          expect(validNames.has(key) || opVersionedParam(node.type, key, value), `${preset.id}/${node.type} sets unknown param "${key}"`).toBe(true);
        }
        if (typeof node.opacity === 'number') {
          expect(node.opacity).toBeGreaterThanOrEqual(0);
          expect(node.opacity).toBeLessThanOrEqual(1);
        }
      }
    }
  });
});
