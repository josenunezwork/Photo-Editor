import { describe, expect, it } from 'vitest';

import { OUTCOME_TOOL_MAP } from '@/ui/automation/agentRun/workspace/outcomeProjection';
import { AI_TREATMENT_PORTABLE_LOOK_IDS } from '@/lib/automation/project/aiTreatmentPlan';
import {
  AGENT_CAPABILITY_CATALOG_V1,
  AGENT_PORTABLE_LOOK_LABELS_V1,
  AGENT_SCALAR_EFFECT_LABELS_V1,
  AGENT_SELECTION_LABELS_V1,
} from './agentCapabilityCatalog';
import { AGENT_EFFECT_OPS_V1 } from '@/lib/automation/agent/agentEffect';
import {
  AGENT_OPERATION_ALLOWLIST_GRANT_MAX_AGE_MS,
  createAgentOperationAllowlistV1,
  grantAgentOperationClassV1,
  parseAgentOperationClassV1,
  type AgentOperationAllowlistScopeV1,
  type AgentOperationAllowlistStateV1,
} from '@/lib/automation/agent/operation/agentOperationAllowlist';
import {
  AGENT_OUTCOME_ASSERTION_COPY,
  AGENT_OUTCOME_EXPECTATION_V1,
  parseAgentOutcomeExpectationV1,
} from '@/lib/automation/agent/agentOutcomeAssertion';
import { AGENT_TOOL_NAMES, type AgentProposalV1, type AgentToolNameV1 } from '@/lib/automation/agent/agentRunProtocol';
import { AGENT_SELECTION_OPERATIONS_V1 } from '@/lib/automation/agent/selection/agentSelection';
import type { AgentTrustModeV1 } from '@/lib/automation/agent/trust/agentTrustPolicy';
import * as stepExplanationModule from './agentStepExplanation';
import {
  AGENT_STEP_AUTHORITY_COPY_V1,
  AGENT_STEP_AVAILABILITY_COPY_V1,
  AGENT_STEP_DESTRUCTIVENESS_COPY_V1,
  AGENT_STEP_DESTRUCTIVENESS_V1,
  AGENT_STEP_EXPECTATION_COPY_V1,
  AGENT_STEP_EXPLANATION_SOURCE,
  AGENT_STEP_EXPLANATION_VERSION,
  AGENT_STEP_REVERSIBILITY_COPY_V1,
  AGENT_STEP_REVIEW_TIMING_COPY_V1,
  AGENT_STEP_REVIEW_TIMING_REASONS_V1,
  AGENT_STEP_SCOPE_COPY_V1,
  AGENT_STEP_SCOPE_KINDS_V1,
  AGENT_STEP_TOOL_CLASS_V1,
  AGENT_STEP_TOOL_COPY_V1,
  AGENT_STEP_UNEXPLAINED_COPY_V1,
  AGENT_STEP_UNEXPLAINED_REASONS_V1,
  explainAgentStepV1,
  type AgentStepExplainedV1,
  type AgentStepExplanationInputV1,
} from './agentStepExplanation';

const DOCUMENT_ID = 'doc-1';
const RUN_ID = 'run-1';
const GRANTED_AT = 1_000;

function scopeAt(
  nowMs: number,
  documentId = DOCUMENT_ID,
  runId = RUN_ID,
): AgentOperationAllowlistScopeV1 {
  return { documentId, runId, nowMs };
}

function allowlistWith(
  operationClass: string,
  grantedAtMs = GRANTED_AT,
): AgentOperationAllowlistStateV1 {
  const result = grantAgentOperationClassV1(
    createAgentOperationAllowlistV1(DOCUMENT_ID, RUN_ID),
    operationClass,
    { nowMs: () => grantedAtMs },
  );
  if (!result.granted) throw new Error('test setup expected a grant');
  return result.state;
}

function toolCall(tool: AgentToolNameV1, args: Record<string, unknown> = {}): AgentProposalV1 {
  return { kind: 'tool-call', tool, args };
}

function explain(
  proposal: AgentProposalV1,
  overrides: Partial<Omit<AgentStepExplanationInputV1, 'proposal'>> = {},
) {
  return explainAgentStepV1({
    proposal,
    trustMode: 'review-every-change',
    allowlist: null,
    scope: scopeAt(GRANTED_AT + 1),
    expectation: null,
    ...overrides,
  });
}

