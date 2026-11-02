/**
 * Harness-authored default outcome expectations (AX22 substrate — inert until
 * wired).
 *
 * Today grading fires only on ASSERTED steps: a mutation the model shipped
 * without an `expectation` is never graded at all — not even to notice it
 * changed nothing. This module closes that gap for the step classes that can
 * honestly carry a default, with one deliberately minimal claim: *this edit
 * changed at least one measurable pixel*.
 *
 * The boundary this module exists to hold (ADR 0067 decision 3):
 *
 * 1. **Effect, never intent.** An expectation the model did not author cannot
 *    be used to judge what the model *meant* — only to measure what the edit
 *    *did*. Every consumer must label a harness-default evaluation as a
 *    statement about the edit's effect, and the model-authored badge copy
 *    ("Matched expectation") must never render over an expectation the model
 *    never wrote.
 * 2. **Zero authority, zero repair, zero fence.** A harness-authored
 *    expectation never discharges the inspect → act → verify fence
 *    (`agentNumericVerification.ts` rejects it as `'harness-authored'`), is
 *    never a `repairTargetKey` (repair converges toward an intent; there is
 *    no intent here), and feeds no provider channel: ADR 0067 names no
 *    harness-default `outcomeFeedback` flow, so its evaluation stays a local
 *    display fact.
 * 3. **Null over wrong.** A default that is wrong is worse than no default: a
 *    spurious `fail` on an unasserted step reads to an operator as a real
 *    miss. Every tool class where zero pixel coverage is a designed,
 *    idempotent, or structurally expected success returns null, and the
 *    classification is a decision record — exhaustive by construction, so a
 *    new tool cannot land unclassified.
 */

import { freezeDto } from '@/lib/automation/agent/trust/agentAuthorityProfile';
import {
  AGENT_OUTCOME_BP_MAX,
  AGENT_OUTCOME_EVALUATION_V1,
  AGENT_OUTCOME_EXPECTATION_V1,
  type AgentOutcomeEvaluationCopyCodeV1,
  type AgentOutcomeEvaluationV1,
  type AgentOutcomeExpectationV1,
  type AgentOutcomeVerdictV1,
} from '@/lib/automation/agent/agentOutcomeAssertion';
import type { AgentProposalV1 } from '@/lib/automation/agent/agentRunProtocol';
import type { AgentToolNameV1 } from '@/lib/automation/agent/capability/agentToolNames';

/** The author tag every consumer must carry beside a default expectation. */
export const AGENT_DEFAULT_EXPECTATION_AUTHOR_V1 = 'harness' as const;

/**
 * Closed per-tool classification. `'assert-visible-change'` is claimed only
 * where the tool's sole purpose is changing the visible composite, so a
 * zero-coverage result — however the edit got there — is always worth
 * surfacing as "changed nothing measurable". Every other class is
 * `'no-default'` with its reason recorded here, because "the harness cannot
 * honestly assert anything" is a decision, never an omission.
 */
export type AgentDefaultExpectationClassV1 = 'assert-visible-change' | 'no-default';

export const AGENT_DEFAULT_EXPECTATION_CLASSES_V1: Readonly<Record<AgentToolNameV1, AgentDefaultExpectationClassV1>> = freezeDto({
  // Reads and reviews: no mutation, nothing to measure.
  'gimpshop.get_status': 'no-default',
  'gimpshop.inspect_image': 'no-default',
  'gimpshop.inspect_rect': 'no-default',
  'gimpshop.validate_recipe': 'no-default',
  'gimpshop.request_export': 'no-default',
  // Visual-purpose mutations: these tools exist solely to change the
  // composite, so a measured no-op (identity parameters, an occluded or
  // fully transparent target) is exactly the fact worth surfacing.
  'gimpshop.apply_recipe': 'assert-visible-change',
  'gimpshop.set_layer_properties': 'assert-visible-change',
  'gimpshop.add_adjustment': 'assert-visible-change',
  'gimpshop.apply_portable_look': 'assert-visible-change',
  'gimpshop.add_text_layer': 'assert-visible-change',
  'gimpshop.update_text_content': 'assert-visible-change',
  'gimpshop.manage_effect': 'assert-visible-change',
  // Mutations where zero coverage is a designed or legitimate success:
  // a revert's coverage claim is about the PREVIOUS edit, not this one;
  // selection edits never touch the composite; stack metadata (rename,
  // lock, label, clip flags) is zero-visual by design; a reveal-all mask
  // add is zero-visual by design; align/snap/centre/fit are idempotent
  // (already-satisfied placement succeeds with zero pixels); a flip of
  // symmetric or uniform content is a correct flip with zero delta; and a
  // canvas resize changes the raster shape, so the same-shape diff numbers
  // are structurally unavailable.
  'gimpshop.revert_last_agent_change': 'no-default',
  'gimpshop.manage_selection': 'no-default',
  'gimpshop.manage_layer_stack': 'no-default',
  'gimpshop.manage_layer_mask': 'no-default',
  'gimpshop.transform_layer': 'no-default',
  'gimpshop.transform_raster_layer': 'no-default',
  'gimpshop.resize_canvas': 'no-default',
});

