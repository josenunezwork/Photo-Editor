import { describe, expect, it } from 'vitest';

import {
  AGENT_LOCAL_PLANNER_COMPOSITE_RECIPES_V1,
  AGENT_LOCAL_PLANNER_LEXICON_BREADTH_V1,
  AGENT_LOCAL_PLANNER_INTENTS_V1,
  AGENT_LOCAL_PLANNER_SYNTHESIS_MAX_CLAUSES_V1,
  AGENT_LOCAL_PLANNER_UNSAFE_TERMS_V1,
  buildAgentLocalPlannerProposalV1,
  classifyAgentLocalPlannerMatchedCompoundV1,
  hasUnsegmentedCompleteImperativeFragmentsV1,
  matchAgentLocalPlannerCompositeGoalV1,
  matchAgentLocalPlannerGoalV1,
  matchAgentLocalPlannerNegatedCompositeGoalV1,
  normalizeAgentLocalPlannerGoalTextV1,
  partitionAgentLocalPlannerGoalClausesV1,
  segmentAgentLocalPlannerGoalClausesV1,
  synthesizeAgentLocalPlannerGoalV1,
  type AgentLocalPlannerBuildContextV1,
  type AgentLocalPlannerIntentIdV1,
  type AgentLocalPlannerIntentV1,
} from './agentLocalPlannerLexicon';
import { AGENT_OUTCOME_METRICS } from '@/lib/automation/agent/agentOutcomeAssertion';
import { AGENT_CAPABILITY_CATALOG_V1 } from '@/lib/automation/agent/capability/agentCapabilityCatalog';
import { AGENT_ADJUSTMENT_OPS_V1 } from '@/lib/automation/agent/agentAdjustment';
import { AGENT_EFFECT_OPS_V1 } from '@/lib/automation/agent/agentEffect';
import { getOpDefinition } from '@/engine/ops/registry';
import { classifyAgentExecutionCall } from '@/lib/automation/agent/agentExecutionPolicy';
import type { AutomationEditorStatus } from '@/lib/automation/recipe/status';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { AutomationExecutionGate } from '@/lib/automation/recipe/executionGate';
import { executeAgentManageEffectV1 } from '@/lib/automation/agent/layer/agentEffectExecution';
import { parseAgentProposalV1 } from '@/lib/automation/agent/agentRunProtocol';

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
const hiddenLayerContext: AgentLocalPlannerBuildContextV1 = Object.freeze({
  activeLayerHandle: 'layer-1',
  activeLayer: Object.freeze({ visible: false, locked: false, opacityBps: 8000, blendMode: 'normal' }),
});

/** The same compact live-editor fixture the planner policy tests use. */
function editorStatus(id = 'doc-1', revision = 3): AutomationEditorStatus {
  return {
    activeLayer: { blendMode: 'normal', effectCount: 0, hasMask: false, id: 'local-layer-id', locked: false, name: 'Photo', opacity: 0.8, parentId: null, styleCount: 0, type: 'raster', visible: true },
    activeTool: 'move',
    automationExecution: { available: true, mode: 'test-fifo' },
    canRunRecipes: true,
    colors: { background: '#ffffff', foreground: '#000000' },
    document: { dpi: 72, height: 48, id, name: 'Photo', revision, width: 64 },
    effectComparison: { active: false, enabled: false, peek: false, split: 0.5 },
    experienceMode: 'essentials',
    hasDocument: true,
    guides: { count: 0, snapping: false, visible: false },
    history: { redoCount: 0, undoCount: 1 },
    memory: { bytes: 0, label: '0 B' },
    recipes: { builtIn: 0, custom: 0, total: 0 },
    saveStatus: 'Saved',
    selection: null,
    structure: { effectCount: 0, groupCount: 0, hiddenLayerCount: 0, layerCount: 1, lockedLayerCount: 0, maskCount: 0, statusText: '1 layer', styleCount: 0, visibleLayerCount: 1 },
    viewport: { panX: 0, panY: 0, zoom: 1 },
  };
}

