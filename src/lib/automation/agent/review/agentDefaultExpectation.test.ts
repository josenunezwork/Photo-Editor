import { describe, expect, it } from 'vitest';

import {
  AGENT_DEFAULT_EXPECTATION_AUTHOR_V1,
  AGENT_DEFAULT_EXPECTATION_CLASSES_V1,
  defaultAgentOutcomeExpectationV1,
  evaluateAgentDefaultExpectationV1,
  type AgentDefaultExpectationClassV1,
} from './agentDefaultExpectation';
import {
  MAX_AGENT_OUTCOME_ASSERTIONS,
  MAX_AGENT_OUTCOME_EXPECTATION_BYTES,
  evaluateAgentOutcomeExpectationV1,
  parseAgentOutcomeExpectationV1,
  type AgentOutcomeExpectationV1,
} from '@/lib/automation/agent/agentOutcomeAssertion';
import { buildAgentNumericVerificationV1 } from './agentNumericVerification';
import { AGENT_ALLOWLISTABLE_OPERATION_CLASSES_V1 } from '@/lib/automation/agent/operation/agentOperationAllowlist';
import { AGENT_TOOL_NAMES, AGENT_TOOL_SURFACE_V1 } from '@/lib/automation/agent/agentToolSurface';
import type { AgentCheckpointDiffResultV1 } from '@/lib/automation/agent/agentObservationContractV2';
import type { AgentProposalV1 } from '@/lib/automation/agent/agentRunProtocol';
import type { AgentToolNameV1 } from '@/lib/automation/agent/capability/agentToolNames';

const toolCall = (tool: AgentToolNameV1): AgentProposalV1 => ({ kind: 'tool-call', tool, args: {} });

function expectationFor(tool: AgentToolNameV1): AgentOutcomeExpectationV1 {
  const expectation = defaultAgentOutcomeExpectationV1(toolCall(tool));
  if (!expectation) throw new Error(`expected a default expectation for ${tool}`);
  return expectation;
}

/**
 * The decision record, restated in full: which tools carry the harness
 * default and which honestly cannot. This map is compared key-exactly with
 * the live tool tuple, so a new tool cannot land unclassified and a stale
 * entry cannot linger.
 */
const EXPECTED_CLASSES: Readonly<Record<AgentToolNameV1, AgentDefaultExpectationClassV1>> = {
  'gimpshop.get_status': 'no-default',
  'gimpshop.inspect_image': 'no-default',
  'gimpshop.inspect_rect': 'no-default',
  'gimpshop.validate_recipe': 'no-default',
  'gimpshop.apply_recipe': 'assert-visible-change',
  'gimpshop.set_layer_properties': 'assert-visible-change',
  'gimpshop.add_adjustment': 'assert-visible-change',
  'gimpshop.transform_layer': 'no-default',
  'gimpshop.revert_last_agent_change': 'no-default',
  'gimpshop.resize_canvas': 'no-default',
  'gimpshop.apply_portable_look': 'assert-visible-change',
  'gimpshop.add_text_layer': 'assert-visible-change',
  'gimpshop.update_text_content': 'assert-visible-change',
  'gimpshop.manage_effect': 'assert-visible-change',
  'gimpshop.manage_selection': 'no-default',
  'gimpshop.manage_layer_stack': 'no-default',
  'gimpshop.manage_layer_mask': 'no-default',
  'gimpshop.transform_raster_layer': 'no-default',
  'gimpshop.request_export': 'no-default',
};

describe('AGENT_DEFAULT_EXPECTATION_CLASSES_V1', () => {
  it('classifies every tool, exactly, with no extras and no omissions', () => {
    expect(Object.keys(AGENT_DEFAULT_EXPECTATION_CLASSES_V1).sort()).toEqual([...AGENT_TOOL_NAMES].sort());
    expect(Object.keys(EXPECTED_CLASSES).sort()).toEqual([...AGENT_TOOL_NAMES].sort());
    expect(AGENT_DEFAULT_EXPECTATION_CLASSES_V1).toEqual(EXPECTED_CLASSES);
    expect(Object.isFrozen(AGENT_DEFAULT_EXPECTATION_CLASSES_V1)).toBe(true);
  });

  it('claims a default only for mutating tools', () => {
    for (const tool of AGENT_TOOL_NAMES) {
      if (AGENT_DEFAULT_EXPECTATION_CLASSES_V1[tool] === 'assert-visible-change') {
        expect(AGENT_TOOL_SURFACE_V1[tool].sideEffect).toBe('mutation');
      }
    }
  });

  it('labels the author as harness — the tag every surface must carry', () => {
    expect(AGENT_DEFAULT_EXPECTATION_AUTHOR_V1).toBe('harness');
  });
});

