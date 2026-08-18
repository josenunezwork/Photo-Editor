import { describe, expect, it } from 'vitest';
import {
  DESIGN_EVALUATOR_IDS_V1, DESIGN_EVALUATOR_PENDING_REASONS_V1,
  DESIGN_FINDING_SEVERITIES_V1, DESIGN_METRIC_IDS_V1, DESIGN_METRIC_UNITS_V1,
  DESIGN_METRIC_UNIT_LEGEND_V1, createDesignEvaluatorRegistryV1, createDesignFindingV1,
  type DesignEvaluatorInputV1, type DesignFindingV1,
} from './evaluatorPort';

const input = {
  spec: {} as DesignEvaluatorInputV1['spec'],
  render: { width: 2, height: 2, rgba: new Uint8ClampedArray(16) },
  kit: null,
} satisfies DesignEvaluatorInputV1;

const finding = (overrides: Partial<DesignFindingV1> = {}): DesignFindingV1 => createDesignFindingV1({
  evaluator: 'contrast', metric: 'wcag-contrast-ratio', elementId: 'headline',
  severity: 'pass', observedBp: 720, targetLoBp: 450, targetHiBp: null,
  unit: 'contrast-ratio-bp', ...overrides,
});

describe('createDesignFindingV1', () => {
  it('freezes a well-formed finding', () => {
    const value = finding();
    expect(Object.isFrozen(value)).toBe(true);
    expect(value.observedBp).toBe(720);
  });

  it('accepts a whole-composition finding with a null element id', () => {
    expect(finding({ elementId: null, evaluator: 'layout-alignment', metric: 'gap-variance', unit: 'permille' }).elementId).toBeNull();
  });

  it.each([
    ['an unknown evaluator', { evaluator: 'taste' as never }],
    ['an unknown metric', { metric: 'vibes' as never }],
    ['an unknown unit', { unit: 'furlongs' as never }],
    ['an unknown severity', { severity: 'meh' as never }],
    ['an element id outside the charset', { elementId: 'Head Line' }],
    ['a non-integer observation', { observedBp: 1.5 }],
    ['an out-of-range observation', { observedBp: 2_000_000 }],
    ['an inverted target window', { targetLoBp: 900, targetHiBp: 100 }],
  ])('refuses %s', (_label, overrides) => {
    expect(() => finding(overrides as Partial<DesignFindingV1>)).toThrow(TypeError);
  });
});

describe('createDesignEvaluatorRegistryV1', () => {
  it('reports every declared id as pending when nothing is registered', () => {
    const registry = createDesignEvaluatorRegistryV1([]);
    expect(registry.registered).toHaveLength(0);
    expect(registry.pending).toEqual(DESIGN_EVALUATOR_IDS_V1);
    expect(registry.run(input)).toHaveLength(0);
  });

  it('runs registered evaluators in canonical id order', () => {
    const registry = createDesignEvaluatorRegistryV1([
      {
        id: 'safe-area', metrics: ['safe-area-inset'],
        evaluate: () => [finding({ evaluator: 'safe-area', metric: 'safe-area-inset', unit: 'permille' })],
      },
      {
        id: 'contrast', metrics: ['wcag-contrast-ratio'],
        evaluate: () => [finding()],
      },
    ]);
    expect(registry.registered).toEqual(['contrast', 'safe-area']);
    expect(registry.run(input).map((entry) => entry.evaluator)).toEqual(['contrast', 'safe-area']);
    expect(registry.pending).not.toContain('contrast');
  });

  it('refuses a duplicate registration rather than overwriting it', () => {
    expect(() => createDesignEvaluatorRegistryV1([
      { id: 'contrast', metrics: ['wcag-contrast-ratio'], evaluate: () => [] },
      { id: 'contrast', metrics: ['apca-lightness-contrast'], evaluate: () => [] },
    ])).toThrow(TypeError);
  });

  it('refuses an unknown evaluator or metric at registration time', () => {
    expect(() => createDesignEvaluatorRegistryV1([{ id: 'taste' as never, metrics: [], evaluate: () => [] }])).toThrow(TypeError);
    expect(() => createDesignEvaluatorRegistryV1([{ id: 'contrast', metrics: ['vibes' as never], evaluate: () => [] }])).toThrow(TypeError);
  });

  it('refuses a finding emitted under another evaluator id', () => {
    const registry = createDesignEvaluatorRegistryV1([
      { id: 'contrast', metrics: ['wcag-contrast-ratio'], evaluate: () => [finding({ evaluator: 'safe-area', metric: 'wcag-contrast-ratio' })] },
    ]);
    expect(() => registry.run(input)).toThrow(TypeError);
  });

  it('refuses a metric the evaluator did not declare', () => {
    const registry = createDesignEvaluatorRegistryV1([
      { id: 'contrast', metrics: ['wcag-contrast-ratio'], evaluate: () => [finding({ metric: 'apca-lightness-contrast', unit: 'apca-lc-bp' })] },
    ]);
    expect(() => registry.run(input)).toThrow(TypeError);
  });

  it('reports the metrics a registered evaluator declared', () => {
    const registry = createDesignEvaluatorRegistryV1([
      { id: 'contrast', metrics: ['wcag-contrast-ratio', 'apca-lightness-contrast'], evaluate: () => [] },
    ]);
    expect(registry.metricsFor('contrast')).toEqual(['wcag-contrast-ratio', 'apca-lightness-contrast']);
    expect(registry.metricsFor('typography')).toEqual([]);
  });
});

describe('closed vocabularies', () => {
  it('has a legend entry for every declared unit', () => {
    for (const unit of DESIGN_METRIC_UNITS_V1) {
      expect(DESIGN_METRIC_UNIT_LEGEND_V1[unit]).toMatch(/\S/u);
    }
    expect(Object.keys(DESIGN_METRIC_UNIT_LEGEND_V1)).toHaveLength(DESIGN_METRIC_UNITS_V1.length);
  });

  it('declares unique ids across evaluators, metrics and severities', () => {
    expect(new Set(DESIGN_EVALUATOR_IDS_V1).size).toBe(DESIGN_EVALUATOR_IDS_V1.length);
    expect(new Set(DESIGN_METRIC_IDS_V1).size).toBe(DESIGN_METRIC_IDS_V1.length);
    expect(new Set(DESIGN_FINDING_SEVERITIES_V1).size).toBe(DESIGN_FINDING_SEVERITIES_V1.length);
  });

  // The full pending/registered parity assertion lives in designEvaluation.test.ts,
  // where the shipped registry is in scope. What the port owes on its own is that
  // every id it still excuses is an id it actually declares.
  it('excuses only ids it declares, with a non-empty reason', () => {
    for (const [id, reason] of Object.entries(DESIGN_EVALUATOR_PENDING_REASONS_V1)) {
      expect(DESIGN_EVALUATOR_IDS_V1).toContain(id);
      expect(reason).toMatch(/\S/u);
    }
  });
});