function explained(
  proposal: AgentProposalV1,
  overrides: Partial<Omit<AgentStepExplanationInputV1, 'proposal'>> = {},
): AgentStepExplainedV1 {
  const result = explain(proposal, overrides);
  if (result.status !== 'explained') {
    throw new Error('expected an explained step, got ' + result.reasonCode);
  }
  return result;
}

function isDeeplyFrozen(value: unknown, depth = 0): boolean {
  if (depth > 12) return false;
  if (value === null || typeof value !== 'object') return true;
  if (!Object.isFrozen(value)) return false;
  return Object.values(value as Record<string, unknown>).every((child) =>
    isDeeplyFrozen(child, depth + 1),
  );
}

/** A parsed, valid single-assertion expectation document. */
function expectationParse(assertions: readonly Record<string, unknown>[]) {
  return parseAgentOutcomeExpectationV1(
    JSON.stringify({
      version: AGENT_OUTCOME_EXPECTATION_V1,
      scope: 'whole-image',
      assertions,
    }),
  );
}

describe('closed copy and class tables', () => {
  it('describes every tool in the closed tool vocabulary and nothing else', () => {
    expect(Object.keys(AGENT_STEP_TOOL_COPY_V1).sort()).toEqual([...AGENT_TOOL_NAMES].sort());
    expect(Object.keys(AGENT_STEP_TOOL_CLASS_V1).sort()).toEqual([...AGENT_TOOL_NAMES].sort());
    for (const copy of Object.values(AGENT_STEP_TOOL_COPY_V1)) {
      expect(copy.length).toBeGreaterThan(0);
    }
  });

  it('maps every declared class onto a live capability catalog entry', () => {
    for (const tool of AGENT_TOOL_NAMES) {
      const declared = AGENT_STEP_TOOL_CLASS_V1[tool];
      if (declared === null) continue;
      expect(parseAgentOperationClassV1(declared)).toBe(declared);
      expect(AGENT_CAPABILITY_CATALOG_V1.some((entry) => entry.id === declared)).toBe(true);
    }
  });

  it('agrees with the workspace outcome projection wherever both map a tool', () => {
    for (const [tool, projection] of Object.entries(OUTCOME_TOOL_MAP)) {
      expect(AGENT_STEP_TOOL_CLASS_V1[tool as AgentToolNameV1]).toBe(projection.capabilityId);
    }
  });

  it('keeps every enum-driven copy table exhaustive over its closed union', () => {
    expect(Object.keys(AGENT_STEP_SCOPE_COPY_V1).sort()).toEqual([...AGENT_STEP_SCOPE_KINDS_V1].sort());
    expect(Object.keys(AGENT_STEP_DESTRUCTIVENESS_COPY_V1).sort()).toEqual(
      [...AGENT_STEP_DESTRUCTIVENESS_V1].sort(),
    );
    expect(Object.keys(AGENT_STEP_REVIEW_TIMING_COPY_V1).sort()).toEqual(
      [...AGENT_STEP_REVIEW_TIMING_REASONS_V1].sort(),
    );
    expect(Object.keys(AGENT_STEP_UNEXPLAINED_COPY_V1).sort()).toEqual(
      [...AGENT_STEP_UNEXPLAINED_REASONS_V1].sort(),
    );
    expect(Object.keys(AGENT_STEP_AVAILABILITY_COPY_V1).sort()).toEqual([
      'agent-run',
      'manual-only',
      'reviewed-local',
    ]);
    expect(Object.keys(AGENT_STEP_AUTHORITY_COPY_V1).sort()).toEqual([
      'agent-with-review',
      'checked-local',
      'human-gesture-required',
      'human-target-and-review',
    ]);
  });
});