describe('defaultAgentOutcomeExpectationV1', () => {
  it('returns an expectation for exactly the assert-visible-change tools and null otherwise', () => {
    for (const tool of AGENT_TOOL_NAMES) {
      const expectation = defaultAgentOutcomeExpectationV1(toolCall(tool));
      if (EXPECTED_CLASSES[tool] === 'assert-visible-change') {
        expect(expectation, tool).not.toBeNull();
      } else {
        expect(expectation, tool).toBeNull();
      }
    }
  });

  it('returns null for every non-tool-call proposal kind', () => {
    const nonToolCalls: readonly AgentProposalV1[] = [
      { kind: 'visual-check', reasonCode: 'verify-result' },
      { kind: 'local-region-review', reasonCode: 'human-choice-required' },
      { kind: 'finish', outcomeCode: 'completed' },
      { kind: 'capability-gap', reasonCode: 'unsupported-command' },
    ];
    for (const proposal of nonToolCalls) {
      expect(defaultAgentOutcomeExpectationV1(proposal)).toBeNull();
    }
  });

  it('emits documents that round-trip the closed parser inside every bound', () => {
    for (const tool of AGENT_TOOL_NAMES) {
      const expectation = defaultAgentOutcomeExpectationV1(toolCall(tool));
      if (!expectation) continue;
      const serialized = JSON.stringify(expectation);
      expect(new TextEncoder().encode(serialized).byteLength).toBeLessThanOrEqual(MAX_AGENT_OUTCOME_EXPECTATION_BYTES);
      expect(expectation.assertions.length).toBeLessThanOrEqual(MAX_AGENT_OUTCOME_ASSERTIONS);
      const parsed = parseAgentOutcomeExpectationV1(serialized);
      expect(parsed.ok, tool).toBe(true);
      if (parsed.ok) expect(parsed.expectation).toEqual(expectation);
      expect(Object.isFrozen(expectation)).toBe(true);
    }
  });

  it('claims exactly one coverage assertion: changed pixels within [1, 10000] bp', () => {
    const expectation = expectationFor('gimpshop.add_adjustment');
    expect(expectation.assertions).toEqual([
      { metric: 'diff-changed-pixel-coverage', comparator: 'within', rangeBp: [1, 10_000] },
    ]);
  });
});

describe('evaluateAgentDefaultExpectationV1', () => {
  const expectation = expectationFor('gimpshop.add_adjustment');

  it('grades a measured no-op fail: the edit changed nothing measurable', () => {
    const evaluation = evaluateAgentDefaultExpectationV1(expectation, 0);
    expect(evaluation.verdict).toBe('fail');
    expect(evaluation.copyCode).toBe('outcome-fail');
    expect(evaluation.perAssertion).toHaveLength(1);
    expect(evaluation.perAssertion[0]).toMatchObject({ ok: false, unverifiable: false, observed: { beforeBp: null, afterBp: 0 } });
  });

  it('grades any measurable change pass', () => {
    for (const coverage of [1, 250, 10_000]) {
      const evaluation = evaluateAgentDefaultExpectationV1(expectation, coverage);
      expect(evaluation.verdict).toBe('pass');
      expect(evaluation.perAssertion[0]).toMatchObject({ ok: true, unverifiable: false });
    }
  });

  it('grades missing or malformed coverage unverifiable — it never guesses', () => {
    for (const coverage of [null, -1, 1.5, 10_001, Number.NaN]) {
      const evaluation = evaluateAgentDefaultExpectationV1(expectation, coverage);
      expect(evaluation.verdict).toBe('unverifiable');
      expect(evaluation.copyCode).toBe('outcome-unverifiable');
    }
  });

  it('matches the shared evaluator verdict-for-verdict on the same observations', () => {
    const digest64 = (character: string) => character.repeat(64);
    const diffResult = (coverage: number): AgentCheckpointDiffResultV1 => ({
      version: 'checkpoint-diff-v1',
      algorithm: 'srgb8-rgba-absolute-v1',
      scope: 'document',
      samplerVersion: 'srgb8-rgba-absolute-v1',
      documentWidth: 64,
      documentHeight: 64,
      baselineRevision: 1,
      baselinePreviewDigest: digest64('b'),
      revision: 2,
      previewDigest: digest64('c'),
      metrics: { 'changed-pixel-coverage': coverage, 'mean-absolute-rgba-delta': 40, 'max-absolute-rgba-delta': 900 },
    });
    for (const coverage of [0, 1, 250, 10_000]) {
      const shared = evaluateAgentOutcomeExpectationV1(null, null, diffResult(coverage), expectation);
      const local = evaluateAgentDefaultExpectationV1(expectation, coverage);
      expect(local.verdict).toBe(shared.verdict);
      expect(local.copyCode).toBe(shared.copyCode);
      expect(local.perAssertion[0]?.ok).toBe(shared.perAssertion[0]?.ok);
      expect(local.perAssertion[0]?.unverifiable).toBe(shared.perAssertion[0]?.unverifiable);
    }
    expect(evaluateAgentDefaultExpectationV1(expectation, null).verdict).toBe(
      evaluateAgentOutcomeExpectationV1(null, null, null, expectation).verdict,
    );
  });

  it('fails closed on an assertion outside the closed default shape', () => {
    const foreign = parseAgentOutcomeExpectationV1(JSON.stringify({
      version: 'agent-outcome-expectation-v1',
      scope: 'whole-image',
      assertions: [{ metric: 'luminance-p50', comparator: 'increase', rangeBp: [300, 1200] }],
    }));
    if (!foreign.ok) throw new Error('fixture must parse');
    const evaluation = evaluateAgentDefaultExpectationV1(foreign.expectation, 500);
    expect(evaluation.verdict).toBe('unverifiable');
  });

  it('can never discharge the evidence fence, even with ideal measurements', () => {
    // ADR 0067 decision 3: a harness-authored expectation is legibility work.
    // Route its evaluation into the verification builder and the record still
    // refuses on authorship before anything else is considered.
    const evaluation = evaluateAgentDefaultExpectationV1(expectation, 1200);
    expect(evaluation.verdict).toBe('pass');
    const record = buildAgentNumericVerificationV1({
      authored: AGENT_DEFAULT_EXPECTATION_AUTHOR_V1,
      evaluation,
      operationClass: AGENT_ALLOWLISTABLE_OPERATION_CLASSES_V1[0],
      collateral: { changedPixelCoverageBp: 1200, maxChannelDelta: 96 },
      turn: 3,
      actionId: 'action-3',
      revisionAfter: 7,
    });
    expect(record.verdict).toBe('unverifiable');
    expect(record.reasonCode).toBe('harness-authored');
  });
});
