import { describe, expect, it } from 'vitest';

import {
  AGENT_LOCAL_PLANNER_COMPOSITE_RECIPES_V1,
  AGENT_LOCAL_PLANNER_INTENTS_V1,
  AGENT_LOCAL_PLANNER_UNSAFE_TERMS_V1,
  buildAgentLocalPlannerProposalV1,
  matchAgentLocalPlannerCompositeGoalV1,
  matchAgentLocalPlannerGoalV1,
  type AgentLocalPlannerBuildContextV1,
  type AgentLocalPlannerIntentIdV1,
  type AgentLocalPlannerIntentV1,
} from './agentLocalPlannerLexicon';
import { AGENT_CAPABILITY_CATALOG_V1 } from './agentCapabilityCatalog';
import { AGENT_ADJUSTMENT_OPS_V1 } from './agentAdjustment';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { AutomationExecutionGate } from '../recipe/executionGate';
import { executeAgentManageEffectV1 } from './agentEffectExecution';
import { parseAgentProposalV1 } from './agentRunProtocol';

function intentById(id: AgentLocalPlannerIntentIdV1): AgentLocalPlannerIntentV1 {
  const found = AGENT_LOCAL_PLANNER_INTENTS_V1.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`missing intent ${id}`);
  return found;
}

const activeContext: AgentLocalPlannerBuildContextV1 = Object.freeze({
  activeLayerHandle: 'layer-1',
  activeLayer: Object.freeze({ visible: true, locked: false, opacityBps: 8000, blendMode: 'normal' }),
});
const noLayerContext: AgentLocalPlannerBuildContextV1 = Object.freeze({
  activeLayerHandle: null,
  activeLayer: null,
});

describe('agentLocalPlannerLexicon table', () => {
  it('maps every intent onto a real, admissible agent-run capability', () => {
    const effects = AGENT_CAPABILITY_CATALOG_V1.find((item) => item.id === 'non-destructive-effects');
    const layerProperties = AGENT_CAPABILITY_CATALOG_V1.find((item) => item.id === 'layer-properties');
    for (const row of [effects, layerProperties]) {
      expect(row?.availability).toBe('agent-run');
      expect(row?.authority).toBe('agent-with-review');
    }
    for (const entry of AGENT_LOCAL_PLANNER_INTENTS_V1) {
      expect(['gimpshop.add_adjustment', 'gimpshop.set_layer_properties']).toContain(entry.tool);
      if (entry.tool === 'gimpshop.add_adjustment') {
        expect(entry.adjustmentOp).toBeDefined();
        expect(AGENT_ADJUSTMENT_OPS_V1).toContain(entry.adjustmentOp);
      }
    }
  });

  it('keeps every term unique to one intent and never inside the unsafe list', () => {
    const seen = new Map<string, string>();
    for (const entry of AGENT_LOCAL_PLANNER_INTENTS_V1) {
      for (const term of entry.terms) {
        expect(term).toBe(term.normalize('NFKC').toLocaleLowerCase('en-US'));
        expect(seen.has(term), `term "${term}" duplicated between ${seen.get(term)} and ${entry.id}`).toBe(false);
        seen.set(term, entry.id);
        expect(AGENT_LOCAL_PLANNER_UNSAFE_TERMS_V1).not.toContain(term);
      }
    }
  });

  it('is deeply frozen data', () => {
    expect(Object.isFrozen(AGENT_LOCAL_PLANNER_INTENTS_V1)).toBe(true);
    for (const entry of AGENT_LOCAL_PLANNER_INTENTS_V1) {
      expect(Object.isFrozen(entry)).toBe(true);
      expect(Object.isFrozen(entry.terms)).toBe(true);
    }
    expect(Object.isFrozen(AGENT_LOCAL_PLANNER_UNSAFE_TERMS_V1)).toBe(true);
  });

  it('keeps every composite recipe closed, frozen, and parser-admissible', () => {
    expect(AGENT_LOCAL_PLANNER_COMPOSITE_RECIPES_V1.map((recipe) => recipe.id)).toEqual([
      'warm-vintage',
      'isolate-and-adjust-background',
      'punchy-contrast',
      'black-white-toned',
      'portrait-warm-soft',
    ]);
    for (const recipe of AGENT_LOCAL_PLANNER_COMPOSITE_RECIPES_V1) {
      expect(Object.isFrozen(recipe)).toBe(true);
      expect(Object.isFrozen(recipe.triggerTerms)).toBe(true);
      expect(matchAgentLocalPlannerCompositeGoalV1(recipe.exampleGoal)).toBe(recipe);
      expect(Object.isFrozen(recipe.steps)).toBe(true);
      for (const step of recipe.steps) {
        expect(Object.isFrozen(step)).toBe(true);
        expect(Object.isFrozen(step.args)).toBe(true);
        expect(parseAgentProposalV1({ kind: 'tool-call', tool: step.tool, args: { ...step.args } })).not.toBeNull();
      }
    }
  });
});