describe('fail-closed refusals', () => {
  it.each([
    ['visual-check', { kind: 'visual-check', reasonCode: 'verify-result' }],
    ['finish', { kind: 'finish', outcomeCode: 'completed' }],
    ['capability-gap', { kind: 'capability-gap', reasonCode: 'unsupported-command' }],
    ['local-region-review', { kind: 'local-region-review', reasonCode: 'ambiguous-region' }],
  ])('refuses to explain a %s proposal', (_label, proposal) => {
    const result = explain(proposal as AgentProposalV1);
    expect(result.status).toBe('unexplained');
    if (result.status !== 'unexplained') throw new Error('unreachable');
    expect(result.reasonCode).toBe('not-a-tool-call');
    expect(result.reason).toBe(AGENT_STEP_UNEXPLAINED_COPY_V1['not-a-tool-call']);
    expect(result.version).toBe(AGENT_STEP_EXPLANATION_VERSION);
  });

  it('refuses a tool outside the closed tool vocabulary', () => {
    const result = explain(toolCall('gimpshop.not_a_tool' as AgentToolNameV1));
    expect(result.status).toBe('unexplained');
    if (result.status !== 'unexplained') throw new Error('unreachable');
    expect(result.reasonCode).toBe('tool-outside-closed-catalog');
  });

  it('refuses a tool the catalog gives no operation class', () => {
    const result = explain(toolCall('gimpshop.revert_last_agent_change'));
    expect(result.status).toBe('unexplained');
    if (result.status !== 'unexplained') throw new Error('unreachable');
    expect(result.reasonCode).toBe('tool-has-no-operation-class');
    expect(AGENT_STEP_TOOL_CLASS_V1['gimpshop.revert_last_agent_change']).toBeNull();
  });

  it('refuses when the catalog holds no entry for the declared class', () => {
    const result = explain(toolCall('gimpshop.manage_effect'), { catalog: [] });
    expect(result.status).toBe('unexplained');
    if (result.status !== 'unexplained') throw new Error('unreachable');
    expect(result.reasonCode).toBe('catalog-entry-missing');
    expect(result.reason).toBe(AGENT_STEP_UNEXPLAINED_COPY_V1['catalog-entry-missing']);
  });

  it('freezes every refusal and never invents a partial card', () => {
    const result = explain(toolCall('gimpshop.revert_last_agent_change'));
    expect(isDeeplyFrozen(result)).toBe(true);
    expect(Object.keys(result).sort()).toEqual(['reason', 'reasonCode', 'status', 'version']);
  });
});

describe('what the step does, from the catalog itself', () => {
  it('reads the title and description off the catalog entry, never a restatement', () => {
    const entry = AGENT_CAPABILITY_CATALOG_V1.find((item) => item.id === 'non-destructive-effects');
    const result = explained(toolCall('gimpshop.manage_effect', { action: 'add', target: 'layer' }));
    expect(result.operationClass).toBe('non-destructive-effects');
    expect(result.whatItDoes.capabilityTitle).toBe(entry?.title);
    expect(result.whatItDoes.capabilityDescription).toBe(entry?.description);
    expect(result.whatItDoes.toolLabel).toBe(AGENT_STEP_TOOL_COPY_V1['gimpshop.manage_effect']);
    expect(result.provenance).toEqual({
      catalogEntryId: 'non-destructive-effects',
      source: AGENT_STEP_EXPLANATION_SOURCE,
    });
  });

  it('resolves closed operation tokens through the catalog label tables', () => {
    const effectOp = AGENT_EFFECT_OPS_V1[0]!;
    expect(
      explained(toolCall('gimpshop.manage_effect', { op: effectOp })).whatItDoes.operationLabel,
    ).toBe(AGENT_SCALAR_EFFECT_LABELS_V1[0]);
    expect(
      explained(toolCall('gimpshop.add_adjustment', { op: effectOp })).whatItDoes.operationLabel,
    ).toBe(AGENT_SCALAR_EFFECT_LABELS_V1[0]);
    expect(
      explained(
        toolCall('gimpshop.manage_selection', { operation: AGENT_SELECTION_OPERATIONS_V1[2] }),
      ).whatItDoes.operationLabel,
    ).toBe(AGENT_SELECTION_LABELS_V1[2]);
    expect(
      explained(
        toolCall('gimpshop.apply_portable_look', { presetId: AI_TREATMENT_PORTABLE_LOOK_IDS[0] }),
      ).whatItDoes.operationLabel,
    ).toBe(AGENT_PORTABLE_LOOK_LABELS_V1[0]);
  });

  it('yields null rather than echoing a token the catalog cannot label', () => {
    const result = explained(toolCall('gimpshop.manage_effect', { op: 'not-a-catalog-op' }));
    expect(result.whatItDoes.operationLabel).toBeNull();
    expect(JSON.stringify(result)).not.toContain('not-a-catalog-op');
  });

  it('leaves the operation label null for tools with no catalog operation family', () => {
    expect(
      explained(toolCall('gimpshop.resize_canvas', { width: 10, height: 10 })).whatItDoes
        .operationLabel,
    ).toBeNull();
  });
});

