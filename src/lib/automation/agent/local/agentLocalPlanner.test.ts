import { describe, expect, it } from 'vitest';

import {
  AGENT_LOCAL_PLANNER_INTENT_COPY,
  AGENT_LOCAL_PLANNER_REFUSAL_CODES,
  AGENT_LOCAL_PLANNER_REFUSAL_COPY,
  AGENT_LOCAL_PLANNER_SOURCE,
  AGENT_LOCAL_PLANNER_VERSION,
  agentReviewedRegionLocalRouteV1,
  planLocalTurn,
  resolveAgentRunSourceV1,
  AGENT_BROWSER_PROVIDER_SOURCES_V1,
  isAgentBrowserProviderSourceV1,
  type AgentLocalPlannerInputV1,
} from './agentLocalPlanner';
import {
  AGENT_PLAN_MAX_STEPS_V1,
  fingerprintAgentResponseCorrelationV2,
  parseAgentTurnResponseV1,
  type AgentJournalEntryV1,
  type AgentObservationV1,
  type AgentReadResultV1,
} from '@/lib/automation/agent/agentRunProtocol';
import {
  evaluateAgentOutcomeExpectationV1,
  parseAgentOutcomeExpectationV1,
} from '@/lib/automation/agent/agentOutcomeAssertion';
import { classifyAgentExecutionCall } from '@/lib/automation/agent/agentExecutionPolicy';
import {
  isMintedSelectionScopedAdjustmentPlanV1,
  selectionScopedAdjustmentPlanAdmitsCallV1,
} from '@/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan';
import { createAgentRunTelemetry } from '@/lib/automation/agent/run/agentRunTelemetry';
import {
  AGENT_LOCAL_PLANNER_COMPOSITE_RECIPES_V1,
  AGENT_LOCAL_PLANNER_INTENTS_V1,
  AGENT_LOCAL_PLANNER_SYNTHESIS_MAX_CLAUSES_V1,
} from './agentLocalPlannerLexicon';
import type { AgentPlanPresetIdV1 } from '@/lib/automation/agent/plan/agentPlanPresets';
import type { AgentToolNameV1 } from '@/lib/automation/agent/agentToolSurface';
import {
  admitAgentPresetPlanStepV1,
  agentPresetPlanActMatchesV1,
} from '@/ui/automation/agentRun/plan/presetPlanAdmission';
import type { AgentImageInspectionV1 } from '@/lib/automation/agent/agentImageInspection';
import type { AutomationEditorStatus } from '@/lib/automation/recipe/status';

const OBSERVATION_DIGEST = 'a'.repeat(64);
const CATALOG_GENERATION = 'b'.repeat(64);
const BUDGET = Object.freeze({ maxTurns: 8, maxMutations: 4, maxVisualObservations: 5 });

function graphLayer(overrides: Record<string, unknown> = {}) {
  return {
    handle: 'layer-1',
    parentHandle: null,
    type: 'raster',
    visible: true,
    locked: false,
    opacityBps: 8000,
    blendMode: 'normal',
    hasMask: false,
    maskEnabled: false,
    clipToBelow: false,
    adjustmentScope: 'backdrop',
    effectTypes: [],
    styleTypes: [],
    transform: { offsetX: 0, offsetY: 0, width: 64, height: 48, rotationMilliDegrees: 0 },
    ...overrides,
  };
}

function observation(overrides: Record<string, unknown> = {}): AgentObservationV1 {
  return {
    localBinding: { documentId: 'doc-1', revision: 3, width: 64, height: 48 },
    observationDigest: OBSERVATION_DIGEST,
    commandCatalogGeneration: CATALOG_GENERATION,
    documentGraph: {
      version: 'agent-document-graph-v1',
      document: { width: 64, height: 48, revision: 3 },
      activeHandle: 'layer-1',
      layers: [graphLayer()],
      graphDigest: 'c'.repeat(64),
    },
    summary: {
      document: { width: 64, height: 48, revision: 3 },
      activeLayer: { type: 'raster', visible: true, locked: false, effectCount: 0, maskCount: 0, styleCount: 0 },
      selection: null,
      structure: { layerCount: 1, groupCount: 0, visibleLayerCount: 1 },
    },
    ...overrides,
  } as AgentObservationV1;
}

function inspection(p50: number): AgentImageInspectionV1 {
  return {
    version: 'agent-image-inspection-v1',
    scope: 'document',
    sampleCount: 1024,
    metrics: { 'luminance-percentiles': { p01: 100, p50, p99: 9500 } },
    digest: 'd'.repeat(64),
  };
}

function luminanceRead(p50 = 4000): AgentReadResultV1 {
  return {
    actionId: 'read-1',
    observationDigest: OBSERVATION_DIGEST,
    documentRevision: 3,
    result: inspection(p50),
  };
}

/** A committed local baseline read covering the warm-vintage template groups. */
function warmVintageRead(): AgentReadResultV1 {
  return {
    actionId: 'read-warm-vintage',
    observationDigest: OBSERVATION_DIGEST,
    documentRevision: 3,
    result: {
      version: 'agent-image-inspection-v1',
      scope: 'document',
      sampleCount: 1024,
      metrics: {
        'channel-means': { red: 6000, green: 5000, blue: 4500 },
        'luminance-percentiles': { p01: 100, p50: 4000, p99: 9500 },
      },
      digest: 'f'.repeat(64),
    },
  };
}

/** A baseline read covering the synthesized warm+sharpen walkthrough groups. */
function synthesisRead(): AgentReadResultV1 {
  return {
    actionId: 'read-synthesis',
    observationDigest: OBSERVATION_DIGEST,
    documentRevision: 3,
    result: {
      version: 'agent-image-inspection-v1',
      scope: 'document',
      sampleCount: 1024,
      metrics: {
        'channel-means': { red: 6000, green: 5000, blue: 4000 },
        'edge-sharpness': { adjacentRgbDelta: 1200 },
      },
      digest: 'f'.repeat(64),
    },
  };
}

function input(overrides: Partial<AgentLocalPlannerInputV1> = {}): AgentLocalPlannerInputV1 {
  return {
    goal: 'Add an exposure adjustment to the whole image with exposure 0.5.',
    runId: 'agent-run-local-test',
    turn: 1,
    budget: BUDGET,
    observation: observation(),
    journal: [],
    readResults: [],
    ...overrides,
  };
}

function journalEntry(overrides: Partial<AgentJournalEntryV1>): AgentJournalEntryV1 {
  return {
    turn: 1,
    actionId: 'entry-' + Math.random().toString(36).slice(2),
    kind: 'execution',
    tool: 'gimpshop.add_adjustment',
    outcome: 'ok',
    sideEffect: 'mutation',
    revisionBefore: 3,
    revisionAfter: 4,
    summaryCode: 'executed',
    errorCode: null,
    ...overrides,
  };
}

function approvedLocalPlan(): AgentJournalEntryV1 {
  return journalEntry({
    actionId: 'local-planner-t1-approved-plan',
    kind: 'proposal',
    tool: 'none',
    outcome: 'ok',
    sideEffect: 'none',
    summaryCode: 'proposed',
  });
}

function localRecipeMutation(tool: AgentJournalEntryV1['tool'], turn: number): AgentJournalEntryV1 {
  return journalEntry({
    actionId: `local-planner-t${turn}-recipe-step`,
    kind: 'execution',
    tool,
    outcome: 'ok',
    sideEffect: 'mutation',
    revisionBefore: turn + 2,
    revisionAfter: turn + 3,
  });
}

/** The plan's executed ADR 0025 baseline observe step, as journalled. */
function localInspectEntry(turn: number): AgentJournalEntryV1 {
  return journalEntry({
    actionId: `local-planner-t${turn}-inspect`,
    kind: 'execution',
    tool: 'gimpshop.inspect_image',
    outcome: 'ok',
    sideEffect: 'none',
    revisionBefore: 3,
    revisionAfter: 3,
    summaryCode: 'observed',
    turn,
  });
}

function localVisualReview(turn: number): AgentJournalEntryV1 {
  return journalEntry({
    actionId: `visual-review-${turn}`,
    kind: 'validation',
    tool: 'none',
    outcome: 'ok',
    sideEffect: 'visual-observation',
    revisionBefore: turn + 3,
    revisionAfter: turn + 3,
    summaryCode: 'review-required',
  });
}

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