describe('matchAgentLocalPlannerCompositeGoalV1', () => {
  it('matches the warm vintage family only when the complete phrase is present', () => {
    expect(matchAgentLocalPlannerCompositeGoalV1('Give this a warm vintage look with a soft vignette.')?.id).toBe('warm-vintage');
    expect(matchAgentLocalPlannerCompositeGoalV1('Give this a warm vintage treatment.')).toBeNull();
  });

  it('matches the canonical background workflow only with its named vignette treatment', () => {
    expect(matchAgentLocalPlannerCompositeGoalV1('Select the background, mask it, and add a vignette.')?.id)
      .toBe('isolate-and-adjust-background');
    expect(matchAgentLocalPlannerCompositeGoalV1('Select the background, mask it, and adjust it.')).toBeNull();
  });

  it.each([
    ['Give this a punchy contrast look.', 'punchy-contrast'],
    ['Convert this portrait to black-and-white with a tone adjustment.', 'black-white-toned'],
    ['Give this portrait a warm, soften treatment.', 'portrait-warm-soft'],
  ] as const)('matches the complete %s composite only', (goal, id) => {
    expect(matchAgentLocalPlannerCompositeGoalV1(goal)?.id).toBe(id);
  });

  it('refuses incomplete, negated, and ambiguous composite treatments', () => {
    expect(matchAgentLocalPlannerCompositeGoalV1('Give this a punchy contrast treatment.')).toBeNull();
    expect(matchAgentLocalPlannerCompositeGoalV1('Do not give this a punchy contrast look.')).toBeNull();
    expect(matchAgentLocalPlannerCompositeGoalV1('Give this a warm vintage and punchy contrast look.')).toBeNull();
  });

  it('fails closed for malformed composite goals', () => {
    expect(matchAgentLocalPlannerCompositeGoalV1('select the background, mask it, and add a vignette\u200b')).toBeNull();
    expect(matchAgentLocalPlannerCompositeGoalV1('a'.repeat(2001))).toBeNull();
  });
});

describe('new local composite recipes execute through the real effect executor', () => {
  const newRecipeIds = new Set(['punchy-contrast', 'black-white-toned', 'portrait-warm-soft']);

  it.each(AGENT_LOCAL_PLANNER_COMPOSITE_RECIPES_V1.filter((recipe) => newRecipeIds.has(recipe.id)))
  ('executes every bounded step in $id against a real document', async (recipe) => {
    const layer = createRasterLayer({ id: 'layer-1', name: 'Layer', width: 20, height: 20 });
    const original = createDocument({ id: 'doc-1', name: 'Document', width: 20, height: 20, layers: [layer], activeLayerId: layer.id });
    original.revision = 8;
    useEditorStore.getState().setDocument(original);

    for (const step of recipe.steps) {
      expect(step.tool).toBe('gimpshop.manage_effect');
      const current = useEditorStore.getState().document;
      expect(current).not.toBeNull();
      if (!current) return;
      await expect(executeAgentManageEffectV1(
        { documentId: current.id, revision: current.revision },
        { documentId: current.id, revision: current.revision, handle: 'layer-1' },
        step.args,
        { expectedDocument: current, gate: new AutomationExecutionGate({ fallbackMode: 'test-fifo', lockName: `local-lexicon-${recipe.id}-${current.revision}` }) },
      )).resolves.toMatchObject({ code: 'committed' });
    }

    const changed = useEditorStore.getState().document;
    expect(changed?.revision).toBe(original.revision + recipe.steps.length);
    expect(changed?.layers.slice(1).flatMap((layer) => layer.effects.map((effect) => effect.type))).toEqual(
      recipe.steps.map((step) => step.operation),
    );
  });
});