describe('scope derivation', () => {
  it('names the observed layer ordinal when the proposal names a handle', () => {
    const result = explained(toolCall('gimpshop.set_layer_properties', { layer: 'layer-2' }));
    expect(result.scope.kind).toBe('named-layer');
    expect(result.scope.targetLabel).toBe('Observed layer 2');
    expect(result.scope.label).toBe(AGENT_STEP_SCOPE_COPY_V1['named-layer']);
  });

  it('falls back to the active layer when the proposal targets one without a handle', () => {
    const result = explained(toolCall('gimpshop.manage_effect', { target: 'layer' }));
    expect(result.scope.kind).toBe('active-layer');
  });

  it('treats a malformed handle as unnamed rather than guessing an ordinal', () => {
    const result = explained(toolCall('gimpshop.set_layer_properties', { layer: 'layer-0' }));
    expect(result.scope.kind).toBe('whole-document');
    expect(result.scope.targetLabel).toBe('Current document');
  });

  it('derives selection, rectangle, and whole-document scopes from the arguments', () => {
    expect(explained(toolCall('gimpshop.manage_selection', { operation: 'invert' })).scope.kind).toBe(
      'document-selection',
    );
    expect(explained(toolCall('gimpshop.inspect_image', { scope: 'selection' })).scope.kind).toBe(
      'selection-bounded',
    );
    expect(explained(toolCall('gimpshop.inspect_image', { scope: 'active-layer' })).scope.kind).toBe(
      'active-layer',
    );
    expect(explained(toolCall('gimpshop.inspect_image', { scope: 'document' })).scope.kind).toBe(
      'whole-document',
    );
    expect(explained(toolCall('gimpshop.inspect_rect', { scope: 'rect' })).scope.kind).toBe(
      'rect-bounded',
    );
    expect(explained(toolCall('gimpshop.resize_canvas')).scope.targetLabel).toBe('Document canvas');
    expect(explained(toolCall('gimpshop.add_text_layer')).scope.targetLabel).toBe(
      'Document layer stack',
    );
  });

  it('covers every declared scope kind across the closed tool vocabulary', () => {
    const seen = new Set([
      explained(toolCall('gimpshop.set_layer_properties', { layer: 'layer-1' })).scope.kind,
      explained(toolCall('gimpshop.manage_effect', { target: 'layer' })).scope.kind,
      explained(toolCall('gimpshop.manage_selection')).scope.kind,
      explained(toolCall('gimpshop.inspect_image', { scope: 'selection' })).scope.kind,
      explained(toolCall('gimpshop.inspect_rect')).scope.kind,
      explained(toolCall('gimpshop.resize_canvas')).scope.kind,
    ]);
    expect([...seen].sort()).toEqual([...AGENT_STEP_SCOPE_KINDS_V1].sort());
  });
});