describe('planLocalTurn — machine order', () => {
  it('emits an armed local Plan Mode proposal before its deterministic observe → act sequence', async () => {
    const turn = await planLocalTurn(input({ planArmed: true }));
    expect(turn.kind).toBe('turn');
    if (turn.kind !== 'turn') return;
    // Declared kinds mirror what `agentPlanProposalTargetKindV1` derives at act time (IMP35 drift
    // fix): inspect is 'none', a keyless adjustment is 'document'. The previous pins were the
    // latent drift itself — a plan whose acts read as departures.
    expect(turn.envelope.proposal).toEqual({
      kind: 'plan-proposal',
      steps: [
        { tool: 'gimpshop.inspect_image', targetKind: 'none' },
        { tool: 'gimpshop.add_adjustment', targetKind: 'document', operation: 'exposure' },
      ],
    });
    expect(turn.planPredictions).toEqual([
      [],
      [{ metric: 'luminance-p50', sign: 1 }],
    ]);
    expect(Object.prototype.hasOwnProperty.call(turn.envelope, 'planPredictions')).toBe(false);
  });

  it('does not emit a plan without the local arming gesture', async () => {
    const turn = await planLocalTurn(input({ planArmed: false }));
    expect(turn.kind).toBe('turn');
    if (turn.kind !== 'turn') return;
    expect(turn.envelope.proposal.kind).toBe('tool-call');
  });

  it('observes first: proposes one bounded whole-image inspection before acting', async () => {
    const turn = await planLocalTurn(input());
    expect(turn.kind).toBe('turn');
    if (turn.kind !== 'turn') return;
    expect(turn.phase).toBe('observe');
    expect(turn.envelope.proposal).toEqual({
      kind: 'tool-call',
      tool: 'gimpshop.inspect_image',
      args: { scope: 'document', metrics: ['luminance-percentiles'] },
    });
    expect(turn.envelope.model).toBe(AGENT_LOCAL_PLANNER_VERSION);
    expect(turn.envelope.runId).toBe('agent-run-local-test');
    expect(turn.envelope.turn).toBe(1);
    expect(turn.envelope.basedOnObservationDigest).toBe(OBSERVATION_DIGEST);
    expect(turn.localIntent).toBe(AGENT_LOCAL_PLANNER_INTENT_COPY.observe);
  });

  it('acts once metrics exist: one bounded mutation with a metric-derived expectation', async () => {
    const turn = await planLocalTurn(input({ readResults: [luminanceRead(4000)] }));
    expect(turn.kind).toBe('turn');
    if (turn.kind !== 'turn') return;
    expect(turn.phase).toBe('act');
    expect(turn.envelope.proposal).toEqual({
      kind: 'tool-call',
      tool: 'gimpshop.add_adjustment',
      args: { action: 'add', target: 'document', op: 'exposure', params: { exposure: 0.5 } },
    });
    // The expectation is derived from the measured baseline headroom.
    const parsed = parseAgentOutcomeExpectationV1(turn.envelope.expectation);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.expectation.assertions).toEqual([
      { metric: 'luminance-p50', comparator: 'increase', rangeBp: [1, 6000] },
    ]);
  });

  it.each([false, true])(
    'proposes an exact layer-property edit without an image read when Plan Mode is %s',
    async (planArmed) => {
      const turn = await planLocalTurn(
        input({
          goal: 'Set the active layer opacity to 60%.',
          planArmed,
        }),
      );
      expect(turn.kind).toBe('turn');
      if (turn.kind !== 'turn') return;
      expect(turn.phase).toBe('act');
      expect(turn.envelope.proposal).toEqual({
        kind: 'tool-call',
        tool: 'gimpshop.set_layer_properties',
        args: { layer: 'layer-1', opacityBps: 6000 },
      });
      expect(Object.prototype.hasOwnProperty.call(turn.envelope, 'expectation')).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(turn, 'planPredictions')).toBe(false);
    },
  );

  it('proposes an off alias as an exact local visibility edit without an inspection', async () => {
    const turn = await planLocalTurn(input({ goal: 'Turn the active layer off.' }));
    expect(turn).toMatchObject({
      kind: 'turn',
      phase: 'act',
      envelope: {
        proposal: {
          kind: 'tool-call',
          tool: 'gimpshop.set_layer_properties',
          args: { layer: 'layer-1', visible: false },
        },
      },
    });
  });

  it('keeps a complete visibility alias with its exposure clause in one reviewed plan', async () => {
    const turn = await planLocalTurn(input({
      goal: 'Turn the active layer off and set exposure to 0.5 stops.',
    }));
    expect(turn).toMatchObject({ kind: 'turn', phase: 'observe' });
    if (turn.kind !== 'turn' || turn.envelope.proposal.kind !== 'plan-proposal') return;
    expect(turn.envelope.proposal.steps).toEqual([
      { tool: 'gimpshop.inspect_image', targetKind: 'none' },
      { tool: 'gimpshop.set_layer_properties', targetKind: 'active-layer' },
      { tool: 'gimpshop.add_adjustment', targetKind: 'document', operation: 'exposure' },
    ]);
  });

  it('refuses an alias with an unknown clause instead of dropping the remainder', async () => {
    const turn = await planLocalTurn(input({ goal: 'Make the active layer hidden and make it glowing.' }));
    expect(turn.kind).toBe('refusal');
  });

  it('refuses contradictory complete visibility aliases before a plan can be approved', async () => {
    const turn = await planLocalTurn(input({
      goal: 'Turn the active layer off and make the active layer visible.',
    }));
    expect(turn).toMatchObject({ kind: 'refusal', reasonCode: 'goal-clause-ambiguous', detail: 'make the active layer visible' });
  });

  it('refuses contradictory aliases even when another clause is unserved', async () => {
    const turn = await planLocalTurn(input({
      goal: 'Turn the active layer off and make the active layer visible and make it glowing.',
    }));
    expect(turn).toMatchObject({ kind: 'refusal', reasonCode: 'goal-clause-ambiguous' });
  });

  it('verifies after a committed mutation without visual evidence', async () => {
    const turn = await planLocalTurn(
      input({ readResults: [luminanceRead()], journal: [journalEntry({ actionId: 'mutation-1' })] }),
    );
    expect(turn.kind).toBe('turn');
    if (turn.kind !== 'turn') return;
    expect(turn.phase).toBe('verify');
    expect(turn.envelope.proposal).toEqual({ kind: 'visual-check', reasonCode: 'verify-result' });
  });

  it('completes after a committed mutation with later visual evidence', async () => {
    const turn = await planLocalTurn(
      input({
        readResults: [luminanceRead()],
        journal: [
          journalEntry({ actionId: 'mutation-1' }),
          journalEntry({
            actionId: 'review-1',
            kind: 'validation',
            tool: 'none',
            sideEffect: 'visual-observation',
            outcome: 'ok',
            revisionBefore: 4,
            revisionAfter: 4,
            summaryCode: 'review-required',
          }),
        ],
      }),
    );
    expect(turn.kind).toBe('turn');
    if (turn.kind !== 'turn') return;
    expect(turn.phase).toBe('complete');
    expect(turn.envelope.proposal).toEqual({ kind: 'finish', outcomeCode: 'completed' });
  });

  it('finishes with budget-exhausted instead of starting a mutation on the final turn', async () => {
    const turn = await planLocalTurn(input({ turn: 8, readResults: [luminanceRead()] }));
    expect(turn.kind).toBe('turn');
    if (turn.kind !== 'turn') return;
    expect(turn.phase).toBe('budget-complete');
    expect(turn.envelope.proposal).toEqual({ kind: 'finish', outcomeCode: 'budget-exhausted' });
  });

  it('finishes with budget-exhausted when the mutation budget is consumed', async () => {
    const journal = [1, 2, 3, 4].map((index) =>
      journalEntry({ actionId: `other-${index}`, tool: 'gimpshop.manage_effect', turn: index }),
    );
    const turn = await planLocalTurn(input({ turn: 5, journal, readResults: [luminanceRead()] }));
    expect(turn.kind).toBe('turn');
    if (turn.kind !== 'turn') return;
    expect(turn.envelope.proposal).toEqual({ kind: 'finish', outcomeCode: 'budget-exhausted' });
  });
});

describe('planLocalTurn — approved composite recipes', () => {
  it.each(AGENT_LOCAL_PLANNER_COMPOSITE_RECIPES_V1)('emits an idempotent protocol plan for $id', async (recipe) => {
    const turn = await planLocalTurn(input({ goal: recipe.exampleGoal, planArmed: true }));
    expect(turn.kind).toBe('turn');
    if (turn.kind !== 'turn' || turn.envelope.proposal.kind !== 'plan-proposal') return;
    // Every composite plan now leads with the ADR 0025 baseline observe step
    // (cost, not authority) so the ADR 0026 repair loop has a baseline.
    expect(turn.envelope.proposal.steps).toEqual([
      { tool: 'gimpshop.inspect_image', targetKind: 'none' },
      ...recipe.steps.map((step) => ({
        tool: step.tool,
        targetKind: step.targetKind,
        operation: step.operation,
      })),
    ]);
    expect(parseAgentTurnResponseV1(JSON.parse(JSON.stringify(turn.envelope)))).toEqual(turn.envelope);
  });

  // ADR 0013 as amended 2026-08-12: the plan-proposal is inert by protocol, so
  // the OFFER is not gated on the arming preference. The manual's own starter
  // goals must reach the plan card in the shipped build without the toggle.
  it.each(AGENT_LOCAL_PLANNER_COMPOSITE_RECIPES_V1)(
    'offers the $id plan on an un-armed first turn, identically to an armed one',
    async (recipe) => {
      const unarmed = await planLocalTurn(input({ goal: recipe.exampleGoal }));
      expect(unarmed).toMatchObject({
        kind: 'turn',
        phase: 'observe',
        envelope: { proposal: { kind: 'plan-proposal' } },
      });
      const armed = await planLocalTurn(input({ goal: recipe.exampleGoal, planArmed: true }));
      expect(JSON.parse(JSON.stringify(unarmed))).toEqual(JSON.parse(JSON.stringify(armed)));
      const explicitlyUnarmed = await planLocalTurn(input({ goal: recipe.exampleGoal, planArmed: false }));
      expect(JSON.parse(JSON.stringify(explicitlyUnarmed))).toEqual(JSON.parse(JSON.stringify(armed)));
    },
  );

  it('emits operation-named composite plan steps that survive the protocol wire round trip', async () => {
    const turn = await planLocalTurn(input({ goal: 'Give this a warm vintage look with a soft vignette.', planArmed: true }));
    expect(turn).toMatchObject({
      kind: 'turn',
      phase: 'observe',
      envelope: {
        proposal: {
          kind: 'plan-proposal',
          steps: [
            { tool: 'gimpshop.inspect_image', targetKind: 'none' },
            { tool: 'gimpshop.manage_effect', targetKind: 'document', operation: 'color-temperature' },
            { tool: 'gimpshop.manage_effect', targetKind: 'document', operation: 'vignette' },
          ],
        },
      },
    });
    if (turn.kind !== 'turn' || turn.envelope.proposal.kind !== 'plan-proposal') return;
    expect(turn.planPredictions).toEqual([
      [],
      [
        { metric: 'channel-mean-red', sign: 1 },
        { metric: 'channel-mean-blue', sign: -1 },
      ],
      [{ metric: 'luminance-p50', sign: -1 }],
    ]);
    expect(Object.isFrozen(turn.planPredictions)).toBe(true);
    expect(Object.isFrozen(turn.planPredictions?.[1])).toBe(true);
    expect(Object.isFrozen(turn.planPredictions?.[1]?.[0])).toBe(true);
    expect(Object.prototype.hasOwnProperty.call(turn.envelope, 'planPredictions')).toBe(false);
    expect(parseAgentTurnResponseV1(JSON.parse(JSON.stringify(turn.envelope)))).toEqual(turn.envelope);
  });

  it('follows warm vintage in reviewed order: one baseline observe, then a visual check after each mutation', async () => {
    const goal = 'Give this a warm vintage look with a soft vignette.';
    const approved = approvedLocalPlan();
    // The approved plan's first executed step is the ADR 0025 baseline read.
    const first = await planLocalTurn(input({ goal, turn: 2, journal: [approved] }));
    expect(first).toMatchObject({
      kind: 'turn',
      phase: 'observe',
      envelope: {
        proposal: {
          kind: 'tool-call',
          tool: 'gimpshop.inspect_image',
          args: { scope: 'document', metrics: ['channel-means', 'luminance-percentiles'] },
        },
      },
    });
    const observed = [approved, localInspectEntry(2)];
    const readResults = [warmVintageRead()];
    const act1 = await planLocalTurn(input({ goal, turn: 3, journal: observed, readResults }));
    expect(act1).toMatchObject({
      kind: 'turn',
      phase: 'act',
      envelope: { proposal: { kind: 'tool-call', tool: 'gimpshop.manage_effect', args: { op: 'color-temperature' } } },
    });
    // The step carries its closed template's expectation, baseline-bounded.
    if (act1.kind === 'turn') {
      const parsed = parseAgentOutcomeExpectationV1(act1.envelope.expectation);
      expect(parsed.ok).toBe(true);
      if (parsed.ok) {
        expect(parsed.expectation.assertions).toEqual([
          { metric: 'channel-mean-red', comparator: 'increase', rangeBp: [1, 4000] },
          { metric: 'channel-mean-blue', comparator: 'decrease', rangeBp: [1, 4500] },
        ]);
      }
    }
    const afterFirst = [...observed, localRecipeMutation('gimpshop.manage_effect', 3)];
    expect(await planLocalTurn(input({ goal, turn: 4, journal: afterFirst, readResults }))).toMatchObject({
      kind: 'turn', phase: 'verify', envelope: { proposal: { kind: 'visual-check', reasonCode: 'verify-result' } },
    });
    const beforeSecond = [...afterFirst, localVisualReview(4)];
    const act2 = await planLocalTurn(input({ goal, turn: 5, journal: beforeSecond, readResults }));
    expect(act2).toMatchObject({
      kind: 'turn',
      phase: 'act',
      envelope: { proposal: { kind: 'tool-call', tool: 'gimpshop.manage_effect', args: { op: 'vignette' } } },
    });
    if (act2.kind === 'turn') {
      const parsed = parseAgentOutcomeExpectationV1(act2.envelope.expectation);
      expect(parsed.ok).toBe(true);
      if (parsed.ok) {
        expect(parsed.expectation.assertions).toEqual([
          { metric: 'luminance-p50', comparator: 'decrease', rangeBp: [1, 4000] },
        ]);
      }
    }
    const afterSecond = [...beforeSecond, localRecipeMutation('gimpshop.manage_effect', 5)];
    expect(await planLocalTurn(input({ goal, turn: 6, journal: afterSecond, readResults }))).toMatchObject({
      kind: 'turn', phase: 'verify', envelope: { proposal: { kind: 'visual-check' } },
    });
    expect(await planLocalTurn(input({ goal, turn: 7, journal: [...afterSecond, localVisualReview(6)], readResults }))).toMatchObject({
      kind: 'turn', phase: 'complete', envelope: { proposal: { kind: 'finish', outcomeCode: 'completed' } },
    });
  });

  it('keeps a genuinely unpredictable composite step at expectation null instead of inventing one', async () => {
    // punchy-contrast step 1 is vibrance: the closed metric vocabulary has no
    // chroma scalar, so the honest template is empty and no expectation rides.
    const goal = 'Give this a punchy contrast look.';
    const act1 = await planLocalTurn(input({
      goal,
      turn: 3,
      journal: [approvedLocalPlan(), localInspectEntry(2)],
    }));
    expect(act1).toMatchObject({
      kind: 'turn',
      phase: 'act',
      envelope: { proposal: { kind: 'tool-call', tool: 'gimpshop.manage_effect', args: { op: 'vibrance' } } },
    });
    if (act1.kind !== 'turn') return;
    expect(Object.prototype.hasOwnProperty.call(act1.envelope, 'expectation')).toBe(false);
  });

  it('follows the canonical background selection → mask → named-effect sequence', async () => {
    const goal = 'Select the background, mask it, and add a vignette.';
    const approved = approvedLocalPlan();
    // Baseline observe first (the vignette template needs luminance).
    expect(await planLocalTurn(input({ goal, turn: 2, journal: [approved] }))).toMatchObject({
      envelope: { proposal: { kind: 'tool-call', tool: 'gimpshop.inspect_image', args: { scope: 'document', metrics: ['luminance-percentiles'] } } },
    });
    const observed = [approved, localInspectEntry(2)];
    const first = await planLocalTurn(input({ goal, turn: 3, journal: observed }));
    expect(first).toMatchObject({ envelope: { proposal: { kind: 'tool-call', tool: 'gimpshop.manage_selection', args: { operation: 'color-range', reference: 'foreground', threshold: 24 } } } });
    const afterSelection = [...observed, localRecipeMutation('gimpshop.manage_selection', 3), localVisualReview(4)];
    expect(await planLocalTurn(input({ goal, turn: 5, journal: afterSelection }))).toMatchObject({
      envelope: { proposal: { kind: 'tool-call', tool: 'gimpshop.manage_layer_mask', args: { operation: 'add-mask-from-selection' } } },
    });
    const afterMask = [...afterSelection, localRecipeMutation('gimpshop.manage_layer_mask', 5), localVisualReview(6)];
    // The exact effect command refuses while a selection is active, so the
    // recipe clears the (now mask-captured) selection before the effect.
    expect(await planLocalTurn(input({ goal, turn: 7, journal: afterMask }))).toMatchObject({
      envelope: { proposal: { kind: 'tool-call', tool: 'gimpshop.manage_selection', args: { operation: 'clear' } } },
    });
    const afterClear = [...afterMask, localRecipeMutation('gimpshop.manage_selection', 7), localVisualReview(8)];
    // ADR 0022: a real approved plan runs under its derived budget (here the
    // 5-step observe-prefixed plan: 12 turns / 4 mutations), not the flat
    // default.
    const planBudget = { maxMutations: 4, maxTurns: 12, maxVisualObservations: 5 };
    expect(await planLocalTurn(input({ budget: planBudget, goal, turn: 9, journal: afterClear }))).toMatchObject({
      envelope: { proposal: { kind: 'tool-call', tool: 'gimpshop.manage_effect', args: { op: 'vignette' } } },
    });
  });

  it('never treats an absent or declined plan as authority for a composite recipe', async () => {
    const goal = 'Give this a warm vintage look.';
    // No plan decision on record: refuse with the honest missing-approval
    // code, never a sequential tool-call and never a wrong "unsafe" diagnosis.
    const missing = await planLocalTurn(input({ goal, turn: 2 }));
    expect(missing).toEqual({
      kind: 'refusal',
      reasonCode: 'plan-approval-missing',
      copy: AGENT_LOCAL_PLANNER_REFUSAL_COPY['plan-approval-missing'],
    });
    // A declined plan stays declined: the goal was matched, so the refusal
    // must say "declined", not claim the goal was unsafe — and it must never
    // fall back to executing the recipe as a sequence of ordinary calls.
    const declined = await planLocalTurn(input({ goal, turn: 2, journal: [journalEntry({
      actionId: 'local-planner-t1-declined-plan', kind: 'proposal', tool: 'none', outcome: 'rejected', sideEffect: 'none', summaryCode: 'proposed',
    })] }));
    expect(declined).toEqual({
      kind: 'refusal',
      reasonCode: 'plan-declined',
      copy: AGENT_LOCAL_PLANNER_REFUSAL_COPY['plan-declined'],
    });
  });

  it('pins honest plan-decision copy: matched-but-blocked never reads as unsafe or unmatched', () => {
    expect(AGENT_LOCAL_PLANNER_REFUSAL_COPY['plan-declined'])
      .toBe('You declined this plan. Approve a plan to run a multi-step plan, or state a single-step goal.');
    for (const code of ['plan-declined', 'plan-approval-missing'] as const) {
      const copy = AGENT_LOCAL_PLANNER_REFUSAL_COPY[code];
      expect(copy).not.toMatch(/unsafe|outside/iu);
      expect(copy).toMatch(/plan/iu);
    }
  });
});