describe('matchAgentLocalPlannerGoalV1', () => {
  it('matches a unique intent with a deterministic ranking', () => {
    const match = matchAgentLocalPlannerGoalV1('Set the active layer opacity to 60%.');
    expect(match.kind).toBe('matched');
    if (match.kind !== 'matched') return;
    expect(match.intent.id).toBe('layer-opacity');
    expect(match.ranking[0]).toEqual({ id: 'layer-opacity', score: 1 });
  });

  it('matches on whole words only, never substrings', () => {
    // "sharpener" must not fire the "sharpen" term.
    expect(matchAgentLocalPlannerGoalV1('use the sharpener tool please').kind).toBe('unmatched');
    // "unsharp" is its own term, not a hit inside another word.
    const unsharp = matchAgentLocalPlannerGoalV1('apply an unsharp adjustment');
    expect(unsharp.kind).toBe('matched');
    if (unsharp.kind === 'matched') expect(unsharp.intent.id).toBe('adjust-sharpen');
  });

  it('refuses two intents at equal rank as ambiguous instead of picking one', () => {
    const match = matchAgentLocalPlannerGoalV1('make it warm and sharpen it');
    expect(match).toEqual({
      kind: 'ambiguous',
      intentIds: ['adjust-color-temperature', 'adjust-sharpen'],
    });
  });

  it('lets a higher term count win over a single-term rival deterministically', () => {
    const match = matchAgentLocalPlannerGoalV1('warmer temperature with a sharpen touch');
    expect(match.kind).toBe('matched');
    if (match.kind !== 'matched') return;
    expect(match.intent.id).toBe('adjust-color-temperature');
    expect(match.ranking.map((entry) => entry.id)).toEqual(['adjust-color-temperature', 'adjust-sharpen']);
  });

  it('refuses unsafe shapes with the exact matched terms', () => {
    const match = matchAgentLocalPlannerGoalV1('delete the watermark and export the photo');
    expect(match.kind).toBe('unsafe-shape');
    if (match.kind !== 'unsafe-shape') return;
    expect(match.matchedTerms).toEqual(['delete', 'export']);
    // Unsafe wins even when an otherwise-served term is present.
    expect(matchAgentLocalPlannerGoalV1('sharpen then export it').kind).toBe('unsafe-shape');
  });

  it('fails closed on non-goals', () => {
    expect(matchAgentLocalPlannerGoalV1(42).kind).toBe('unmatched');
    expect(matchAgentLocalPlannerGoalV1('').kind).toBe('unmatched');
    expect(matchAgentLocalPlannerGoalV1('a'.repeat(2001)).kind).toBe('unmatched');
    expect(matchAgentLocalPlannerGoalV1('sharpen​this').kind).toBe('unmatched');
    expect(matchAgentLocalPlannerGoalV1('make it nicer').kind).toBe('unmatched');
  });

  it('is deterministic: identical goals produce identical results', () => {
    const goal = 'warmer temperature with a sharpen touch';
    expect(matchAgentLocalPlannerGoalV1(goal)).toEqual(matchAgentLocalPlannerGoalV1(goal));
  });
});

describe('buildAgentLocalPlannerProposalV1 — adjustments', () => {
  it('builds a document-target exposure adjustment from goal-stated values', () => {
    const build = buildAgentLocalPlannerProposalV1(
      intentById('adjust-exposure'),
      'Add an exposure adjustment to the whole image with exposure 0.5.',
      noLayerContext,
    );
    expect(build.ok).toBe(true);
    if (!build.ok) return;
    expect(build.tool).toBe('gimpshop.add_adjustment');
    expect(build.args).toMatchObject({ action: 'add', target: 'document', op: 'exposure', params: { exposure: 0.5 } });
    expect(build.predictions).toEqual([{ metric: 'luminance-p50', sign: 1 }]);
    // The built proposal passes the unchanged protocol grammar.
    expect(parseAgentProposalV1({ kind: 'tool-call', tool: build.tool, args: { ...build.args } })).not.toBeNull();
  });

  it('derives a decrease prediction from a negative goal-stated value', () => {
    const build = buildAgentLocalPlannerProposalV1(
      intentById('adjust-exposure'),
      'Add an exposure adjustment to the whole image with exposure -0.5.',
      noLayerContext,
    );
    expect(build.ok).toBe(true);
    if (!build.ok) return;
    expect(build.args).toMatchObject({ params: { exposure: -0.5 } });
    expect(build.predictions).toEqual([{ metric: 'luminance-p50', sign: -1 }]);
  });

  it('builds brightness-contrast with both goal-stated parameters and predictions', () => {
    const build = buildAgentLocalPlannerProposalV1(
      intentById('adjust-brightness-contrast'),
      'Add a brightness contrast adjustment to the whole image with brightness 0.2 and contrast -0.1.',
      noLayerContext,
    );
    expect(build.ok).toBe(true);
    if (!build.ok) return;
    expect(build.args).toMatchObject({ op: 'brightness-contrast', params: { brightness: 0.2, contrast: -0.1 } });
    expect(build.predictions).toEqual([
      { metric: 'luminance-p50', sign: 1 },
      { metric: 'contrast-p01-to-p99', sign: -1 },
    ]);
  });

  it('predicts opposing red/blue channel shifts for colour temperature', () => {
    const build = buildAgentLocalPlannerProposalV1(
      intentById('adjust-color-temperature'),
      'Add a color temperature adjustment to the whole image with temperature 0.3.',
      noLayerContext,
    );
    expect(build.ok).toBe(true);
    if (!build.ok) return;
    expect(build.predictions).toEqual([
      { metric: 'channel-mean-red', sign: 1 },
      { metric: 'channel-mean-blue', sign: -1 },
    ]);
  });

  it('refuses instead of guessing a missing or out-of-range value', () => {
    expect(
      buildAgentLocalPlannerProposalV1(
        intentById('adjust-exposure'),
        'Add an exposure adjustment to the whole image.',
        noLayerContext,
      ),
    ).toEqual({ ok: false, reason: 'incomplete-command' });
    expect(
      buildAgentLocalPlannerProposalV1(
        intentById('adjust-exposure'),
        'Add an exposure adjustment to the whole image with exposure 12.',
        noLayerContext,
      ),
    ).toEqual({ ok: false, reason: 'incomplete-command' });
  });

  it('refuses an all-zero adjustment as a no-op', () => {
    expect(
      buildAgentLocalPlannerProposalV1(
        intentById('adjust-exposure'),
        'Add an exposure adjustment to the whole image with exposure 0.',
        noLayerContext,
      ),
    ).toEqual({ ok: false, reason: 'no-op' });
  });
});