describe('destructiveness and reversibility', () => {
  it('classes an ADR 0010 non-destructive parameter mutation as non-destructive', () => {
    const result = explained(toolCall('gimpshop.manage_effect', { op: AGENT_EFFECT_OPS_V1[0] }));
    expect(result.allowlistable).toBe(true);
    expect(result.destructiveness.id).toBe('non-destructive-parameter-change');
    expect(result.destructiveness.label).toBe(
      AGENT_STEP_DESTRUCTIVENESS_COPY_V1['non-destructive-parameter-change'],
    );
    expect(result.reversibility).toEqual({
      createsSingleUndoableCommand: true,
      perMutationCheckpoint: true,
      label: AGENT_STEP_REVERSIBILITY_COPY_V1.reversible,
    });
  });

  it('classes every other mutating class as consequential and always reviewed', () => {
    // ADR 0021 widened selection-algebra, layer-mask-authoring, and
    // text-creation into the allowlistable set; they left this list.
    for (const tool of [
      'gimpshop.transform_layer',
      'gimpshop.transform_raster_layer',
      'gimpshop.resize_canvas',
      'gimpshop.manage_layer_stack',
      'gimpshop.apply_portable_look',
      'gimpshop.apply_recipe',
    ] as const) {
      const result = explained(toolCall(tool));
      expect(result.allowlistable).toBe(false);
      expect(result.destructiveness.id).toBe('consequential-always-reviewed');
      expect(result.reversibility.createsSingleUndoableCommand).toBe(true);
    }
  });

  it('reports a read as changing nothing and creating no undoable command', () => {
    for (const tool of [
      'gimpshop.get_status',
      'gimpshop.inspect_image',
      'gimpshop.inspect_rect',
      'gimpshop.validate_recipe',
    ] as const) {
      const result = explained(toolCall(tool));
      expect(result.destructiveness.id).toBe('no-document-change');
      expect(result.reversibility).toEqual({
        createsSingleUndoableCommand: false,
        perMutationCheckpoint: false,
        label: AGENT_STEP_REVERSIBILITY_COPY_V1['no-change'],
      });
    }
  });
});

describe('review timing, with the reason people currently cannot see', () => {
  const effect = () => toolCall('gimpshop.manage_effect', { op: AGENT_EFFECT_OPS_V1[0] });

  it('never defers a step that changes nothing', () => {
    const result = explained(toolCall('gimpshop.inspect_image'), {
      trustMode: 'review-at-milestones',
      allowlist: allowlistWith('non-destructive-effects'),
      scope: scopeAt(GRANTED_AT + 1),
    });
    expect(result.reviewTiming.timing).toBe('review-now');
    expect(result.reviewTiming.reasonCode).toBe('no-document-change');
  });

  it('reports the dial when it sits at review-every-change', () => {
    const result = explained(effect(), { trustMode: 'review-every-change' });
    expect(result.reviewTiming.timing).toBe('review-now');
    expect(result.reviewTiming.reasonCode).toBe('dial-review-every-change');
    expect(result.reviewTiming.label).toBe(
      AGENT_STEP_REVIEW_TIMING_COPY_V1['dial-review-every-change'],
    );
  });

  it('reports the structurally unavailable destructive-only tier as its own reason', () => {
    const result = explained(effect(), {
      trustMode: 'review-destructive-only' satisfies AgentTrustModeV1,
      allowlist: allowlistWith('non-destructive-effects'),
    });
    expect(result.reviewTiming.timing).toBe('review-now');
    expect(result.reviewTiming.reasonCode).toBe('dial-destructive-only-unavailable');
  });

  it('reports a class outside the ADR 0010 non-destructive set as never deferrable', () => {
    // resize_canvas (canvas-size) stays outside the set after the ADR 0021 widening.
    const result = explained(toolCall('gimpshop.resize_canvas'), {
      trustMode: 'review-at-milestones',
      allowlist: allowlistWith('non-destructive-effects'),
    });
    expect(result.reviewTiming.timing).toBe('review-now');
    expect(result.reviewTiming.reasonCode).toBe('class-not-allowlistable');
  });

  it('reports an allowlistable class with no live grant', () => {
    expect(
      explained(effect(), { trustMode: 'review-at-milestones', allowlist: null }).reviewTiming
        .reasonCode,
    ).toBe('no-live-session-grant');
    expect(
      explained(effect(), {
        trustMode: 'review-at-milestones',
        allowlist: allowlistWith('layer-properties'),
      }).reviewTiming.reasonCode,
    ).toBe('no-live-session-grant');
  });

  it('reports deferral only for a live, in-scope grant at the milestone dial', () => {
    const result = explained(effect(), {
      trustMode: 'review-at-milestones',
      allowlist: allowlistWith('non-destructive-effects'),
      scope: scopeAt(GRANTED_AT),
    });
    expect(result.reviewTiming.timing).toBe('defer-to-milestone');
    expect(result.reviewTiming.reasonCode).toBe('live-session-grant');
    expect(result.reviewTiming.label).toContain('checkpoint');
  });

  it('holds the grant-lifetime boundary exactly', () => {
    const allowlist = allowlistWith('non-destructive-effects');
    const lastLiveMs = GRANTED_AT + AGENT_OPERATION_ALLOWLIST_GRANT_MAX_AGE_MS - 1;
    expect(
      explained(effect(), {
        trustMode: 'review-at-milestones',
        allowlist,
        scope: scopeAt(lastLiveMs),
      }).reviewTiming.timing,
    ).toBe('defer-to-milestone');
    expect(
      explained(effect(), {
        trustMode: 'review-at-milestones',
        allowlist,
        scope: scopeAt(lastLiveMs + 1),
      }).reviewTiming.reasonCode,
    ).toBe('no-live-session-grant');
    // A clock observed before the grant existed is skew: fail closed.
    expect(
      explained(effect(), {
        trustMode: 'review-at-milestones',
        allowlist,
        scope: scopeAt(GRANTED_AT - 1),
      }).reviewTiming.reasonCode,
    ).toBe('no-live-session-grant');
  });

  it('fails closed for a grant scoped to another document or run', () => {
    const allowlist = allowlistWith('non-destructive-effects');
    for (const scope of [
      scopeAt(GRANTED_AT + 1, 'doc-2', RUN_ID),
      scopeAt(GRANTED_AT + 1, DOCUMENT_ID, 'run-2'),
    ]) {
      expect(
        explained(effect(), { trustMode: 'review-at-milestones', allowlist, scope }).reviewTiming
          .reasonCode,
      ).toBe('no-live-session-grant');
    }
  });

  it('exercises every declared review-timing reason', () => {
    const seen = new Set([
      explained(toolCall('gimpshop.inspect_image')).reviewTiming.reasonCode,
      explained(effect()).reviewTiming.reasonCode,
      explained(effect(), { trustMode: 'review-destructive-only' }).reviewTiming.reasonCode,
      // canvas-size stays outside the allowlistable set after ADR 0021.
      explained(toolCall('gimpshop.resize_canvas'), { trustMode: 'review-at-milestones' })
        .reviewTiming.reasonCode,
      explained(effect(), { trustMode: 'review-at-milestones' }).reviewTiming.reasonCode,
      explained(effect(), {
        trustMode: 'review-at-milestones',
        allowlist: allowlistWith('non-destructive-effects'),
      }).reviewTiming.reasonCode,
    ]);
    expect([...seen].sort()).toEqual([...AGENT_STEP_REVIEW_TIMING_REASONS_V1].sort());
  });
});