describe('planLocalTurn — emitted turns are first-class protocol citizens', () => {
  it('emits envelopes that re-parse at the trust boundary with a matching correlation digest', async () => {
    const turn = await planLocalTurn(input({ readResults: [luminanceRead()] }));
    expect(turn.kind).toBe('turn');
    if (turn.kind !== 'turn') return;
    const reparsed = parseAgentTurnResponseV1({ ...turn.envelope }, 'doc-1');
    expect(reparsed).not.toBeNull();
    const fingerprint = await fingerprintAgentResponseCorrelationV2(turn.envelope.proposal, null, {
      expectation: turn.envelope.expectation ?? null,
      intent: null,
    });
    expect(fingerprint.actionDigest).toBe(turn.envelope.actionDigest);
  });

  it('emits proposals the unchanged execution policy accepts against the same goal', async () => {
    const goal = 'Add an exposure adjustment to the whole image with exposure 0.5.';
    const turn = await planLocalTurn(input({ goal, readResults: [luminanceRead()] }));
    expect(turn.kind).toBe('turn');
    if (turn.kind !== 'turn' || turn.envelope.proposal.kind !== 'tool-call') return;
    const status = editorStatus();
    const policy = classifyAgentExecutionCall(
      { name: turn.envelope.proposal.tool, arguments: { ...turn.envelope.proposal.args } },
      { activeLayerHandle: 'layer-1', basedOnStatus: status, goal, status },
    );
    expect(policy).toMatchObject({ code: 'allowed_adjustment', disposition: 'reversible-recipe-auto-executable' });
  });

  it('scores its emitted expectation to a definite verdict with the real evaluator', async () => {
    const turn = await planLocalTurn(input({ readResults: [luminanceRead(4000)] }));
    expect(turn.kind).toBe('turn');
    if (turn.kind !== 'turn') return;
    const parsed = parseAgentOutcomeExpectationV1(turn.envelope.expectation);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const brightened = evaluateAgentOutcomeExpectationV1(inspection(4000), inspection(5000), null, parsed.expectation);
    expect(brightened.verdict).toBe('pass');
    const darkened = evaluateAgentOutcomeExpectationV1(inspection(4000), inspection(3000), null, parsed.expectation);
    expect(darkened.verdict).toBe('fail');
    const unobserved = evaluateAgentOutcomeExpectationV1(inspection(4000), null, null, parsed.expectation);
    expect(unobserved.verdict).toBe('unverifiable');
  });

  it('is deterministic: identical inputs yield identical turns, ids, and digests', async () => {
    const first = await planLocalTurn(input({ readResults: [luminanceRead()] }));
    const second = await planLocalTurn(input({ readResults: [luminanceRead()] }));
    expect(JSON.parse(JSON.stringify(second))).toEqual(JSON.parse(JSON.stringify(first)));
  });
});

describe('planLocalTurn — provenance', () => {
  it('never sets the ADR 0009 model-narration field on its envelope', async () => {
    for (const planned of [
      await planLocalTurn(input()),
      await planLocalTurn(input({ readResults: [luminanceRead()] })),
      await planLocalTurn(input({ turn: 8, readResults: [luminanceRead()] })),
    ]) {
      expect(planned.kind).toBe('turn');
      if (planned.kind !== 'turn') continue;
      expect(Object.prototype.hasOwnProperty.call(planned.envelope, 'intent')).toBe(false);
      expect(planned.envelope.intent).toBeUndefined();
      // The display copy travels beside the envelope and is clearly local.
      expect(planned.localIntent.startsWith('Local planner:')).toBe(true);
      expect(planned.localIntent).toContain('Nothing leaves the browser.');
    }
  });

  it('identifies itself with the stable local model id, never a Gemini id', async () => {
    const turn = await planLocalTurn(input());
    expect(turn.kind).toBe('turn');
    if (turn.kind !== 'turn') return;
    expect(turn.envelope.model).toBe('agent-local-planner-v1');
    expect(turn.envelope.model).not.toContain('gemini');
  });

  it('keeps every enum copy table local-sounding and closed', () => {
    for (const code of AGENT_LOCAL_PLANNER_REFUSAL_CODES) {
      expect(typeof AGENT_LOCAL_PLANNER_REFUSAL_COPY[code]).toBe('string');
      expect(AGENT_LOCAL_PLANNER_REFUSAL_COPY[code].length).toBeGreaterThan(0);
    }
    expect(Object.isFrozen(AGENT_LOCAL_PLANNER_REFUSAL_COPY)).toBe(true);
    expect(Object.isFrozen(AGENT_LOCAL_PLANNER_INTENT_COPY)).toBe(true);
  });

  it('never names a provider in refusal or intent copy', () => {
    // The permanent leak guard. `__LOCAL_AI_COMPANION__` is false in every
    // build, so a shipped run has no provider source to switch to; naming one
    // in a refusal sends that person to a control the build does not have.
    // The suggestion belongs only where a companion is actually reachable —
    // `agentLocalPlannerRefusalCopyV1` in the presentation layer.
    for (const code of AGENT_LOCAL_PLANNER_REFUSAL_CODES) {
      expect(AGENT_LOCAL_PLANNER_REFUSAL_COPY[code]).not.toMatch(/gemini/iu);
    }
    for (const copy of Object.values(AGENT_LOCAL_PLANNER_INTENT_COPY)) {
      expect(copy).not.toMatch(/gemini/iu);
    }
  });

  it('still points an unmatched goal somewhere it can actually go', () => {
    const copy = AGENT_LOCAL_PLANNER_REFUSAL_COPY['goal-unmatched'];
    expect(copy).toMatch(/local planner starter/iu);
    expect(copy).toMatch(/manual editor/iu);
  });
});