describe('agentLocalPlannerLexicon table', () => {
  it('maps every intent onto a real, admissible agent-run capability', () => {
    const effects = AGENT_CAPABILITY_CATALOG_V1.find((item) => item.id === 'non-destructive-effects');
    const layerProperties = AGENT_CAPABILITY_CATALOG_V1.find((item) => item.id === 'layer-properties');
    for (const row of [effects, layerProperties]) {
      expect(row?.availability).toBe('agent-run');
      expect(row?.authority).toBe('agent-with-review');
    }
    for (const entry of AGENT_LOCAL_PLANNER_INTENTS_V1) {
      expect(['gimpshop.add_adjustment', 'gimpshop.manage_effect', 'gimpshop.set_layer_properties']).toContain(entry.tool);
      if (entry.tool === 'gimpshop.add_adjustment') {
        expect(entry.adjustmentOp).toBeDefined();
        expect(AGENT_ADJUSTMENT_OPS_V1).toContain(entry.adjustmentOp);
      }
      if (entry.tool === 'gimpshop.manage_effect') {
        expect(entry.effectOp).toBeDefined();
        expect(AGENT_EFFECT_OPS_V1).toContain(entry.effectOp);
        // Only fully numeric ops are effect intents: the policy proves an
        // unplanned document add by binding EVERY registry parameter in goal
        // text, and only slider/angle values are goal-text bindable.
        for (const spec of getOpDefinition(entry.effectOp!).params) {
          expect(['slider', 'angle']).toContain(spec.kind);
        }
      }
    }
  });

  it('pins every intent to an example goal that matches it, builds, and parses', () => {
    for (const entry of AGENT_LOCAL_PLANNER_INTENTS_V1) {
      const match = matchAgentLocalPlannerGoalV1(entry.exampleGoal);
      expect(match.kind, `${entry.id}: ${entry.exampleGoal}`).toBe('matched');
      if (match.kind !== 'matched') continue;
      expect(match.intent.id).toBe(entry.id);
      // The observed layer is visible, so "show" needs a hidden baseline.
      const context = entry.id === 'layer-visibility-show' ? hiddenLayerContext : activeContext;
      const build = buildAgentLocalPlannerProposalV1(entry, entry.exampleGoal, context);
      expect(build.ok, `${entry.id} build`).toBe(true);
      if (!build.ok) continue;
      expect(parseAgentProposalV1({ kind: 'tool-call', tool: build.tool, args: { ...build.args } })).not.toBeNull();
      for (const prediction of build.predictions) {
        expect(entry.expectationMetrics).toContain(prediction.metric);
      }
    }
  });

  it('emits example-goal proposals the unchanged execution policy admits without any plan channel', () => {
    const expectedCode = {
      'gimpshop.add_adjustment': 'allowed_adjustment',
      'gimpshop.manage_effect': 'allowed_effect',
      'gimpshop.set_layer_properties': 'allowed_reversible_recipe',
    } as const;
    for (const entry of AGENT_LOCAL_PLANNER_INTENTS_V1) {
      const context = entry.id === 'layer-visibility-show' ? hiddenLayerContext : activeContext;
      const build = buildAgentLocalPlannerProposalV1(entry, entry.exampleGoal, context);
      expect(build.ok, entry.id).toBe(true);
      if (!build.ok) continue;
      const status = editorStatus();
      const policy = classifyAgentExecutionCall(
        { name: build.tool, arguments: { ...build.args } },
        { activeLayerHandle: 'layer-1', basedOnStatus: status, goal: entry.exampleGoal, status },
      );
      expect(policy, `${entry.id}: ${policy.code}`).toMatchObject({
        code: expectedCode[entry.tool],
        disposition: 'reversible-recipe-auto-executable',
      });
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

  it('keeps the breadth audit metadata stable and recursively frozen when directly imported', () => {
    expect(Object.keys(AGENT_LOCAL_PLANNER_LEXICON_BREADTH_V1)).toEqual([
      'singleIntentFamilies',
      'declinedCompositeWorkflows',
      'declinedSingleIntents',
    ]);
    expect(AGENT_LOCAL_PLANNER_LEXICON_BREADTH_V1.singleIntentFamilies).toEqual([
      { id: 'non-destructive-adjustments', intentIds: ['adjust-exposure', 'adjust-brightness-contrast', 'adjust-vibrance', 'adjust-color-temperature', 'adjust-sharpen'] },
      { id: 'registry-effects', intentIds: ['adjust-vignette', 'adjust-clarity', 'adjust-posterize', 'adjust-solarize', 'adjust-invert', 'adjust-sepia'] },
      { id: 'active-layer-properties', intentIds: ['layer-opacity', 'layer-visibility-hide', 'layer-visibility-show', 'layer-blend-mode'] },
    ]);
    expect(AGENT_LOCAL_PLANNER_LEXICON_BREADTH_V1.declinedCompositeWorkflows.map(({ id }) => id)).toEqual([
      'flatten-and-sharpen-for-export',
      'straighten-and-crop-free-tidy',
    ]);
    expect(AGENT_LOCAL_PLANNER_LEXICON_BREADTH_V1.declinedSingleIntents.map(({ id }) => id)).toEqual([
      'gaussian-blur',
      'noise-grain',
      'hue-saturation',
      'threshold',
      'black-white-single',
      'layer-lock-unlock-rename',
      'add-text-headline',
    ]);

    const expectFrozen = (value: unknown): void => {
      if (value === null || typeof value !== 'object') return;
      expect(Object.isFrozen(value)).toBe(true);
      for (const child of Object.values(value)) expectFrozen(child);
    };
    expectFrozen(AGENT_LOCAL_PLANNER_LEXICON_BREADTH_V1);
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

  it('declines a trigger-complete composite that carries a negated NON-trigger constraint', () => {
    // The IMP47-found defect: the old guard covered only negated trigger
    // words, so this goal matched warm-vintage and the constraint vanished.
    const goal = 'Make a warm vintage look but do not touch the sky.';
    expect(matchAgentLocalPlannerCompositeGoalV1(goal)).toBeNull();
    expect(matchAgentLocalPlannerNegatedCompositeGoalV1(goal)?.id).toBe('warm-vintage');
    // "don't" tokenizes to don + t and still counts as a constraint.
    expect(matchAgentLocalPlannerCompositeGoalV1("Make a warm vintage look but don't touch the sky.")).toBeNull();
  });

  it('fires the negated matcher only for a unique trigger-complete recipe WITH a negation', () => {
    // Complete triggers, no negation: the ordinary matcher's territory.
    expect(matchAgentLocalPlannerNegatedCompositeGoalV1('Give this a warm vintage look with a soft vignette.')).toBeNull();
    // Negation, no complete trigger set: nothing to name.
    expect(matchAgentLocalPlannerNegatedCompositeGoalV1('do not touch the sky')).toBeNull();
    // Two trigger-complete recipes stay ambiguous even when negated.
    expect(matchAgentLocalPlannerNegatedCompositeGoalV1('Do not give this a warm vintage and punchy contrast look.')).toBeNull();
    expect(matchAgentLocalPlannerNegatedCompositeGoalV1('a'.repeat(2001))).toBeNull();
  });

  it('fails closed for malformed composite goals', () => {
    expect(matchAgentLocalPlannerCompositeGoalV1('select the background, mask it, and add a vignette\u200b')).toBeNull();
    expect(matchAgentLocalPlannerCompositeGoalV1('a'.repeat(2001))).toBeNull();
  });
});

describe('new local composite recipes execute through the real effect executor', () => {
  const newRecipeIds = new Set(['punchy-contrast', 'black-white-toned', 'portrait-warm-soft']);

  it.each(AGENT_LOCAL_PLANNER_COMPOSITE_RECIPES_V1.filter((recipe) => newRecipeIds.has(recipe.id)))(
  'executes every bounded step in $id against a real document', async (recipe) => {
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

describe('composite expectation templates (slate 2.2a)', () => {
  it('draws every template prediction from the closed metric vocabulary, frozen', () => {
    for (const recipe of AGENT_LOCAL_PLANNER_COMPOSITE_RECIPES_V1) {
      for (const step of recipe.steps) {
        expect(Object.isFrozen(step.expectationPredictions)).toBe(true);
        for (const prediction of step.expectationPredictions) {
          expect(Object.isFrozen(prediction)).toBe(true);
          expect(Object.keys(AGENT_OUTCOME_METRICS)).toContain(prediction.metric);
          // Only whole-image inspection metrics are template-predictable: a
          // checkpoint-diff metric has no before/after direction to predict.
          expect(AGENT_OUTCOME_METRICS[prediction.metric].source).toBe('inspection');
          expect([1, -1]).toContain(prediction.sign);
        }
      }
    }
  });

  it('keeps genuinely unpredictable steps at an EMPTY template instead of inventing one', () => {
    const templates = new Map<string, unknown>(
      AGENT_LOCAL_PLANNER_COMPOSITE_RECIPES_V1.flatMap((recipe) =>
        recipe.steps.map((step, index) => [`${recipe.id}#${index}:${step.operation}`, step.expectationPredictions] as const)),
    );
    // Vibrance and black-white need a chroma metric that does not exist in the
    // closed vocabulary (the named ADR 0026-amendment follow-up); selection and
    // mask steps have image-content-dependent outcomes.
    for (const key of [
      'punchy-contrast#0:vibrance',
      'black-white-toned#0:black-white',
      'isolate-and-adjust-background#0:color-range',
      'isolate-and-adjust-background#1:add-mask-from-selection',
      'isolate-and-adjust-background#2:clear',
    ]) {
      expect(templates.get(key), key).toEqual([]);
    }
    // And the steps whose fixed args DO justify a sign carry exactly it.
    expect(templates.get('warm-vintage#0:color-temperature')).toEqual([
      { metric: 'channel-mean-red', sign: 1 },
      { metric: 'channel-mean-blue', sign: -1 },
    ]);
    expect(templates.get('warm-vintage#1:vignette')).toEqual([{ metric: 'luminance-p50', sign: -1 }]);
    expect(templates.get('portrait-warm-soft#1:clarity')).toEqual([{ metric: 'edge-sharpness-adjacent-rgb-delta', sign: -1 }]);
  });
});

describe('segmentAgentLocalPlannerGoalClausesV1 — the ADR 0027 closed grammar', () => {
  it('splits on sentence boundaries, commas, and the whole words "and" / "then"', () => {
    expect(segmentAgentLocalPlannerGoalClausesV1('Warm it up. Sharpen it! More contrast? Then finish, and stop'))
      .toEqual(['Warm it up', 'Sharpen it', 'More contrast', 'finish', 'stop']);
  });

  it('treats "and then" as one boundary by discarding the empty fragment between', () => {
    expect(segmentAgentLocalPlannerGoalClausesV1('warm it up and then sharpen it'))
      .toEqual(['warm it up', 'sharpen it']);
  });

  it('never splits a decimal point or a digit-grouping comma mid-number', () => {
    expect(segmentAgentLocalPlannerGoalClausesV1('Warm it up by temperature 0.25 and sharpen with std dev 0.9.'))
      .toEqual(['Warm it up by temperature 0.25', 'sharpen with std dev 0.9']);
    expect(segmentAgentLocalPlannerGoalClausesV1('set radius to 1,024 then soften'))
      .toEqual(['set radius to 1,024', 'soften']);
  });

  it('splits only whole conjunction words, never inside words like "brand" or "authentic"', () => {
    expect(segmentAgentLocalPlannerGoalClausesV1('give the brand an authentic look'))
      .toEqual(['give the brand an authentic look']);
  });

  it('fails closed on malformed goals, exactly like the matchers', () => {
    expect(segmentAgentLocalPlannerGoalClausesV1(42)).toBeNull();
    expect(segmentAgentLocalPlannerGoalClausesV1('')).toBeNull();
    expect(segmentAgentLocalPlannerGoalClausesV1('a'.repeat(2001))).toBeNull();
    expect(segmentAgentLocalPlannerGoalClausesV1('warm​this and sharpen')).toBeNull();
  });
});

describe('synthesizeAgentLocalPlannerGoalV1 — per-clause single-intent synthesis', () => {
  it('synthesizes when every clause matches exactly one intent at a unique top score', () => {
    const synthesis = synthesizeAgentLocalPlannerGoalV1('make it warm and sharpen it');
    expect(synthesis.kind).toBe('synthesized');
    if (synthesis.kind !== 'synthesized') return;
    expect(synthesis.clauses.map((clause) => clause.intent.id)).toEqual(['adjust-color-temperature', 'adjust-sharpen']);
    expect(synthesis.clauses.map((clause) => clause.text)).toEqual(['make it warm', 'sharpen it']);
  });

  it('holds the individually-admissible invariant: each clause re-matches through the unchanged matcher', () => {
    const synthesis = synthesizeAgentLocalPlannerGoalV1('brighten it, then make it warm, then sharpen it');
    expect(synthesis.kind).toBe('synthesized');
    if (synthesis.kind !== 'synthesized') return;
    for (const clause of synthesis.clauses) {
      const rematch = matchAgentLocalPlannerGoalV1(clause.text);
      expect(rematch.kind).toBe('matched');
      if (rematch.kind === 'matched') expect(rematch.intent).toBe(clause.intent);
      expect(AGENT_LOCAL_PLANNER_INTENTS_V1).toContain(clause.intent);
    }
  });

  it('fails the WHOLE synthesis on an ambiguous clause, naming that clause', () => {
    expect(synthesizeAgentLocalPlannerGoalV1('brighten the warm tones, sharpen it')).toEqual({
      kind: 'clause-ambiguous',
      clauseText: 'brighten the warm tones',
      intentIds: ['adjust-brightness-contrast', 'adjust-color-temperature'],
    });
  });

  it('fails the WHOLE synthesis on an unmatched clause — mixed goals belong to partition, not synthesis', () => {
    expect(synthesizeAgentLocalPlannerGoalV1('make it warm and glowing, sharpen it')).toEqual({
      kind: 'clause-unmatched',
      clauseText: 'glowing',
    });
  });

  it('refuses more clauses than the plan parse bound can hold, honestly counted', () => {
    const goal = Array.from({ length: 8 }, (_, index) => (index % 2 === 0 ? 'warm it' : 'sharpen it')).join(', ');
    expect(synthesizeAgentLocalPlannerGoalV1(goal)).toEqual({ kind: 'too-many-clauses', clauseCount: 8 });
    expect(AGENT_LOCAL_PLANNER_SYNTHESIS_MAX_CLAUSES_V1).toBe(7);
  });

  it('is not applicable to single-clause or malformed goals', () => {
    expect(synthesizeAgentLocalPlannerGoalV1('warm sharpen photo')).toEqual({ kind: 'not-applicable' });
    expect(synthesizeAgentLocalPlannerGoalV1(42)).toEqual({ kind: 'not-applicable' });
    expect(synthesizeAgentLocalPlannerGoalV1('a'.repeat(2001))).toEqual({ kind: 'not-applicable' });
  });

  it('is deterministic: identical goals produce identical syntheses', () => {
    const goal = 'make it warm and sharpen it';
    expect(synthesizeAgentLocalPlannerGoalV1(goal)).toEqual(synthesizeAgentLocalPlannerGoalV1(goal));
  });
});

describe('partitionAgentLocalPlannerGoalClausesV1 — ADR 0024 amendment (partition, not veto)', () => {
  it('partitions a mixed goal: supported clauses to intents, the unsafe clause to a closed reason', () => {
    const partition = partitionAgentLocalPlannerGoalClausesV1('Warm it up by temperature 0.2 and crop it square.');
    expect(partition.kind).toBe('partitioned');
    if (partition.kind !== 'partitioned') return;
    expect(partition.supported.map((clause) => clause.intent.id)).toEqual(['adjust-color-temperature']);
    // Clause text is the trimmed OPERATOR-AUTHORED substring, exactly as typed.
    expect(partition.supported.map((clause) => clause.text)).toEqual(['Warm it up by temperature 0.2']);
    expect(partition.unserved).toEqual([{ text: 'crop it square', reason: 'unsafe-term:crop' }]);
  });

  it('classifies unmatched and ambiguous clauses as unserved with their own reasons, in stated order', () => {
    const partition = partitionAgentLocalPlannerGoalClausesV1(
      'brighten the warm tones, make it glowing, sharpen it',
    );
    expect(partition).toEqual({
      kind: 'partitioned',
      supported: [{ text: 'sharpen it', intent: intentById('adjust-sharpen') }],
      unserved: [
        { text: 'brighten the warm tones', reason: 'ambiguous' },
        { text: 'make it glowing', reason: 'unmatched' },
      ],
    });
  });

  it('every unsafe-term reason suffix comes from the closed unsafe-terms table', () => {
    for (const term of AGENT_LOCAL_PLANNER_UNSAFE_TERMS_V1) {
      const partition = partitionAgentLocalPlannerGoalClausesV1(`make it warm and ${term} it`);
      expect(partition.kind).toBe('partitioned');
      if (partition.kind !== 'partitioned') continue;
      expect(partition.unserved).toEqual([{ text: `${term} it`, reason: `unsafe-term:${term}` }]);
      const suffix = partition.unserved[0]!.reason.slice('unsafe-term:'.length);
      expect(AGENT_LOCAL_PLANNER_UNSAFE_TERMS_V1).toContain(suffix);
    }
  });

  it('an unsafe clause is structurally excluded from the supported list', () => {
    const partition = partitionAgentLocalPlannerGoalClausesV1('sharpen it and delete the background layer');
    expect(partition.kind).toBe('partitioned');
    if (partition.kind !== 'partitioned') return;
    expect(partition.supported.map((clause) => clause.intent.id)).toEqual(['adjust-sharpen']);
    for (const clause of partition.supported) {
      expect(matchAgentLocalPlannerGoalV1(clause.text).kind).toBe('matched');
    }
  });

  it('is not applicable unless the goal is genuinely mixed: >=1 supported AND >=1 unserved', () => {
    // Single clause: one clause cannot be both supported and unserved.
    expect(partitionAgentLocalPlannerGoalClausesV1('delete the layer')).toEqual({ kind: 'not-applicable' });
    // Fully supported: the ADR 0027 synthesis path owns it.
    expect(partitionAgentLocalPlannerGoalClausesV1('make it warm and sharpen it')).toEqual({ kind: 'not-applicable' });
    // Zero supported: today's whole-goal refusals stand.
    expect(partitionAgentLocalPlannerGoalClausesV1('crop it square and export the file')).toEqual({ kind: 'not-applicable' });
    expect(partitionAgentLocalPlannerGoalClausesV1('make it glow and pop')).toEqual({ kind: 'not-applicable' });
    // Malformed goals keep the matchers' own guards.
    expect(partitionAgentLocalPlannerGoalClausesV1(42)).toEqual({ kind: 'not-applicable' });
    expect(partitionAgentLocalPlannerGoalClausesV1('a'.repeat(2001))).toEqual({ kind: 'not-applicable' });
  });

  it('is deterministic: identical goals produce identical partitions', () => {
    const goal = 'Warm it up by temperature 0.2 and crop it square.';
    expect(partitionAgentLocalPlannerGoalClausesV1(goal)).toEqual(partitionAgentLocalPlannerGoalClausesV1(goal));
  });
});

describe('UX37 unsegmented imperative fragments', () => {
  const mixedGoal = 'Apply an invert filter to the whole image plus add a brightness contrast adjustment to the whole image with brightness 0.2 contrast 0.1.';

  it('refuses independently complete plus-joined document edits before one can be selected', () => {
    expect(hasUnsegmentedCompleteImperativeFragmentsV1(mixedGoal)).toBe(true);
    expect(classifyAgentLocalPlannerMatchedCompoundV1(mixedGoal)).toEqual({ kind: 'terminal-refusal' });
  });

  it.each([
    'Apply an invert filter to the whole image plus apply another invert filter to the whole image.',
    'Add an Exposure adjustment to the whole image with exposure 0.2 plus add an Exposure adjustment to the whole image with exposure 0.5.',
    'ＡＰＰＬＹ an ＩＮＶＥＲＴ filter to the whole image ＰＬＵＳ add a brightness contrast adjustment to the whole image with brightness 0.2 contrast 0.1.',
    'Apply an invert filter to the whole image plus add a brightness contrast adjustment to the whole image with brightness 0.2 and contrast 0.1.',
  ])('keeps a second complete %s fragment from being dropped', (goal) => {
    expect(classifyAgentLocalPlannerMatchedCompoundV1(goal)).toEqual({ kind: 'terminal-refusal' });
  });

  it.each([
    null,
    7,
    'Apply an invert filter to the whole image plus invert it.',
    'Apply an invert filter to the whole image plus, in other words, invert it.',
    'The invert filter plus brightness contrast adjustment keeps the photo editable.',
    'Apply an invert filter to the whole image plus solarize threshold is documented beside sharpen.',
    'Add a sharpen adjustment for more sharpness to the whole image with std dev 0.9 threshold 0.5 plus a solarize-style finish.',
    'Add brightness 0.2 plus contrast 0.1.',
  ])('does not treat incomplete or descriptive plus text as a second command', (goal) => {
    expect(hasUnsegmentedCompleteImperativeFragmentsV1(goal)).toBe(false);
  });

  it('refuses before unsafe and then-separated router fallbacks while preserving ordinary partition text', () => {
    expect(classifyAgentLocalPlannerMatchedCompoundV1(`${mixedGoal} then crop it.`)).toEqual({ kind: 'terminal-refusal' });
    expect(classifyAgentLocalPlannerMatchedCompoundV1('Set brightness to 0.2, then make it glowing.')).toMatchObject({
      kind: 'route-existing-partition',
      unserved: [{ text: 'make it glowing', reason: 'unmatched' }],
    });
  });
});

describe('classifyAgentLocalPlannerMatchedCompoundV1', () => {
  it('routes distinct explicit then clauses without changing whole-goal ranking', () => {
    const goal = 'Add a brightness contrast adjustment to the whole image with brightness 0.2, then add a sharpen adjustment to the whole image with std dev 0.9.';
    expect(matchAgentLocalPlannerGoalV1(goal)).toMatchObject({ kind: 'matched', intent: { id: 'adjust-brightness-contrast' } });
    expect(classifyAgentLocalPlannerMatchedCompoundV1(goal)).toMatchObject({
      kind: 'route-existing-plan',
      clauses: [{ intent: { id: 'adjust-brightness-contrast' } }, { intent: { id: 'adjust-sharpen' } }],
    });
  });

  it.each([
    [
      'Add a sharpen adjustment for more sharpness to the whole image with std dev 0.9 threshold 0.1, then add a solarize effect to the whole image with threshold 0.5.',
      ['adjust-sharpen', 'adjust-solarize'],
    ],
    [
      'Add a solarize effect to the whole image with threshold 0.5, then add a sharpen adjustment for more sharpness to the whole image with std dev 0.9 threshold 0.1.',
      ['adjust-solarize', 'adjust-sharpen'],
    ],
  ] as const)('keeps distinct planned commands that use the same parameter label: %s', (goal, ids) => {
    expect(classifyAgentLocalPlannerMatchedCompoundV1(goal)).toMatchObject({
      kind: 'route-existing-plan',
      clauses: ids.map((id) => ({ intent: { id } })),
    });
  });

  it('refuses question, modal, meta, unsafe, and unknown promoted shapes', () => {
    for (const goal of [
      'Could you set brightness to 0.2, then sharpen with std dev 0.9?',
      'Explain how to set brightness to 0.2, then sharpen with std dev 0.9.',
    ]) expect(classifyAgentLocalPlannerMatchedCompoundV1(goal).kind, goal).toBe('terminal-refusal');
  });

  it('keeps exact same-intent parameter continuations direct and refuses mixed repeats', () => {
    expect(classifyAgentLocalPlannerMatchedCompoundV1('Set brightness to 0.2 and contrast to 0.1.').kind).toBe('not-compound');
    expect(classifyAgentLocalPlannerMatchedCompoundV1('Set brightness to 0.2 and brighten the image.').kind).toBe('not-compound');
    expect(classifyAgentLocalPlannerMatchedCompoundV1('Add a clarity effect with amount 0.3 and radius 40.').kind).toBe('not-compound');
    expect(classifyAgentLocalPlannerMatchedCompoundV1('Add a vignette effect with amount -0.3, midpoint 0.5, roundness 0.5, and feather 0.6.').kind).toBe('not-compound');
    expect(classifyAgentLocalPlannerMatchedCompoundV1('Set brightness to 0.2 and contrast to 0.1, then sharpen with std dev 0.9.').kind).toBe('terminal-refusal');
    expect(classifyAgentLocalPlannerMatchedCompoundV1('Set brightness to 0.2 and make it brighter with brightness 0.3 and contrast to 0.1.').kind).toBe('terminal-refusal');
    expect(classifyAgentLocalPlannerMatchedCompoundV1('Add an Exposure adjustment to the whole image with exposure 0.2, then add an Exposure adjustment to the whole image with exposure 0.5.').kind).toBe('terminal-refusal');
    expect(classifyAgentLocalPlannerMatchedCompoundV1('Set brightness to 0.2, then set brightness to 0.5.').kind).toBe('terminal-refusal');
    for (const goal of [
      'Add an Exposure adjustment to the whole image with exposure 0.2 followed by another Exposure adjustment to the whole image with exposure 0.5.',
      'Add an Exposure adjustment to the whole image with exposure 0.2 followed by another Exposure adjustment to the whole image with exposure 0.2.',
      'Add an Exposure adjustment to the whole image with 0.2 exposure followed by another Exposure adjustment to the whole image with exposure 0.5.',
      'Add an Exposure adjustment to the whole image with 0.2 exposure followed by another 0.5 exposure.',
      'Add an Exposure adjustment to the whole image with EXPOSURE 0.2 followed by another EXPOSURE 0.5.',
      'Please, add an Exposure adjustment to the whole image with exposure 0.2 followed by another Exposure adjustment to the whole image with exposure 0.5.',
      'Add an Exposure adjustment to the whole image with Ｅｘｐｏｓｕｒｅ 0.2 followed by another Ｅｘｐｏｓｕｒｅ 0.5.',
      'Add an Exposure adjustment to the whole image with exposure_0.2 followed by another exposure_0.5.',
      'Add a sharpen adjustment with std-dev 0.9 followed by another std_dev 0.8 and scale 0.5 threshold 0.',
      'Add a clarity effect with amount 0.3 followed by another amount 0.5 and radius 40.',
    ]) expect(classifyAgentLocalPlannerMatchedCompoundV1(goal).kind, goal).toBe('terminal-refusal');
    expect(classifyAgentLocalPlannerMatchedCompoundV1(
      'Add an Exposure adjustment to the whole image with exposure 0.2 stops.',
    ).kind).toBe('not-compound');
    for (const goal of [
      'Apply an invert filter to the whole image, then apply another invert filter to the whole image.',
      'Add an invert filter to the whole image, then add another invert filter to the whole image.',
      'Use an invert filter to the whole image, then use another invert filter to the whole image.',
    ]) {
      expect(classifyAgentLocalPlannerMatchedCompoundV1(goal).kind, goal).toBe('terminal-refusal');
    }
  });

  it('partitions only measurable supported edits and keeps conflict, cap, and guarded shapes terminal', () => {
    expect(classifyAgentLocalPlannerMatchedCompoundV1('Set brightness to 0.2, then make it glowing.')).toMatchObject({
      kind: 'route-existing-partition',
      unserved: [{ text: 'make it glowing', reason: 'unmatched' }],
    });
    expect(classifyAgentLocalPlannerMatchedCompoundV1('Set brightness to 0.2, then crop it.')).toMatchObject({
      kind: 'route-existing-partition',
      unserved: [{ text: 'crop it', reason: 'unsafe-term:crop' }],
    });
    expect(classifyAgentLocalPlannerMatchedCompoundV1('Set brightness to 0.2, then sharpen with std dev 0.9, then make it glowing.')).toMatchObject({
      kind: 'route-existing-partition',
      clauses: [{ intent: { id: 'adjust-brightness-contrast' } }, { intent: { id: 'adjust-sharpen' } }],
      unserved: [{ text: 'make it glowing', reason: 'unmatched' }],
    });
    expect(classifyAgentLocalPlannerMatchedCompoundV1('Make it glowing, then set brightness to 0.2 and contrast to 0.1.').kind).toBe('terminal-refusal');
    expect(classifyAgentLocalPlannerMatchedCompoundV1('Set brightness to 0.2, then make it glowing, and contrast to 0.1.').kind).toBe('terminal-refusal');
    expect(classifyAgentLocalPlannerMatchedCompoundV1('Set brightness to 0.2？ then sharpen with std dev 0.9.').kind).toBe('terminal-refusal');
    expect(matchAgentLocalPlannerGoalV1('brightness 0.2 sharpen 0.9 and contrast 0.1 sharpen 0.9').kind).toBe('matched');
    expect(classifyAgentLocalPlannerMatchedCompoundV1('brightness 0.2 sharpen 0.9 and contrast 0.1 sharpen 0.9').kind).toBe('terminal-refusal');
    expect(classifyAgentLocalPlannerMatchedCompoundV1('Add a posterize effect with levels 4, then make it glowing.').kind).toBe('terminal-refusal');
    expect(classifyAgentLocalPlannerMatchedCompoundV1('Turn the active layer off and make the active layer visible.').kind).toBe('terminal-refusal');
    expect(classifyAgentLocalPlannerMatchedCompoundV1('Turn the active layer off and make the active layer visible and make it glowing.').kind).toBe('terminal-refusal');
    expect(classifyAgentLocalPlannerMatchedCompoundV1(Array.from({ length: AGENT_LOCAL_PLANNER_SYNTHESIS_MAX_CLAUSES_V1 + 1 }, () => 'please').join(' and ')).kind).toBe('terminal-refusal');
    expect(classifyAgentLocalPlannerMatchedCompoundV1('If needed, set brightness to 0.2, then sharpen with std dev 0.9.').kind).toBe('terminal-refusal');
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

  it.each([
    ['Make the active layer hidden.', 'layer-visibility-hide'],
    ['Make the active layer visible.', 'layer-visibility-show'],
    ['Turn the active layer off.', 'layer-visibility-hide'],
    ['Turn the active layer on.', 'layer-visibility-show'],
    ['Set the active layer to hidden please.', 'layer-visibility-hide'],
    ['Please turn the selected layer off.', 'layer-visibility-hide'],
    ['Set the active layer to visible please.', 'layer-visibility-show'],
  ] as const)('matches complete visibility aliases: %s', (goal, id) => {
    const match = matchAgentLocalPlannerGoalV1(goal);
    expect(match.kind).toBe('matched');
    if (match.kind === 'matched') {
      expect(match.intent.id).toBe(id);
      expect(match.ranking[0]).toEqual({ id, score: 1 });
    }
  });

  it('keeps visibility aliases clause-qualified and unsafe-first', () => {
    for (const goal of [
      'Explain how to make the active layer hidden.',
      'Make the background layer visible.',
      'Do not make the active layer hidden.',
      'Make the active layer hidden?',
    ]) {
      expect(matchAgentLocalPlannerGoalV1(goal).kind, goal).toBe('unmatched');
    }
    expect(matchAgentLocalPlannerGoalV1('Make the active layer hidden and crop it.')).toEqual({
      kind: 'unsafe-shape',
      matchedTerms: ['crop'],
    });
  });

  it('keeps the alias score non-additive and surfaces conflicting complete directions', () => {
    expect(matchAgentLocalPlannerGoalV1('Make the active layer hidden and sharpen it.')).toEqual({
      kind: 'ambiguous', intentIds: ['adjust-sharpen', 'layer-visibility-hide'],
    });
    expect(matchAgentLocalPlannerGoalV1('Make the active layer invisible and sharpen it.')).toEqual({
      kind: 'ambiguous', intentIds: ['adjust-sharpen', 'layer-visibility-hide'],
    });
    expect(matchAgentLocalPlannerGoalV1('Turn the active layer off and set exposure to 0.5 stops.')).toEqual({
      kind: 'ambiguous', intentIds: ['adjust-exposure', 'layer-visibility-hide'],
    });
    expect(matchAgentLocalPlannerGoalV1('Turn the active layer off and make the active layer visible.').kind).toBe('ambiguous');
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

describe('IMP38 collision regression — every pre-widening goal keeps its original result', () => {
  // The nine shipped starters plus every goal earlier suites pinned. A new
  // intent term that flips any of these to a different intent, a tie, or an
  // unsafe shape is the lane's named failure mode.
  it.each([
    ['Set exposure to 1 stop.', 'adjust-exposure'],
    ['Set brightness to 0.1 and contrast to 0.1.', 'adjust-brightness-contrast'],
    ['Set vibrance to 0.1.', 'adjust-vibrance'],
    ['Set temperature to 0.1.', 'adjust-color-temperature'],
    ['Set the active layer opacity to 80%.', 'layer-opacity'],
    ['Hide the active layer.', 'layer-visibility-hide'],
    ['Show the active layer.', 'layer-visibility-show'],
    ['Set the active layer blend mode to multiply.', 'layer-blend-mode'],
    ['Add an exposure adjustment to the whole image with exposure 0.5.', 'adjust-exposure'],
    ['Set the active layer opacity to 60%.', 'layer-opacity'],
    ['apply an unsharp adjustment', 'adjust-sharpen'],
    ['warmer temperature with a sharpen touch', 'adjust-color-temperature'],
  ] as const)('still matches %s to %s', (goal, id) => {
    const match = matchAgentLocalPlannerGoalV1(goal);
    expect(match.kind).toBe('matched');
    if (match.kind === 'matched') expect(match.intent.id).toBe(id);
  });

  it('keeps the pinned ambiguity ties byte-identical', () => {
    expect(matchAgentLocalPlannerGoalV1('make it warm and sharpen it')).toEqual({
      kind: 'ambiguous',
      intentIds: ['adjust-color-temperature', 'adjust-sharpen'],
    });
    expect(matchAgentLocalPlannerGoalV1('warm sharpen photo')).toEqual({
      kind: 'ambiguous',
      intentIds: ['adjust-color-temperature', 'adjust-sharpen'],
    });
    const clauseTie = matchAgentLocalPlannerGoalV1('brighten the warm tones');
    expect(clauseTie).toEqual({
      kind: 'ambiguous',
      intentIds: ['adjust-brightness-contrast', 'adjust-color-temperature'],
    });
  });

  it('keeps the pinned unmatched and unsafe diagnoses byte-identical', () => {
    for (const goal of ['make it nicer', 'make it glowing', 'use the sharpener tool please', 'Make it look nicer somehow.', 'make it glow and pop']) {
      expect(matchAgentLocalPlannerGoalV1(goal).kind, goal).toBe('unmatched');
    }
    const unsafe = matchAgentLocalPlannerGoalV1('delete the watermark and export the photo');
    expect(unsafe.kind).toBe('unsafe-shape');
    if (unsafe.kind === 'unsafe-shape') expect(unsafe.matchedTerms).toEqual(['delete', 'export']);
    expect(matchAgentLocalPlannerGoalV1('sharpen then export it').kind).toBe('unsafe-shape');
    // Pre-existing truth, pinned so a "fix" here is a deliberate decision:
    // "scale" sits in the unsafe table (spatial family), so the shipped
    // "Sharpen with scale 1." starter is unsafe-shaped — before this widening
    // and after it. The sharpen example goal binds std dev instead.
    expect(matchAgentLocalPlannerGoalV1('Sharpen with scale 1.').kind).toBe('unsafe-shape');
  });

  it('serves the Essentials warmth phrasing without disturbing the temperature family', () => {
    const match = matchAgentLocalPlannerGoalV1('give this more warmth please');
    expect(match.kind).toBe('matched');
    if (match.kind === 'matched') expect(match.intent.id).toBe('adjust-color-temperature');
  });
});

describe('buildAgentLocalPlannerProposalV1 — registry effect intents (IMP38)', () => {
  it('builds a vignette add only when every registry parameter is goal-stated', () => {
    const entry = intentById('adjust-vignette');
    const build = buildAgentLocalPlannerProposalV1(entry, entry.exampleGoal, noLayerContext);
    expect(build.ok).toBe(true);
    if (!build.ok) return;
    expect(build.tool).toBe('gimpshop.manage_effect');
    expect(build.args).toMatchObject({
      action: 'add',
      target: 'document',
      op: 'vignette',
      params: { amount: -0.3, midpoint: 0.5, roundness: 0.5, feather: 0.6 },
    });
    // Pinned-empty template: operator-chosen coverage params make any
    // whole-image direction unprovable, so no prediction is invented.
    expect(build.predictions).toEqual([]);
    expect(parseAgentProposalV1({ kind: 'tool-call', tool: build.tool, args: { ...build.args } })).not.toBeNull();
    // A missing registry parameter refuses rather than defaulting: the policy
    // would reject a partial add as effect_goal_unproven anyway.
    expect(buildAgentLocalPlannerProposalV1(
      entry,
      'Add a vignette effect to the whole image with amount -0.3 and feather 0.6.',
      noLayerContext,
    )).toEqual({ ok: false, reason: 'incomplete-command' });
    // Placement is never read from words: the add carries none of it and stays centred.
    for (const name of ['centerX', 'centerY', 'radiusX', 'radiusY']) expect(Object.hasOwn(build.args.params as object, name)).toBe(false);
  });

  it('admits unstated vignette placement only as the centred default, all four or none', () => {
    const entry = intentById('adjust-vignette');
    const status = editorStatus();
    const classify = (params: Record<string, number>, goal = entry.exampleGoal) => classifyAgentExecutionCall(
      { name: 'gimpshop.manage_effect', arguments: { action: 'add', target: 'document', op: 'vignette', params } },
      { activeLayerHandle: 'layer-1', basedOnStatus: status, goal, status },
    ).code;
    const stated = { amount: -0.3, midpoint: 0.5, roundness: 0.5, feather: 0.6 };
    expect(classify(stated)).toBe('allowed_effect');
    // A placement the goal never stated is not the agent's to choose, default-valued or not.
    expect(classify({ ...stated, centerX: 0.3 })).toBe('effect_goal_unproven');
    expect(classify({ ...stated, centerX: 0.5, centerY: 0.5, radiusX: 1, radiusY: 1 })).toBe('effect_goal_unproven');
    // The four classic settings are still each owed.
    expect(classify({ amount: -0.3, midpoint: 0.5, roundness: 0.5 })).toBe('effect_goal_unproven');
    expect(classify({ amount: -0.3, midpoint: 0.5, roundness: 0.5, centerX: 0.5 })).toBe('effect_goal_unproven');
  });

  it('derives the clarity direction from the goal-stated amount sign, both ways', () => {
    const entry = intentById('adjust-clarity');
    const positive = buildAgentLocalPlannerProposalV1(entry, entry.exampleGoal, noLayerContext);
    expect(positive.ok).toBe(true);
    if (positive.ok) {
      expect(positive.args).toMatchObject({ op: 'clarity', params: { amount: 0.3, radius: 40 } });
      expect(positive.predictions).toEqual([{ metric: 'edge-sharpness-adjacent-rgb-delta', sign: 1 }]);
    }
    const negative = buildAgentLocalPlannerProposalV1(
      entry,
      'Add a clarity effect to the whole image with amount -0.2 and radius 42.',
      noLayerContext,
    );
    expect(negative.ok).toBe(true);
    if (negative.ok) {
      expect(negative.predictions).toEqual([{ metric: 'edge-sharpness-adjacent-rgb-delta', sign: -1 }]);
    }
  });

  it('refuses out-of-range and identity values instead of repairing them', () => {
    expect(buildAgentLocalPlannerProposalV1(
      intentById('adjust-posterize'),
      'Add a posterize effect to the whole image with levels 999.',
      noLayerContext,
    )).toEqual({ ok: false, reason: 'incomplete-command' });
    // amount 0 is the identity transform for the amount-scaled ops.
    expect(buildAgentLocalPlannerProposalV1(
      intentById('adjust-sepia'),
      'Add a sepia effect to the whole image with amount 0.',
      noLayerContext,
    )).toEqual({ ok: false, reason: 'no-op' });
    // threshold 0 is NOT an identity: solarize inverts everything above black.
    const solarize = buildAgentLocalPlannerProposalV1(
      intentById('adjust-solarize'),
      'Add a solarize effect to the whole image with threshold 0.',
      noLayerContext,
    );
    expect(solarize.ok).toBe(true);
  });

  it('builds the parameterless invert with an empty params record', () => {
    const entry = intentById('adjust-invert');
    const build = buildAgentLocalPlannerProposalV1(entry, entry.exampleGoal, noLayerContext);
    expect(build.ok).toBe(true);
    if (!build.ok) return;
    expect(build.args).toMatchObject({ action: 'add', target: 'document', op: 'invert-perceptual' });
    expect(Object.keys((build.args as { params: object }).params)).toEqual([]);
    expect(build.predictions).toEqual([]);
    expect(parseAgentProposalV1({ kind: 'tool-call', tool: build.tool, args: { ...build.args } })).not.toBeNull();
  });

  it('executes a built effect intent through the real effect executor', async () => {
    const layer = createRasterLayer({ id: 'layer-1', name: 'Layer', width: 20, height: 20 });
    const original = createDocument({ id: 'doc-1', name: 'Document', width: 20, height: 20, layers: [layer], activeLayerId: layer.id });
    original.revision = 8;
    useEditorStore.getState().setDocument(original);
    const entry = intentById('adjust-vignette');
    const build = buildAgentLocalPlannerProposalV1(entry, entry.exampleGoal, noLayerContext);
    expect(build.ok).toBe(true);
    if (!build.ok) return;
    await expect(executeAgentManageEffectV1(
      { documentId: original.id, revision: original.revision },
      { documentId: original.id, revision: original.revision, handle: 'layer-1' },
      { ...build.args },
      { expectedDocument: original, gate: new AutomationExecutionGate({ fallbackMode: 'test-fifo', lockName: 'local-lexicon-imp38-vignette' }) },
    )).resolves.toMatchObject({ code: 'committed' });
    expect(useEditorStore.getState().document?.revision).toBe(original.revision + 1);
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

  it('keeps one physical numeric token shared by forward and backward forms as one binding', () => {
    const goal = 'Add an exposure adjustment to the whole image with exposure 0.2 exposure.';
    expect(classifyAgentLocalPlannerMatchedCompoundV1(goal).kind).toBe('not-compound');
    const build = buildAgentLocalPlannerProposalV1(
      intentById('adjust-exposure'),
      goal,
      noLayerContext,
    );
    expect(build).toMatchObject({ ok: true, args: { params: { exposure: 0.2 } } });
  });

  it('keeps the first overflowing numeric binding invalid instead of reading a later value', () => {
    const build = buildAgentLocalPlannerProposalV1(
      intentById('adjust-exposure'),
      `Add an exposure adjustment with exposure ${'9'.repeat(400)} followed by exposure 0.2.`,
      noLayerContext,
    );
    expect(build).toEqual({ ok: false, reason: 'incomplete-command' });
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
  it('builds an opacity edit with integer basis points without inventing a composite-pixel direction', () => {
    const build = buildAgentLocalPlannerProposalV1(
      intentById('layer-opacity'),
      'Set the active layer opacity to 60%.',
      activeContext,
    );
    expect(build.ok).toBe(true);
    if (!build.ok) return;
    expect(build.args).toEqual({ layer: 'layer-1', opacityBps: 6000 });
    expect(build.predictions).toEqual([]);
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
      expect(hide.predictions).toEqual([]);
    }
    // The observed layer is already visible, so "show" is a no-op.
    expect(
      buildAgentLocalPlannerProposalV1(intentById('layer-visibility-show'), 'Show the active layer.', activeContext),
    ).toEqual({ ok: false, reason: 'no-op' });
  });

  it('keeps new visibility aliases behind locked and no-op target checks', () => {
    const locked: AgentLocalPlannerBuildContextV1 = Object.freeze({
      activeLayerHandle: 'layer-1',
      activeLayer: Object.freeze({ visible: true, locked: true, opacityBps: 8000, blendMode: 'normal' }),
    });
    expect(buildAgentLocalPlannerProposalV1(intentById('layer-visibility-hide'), 'Turn the active layer off.', locked))
      .toEqual({ ok: false, reason: 'target-unavailable' });
    expect(buildAgentLocalPlannerProposalV1(intentById('layer-visibility-hide'), 'Turn the active layer off.', hiddenLayerContext))
      .toEqual({ ok: false, reason: 'no-op' });
  });

  it('keeps exact opacity and visibility edits independent of whole-image inspection metrics', () => {
    for (const id of ['layer-opacity', 'layer-visibility-hide', 'layer-visibility-show'] as const) {
      const intent = intentById(id);
      expect(intent.inspectionGroups).toEqual([]);
      expect(intent.expectationMetrics).toEqual([]);
    }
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

describe('CR2 — the `sharper` term and the normalizer the router shares', () => {
  it('adds `sharper` as an exact whole-word term of adjust-sharpen only', () => {
    const sharpen = AGENT_LOCAL_PLANNER_INTENTS_V1.find((entry) => entry.id === 'adjust-sharpen');
    expect(sharpen?.terms).toEqual(['sharpen', 'sharpness', 'sharper', 'unsharp']);
    // Exactly one intent may own a term (the matcher's scoring assumes it).
    const owners = AGENT_LOCAL_PLANNER_INTENTS_V1.filter((entry) => entry.terms.includes('sharper'));
    expect(owners).toHaveLength(1);
  });

  it('matches `sharper` uniquely and never through fuzzy or prefix matching', () => {
    const match = matchAgentLocalPlannerGoalV1('Make it sharper.');
    expect(match.kind).toBe('matched');
    if (match.kind === 'matched') expect(match.intent.id).toBe('adjust-sharpen');
    // Whole-word only: the term must not fire inside a longer word.
    for (const goal of ['use the sharpener tool please', 'make it sharperish']) {
      expect(matchAgentLocalPlannerGoalV1(goal).kind, goal).toBe('unmatched');
    }
  });

  it('keeps `sharper` collisions ambiguous and negation-aware, not routed', () => {
    expect(matchAgentLocalPlannerGoalV1('make it warmer and sharper')).toEqual({
      kind: 'ambiguous',
      intentIds: ['adjust-color-temperature', 'adjust-sharpen'],
    });
    // A term from the unsafe table still vetoes the whole goal shape.
    expect(matchAgentLocalPlannerGoalV1('sharper, then export it').kind).toBe('unsafe-shape');
  });

  it('exports the one normalizer the builder itself uses', () => {
    // The router must see exactly the characters the builder saw when it
    // refused, so a near-identical private copy is not acceptable.
    // NFKC folds the non-breaking space; the hyphen between two letters and
    // the underscore both become spaces, exactly as the builder sees them.
    expect(normalizeAgentLocalPlannerGoalTextV1('  MAKE\u00a0It Warm-Er_Now  ')).toBe('make it warm er now');
    expect(normalizeAgentLocalPlannerGoalTextV1('Set TEMPERATURE to 0.1.')).toBe('set temperature to 0.1.');
  });
});