describe('expectation projection', () => {
  it('says plainly that a step makes no measurable prediction', () => {
    const result = explained(toolCall('gimpshop.manage_effect'));
    expect(result.expectation).toEqual({
      state: 'none',
      label: AGENT_STEP_EXPECTATION_COPY_V1.none,
    });
  });

  it('reports a rejected expectation with the outcome module’s own coded copy', () => {
    const parse = parseAgentOutcomeExpectationV1('{"version":"nope"}');
    expect(parse.ok).toBe(false);
    const result = explained(toolCall('gimpshop.manage_effect'), { expectation: parse });
    expect(result.expectation.state).toBe('rejected');
    if (result.expectation.state !== 'rejected') throw new Error('unreachable');
    expect(result.expectation.reasonCode).toBe('invalid-document');
    expect(result.expectation.label).toBe(AGENT_OUTCOME_ASSERTION_COPY['invalid-document']);
  });

  it('carries only the structured metric vocabulary, never the raw document', () => {
    const parse = expectationParse([
      { metric: 'luminance-p50', comparator: 'increase', rangeBp: [100, 500] },
    ]);
    if (!parse.ok) throw new Error('test setup expected a valid expectation');
    const result = explained(toolCall('gimpshop.manage_effect'), { expectation: parse });
    expect(result.expectation.state).toBe('predicted');
    if (result.expectation.state !== 'predicted') throw new Error('unreachable');
    expect(result.expectation.assertions).toEqual([
      { metric: 'luminance-p50', comparator: 'increase', rangeBp: [100, 500] },
    ]);
    expect(result.expectation.label).toBe(AGENT_STEP_EXPECTATION_COPY_V1.predicted);
    expect(JSON.stringify(result)).not.toContain(parse.canonical);
    expect(JSON.stringify(result)).not.toContain('whole-image');
  });

  it('carries the maximum permitted assertion count at the cap boundary', () => {
    const metrics = [
      'luminance-p01',
      'luminance-p50',
      'luminance-p99',
      'channel-mean-red',
      'channel-mean-green',
      'channel-mean-blue',
    ] as const;
    const parse = expectationParse(
      metrics.map((metric) => ({ metric, comparator: 'within', rangeBp: [0, 10_000] })),
    );
    if (!parse.ok) throw new Error('test setup expected a valid expectation');
    const result = explained(toolCall('gimpshop.manage_effect'), { expectation: parse });
    if (result.expectation.state !== 'predicted') throw new Error('unreachable');
    expect(result.expectation.assertions).toHaveLength(6);
    expect(result.expectation.assertions.map((assertion) => assertion.metric).sort()).toEqual(
      [...metrics].sort(),
    );
  });

  it('rejects a seventh assertion rather than truncating it', () => {
    const parse = expectationParse(
      [
        'luminance-p01',
        'luminance-p50',
        'luminance-p99',
        'channel-mean-red',
        'channel-mean-green',
        'channel-mean-blue',
        'clipping-shadows',
      ].map((metric) => ({ metric, comparator: 'within', rangeBp: [0, 10_000] })),
    );
    const result = explained(toolCall('gimpshop.manage_effect'), { expectation: parse });
    expect(result.expectation.state).toBe('rejected');
  });
});