describe('planLocalTurn — coded refusals', () => {
  it('refuses an unmatched goal', async () => {
    const turn = await planLocalTurn(input({ goal: 'Make it look nicer somehow.' }));
    expect(turn).toEqual({
      kind: 'refusal',
      reasonCode: 'goal-unmatched',
      copy: AGENT_LOCAL_PLANNER_REFUSAL_COPY['goal-unmatched'],
    });
  });

  it('refuses an ambiguous goal that synthesis cannot split instead of picking an intent', async () => {
    // No clause boundary exists, so ADR 0027 synthesis is not applicable and
    // the original honest tie diagnosis stands.
    const turn = await planLocalTurn(input({ goal: 'warm sharpen photo' }));
    expect(turn.kind).toBe('refusal');
    if (turn.kind === 'refusal') expect(turn.reasonCode).toBe('goal-ambiguous');
  });

  it('refuses goals naming work it will never serve', async () => {
    const turn = await planLocalTurn(input({ goal: 'Delete the watermark text.' }));
    expect(turn.kind).toBe('refusal');
    if (turn.kind === 'refusal') expect(turn.reasonCode).toBe('goal-unsafe-for-local-planner');
  });

  it('refuses a negated composite goal instead of planning the whole treatment or falling through', async () => {
    // The IMP47-found silent partial plan: this goal used to match the
    // warm-vintage composite on trigger words and offer whole-document steps
    // with NO remainder — "do not touch the sky" simply vanished. The "but"
    // join has no clause boundary under the closed grammar, so partition
    // cannot carry the constraint and the honest answer is a refusal.
    const turn = await planLocalTurn(input({ goal: 'Make a warm vintage look but do not touch the sky.' }));
    expect(turn).toEqual({
      kind: 'refusal',
      reasonCode: 'goal-negated-constraint',
      copy: AGENT_LOCAL_PLANNER_REFUSAL_COPY['goal-negated-constraint'],
    });
  });

  it('refuses a clause-separable negated composite instead of truncating the recognized fixed recipe', async () => {
    // The generic partitioner sees "warm vintage" as a single temperature
    // intent, but the recognized fixed recipe also contains vignette. Treating
    // the first clause as served would therefore hide a partial treatment.
    // Fixed composites stay indivisible: the constraint refuses the whole.
    const turn = await planLocalTurn(input({ goal: 'Make a warm vintage look, do not touch the sky.' }));
    expect(turn).toEqual({
      kind: 'refusal',
      reasonCode: 'goal-negated-constraint',
      copy: AGENT_LOCAL_PLANNER_REFUSAL_COPY['goal-negated-constraint'],
    });
  });

  it('refuses a malformed observation', async () => {
    const broken = observation({ observationDigest: 'not-a-digest' });
    const turn = await planLocalTurn(input({ observation: broken }));
    expect(turn.kind).toBe('refusal');
    if (turn.kind === 'refusal') expect(turn.reasonCode).toBe('observation-unavailable');
  });

  it('refuses a turn beyond the closed turn budget', async () => {
    const turn = await planLocalTurn(input({ turn: 9 }));
    expect(turn.kind).toBe('refusal');
    if (turn.kind === 'refusal') expect(turn.reasonCode).toBe('budget-exhausted');
  });

  it('refuses when repeated inspections never produce a usable baseline', async () => {
    const inspects = [1, 2, 3].map((index) =>
      journalEntry({
        actionId: `inspect-${index}`,
        kind: 'tool-call',
        tool: 'gimpshop.inspect_image',
        sideEffect: 'none',
        outcome: 'ok',
        revisionBefore: 3,
        revisionAfter: 3,
        summaryCode: 'proposed',
        turn: index,
      }),
    );
    const turn = await planLocalTurn(input({ turn: 4, journal: inspects }));
    expect(turn.kind).toBe('refusal');
    if (turn.kind === 'refusal') expect(turn.reasonCode).toBe('observation-unavailable');
  });

  it('refuses a matched goal whose values cannot be derived, instead of guessing', async () => {
    const turn = await planLocalTurn(
      input({ goal: 'Add an exposure adjustment to the whole image.', readResults: [luminanceRead()] }),
    );
    expect(turn.kind).toBe('refusal');
    if (turn.kind === 'refusal') expect(turn.reasonCode).toBe('no-safe-action');
  });

  it('refuses a layer intent when no unlocked active layer is observed', async () => {
    const withoutGraph = observation();
    const stripped = { ...withoutGraph } as Record<string, unknown>;
    delete stripped.documentGraph;
    const rewritten = {
      ...stripped,
      summary: {
        ...(withoutGraph.summary as object),
      },
    } as AgentObservationV1;
    const turn = await planLocalTurn(
      input({ goal: 'Set the active layer opacity to 60%.', observation: rewritten, readResults: [alphaRead()] }),
    );
    expect(turn.kind).toBe('refusal');
    if (turn.kind === 'refusal') expect(turn.reasonCode).toBe('capability-unavailable');
  });

  it('refuses when every measured prediction is already at its bound', async () => {
    const turn = await planLocalTurn(input({ readResults: [luminanceRead(10_000)] }));
    expect(turn.kind).toBe('refusal');
    if (turn.kind === 'refusal') expect(turn.reasonCode).toBe('no-safe-action');
  });
});

function alphaRead(): AgentReadResultV1 {
  return {
    actionId: 'read-alpha',
    observationDigest: OBSERVATION_DIGEST,
    documentRevision: 3,
    result: {
      version: 'agent-image-inspection-v1',
      scope: 'document',
      sampleCount: 1024,
      metrics: { 'alpha-coverage': { meanOpacity: 9000, nonTransparent: 9800 } },
      digest: 'e'.repeat(64),
    },
  };
}

describe('planLocalTurn — IMP38 registry effect intents', () => {
  const clarityGoal = 'Add a clarity effect to the whole image with amount 0.3 and radius 40.';
  const vignetteGoal = 'Add a vignette effect to the whole image with amount -0.3, midpoint 0.5, roundness 0.5, and feather 0.6.';

  it('observes edge sharpness first for a clarity goal, then acts with a baseline-bounded expectation', async () => {
    const observe = await planLocalTurn(input({ goal: clarityGoal }));
    expect(observe).toMatchObject({
      kind: 'turn',
      phase: 'observe',
      envelope: { proposal: { kind: 'tool-call', tool: 'gimpshop.inspect_image', args: { scope: 'document', metrics: ['edge-sharpness'] } } },
    });
    const act = await planLocalTurn(input({ goal: clarityGoal, turn: 2, readResults: [synthesisRead()] }));
    expect(act).toMatchObject({
      kind: 'turn',
      phase: 'act',
      envelope: { proposal: {
        kind: 'tool-call',
        tool: 'gimpshop.manage_effect',
        args: { action: 'add', target: 'document', op: 'clarity', params: { amount: 0.3, radius: 40 } },
      } },
    });
    if (act.kind !== 'turn') return;
    const parsed = parseAgentOutcomeExpectationV1(act.envelope.expectation);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.expectation.assertions).toEqual([
        { metric: 'edge-sharpness-adjacent-rgb-delta', comparator: 'increase', rangeBp: [1, 8800] },
      ]);
    }
  });

  it('emits effect acts the unchanged execution policy admits from the goal text alone', async () => {
    const act = await planLocalTurn(input({ goal: clarityGoal, turn: 2, readResults: [synthesisRead()] }));
    expect(act.kind).toBe('turn');
    if (act.kind !== 'turn' || act.envelope.proposal.kind !== 'tool-call') return;
    const status = editorStatus();
    const policy = classifyAgentExecutionCall(
      { name: act.envelope.proposal.tool, arguments: { ...act.envelope.proposal.args } },
      { activeLayerHandle: 'layer-1', basedOnStatus: status, goal: clarityGoal, status },
    );
    expect(policy).toMatchObject({ code: 'allowed_effect', disposition: 'reversible-recipe-auto-executable' });
  });

  it('acts immediately for a pinned-empty-template effect intent, with no invented expectation', async () => {
    // Vignette observes nothing (its template is honestly empty), so the very
    // first turn is the act, and no expectation field rides the envelope.
    const act = await planLocalTurn(input({ goal: vignetteGoal }));
    expect(act).toMatchObject({
      kind: 'turn',
      phase: 'act',
      envelope: { proposal: {
        kind: 'tool-call',
        tool: 'gimpshop.manage_effect',
        args: { action: 'add', target: 'document', op: 'vignette', params: { amount: -0.3, midpoint: 0.5, roundness: 0.5, feather: 0.6 } },
      } },
    });
    if (act.kind !== 'turn') return;
    expect(Object.prototype.hasOwnProperty.call(act.envelope, 'expectation')).toBe(false);
  });

  it('declares an armed effect plan with the drift-safe document target and operation', async () => {
    const turn = await planLocalTurn(input({ goal: vignetteGoal, planArmed: true }));
    expect(turn.kind).toBe('turn');
    if (turn.kind !== 'turn') return;
    expect(turn.envelope.proposal).toEqual({
      kind: 'plan-proposal',
      steps: [
        { tool: 'gimpshop.inspect_image', targetKind: 'none' },
        { tool: 'gimpshop.manage_effect', targetKind: 'document', operation: 'vignette' },
      ],
    });
    expect(parseAgentTurnResponseV1(JSON.parse(JSON.stringify(turn.envelope)))).toEqual(turn.envelope);
  });

  it('synthesizes an effect clause beside an adjustment clause into one operation-named plan', async () => {
    const goal = 'Add a sepia effect to the whole image with amount 0.8 and sharpen it.';
    const offered = await planLocalTurn(input({ goal }));
    expect(offered).toMatchObject({ kind: 'turn', phase: 'observe' });
    if (offered.kind !== 'turn' || offered.envelope.proposal.kind !== 'plan-proposal') return;
    expect(offered.envelope.proposal.steps).toEqual([
      { tool: 'gimpshop.inspect_image', targetKind: 'none' },
      { tool: 'gimpshop.manage_effect', targetKind: 'document', operation: 'sepia' },
      { tool: 'gimpshop.add_adjustment', targetKind: 'document', operation: 'sharpen' },
    ]);
    // The act extracts its values from the operator's own clause, and the
    // policy admits it only through the approved plan step — exactly like an
    // adjustment clause.
    const act = await planLocalTurn(input({
      goal,
      turn: 3,
      journal: [approvedLocalPlan(), localInspectEntry(2)],
      readResults: [synthesisRead()],
    }));
    expect(act).toMatchObject({
      kind: 'turn',
      phase: 'act',
      envelope: { proposal: {
        kind: 'tool-call',
        tool: 'gimpshop.manage_effect',
        args: { action: 'add', target: 'document', op: 'sepia', params: { amount: 0.8 } },
      } },
    });
    if (act.kind !== 'turn' || act.envelope.proposal.kind !== 'tool-call') return;
    const status = editorStatus();
    const call = { name: act.envelope.proposal.tool, arguments: { ...act.envelope.proposal.args } };
    expect(classifyAgentExecutionCall(call, { activeLayerHandle: 'layer-1', basedOnStatus: status, goal, status }))
      .toMatchObject({ code: 'effect_goal_unproven', disposition: 'rejected' });
    expect(classifyAgentExecutionCall(call, {
      activeLayerHandle: 'layer-1',
      approvedPlanStep: { tool: 'gimpshop.manage_effect', targetKind: 'document', operation: 'sepia' },
      basedOnStatus: status,
      goal,
      status,
    })).toMatchObject({ code: 'allowed_effect', disposition: 'reversible-recipe-auto-executable' });
  });

  it('does not pre-claim context-dependent directions for synthesized steps', async () => {
    // Synthesized plans may repeat or sequence intents whose direction depends
    // on the result of an earlier step. They therefore wait for each act-time
    // observation instead of evaluating every builder against the initial
    // document and risking a direction that later reverses.
    const turn = await planLocalTurn(input({
      goal: 'make it warm and sharpen it',
    }));
    expect(turn).toMatchObject({
      kind: 'turn',
      envelope: { proposal: { kind: 'plan-proposal' } },
    });
    if (turn.kind !== 'turn' || turn.envelope.proposal.kind !== 'plan-proposal') return;
    expect(turn.envelope.proposal.steps).toHaveLength(3);
    expect(turn.planPredictions).toEqual([[], [], []]);
  });
});