/**
 * The one claim a harness may honestly make of an unasserted visual-purpose
 * mutation: coverage of at least 1 bp of the bounded sample. Note the honest
 * grain — coverage is a rounded basis-point integer, so "at least 1 bp" means
 * at least ~0.005% of sampled pixels, not literally one pixel.
 */
const DEFAULT_ASSERTION = freezeDto({
  metric: 'diff-changed-pixel-coverage',
  comparator: 'within',
  rangeBp: [1, AGENT_OUTCOME_BP_MAX] as const,
} as const);

const DEFAULT_EXPECTATION: AgentOutcomeExpectationV1 = freezeDto({
  version: AGENT_OUTCOME_EXPECTATION_V1,
  scope: 'whole-image',
  assertions: Object.freeze([DEFAULT_ASSERTION]),
});

/**
 * The default expectation for one proposal, or null when the harness cannot
 * honestly assert anything: every non-tool-call proposal, every tool whose
 * classification is `'no-default'`. The emitted document round-trips
 * `parseAgentOutcomeExpectationV1` and stays inside every expectation bound.
 */
export function defaultAgentOutcomeExpectationV1(
  proposal: AgentProposalV1,
): AgentOutcomeExpectationV1 | null {
  if (proposal.kind !== 'tool-call') return null;
  if (AGENT_DEFAULT_EXPECTATION_CLASSES_V1[proposal.tool] !== 'assert-visible-change') return null;
  return DEFAULT_EXPECTATION;
}

/**
 * Evaluates a default expectation against the checkpoint-diff raster's own
 * coverage number — the receipt the result-review path already computes and
 * pays for. This deliberately does NOT synthesize a wire-shaped
 * checkpoint-diff receipt and does NOT consume the one-use provider-wire
 * diff capability: the input is one already-captured local integer. The
 * emitted record is a genuine `AgentOutcomeEvaluationV1` with the exact
 * verdict precedence of the shared evaluator (pinned by test against it),
 * and it carries the same zero authority as every other evaluation.
 */
export function evaluateAgentDefaultExpectationV1(
  expectation: AgentOutcomeExpectationV1,
  changedPixelCoverageBp: number | null,
): AgentOutcomeEvaluationV1 {
  const coverage =
    typeof changedPixelCoverageBp === 'number' &&
    Number.isSafeInteger(changedPixelCoverageBp) &&
    changedPixelCoverageBp >= 0 &&
    changedPixelCoverageBp <= AGENT_OUTCOME_BP_MAX
      ? changedPixelCoverageBp
      : null;
  const perAssertion = expectation.assertions.map((assertion) => {
    const expected = freezeDto({ comparator: assertion.comparator, rangeBp: [assertion.rangeBp[0], assertion.rangeBp[1]] as const });
    // Fail closed outside the closed default shape: this evaluator measures
    // only the coverage claim this module itself authors.
    const measurable = assertion.metric === 'diff-changed-pixel-coverage' && assertion.comparator === 'within' && coverage !== null;
    return freezeDto({
      metric: assertion.metric,
      expected,
      observed: freezeDto({ beforeBp: null, afterBp: coverage }),
      deltaBp: null,
      ok: measurable && coverage !== null && coverage >= assertion.rangeBp[0] && coverage <= assertion.rangeBp[1],
      unverifiable: !measurable,
    });
  });
  let anyUnverifiable = perAssertion.length === 0;
  let anyFailed = false;
  for (const entry of perAssertion) {
    if (entry.unverifiable) anyUnverifiable = true;
    else if (!entry.ok) anyFailed = true;
  }
  const verdict: AgentOutcomeVerdictV1 = anyUnverifiable ? 'unverifiable' : anyFailed ? 'fail' : 'pass';
  const copyCode: AgentOutcomeEvaluationCopyCodeV1 =
    verdict === 'pass' ? 'outcome-pass' : verdict === 'fail' ? 'outcome-fail' : 'outcome-unverifiable';
  return freezeDto({ version: AGENT_OUTCOME_EVALUATION_V1, verdict, perAssertion: Object.freeze(perAssertion), copyCode });
}