describe('zero model text, zero authority, zero retention', () => {
  it('never lets provider-authored argument prose reach the card', () => {
    const prose = 'Brighten the sky because it looks flat to me';
    const result = explained(
      toolCall('gimpshop.add_text_layer', { content: prose, fontFamily: 'Bespoke Provider Face' }),
    );
    const rendered = JSON.stringify(result);
    expect(rendered).not.toContain(prose);
    expect(rendered).not.toContain('Bespoke Provider Face');
  });

  it('exposes exactly one function, and it is a read-only projection', () => {
    const functionExports = Object.entries(stepExplanationModule)
      .filter(([, value]) => typeof value === 'function')
      .map(([name]) => name);
    expect(functionExports).toEqual(['explainAgentStepV1']);
    for (const [, value] of Object.entries(stepExplanationModule)) {
      if (typeof value === 'object' && value !== null) expect(Object.isFrozen(value)).toBe(true);
    }
  });

  it('mutates none of its inputs and returns a deeply frozen view-model', () => {
    const allowlist = allowlistWith('non-destructive-effects');
    const proposal = toolCall('gimpshop.manage_effect', { op: AGENT_EFFECT_OPS_V1[0] });
    const allowlistBefore = JSON.stringify(allowlist);
    const proposalBefore = JSON.stringify(proposal);
    const result = explained(proposal, { trustMode: 'review-at-milestones', allowlist });
    expect(JSON.stringify(allowlist)).toBe(allowlistBefore);
    expect(JSON.stringify(proposal)).toBe(proposalBefore);
    expect(isDeeplyFrozen(result)).toBe(true);
    expect(allowlist.authorityGranted).toBe(false);
  });

  it('is deterministic: identical inputs produce identical output', () => {
    const input: AgentStepExplanationInputV1 = {
      proposal: toolCall('gimpshop.manage_effect', { op: AGENT_EFFECT_OPS_V1[0], layer: 'layer-3' }),
      trustMode: 'review-at-milestones',
      allowlist: allowlistWith('non-destructive-effects'),
      scope: scopeAt(GRANTED_AT + 5),
      expectation: expectationParse([
        { metric: 'contrast-p01-to-p99', comparator: 'increase', rangeBp: [1, 900] },
      ]),
    };
    expect(explainAgentStepV1(input)).toEqual(explainAgentStepV1(input));
    expect(JSON.stringify(explainAgentStepV1(input))).toBe(
      JSON.stringify(explainAgentStepV1(input)),
    );
  });
});