describe('planLocalTurn — ADR 0027 synthesized plans', () => {
  it('pins the clause cap to the plan parse bound: clauses + the observe step fit exactly', () => {
    expect(AGENT_LOCAL_PLANNER_SYNTHESIS_MAX_CLAUSES_V1 + 1).toBe(AGENT_PLAN_MAX_STEPS_V1);
  });

  it('synthesizes a plan-proposal for the verified two-clause tie instead of refusing', async () => {
    // "warm it up and sharpen" was the slate's verified refusal: two intents
    // tie on the whole goal. Per-clause each side matches exactly one intent,
    // so the fallback synthesis offers a plan (inert by protocol; ADR 0013).
    const turn = await planLocalTurn(input({ goal: 'make it warm and sharpen it' }));
    expect(turn).toMatchObject({ kind: 'turn', phase: 'observe' });
    if (turn.kind !== 'turn' || turn.envelope.proposal.kind !== 'plan-proposal') return;
    expect(turn.envelope.proposal.steps).toEqual([
      { tool: 'gimpshop.inspect_image', targetKind: 'none' },
      { tool: 'gimpshop.add_adjustment', targetKind: 'document', operation: 'color-temperature' },
      { tool: 'gimpshop.add_adjustment', targetKind: 'document', operation: 'sharpen' },
    ]);
    expect(parseAgentTurnResponseV1(JSON.parse(JSON.stringify(turn.envelope)))).toEqual(turn.envelope);
  });

  it('never overrides a matched single intent or a matched composite recipe', async () => {
    // A uniquely-matched goal keeps the single-intent path even though it
    // contains a clause boundary; synthesis is strictly a fallback.
    const single = await planLocalTurn(input({
      goal: 'Add an exposure adjustment to the whole image with exposure 0.5, please.',
      readResults: [luminanceRead()],
    }));
    expect(single).toMatchObject({
      kind: 'turn',
      envelope: { proposal: { kind: 'tool-call', tool: 'gimpshop.add_adjustment', args: { op: 'exposure' } } },
    });
    const composite = await planLocalTurn(input({ goal: 'Give this a warm vintage look.' }));
    expect(composite).toMatchObject({
      kind: 'turn',
      envelope: { proposal: { kind: 'plan-proposal', steps: [
        { tool: 'gimpshop.inspect_image', targetKind: 'none' },
        { tool: 'gimpshop.manage_effect', targetKind: 'document', operation: 'color-temperature' },
        { tool: 'gimpshop.manage_effect', targetKind: 'document', operation: 'vignette' },
      ] } },
    });
  });

  it('retains both authored adjustments when one whole-goal score would otherwise dominate', async () => {
    const goal =
      'Add a brightness contrast adjustment to the whole image with brightness 0.2 contrast 0.1, then add a sharpen adjustment to the whole image with std dev 0.9.';
    const turn = await planLocalTurn(input({ goal }));
    expect(turn).toMatchObject({
      kind: 'turn',
      envelope: {
        proposal: {
          kind: 'plan-proposal',
          steps: [
            { tool: 'gimpshop.inspect_image', targetKind: 'none' },
            {
              tool: 'gimpshop.add_adjustment',
              targetKind: 'document',
              operation: 'brightness-contrast',
            },
            {
              tool: 'gimpshop.add_adjustment',
              targetKind: 'document',
              operation: 'sharpen',
            },
          ],
        },
      },
    });
  });

  it('refuses complete plus-joined document edits before the higher-ranked adjustment can execute alone', async () => {
    const goal = 'Apply an invert filter to the whole image plus add a brightness contrast adjustment to the whole image with brightness 0.2 and contrast 0.1.';
    const turn = await planLocalTurn(input({ goal, readResults: [luminanceRead()] }));
    expect(turn).toEqual({
      kind: 'refusal',
      reasonCode: 'no-safe-action',
      copy: AGENT_LOCAL_PLANNER_REFUSAL_COPY['no-safe-action'],
    });
  });

  it('keeps a plus-joined brightness-contrast parameter continuation as one direct proposal', async () => {
    const goal = 'Add a brightness contrast adjustment to the whole image with brightness 0.2 plus contrast 0.1.';
    const turn = await planLocalTurn(input({
      goal,
      turn: 2,
      journal: [localInspectEntry(1)],
      readResults: [{
        actionId: 'brightness-contrast-read',
        observationDigest: OBSERVATION_DIGEST,
        documentRevision: 3,
        result: {
          version: 'agent-image-inspection-v1',
          scope: 'document',
          sampleCount: 1024,
          metrics: {
            'luminance-percentiles': { p01: 500, p50: 4000, p99: 9500 },
            contrast: { p01ToP99: 5000 },
          },
          digest: 'b'.repeat(64),
        },
      }],
    }));
    expect(turn).toMatchObject({
      kind: 'turn',
      envelope: {
        proposal: {
          kind: 'tool-call',
          tool: 'gimpshop.add_adjustment',
          args: { action: 'add', target: 'document', op: 'brightness-contrast', params: { brightness: 0.2, contrast: 0.1 } },
        },
      },
    });
  });

  it.each([
    'Apply an invert filter to the whole image plus add a brightness contrast adjustment to the whole image with brightness 0.2 contrast 0.1 then add a sepia effect to the whole image with amount 0.2.',
    'Apply an invert filter to the whole image plus add a brightness contrast adjustment to the whole image with brightness 0.2 contrast 0.1 then crop it.',
  ])('refuses a plus-hidden edit before unsafe or synthesis routing can omit it', async (goal) => {
    expect(await planLocalTurn(input({ goal, readResults: [luminanceRead()] }))).toMatchObject({
      kind: 'refusal',
      reasonCode: 'no-safe-action',
    });
  });

  it('keeps a then-separated invert and brightness-contrast request on the existing reviewed plan route', async () => {
    const turn = await planLocalTurn(input({
      goal: 'Apply an invert filter to the whole image, then add a brightness contrast adjustment to the whole image with brightness 0.2 contrast 0.1.',
      planArmed: true,
    }));
    expect(turn).toMatchObject({
      kind: 'turn',
      envelope: {
        proposal: {
          kind: 'plan-proposal',
          steps: [
            { tool: 'gimpshop.inspect_image', targetKind: 'none' },
            { tool: 'gimpshop.manage_effect', targetKind: 'document', operation: 'invert-perceptual' },
            { tool: 'gimpshop.add_adjustment', targetKind: 'document', operation: 'brightness-contrast' },
          ],
        },
      },
    });
  });

  it('refuses repeated complete adjustment commands instead of selecting the first binding', async () => {
    const goal = 'Add an Exposure adjustment to the whole image with exposure 0.2, then add an Exposure adjustment to the whole image with exposure 0.5.';
    const turn = await planLocalTurn(input({ goal, readResults: [luminanceRead()] }));
    expect(turn).toEqual({
      kind: 'refusal',
      reasonCode: 'no-safe-action',
      copy: AGENT_LOCAL_PLANNER_REFUSAL_COPY['no-safe-action'],
    });
  });

  it.each([
    'Add an Exposure adjustment to the whole image with exposure 0.2 followed by another Exposure adjustment to the whole image with exposure 0.5.',
    'Add an Exposure adjustment to the whole image with exposure 0.2 followed by another Exposure adjustment to the whole image with exposure 0.2.',
    'Add an Exposure adjustment to the whole image with 0.2 exposure followed by another Exposure adjustment to the whole image with exposure 0.5.',
    'Add a clarity effect with amount 0.3 followed by another amount 0.5 and radius 40.',
  ])('refuses repeated numeric bindings within one command instead of selecting its first value', async (goal) => {
    const turn = await planLocalTurn(input({ goal, readResults: [luminanceRead()] }));
    expect(turn).toEqual({
      kind: 'refusal',
      reasonCode: 'no-safe-action',
      copy: AGENT_LOCAL_PLANNER_REFUSAL_COPY['no-safe-action'],
    });
  });

  it.each([
    'Apply an invert filter to the whole image, then apply another invert filter to the whole image.',
    'Add an invert filter to the whole image, then add another invert filter to the whole image.',
    'Use an invert filter to the whole image, then use another invert filter to the whole image.',
  ])('refuses repeated explicit zero-parameter effects instead of selecting the first command', async (goal) => {
    const turn = await planLocalTurn(input({ goal }));
    expect(turn).toEqual({
      kind: 'refusal',
      reasonCode: 'no-safe-action',
      copy: AGENT_LOCAL_PLANNER_REFUSAL_COPY['no-safe-action'],
    });
  });

  it.each([
    'Apply an invert filter to the whole image.',
    'Apply an invert filter to the whole image, in other words invert it.',
  ])('keeps a single explicit invert command and a semantic restatement direct', async (goal) => {
    const turn = await planLocalTurn(input({ goal }));
    expect(turn).toMatchObject({
      kind: 'turn',
      envelope: {
        proposal: {
          kind: 'tool-call',
          tool: 'gimpshop.manage_effect',
          args: { action: 'add', target: 'document', op: 'invert-perceptual', params: {} },
        },
      },
    });
  });

  it.each([
    [
      'brightness-contrast then sharpen',
      'Add a brightness contrast adjustment to the whole image with brightness 0.2 contrast 0.1, then add a sharpen adjustment to the whole image with std dev 0.9.',
      'gimpshop.add_adjustment',
      {
        action: 'add',
        target: 'document',
        op: 'sharpen',
        params: { stdDev: 0.9 },
      },
    ],
    [
      'brightness-contrast then posterize',
      'Add a brightness contrast adjustment to the whole image with brightness 0.2 contrast 0.1, then add a posterize effect to the whole image with levels 4.',
      'gimpshop.manage_effect',
      {
        action: 'add',
        target: 'document',
        op: 'posterize',
        params: { levels: 4 },
      },
    ],
  ] as const)(
    'walks the approved %s compound without completing after its first mutation',
    async (_name, goal, secondTool, secondArgs) => {
      const approved = approvedLocalPlan();
      const readResults: AgentReadResultV1[] = [
        {
          actionId: 'compound-read',
          observationDigest: OBSERVATION_DIGEST,
          documentRevision: 3,
          result: {
            version: 'agent-image-inspection-v1',
            scope: 'document',
            sampleCount: 1024,
            metrics: {
              'luminance-percentiles': { p01: 500, p50: 4000, p99: 9500 },
              contrast: { p01ToP99: 5000 },
              'edge-sharpness': { adjacentRgbDelta: 1200 },
            },
            digest: 'e'.repeat(64),
          },
        },
      ];
      expect(
        await planLocalTurn(input({ goal, turn: 2, journal: [approved] })),
      ).toMatchObject({ kind: 'turn', phase: 'observe' });
      const observed = [approved, localInspectEntry(2)];
      expect(
        await planLocalTurn(
          input({ goal, turn: 3, journal: observed, readResults }),
        ),
      ).toMatchObject({
        kind: 'turn',
        phase: 'act',
        envelope: {
          proposal: {
            kind: 'tool-call',
            args: {
              action: 'add',
              target: 'document',
              op: 'brightness-contrast',
              params: { brightness: 0.2, contrast: 0.1 },
            },
          },
        },
      });
      const afterFirst = [
        ...observed,
        localRecipeMutation('gimpshop.add_adjustment', 3),
      ];
      expect(
        await planLocalTurn(
          input({ goal, turn: 4, journal: afterFirst, readResults }),
        ),
      ).toMatchObject({ kind: 'turn', phase: 'verify' });
      const beforeSecond = [...afterFirst, localVisualReview(4)];
      expect(
        await planLocalTurn(
          input({ goal, turn: 5, journal: beforeSecond, readResults }),
        ),
      ).toMatchObject({
        kind: 'turn',
        phase: 'act',
        envelope: {
          proposal: { kind: 'tool-call', tool: secondTool, args: secondArgs },
        },
      });
      const afterSecond = [...beforeSecond, localRecipeMutation(secondTool, 5)];
      expect(
        await planLocalTurn(
          input({ goal, turn: 6, journal: afterSecond, readResults }),
        ),
      ).toMatchObject({ kind: 'turn', phase: 'verify' });
      expect(
        await planLocalTurn(
          input({
            goal,
            turn: 7,
            journal: [...afterSecond, localVisualReview(6)],
            readResults,
          }),
        ),
      ).toMatchObject({ kind: 'turn', phase: 'complete' });
    },
  );

  it('walks an approved synthesized plan: observe, act each clause in stated order, verify, complete', async () => {
    const goal = 'Warm it up by temperature 0.2 and sharpen with sharpness std dev 0.9.';
    const approved = approvedLocalPlan();
    // Offer first: the plan is the clauses in the order stated.
    const offered = await planLocalTurn(input({ goal }));
    expect(offered).toMatchObject({
      kind: 'turn',
      envelope: { proposal: { kind: 'plan-proposal', steps: [
        { tool: 'gimpshop.inspect_image', targetKind: 'none' },
        { tool: 'gimpshop.add_adjustment', targetKind: 'document', operation: 'color-temperature' },
        { tool: 'gimpshop.add_adjustment', targetKind: 'document', operation: 'sharpen' },
      ] } },
    });
    expect(await planLocalTurn(input({ goal, turn: 2, journal: [approved] }))).toMatchObject({
      kind: 'turn',
      phase: 'observe',
      envelope: { proposal: { kind: 'tool-call', tool: 'gimpshop.inspect_image', args: { scope: 'document', metrics: ['channel-means', 'edge-sharpness'] } } },
    });
    const observed = [approved, localInspectEntry(2)];
    const readResults = [synthesisRead()];
    // Act 1: every argument value comes from the operator's own clause text.
    const act1 = await planLocalTurn(input({ goal, turn: 3, journal: observed, readResults }));
    expect(act1).toMatchObject({
      kind: 'turn',
      phase: 'act',
      envelope: { proposal: {
        kind: 'tool-call',
        tool: 'gimpshop.add_adjustment',
        args: { action: 'add', target: 'document', op: 'color-temperature', params: { temperature: 0.2 } },
      } },
    });
    if (act1.kind === 'turn') {
      const parsed = parseAgentOutcomeExpectationV1(act1.envelope.expectation);
      expect(parsed.ok).toBe(true);
      if (parsed.ok) {
        expect(parsed.expectation.assertions).toEqual([
          { metric: 'channel-mean-red', comparator: 'increase', rangeBp: [1, 4000] },
          { metric: 'channel-mean-blue', comparator: 'decrease', rangeBp: [1, 4000] },
        ]);
      }
    }
    const afterFirst = [...observed, localRecipeMutation('gimpshop.add_adjustment', 3)];
    expect(await planLocalTurn(input({ goal, turn: 4, journal: afterFirst, readResults }))).toMatchObject({
      kind: 'turn', phase: 'verify', envelope: { proposal: { kind: 'visual-check', reasonCode: 'verify-result' } },
    });
    const beforeSecond = [...afterFirst, localVisualReview(4)];
    const act2 = await planLocalTurn(input({ goal, turn: 5, journal: beforeSecond, readResults }));
    expect(act2).toMatchObject({
      kind: 'turn',
      phase: 'act',
      envelope: { proposal: {
        kind: 'tool-call',
        tool: 'gimpshop.add_adjustment',
        args: { action: 'add', target: 'document', op: 'sharpen', params: { stdDev: 0.9 } },
      } },
    });
    if (act2.kind === 'turn') {
      const parsed = parseAgentOutcomeExpectationV1(act2.envelope.expectation);
      expect(parsed.ok).toBe(true);
      if (parsed.ok) {
        expect(parsed.expectation.assertions).toEqual([
          { metric: 'edge-sharpness-adjacent-rgb-delta', comparator: 'increase', rangeBp: [1, 8800] },
        ]);
      }
    }
    const afterSecond = [...beforeSecond, localRecipeMutation('gimpshop.add_adjustment', 5)];
    expect(await planLocalTurn(input({ goal, turn: 6, journal: afterSecond, readResults }))).toMatchObject({
      kind: 'turn', phase: 'verify', envelope: { proposal: { kind: 'visual-check' } },
    });
    expect(await planLocalTurn(input({ goal, turn: 7, journal: [...afterSecond, localVisualReview(6)], readResults }))).toMatchObject({
      kind: 'turn', phase: 'complete', envelope: { proposal: { kind: 'finish', outcomeCode: 'completed' } },
    });
  });

  it('emits synthesized acts the unchanged execution policy admits only via the approved plan step', async () => {
    const goal = 'Warm it up by temperature 0.2 and sharpen with sharpness std dev 0.9.';
    const turn = await planLocalTurn(input({
      goal,
      turn: 3,
      journal: [approvedLocalPlan(), localInspectEntry(2)],
      readResults: [synthesisRead()],
    }));
    expect(turn.kind).toBe('turn');
    if (turn.kind !== 'turn' || turn.envelope.proposal.kind !== 'tool-call') return;
    const status = editorStatus();
    const call = { name: turn.envelope.proposal.tool, arguments: { ...turn.envelope.proposal.args } };
    // Without the approved-plan channel the byte-unchanged policy still
    // demands the full explicit command phrasing: synthesis itself grants
    // nothing at execution time.
    expect(classifyAgentExecutionCall(call, { activeLayerHandle: 'layer-1', basedOnStatus: status, goal, status }))
      .toMatchObject({ code: 'adjustment_goal_unproven', disposition: 'rejected' });
    // Under the operator-approved ADR 0021 plan step — the exact channel a
    // composite recipe step already executes through — the same call is
    // admitted, with every value still extracted from the operator's clause.
    const policy = classifyAgentExecutionCall(call, {
      activeLayerHandle: 'layer-1',
      approvedPlanStep: { tool: 'gimpshop.add_adjustment', targetKind: 'document', operation: 'color-temperature' },
      basedOnStatus: status,
      goal,
      status,
    });
    expect(policy).toMatchObject({ code: 'allowed_adjustment', disposition: 'reversible-recipe-auto-executable' });
  });

  it('requires the same journalled plan decision as a composite: absent or declined refuses honestly', async () => {
    const goal = 'make it warm and sharpen it';
    expect(await planLocalTurn(input({ goal, turn: 2 }))).toEqual({
      kind: 'refusal',
      reasonCode: 'plan-approval-missing',
      copy: AGENT_LOCAL_PLANNER_REFUSAL_COPY['plan-approval-missing'],
    });
    const declined = journalEntry({
      actionId: 'local-planner-t1-declined-plan', kind: 'proposal', tool: 'none', outcome: 'rejected', sideEffect: 'none', summaryCode: 'proposed',
    });
    expect(await planLocalTurn(input({ goal, turn: 2, journal: [declined] }))).toEqual({
      kind: 'refusal',
      reasonCode: 'plan-declined',
      copy: AGENT_LOCAL_PLANNER_REFUSAL_COPY['plan-declined'],
    });
  });

  it('refuses an ambiguous clause with the honest new code when NO clause is supported', async () => {
    // Clause 1 ties two intents and clause 2 matches nothing, so zero clauses
    // are supported: partition does not apply and the ADR 0027 synthesis
    // diagnosis stands unchanged, naming the operator's own clause.
    const turn = await planLocalTurn(input({ goal: 'Brighten the warm tones, make it glowing.' }));
    expect(turn).toEqual({
      kind: 'refusal',
      reasonCode: 'goal-clause-ambiguous',
      copy: AGENT_LOCAL_PLANNER_REFUSAL_COPY['goal-clause-ambiguous'],
      detail: 'Brighten the warm tones',
    });
  });

  it('refuses more clauses than one plan can hold with the honest cap code', async () => {
    const turn = await planLocalTurn(input({
      goal: 'Warm it, sharpen it, warm it, sharpen it, warm it, sharpen it, warm it, sharpen it.',
    }));
    expect(turn).toEqual({
      kind: 'refusal',
      reasonCode: 'goal-too-many-steps',
      copy: AGENT_LOCAL_PLANNER_REFUSAL_COPY['goal-too-many-steps'],
    });
  });

  it('falls back to the original whole-goal diagnosis when NO clause matches anything', async () => {
    // Neither clause matches an intent, so partition does not apply either
    // and the original whole-goal refusal stands — never a wrong new code.
    const turn = await planLocalTurn(input({ goal: 'Make it glow and pop' }));
    expect(turn).toEqual({
      kind: 'refusal',
      reasonCode: 'goal-unmatched',
      copy: AGENT_LOCAL_PLANNER_REFUSAL_COPY['goal-unmatched'],
    });
  });
});

