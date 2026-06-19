import { describe, expect, it } from 'vitest';
import {
  OP_DEFINITIONS,
  createAdjustmentNode,
  effectsHash,
  getOpDefinition,
  hasOp,
  opDefinitionsByCategory,
} from './registry';
import { OP_PRESETS } from './presets';

const SEEDED_OPS = new Set(['noise-rgb', 'noise-hsv', 'film-grain', 'clouds', 'glitch']);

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
      // seeded ops get a numeric seed; others do not
      if (SEEDED_OPS.has(def.type)) {
        expect(typeof node.params.seed, `${def.type} should have a seed`).toBe('number');
      }
    }
  });

  it('assigns unique ids', () => {
    const a = createAdjustmentNode('levels');
    const b = createAdjustmentNode('levels');
    expect(a.id).not.toBe(b.id);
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
  });
});

describe('OP_PRESETS integrity', () => {
  it('has unique preset ids', () => {
    const ids = OP_PRESETS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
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