describe('buildAgentLocalPlannerProposalV1 — layer properties', () => {
  it('builds an opacity edit with integer basis points and a direction', () => {
    const build = buildAgentLocalPlannerProposalV1(
      intentById('layer-opacity'),
      'Set the active layer opacity to 60%.',
      activeContext,
    );
    expect(build.ok).toBe(true);
    if (!build.ok) return;
    expect(build.args).toEqual({ layer: 'layer-1', opacityBps: 6000 });
    expect(build.predictions).toEqual([{ metric: 'alpha-mean-opacity', sign: -1 }]);
    expect(parseAgentProposalV1({ kind: 'tool-call', tool: build.tool, args: { ...build.args } })).not.toBeNull();
  });

  it('refuses a fractional basis-point opacity instead of rounding it', () => {
    expect(
      buildAgentLocalPlannerProposalV1(
        intentById('layer-opacity'),
        'Set the active layer opacity to 33.335.',
        activeContext,
      ),
    ).toEqual({ ok: false, reason: 'incomplete-command' });
  });

  it('refuses an opacity edit equal to the observed value as a no-op', () => {
    expect(
      buildAgentLocalPlannerProposalV1(
        intentById('layer-opacity'),
        'Set the active layer opacity to 80%.',
        activeContext,
      ),
    ).toEqual({ ok: false, reason: 'no-op' });
  });

  it('refuses layer intents without an unlocked observed active layer', () => {
    expect(
      buildAgentLocalPlannerProposalV1(
        intentById('layer-opacity'),
        'Set the active layer opacity to 60%.',
        noLayerContext,
      ),
    ).toEqual({ ok: false, reason: 'target-unavailable' });
    const locked: AgentLocalPlannerBuildContextV1 = Object.freeze({
      activeLayerHandle: 'layer-1',
      activeLayer: Object.freeze({ visible: true, locked: true, opacityBps: 8000, blendMode: 'normal' }),
    });
    expect(
      buildAgentLocalPlannerProposalV1(intentById('layer-opacity'), 'Set the active layer opacity to 60%.', locked),
    ).toEqual({ ok: false, reason: 'target-unavailable' });
  });

  it('builds hide/show visibility edits and refuses already-satisfied states', () => {
    const hide = buildAgentLocalPlannerProposalV1(
      intentById('layer-visibility-hide'),
      'Hide the active layer.',
      activeContext,
    );
    expect(hide.ok).toBe(true);
    if (hide.ok) {
      expect(hide.args).toEqual({ layer: 'layer-1', visible: false });
      expect(hide.predictions).toEqual([{ metric: 'alpha-mean-opacity', sign: -1 }]);
    }
    // The observed layer is already visible, so "show" is a no-op.
    expect(
      buildAgentLocalPlannerProposalV1(intentById('layer-visibility-show'), 'Show the active layer.', activeContext),
    ).toEqual({ ok: false, reason: 'no-op' });
  });

  it('builds a blend-mode edit only for exactly one goal-stated mode', () => {
    const build = buildAgentLocalPlannerProposalV1(
      intentById('layer-blend-mode'),
      'Set the active layer blend mode to multiply.',
      activeContext,
    );
    expect(build.ok).toBe(true);
    if (build.ok) {
      expect(build.args).toEqual({ layer: 'layer-1', blendMode: 'multiply' });
      expect(build.predictions).toEqual([]);
    }
    expect(
      buildAgentLocalPlannerProposalV1(
        intentById('layer-blend-mode'),
        'Set the active layer blend mode to multiply or screen.',
        activeContext,
      ),
    ).toEqual({ ok: false, reason: 'incomplete-command' });
    expect(
      buildAgentLocalPlannerProposalV1(
        intentById('layer-blend-mode'),
        'Set the active layer blend mode to normal.',
        activeContext,
      ),
    ).toEqual({ ok: false, reason: 'no-op' });
  });
});