describe('planLocalTurn — ADR 0024 amendment: partition, not veto', () => {
  const mixedGoal = 'Warm it up by temperature 0.2 and crop it square.';

  it('plans the supported clauses of a mixed goal and carries the unsafe remainder beside the envelope', async () => {
    // Yesterday this goal refused wholesale: 'crop' anywhere vetoed the warm
    // clause the planner serves. The amendment partitions instead.
    const turn = await planLocalTurn(input({ goal: mixedGoal }));
    expect(turn).toMatchObject({ kind: 'turn', phase: 'observe' });
    if (turn.kind !== 'turn' || turn.envelope.proposal.kind !== 'plan-proposal') return;
    // Steps are the supported clauses only, behind the ADR 0025 baseline
    // observe step. The unsafe clause is NEVER a step.
    expect(turn.envelope.proposal.steps).toEqual([
      { tool: 'gimpshop.inspect_image', targetKind: 'none' },
      { tool: 'gimpshop.add_adjustment', targetKind: 'document', operation: 'color-temperature' },
    ]);
    // The machine-readable remainder: operator-authored text spans plus a
    // closed per-clause reason code, display-only.
    expect(turn.unservedClauses).toEqual([{ text: 'crop it square', reason: 'unsafe-term:crop' }]);
    // The remainder rides BESIDE the envelope like localIntent — never inside
    // it, so the closed wire grammar is byte-unchanged (no version bump).
    expect(Object.prototype.hasOwnProperty.call(turn.envelope, 'unservedClauses')).toBe(false);
    expect(parseAgentTurnResponseV1(JSON.parse(JSON.stringify(turn.envelope)))).toEqual(turn.envelope);
  });

  it('lists unmatched and ambiguous clauses in the remainder with their own reasons', async () => {
    const turn = await planLocalTurn(input({ goal: 'Brighten the warm tones, make it glowing, sharpen it.' }));
    expect(turn).toMatchObject({ kind: 'turn', phase: 'observe' });
    if (turn.kind !== 'turn' || turn.envelope.proposal.kind !== 'plan-proposal') return;
    expect(turn.envelope.proposal.steps).toEqual([
      { tool: 'gimpshop.inspect_image', targetKind: 'none' },
      { tool: 'gimpshop.add_adjustment', targetKind: 'document', operation: 'sharpen' },
    ]);
    expect(turn.unservedClauses).toEqual([
      { text: 'Brighten the warm tones', reason: 'ambiguous' },
      { text: 'make it glowing', reason: 'unmatched' },
    ]);
  });

  it('walks an approved partitioned plan to completion without ever touching the unsafe clause', async () => {
    const approved = approvedLocalPlan();
    // The same journalled human plan decision gates a partitioned plan.
    expect(await planLocalTurn(input({ goal: mixedGoal, turn: 2 }))).toEqual({
      kind: 'refusal',
      reasonCode: 'plan-approval-missing',
      copy: AGENT_LOCAL_PLANNER_REFUSAL_COPY['plan-approval-missing'],
    });
    // Approved: baseline observe first (color-temperature needs channel means).
    expect(await planLocalTurn(input({ goal: mixedGoal, turn: 2, journal: [approved] }))).toMatchObject({
      kind: 'turn',
      phase: 'observe',
      envelope: { proposal: { kind: 'tool-call', tool: 'gimpshop.inspect_image', args: { scope: 'document', metrics: ['channel-means'] } } },
    });
    const observed = [approved, localInspectEntry(2)];
    const readResults = [synthesisRead()];
    // Act: every argument value comes from the operator's own supported clause.
    const act = await planLocalTurn(input({ goal: mixedGoal, turn: 3, journal: observed, readResults }));
    expect(act).toMatchObject({
      kind: 'turn',
      phase: 'act',
      envelope: { proposal: {
        kind: 'tool-call',
        tool: 'gimpshop.add_adjustment',
        args: { action: 'add', target: 'document', op: 'color-temperature', params: { temperature: 0.2 } },
      } },
    });
    const afterAct = [...observed, localRecipeMutation('gimpshop.add_adjustment', 3)];
    expect(await planLocalTurn(input({ goal: mixedGoal, turn: 4, journal: afterAct, readResults }))).toMatchObject({
      kind: 'turn', phase: 'verify', envelope: { proposal: { kind: 'visual-check', reasonCode: 'verify-result' } },
    });
    // Complete after the ONE supported step: the run finishes without any
    // crop-shaped proposal ever existing. Nothing new executes.
    const done = await planLocalTurn(input({ goal: mixedGoal, turn: 5, journal: [...afterAct, localVisualReview(4)], readResults }));
    expect(done).toMatchObject({
      kind: 'turn', phase: 'complete', envelope: { proposal: { kind: 'finish', outcomeCode: 'completed' } },
    });
  });

  it('honours a declined partitioned plan exactly like any other plan', async () => {
    const declined = journalEntry({
      actionId: 'local-planner-t1-declined-plan', kind: 'proposal', tool: 'none', outcome: 'rejected', sideEffect: 'none', summaryCode: 'proposed',
    });
    expect(await planLocalTurn(input({ goal: mixedGoal, turn: 2, journal: [declined] }))).toEqual({
      kind: 'refusal',
      reasonCode: 'plan-declined',
      copy: AGENT_LOCAL_PLANNER_REFUSAL_COPY['plan-declined'],
    });
  });

  it('keeps the whole-goal veto byte-identical when ZERO clauses are supported', async () => {
    // Single unsafe clause: partition cannot apply.
    expect(await planLocalTurn(input({ goal: 'Delete the watermark text.' }))).toEqual({
      kind: 'refusal',
      reasonCode: 'goal-unsafe-for-local-planner',
      copy: AGENT_LOCAL_PLANNER_REFUSAL_COPY['goal-unsafe-for-local-planner'],
    });
    // Multi-clause, all unsafe: still the honest whole-goal veto.
    expect(await planLocalTurn(input({ goal: 'Crop it square and export the file.' }))).toEqual({
      kind: 'refusal',
      reasonCode: 'goal-unsafe-for-local-planner',
      copy: AGENT_LOCAL_PLANNER_REFUSAL_COPY['goal-unsafe-for-local-planner'],
    });
  });

  it('never attaches a remainder to a fully-supported or single-intent turn', async () => {
    // Fully-supported multi-clause goal: the ADR 0027 synthesis path,
    // byte-identical to before the amendment — no remainder field at all.
    const synthesized = await planLocalTurn(input({
      goal: 'Warm it up by temperature 0.2 and sharpen with sharpness std dev 0.9.',
    }));
    expect(synthesized.kind).toBe('turn');
    if (synthesized.kind === 'turn') {
      expect(Object.prototype.hasOwnProperty.call(synthesized, 'unservedClauses')).toBe(false);
    }
    // Single-intent path untouched.
    const single = await planLocalTurn(input({ readResults: [luminanceRead()] }));
    expect(single.kind).toBe('turn');
    if (single.kind === 'turn') {
      expect(Object.prototype.hasOwnProperty.call(single, 'unservedClauses')).toBe(false);
    }
  });

  it('still refuses honestly when the supported clauses alone exceed the plan cap', async () => {
    const goal = `${Array.from({ length: 8 }, (_, index) => (index % 2 === 0 ? 'warm it' : 'sharpen it')).join(', ')}, crop it`;
    expect(await planLocalTurn(input({ goal }))).toEqual({
      kind: 'refusal',
      reasonCode: 'goal-too-many-steps',
      copy: AGENT_LOCAL_PLANNER_REFUSAL_COPY['goal-too-many-steps'],
    });
  });

  it('is deterministic: identical mixed goals yield identical turns including the remainder', async () => {
    const first = await planLocalTurn(input({ goal: mixedGoal }));
    const second = await planLocalTurn(input({ goal: mixedGoal }));
    expect(JSON.parse(JSON.stringify(second))).toEqual(JSON.parse(JSON.stringify(first)));
    if (first.kind === 'turn') expect(Object.isFrozen(first.unservedClauses)).toBe(true);
  });
});

describe('run source resolution and telemetry facts', () => {
  it('defaults to the local planner only when the companion is unavailable', () => {
    expect(resolveAgentRunSourceV1('auto', true)).toBe('gemini');
    expect(resolveAgentRunSourceV1('auto', false)).toBe(AGENT_LOCAL_PLANNER_SOURCE);
    expect(resolveAgentRunSourceV1('gemini', false)).toBe('gemini');
    expect(resolveAgentRunSourceV1(AGENT_LOCAL_PLANNER_SOURCE, true)).toBe(AGENT_LOCAL_PLANNER_SOURCE);
  });

  it('never resolves auto to a browser provider, whatever the companion reports', () => {
    // ADR 0046. A browser-provider turn sends the goal off-device and spends the
    // operator's own key, so it must be reachable only by naming it. Companion
    // readiness is the auto arm's only input and can never select one of these.
    for (const companionReady of [true, false]) {
      expect(AGENT_BROWSER_PROVIDER_SOURCES_V1)
        .not.toContain(resolveAgentRunSourceV1('auto', companionReady));
    }
  });

  it('honours an explicit browser-provider choice and classifies it as one', () => {
    for (const source of AGENT_BROWSER_PROVIDER_SOURCES_V1) {
      expect(resolveAgentRunSourceV1(source, false)).toBe(source);
      expect(resolveAgentRunSourceV1(source, true)).toBe(source);
      expect(isAgentBrowserProviderSourceV1(source)).toBe(true);
    }
    // The loopback companion / hosted route holds no key of the operator's, so
    // it is deliberately NOT one of these.
    expect(isAgentBrowserProviderSourceV1('gemini')).toBe(false);
    expect(isAgentBrowserProviderSourceV1(AGENT_LOCAL_PLANNER_SOURCE)).toBe(false);
  });

  it('records zero provider requests and zero latency samples for a run that never dispatches', () => {
    // The workspace only calls providerRequestStarted/Settled on the Gemini
    // dispatch path; a local-planner run never does, so its telemetry summary
    // must show zero provider requests and no latency samples.
    const recorder = createAgentRunTelemetry({ now: () => 1_000 });
    recorder.observeJournal([
      { turn: 1, outcome: 'ok', sideEffect: 'none' },
      { turn: 2, outcome: 'ok', sideEffect: 'mutation' },
      { turn: 3, outcome: 'ok', sideEffect: 'visual-observation' },
    ]);
    const summary = recorder.summary();
    expect(summary.provider.requestCount).toBe(0);
    expect(summary.provider.recentLatenciesMs).toEqual([]);
    expect(summary.provider.lastLatencyMs).toBeNull();
    expect(summary.provider.totalLatencyMs).toBe(0);
  });
});

/* ------------------------------------------------------------------ *
 * CR2 — direction-only shipped-preset routing
 * ------------------------------------------------------------------ */

/** A declined plan-card decision, in the shape `localPlanDecision` reads. */
function declinedLocalPlan(): AgentJournalEntryV1 {
  return journalEntry({
    actionId: 'local-planner-t1-declined-plan',
    kind: 'proposal',
    tool: 'none',
    outcome: 'rejected',
    sideEffect: 'none',
    summaryCode: 'proposed',
  });
}

/** A baseline read covering every group the twelve routed presets observe. */
function routedPresetRead(): AgentReadResultV1 {
  return {
    actionId: 'read-routed-preset',
    observationDigest: OBSERVATION_DIGEST,
    documentRevision: 3,
    result: {
      version: 'agent-image-inspection-v1',
      scope: 'document',
      sampleCount: 1024,
      metrics: {
        'channel-means': { red: 6000, green: 5000, blue: 4500 },
        'luminance-percentiles': { p01: 100, p50: 4000, p99: 9500 },
        contrast: { p01ToP99: 5000 },
        'edge-sharpness': { adjacentRgbDelta: 1200 },
      },
      digest: 'f'.repeat(64),
    },
  };
}

/** One goal per pinned CR2 rule: goal → preset id → declared plan operation. */
const CR2_ROUTED_GOALS: readonly (readonly [string, AgentPlanPresetIdV1, AgentToolNameV1, string])[] = [
  ['Make it a little warmer.', 'warm-subtle', 'gimpshop.add_adjustment', 'color-temperature'],
  ['warm this up', 'warm-subtle', 'gimpshop.add_adjustment', 'color-temperature'],
  ['Cool it down.', 'cool-subtle', 'gimpshop.add_adjustment', 'color-temperature'],
  ['Make it a little brighter.', 'brighten-subtle', 'gimpshop.add_adjustment', 'brightness-contrast'],
  ['Make it a little darker.', 'darken-subtle', 'gimpshop.add_adjustment', 'brightness-contrast'],
  ['Add punchy contrast.', 'contrast-punchy', 'gimpshop.add_adjustment', 'brightness-contrast'],
  ['Add more contrast.', 'contrast-subtle', 'gimpshop.add_adjustment', 'brightness-contrast'],
  ['Raise exposure a little.', 'exposure-brighten', 'gimpshop.add_adjustment', 'exposure'],
  ['Lower the exposure a little.', 'exposure-darken', 'gimpshop.add_adjustment', 'exposure'],
  ['Make it sharper.', 'sharpen-crisp', 'gimpshop.add_adjustment', 'sharpen'],
  ['Add more sharpness.', 'sharpen-crisp', 'gimpshop.add_adjustment', 'sharpen'],
  ['Add a touch of vignette.', 'vignette-subtle', 'gimpshop.manage_effect', 'vignette'],
  ['Add a little clarity.', 'clarity-boost', 'gimpshop.manage_effect', 'clarity'],
  ['Reduce clarity a little.', 'soften-subtle', 'gimpshop.manage_effect', 'clarity'],
] as const;

describe('planLocalTurn — CR2 direction-only shipped presets', () => {
  it('offers a two-row preset plan for every routed goal without Plan Mode armed', async () => {
    for (const [goal, presetId, tool, operation] of CR2_ROUTED_GOALS) {
      const turn = await planLocalTurn(input({ goal }));
      expect(`${goal}:${turn.kind}`).toBe(`${goal}:turn`);
      if (turn.kind !== 'turn') continue;
      // Inert by protocol: a plan proposal executes nothing and consumes no
      // budget. It is offered even though `planArmed` was never set.
      expect(turn.phase).toBe('observe');
      expect(turn.envelope.proposal).toEqual({
        kind: 'plan-proposal',
        steps: [
          { tool: 'gimpshop.inspect_image', targetKind: 'none' },
          { tool, targetKind: 'document', operation, presetId },
        ],
      });
      // The wire parser admits the `presetId` key on a plan step (ADR 0034).
      expect(parseAgentTurnResponseV1(JSON.parse(JSON.stringify(turn.envelope)))).toEqual(turn.envelope);
      // No mutation, and no model narration field, rides the offer.
      expect(Object.prototype.hasOwnProperty.call(turn.envelope, 'intent')).toBe(false);
    }
  });

  it('derives the baseline read from the routed preset’s own template, never the intent’s groups', async () => {
    // `adjust-vignette` ships `inspectionGroups: []` on purpose, but the
    // `vignette-subtle` PRESET carries a real `luminance-p50` template. The
    // group must come from the template — substituting an unrelated metric to
    // satisfy the two-row plan minimum is exactly what this pins against.
    expect(AGENT_LOCAL_PLANNER_INTENTS_V1.find((entry) => entry.id === 'adjust-vignette')?.inspectionGroups)
      .toEqual([]);
    const offered = await planLocalTurn(input({ goal: 'Add a touch of vignette.' }));
    expect(offered.kind).toBe('turn');
    if (offered.kind !== 'turn' || offered.envelope.proposal.kind !== 'plan-proposal') return;
    expect(offered.envelope.proposal.steps[0]).toEqual({ tool: 'gimpshop.inspect_image', targetKind: 'none' });
    expect(offered.planPredictions).toEqual([[], [{ metric: 'luminance-p50', sign: -1 }]]);

    const observe = await planLocalTurn(input({
      goal: 'Add a touch of vignette.',
      turn: 2,
      journal: [approvedLocalPlan()],
    }));
    expect(observe).toMatchObject({
      kind: 'turn',
      phase: 'observe',
      envelope: { proposal: {
        kind: 'tool-call',
        tool: 'gimpshop.inspect_image',
        args: { scope: 'document', metrics: ['luminance-percentiles'] },
      } },
    });
  });

  it('acts with the exact shipped preset values after approval, once', async () => {
    const goal = 'Make it a little warmer.';
    const act = await planLocalTurn(input({
      goal,
      turn: 3,
      journal: [approvedLocalPlan(), localInspectEntry(2)],
      readResults: [routedPresetRead()],
    }));
    expect(act).toMatchObject({
      kind: 'turn',
      phase: 'act',
      envelope: { proposal: {
        kind: 'tool-call',
        tool: 'gimpshop.add_adjustment',
        // The repository's own audited constants; the planner authored none.
        args: { action: 'add', target: 'document', op: 'color-temperature', params: { temperature: 0.18, tint: 0.04 } },
      } },
    });
    if (act.kind !== 'turn' || act.envelope.proposal.kind !== 'tool-call') return;
    // The act is byte-identical to what the plan card displayed and to what
    // preset admission would pin it to.
    const admitted = admitAgentPresetPlanStepV1(
      { tool: 'gimpshop.add_adjustment', targetKind: 'document', operation: 'color-temperature', presetId: 'warm-subtle' },
      goal,
    );
    expect(admitted.ok).toBe(true);
    if (!admitted.ok) return;
    expect(agentPresetPlanActMatchesV1(
      admitted.resolution,
      act.envelope.proposal.tool,
      act.envelope.proposal.args,
      'layer-1',
    )).toBe(true);
  });

  it('executes a routed ADJUSTMENT only through the approved plan step', async () => {
    const goal = 'Make it a little warmer.';
    const act = await planLocalTurn(input({
      goal,
      turn: 3,
      journal: [approvedLocalPlan(), localInspectEntry(2)],
      readResults: [routedPresetRead()],
    }));
    if (act.kind !== 'turn' || act.envelope.proposal.kind !== 'tool-call') throw new Error('expected an act');
    const status = editorStatus();
    const call = { name: act.envelope.proposal.tool, arguments: { ...act.envelope.proposal.args } };
    // Without the approved plan step the values are not proven by the goal
    // text — the operator typed no number — so the policy refuses.
    expect(classifyAgentExecutionCall(call, { activeLayerHandle: 'layer-1', basedOnStatus: status, goal, status }))
      .toMatchObject({ disposition: 'rejected' });
    expect(classifyAgentExecutionCall(call, {
      activeLayerHandle: 'layer-1',
      approvedPlanStep: { tool: 'gimpshop.add_adjustment', targetKind: 'document', operation: 'color-temperature' },
      basedOnStatus: status,
      goal,
      status,
    })).toMatchObject({ disposition: 'reversible-recipe-auto-executable' });
  });

  it('executes a routed EFFECT only through the approved plan step’s effect waiver', async () => {
    // The three effect routes land on `classifyManageEffectCall`'s
    // `planProvesEffect` waiver, not the adjustment one; an unplanned add
    // refuses `effect_goal_unproven` because no registry parameter is bound in
    // the goal text.
    const goal = 'Add a touch of vignette.';
    const act = await planLocalTurn(input({
      goal,
      turn: 3,
      journal: [approvedLocalPlan(), localInspectEntry(2)],
      readResults: [routedPresetRead()],
    }));
    if (act.kind !== 'turn' || act.envelope.proposal.kind !== 'tool-call') throw new Error('expected an act');
    expect(act.envelope.proposal.args).toMatchObject({ op: 'vignette', params: { amount: -0.3, feather: 0.6 } });
    const status = editorStatus();
    const call = { name: act.envelope.proposal.tool, arguments: { ...act.envelope.proposal.args } };
    expect(classifyAgentExecutionCall(call, { activeLayerHandle: 'layer-1', basedOnStatus: status, goal, status }))
      .toMatchObject({ code: 'effect_goal_unproven', disposition: 'rejected' });
    expect(classifyAgentExecutionCall(call, {
      activeLayerHandle: 'layer-1',
      approvedPlanStep: { tool: 'gimpshop.manage_effect', targetKind: 'document', operation: 'vignette' },
      basedOnStatus: status,
      goal,
      status,
    })).toMatchObject({ code: 'allowed_effect', disposition: 'reversible-recipe-auto-executable' });
  });

  it('cannot be revived by the ordinary funnel after the plan is declined', async () => {
    const declined = await planLocalTurn(input({
      goal: 'Make it a little warmer.',
      turn: 2,
      journal: [declinedLocalPlan()],
      readResults: [routedPresetRead()],
    }));
    expect(declined.kind).toBe('refusal');
    if (declined.kind === 'refusal') expect(declined.reasonCode).toBe('plan-declined');
  });

  it('keeps every existing refusal a refusal', async () => {
    // Bare `exposure` states no direction, so it stays incomplete — the §3.2
    // table says so explicitly, and direction is the whole of CR2's grammar.
    const bare = await planLocalTurn(
      input({ goal: 'Add an exposure adjustment to the whole image.', readResults: [luminanceRead()] }),
    );
    expect(bare.kind).toBe('refusal');
    if (bare.kind === 'refusal') expect(bare.reasonCode).toBe('no-safe-action');

    for (const [goal, expected] of [
      // A stated-but-unusable number is never replaced by a shipped one.
      ['Make it warmer 500.', 'no-safe-action'],
      ['Make it warmer, temperature is', 'no-safe-action'],
      // Direction-free vibrance: no honest metric, therefore no route.
      ['Make it more vivid.', 'no-safe-action'],
      // Region prose never becomes a whole-document preset.
      ['warm only the background', 'no-safe-action'],
      ['clarity on the subject', 'no-safe-action'],
      // Conflicting and reversed direction.
      ['Make it warmer and cooler.', 'no-safe-action'],
      ['warmer but less warm', 'no-safe-action'],
      // Unknown content residue does not disappear into a preset.
      ['Make it warmer, temperature banana.', 'no-safe-action'],
    ] as const) {
      const turn = await planLocalTurn(input({ goal, readResults: [routedPresetRead()] }));
      expect(`${goal}:${turn.kind === 'refusal' ? turn.reasonCode : 'turn'}`).toBe(`${goal}:${expected}`);
    }

    // Negated and spatially unsafe goals keep their own distinct refusals.
    const negated = await planLocalTurn(input({ goal: 'Do not make it warmer.', readResults: [routedPresetRead()] }));
    expect(negated.kind).toBe('refusal');
    if (negated.kind === 'refusal') expect(negated.reasonCode).toBe('no-safe-action');
    const spatial = await planLocalTurn(input({ goal: 'sharpen the face', readResults: [routedPresetRead()] }));
    expect(spatial.kind).toBe('refusal');
    if (spatial.kind === 'refusal') expect(spatial.reasonCode).toBe('no-safe-action');
  });

  it('gives no preset and no relief to a multi-mutation synthesized plan', async () => {
    const turn = await planLocalTurn(input({ goal: 'make it warm and sharpen it' }));
    expect(turn.kind).toBe('turn');
    if (turn.kind !== 'turn' || turn.envelope.proposal.kind !== 'plan-proposal') return;
    expect(turn.envelope.proposal.steps).toEqual([
      { tool: 'gimpshop.inspect_image', targetKind: 'none' },
      { tool: 'gimpshop.add_adjustment', targetKind: 'document', operation: 'color-temperature' },
      { tool: 'gimpshop.add_adjustment', targetKind: 'document', operation: 'sharpen' },
    ]);
    for (const step of turn.envelope.proposal.steps) {
      expect(Object.prototype.hasOwnProperty.call(step, 'presetId')).toBe(false);
    }
    // No run receives more than one preset-backed mutation: every routed plan
    // above carries exactly one mutation row.
    for (const [goal] of CR2_ROUTED_GOALS) {
      const routed = await planLocalTurn(input({ goal }));
      if (routed.kind !== 'turn' || routed.envelope.proposal.kind !== 'plan-proposal') continue;
      expect(routed.envelope.proposal.steps.filter((step) => 'presetId' in step)).toHaveLength(1);
    }
  });

  it('keeps a complete typed command on its existing direct path', async () => {
    // Direct construction has precedence even when the text also carries a
    // sign word: the values stay the operator's own.
    const direct = await planLocalTurn(input({
      goal: 'Make it warmer with temperature 0.2.',
      turn: 2,
      readResults: [routedPresetRead()],
    }));
    expect(direct).toMatchObject({
      kind: 'turn',
      phase: 'act',
      envelope: { proposal: {
        kind: 'tool-call',
        tool: 'gimpshop.add_adjustment',
        args: { op: 'color-temperature', params: { temperature: 0.2 } },
      } },
    });
    if (direct.kind !== 'turn' || direct.envelope.proposal.kind !== 'tool-call') return;
    expect(Object.prototype.hasOwnProperty.call(direct.envelope.proposal.args, 'presetId')).toBe(false);
  });

  it('keeps the full warm-vintage composite ahead of the standalone warm route', async () => {
    const composite = await planLocalTurn(input({ goal: 'Give this a warm vintage look.' }));
    expect(composite).toMatchObject({
      kind: 'turn',
      envelope: { proposal: { kind: 'plan-proposal', steps: [
        { tool: 'gimpshop.inspect_image', targetKind: 'none' },
        { tool: 'gimpshop.manage_effect', targetKind: 'document', operation: 'color-temperature' },
        { tool: 'gimpshop.manage_effect', targetKind: 'document', operation: 'vignette' },
      ] } },
    });
    // `warm sharpen photo` still ties two intents and stays ambiguous.
    const ambiguous = await planLocalTurn(input({ goal: 'warm sharpen photo' }));
    expect(ambiguous.kind).toBe('refusal');
    if (ambiguous.kind === 'refusal') expect(ambiguous.reasonCode).toBe('goal-ambiguous');
  });
});

/**
 * CR7 / ADR 0073 — the reviewed-region route.
 *
 * The route is the planner's recognition step and nothing more: it answers
 * "is this the reviewed-region composite?" with an inert plan or with null.
 * Every case below is about what it REFUSES, because the one thing this
 * function must never do is hand a plan to a seat, a tool, or a target that
 * the composite was not designed for.
 */
describe('agentReviewedRegionLocalRouteV1', () => {
  const SELECTION = Object.freeze({
    width: 20,
    height: 20,
    digest: 'a8:20x20:400:1:2',
    coverageBps: 2500,
    provenance: 'current-selection' as const,
  });

  const ARGS = Object.freeze({
    action: 'add',
    target: 'layer',
    layer: 'layer-1',
    op: 'exposure',
    params: { exposure: 0.4 },
  });

  function route(overrides: Record<string, unknown> = {}) {
    return agentReviewedRegionLocalRouteV1({
      runSource: AGENT_LOCAL_PLANNER_SOURCE,
      tool: 'gimpshop.add_adjustment',
      args: ARGS,
      documentId: 'doc-id',
      basedOnRevision: 4,
      canvasGeneration: 1,
      activeLayerHandle: 'layer-1',
      selection: SELECTION,
      ...overrides,
    } as Parameters<typeof agentReviewedRegionLocalRouteV1>[0]);
  }

  it('compiles the inert plan and the step proof for the keyless seat', () => {
    const compiled = route();
    expect(compiled).not.toBeNull();
    expect(isMintedSelectionScopedAdjustmentPlanV1(compiled!.plan)).toBe(true);
    expect(compiled!.plan.historyCost).toBe(3);
    expect(compiled!.plan.steps).toEqual([
      'duplicate-active-raster',
      'add-mask-from-reviewed-selection',
      'add-adjustment-to-duplicate',
    ]);
    expect(compiled!.approvedPlanStep).toEqual({
      tool: 'gimpshop.add_adjustment',
      targetKind: 'active-layer',
      operation: 'exposure',
    });
  });

  it('refuses every seat but the keyless planner', () => {
    // The companion build's default is `'gemini'`, which is exactly why this
    // reads the live source instead of the plan's own literal.
    for (const runSource of ['gemini', 'openai-browser', 'gemini-browser'] as const) {
      expect(route({ runSource }), runSource).toBeNull();
    }
  });

  it('refuses another tool and another action', () => {
    expect(route({ tool: 'gimpshop.manage_effect' })).toBeNull();
    expect(route({ args: { ...ARGS, action: 'remove' } })).toBeNull();
  });

  /*
    The shipped lexicon builds every `add_adjustment` proposal with
    `target: 'document'` — there is no layer-target arm in it at all. Scoping a
    whole-image request to the reviewed region IS the composite, so the route
    rebinds that one field to the active raster and leaves op, params and
    opacity exactly as the goal text bound them.
  */
  it('rebinds a document-target proposal to the active raster, and nothing else', () => {
    const compiled = route({ args: { action: 'add', target: 'document', op: 'exposure', params: { exposure: 0.4 } } })!;
    expect(compiled).not.toBeNull();
    expect(compiled.adjustment).toMatchObject({
      action: 'add',
      target: 'layer',
      layer: 'layer-1',
      op: 'exposure',
      params: { exposure: 0.4 },
    });
    expect(compiled.callArguments).toEqual({
      action: 'add',
      target: 'layer',
      layer: 'layer-1',
      op: 'exposure',
      params: { exposure: 0.4 },
    });
    // The compiled call is what the plan admits, so policy and executor are
    // asked about the same thing.
    expect(selectionScopedAdjustmentPlanAdmitsCallV1(compiled.plan, compiled.adjustment)).toBe(true);
  });

  it('refuses a call aimed at a layer that is not the active one', () => {
    expect(route({ args: { ...ARGS, layer: 'layer-2' } })).toBeNull();
    expect(route({ activeLayerHandle: 'layer-2' })).toBeNull();
    expect(route({ activeLayerHandle: '' })).toBeNull();
  });

  it('refuses a region at either end of the coverage range', () => {
    expect(route({ selection: { ...SELECTION, coverageBps: 0 } })).toBeNull();
    expect(route({ selection: { ...SELECTION, coverageBps: 10_000 } })).toBeNull();
  });

  it('mints a plan that only admits the exact call it was compiled for', () => {
    const compiled = route()!;
    expect(selectionScopedAdjustmentPlanAdmitsCallV1(compiled.plan, compiled.adjustment)).toBe(true);
    expect(selectionScopedAdjustmentPlanAdmitsCallV1(compiled.plan, {
      ...compiled.adjustment,
      params: { exposure: 0.9 },
    })).toBe(false);
  });
});
