import type { AgentOutcomeExpectationParseV1 } from '@/lib/automation/agent/agentOutcomeAssertion';
import { parseAgentSetLayerPropertiesV1 } from '@/lib/automation/agent/agentDocumentGraph';
import type { AgentProposalV1 } from '@/lib/automation/agent/agentRunProtocol';
import type { AgentRunSourceV1 } from '@/lib/automation/agent/local/agentLocalPlanner';
import type { ProposalPlanRelation } from '@/ui/automation/agentRun/workspace/types';

/**
 * AX11 — the proposal-confidence band: a fixed-vocabulary ordering of the
 * LOCAL evidence the Decision region already holds about the proposal under
 * review. Local only — every input is harness-derived data already in the
 * region's props; nothing here is provider narration and no transcript
 * exists. Worded as a guess on the preflight badge's written contract: the
 * band cannot block a run, alter consent, or change what is sent, and a
 * positive band is a guess, never a promise.
 *
 * ## No number, ever
 * The band carries no figure — no percentage, no score, no count. Figures on
 * decision surfaces are the cost-disclosure lane's fight under its own ADR,
 * and the burndown/compare guard tests pin this surface family figure-free.
 * Every reason renders through the fixed copy below, which is itself pinned
 * digit-free by test.
 *
 * ## Not calibrated
 * Nothing in this repository relates a band to whether an edit was actually
 * kept. `well-supported` means "several local signals line up", not "likely
 * correct"; the band ORDERS evidence, it does not estimate a probability.
 *
 * ## The two reserved inputs
 * `preflightScore` and `repeatedPolicyRejections` live outside this region
 * (intake-side preflight; a workspace ref with no prop). They stay `null`
 * until the workspace lane supplies them, `null` means "not supplied" and is
 * NEVER read as zero: a `null` contributes no reason at all, while a supplied
 * low value contributes its weak/repeated reason. No weight is fabricated
 * over a missing signal.
 *
 * DOM-free, React-free, store-free, deterministic over its arguments.
 */

export type ProposalConfidenceBandV1 = 'well-supported' | 'mixed' | 'thin';

export const PROPOSAL_CONFIDENCE_REASONS_V1 = [
  'plan-proven',
  'plan-departed',
  'no-plan',
  'outcome-asserted',
  'outcome-unasserted',
  'run-shortfall-observed',
  'run-verdict-failed',
  'run-verdicts-passed',
  'kept-this-kind-before',
  // Reserved for the workspace lane's handoff; never inferred locally.
  'preflight-strong',
  'preflight-weak',
  'policy-rejections-repeated',
] as const;

export type ProposalConfidenceReasonV1 =
  (typeof PROPOSAL_CONFIDENCE_REASONS_V1)[number];

/**
 * Fixed, digit-free reason copy. Sentence fragments; the chip composes them
 * after its band label. Never model text, never a figure.
 */
export const PROPOSAL_CONFIDENCE_REASON_COPY_V1: Readonly<
  Record<ProposalConfidenceReasonV1, string>
> = Object.freeze({
  'plan-proven': 'it matches a step of the approved plan',
  'plan-departed': 'it departed from the approved plan',
  'no-plan': 'no approved plan covers it',
  'outcome-asserted': 'it predicts a locally checkable outcome',
  'outcome-unasserted': 'it predicts no locally checkable outcome',
  'run-shortfall-observed': 'an earlier attempt in this run fell short',
  'run-verdict-failed': 'a deferred edit in this run failed its check',
  'run-verdicts-passed': 'the checked deferred edits in this run passed',
  'kept-this-kind-before': 'you kept this kind of edit before on this device',
  'preflight-strong': 'the goal preflight found strong capability matches',
  'preflight-weak': 'the goal preflight found weak capability matches',
  'policy-rejections-repeated':
    'this run has had similar proposals rejected repeatedly',
});

export const PROPOSAL_CONFIDENCE_EXACT_LOCAL_VISIBILITY_OUTCOME_COPY_V1 =
  'no numeric outcome was predicted; the exact visibility value is checked when applied';

export type ProposalConfidenceOutcomeCopyContextV1 =
  | 'exact-local-visibility'
  | null;

/** Narrows only the displayed outcome fragment for one exact local layer edit. */
export function proposalConfidenceOutcomeCopyContextV1({
  activeRunSource,
  expectation,
  proposal,
}: {
  readonly activeRunSource: AgentRunSourceV1;
  readonly expectation: AgentOutcomeExpectationParseV1 | null;
  readonly proposal: AgentProposalV1;
}): ProposalConfidenceOutcomeCopyContextV1 {
  if (
    activeRunSource !== 'local-planner' ||
    expectation !== null ||
    proposal.kind !== 'tool-call' ||
    proposal.tool !== 'gimpshop.set_layer_properties'
  )
    return null;
  const properties = parseAgentSetLayerPropertiesV1(proposal.args);
  return properties?.visible !== undefined &&
    properties.opacityBps === undefined &&
    properties.blendMode === undefined
    ? 'exact-local-visibility'
    : null;
}

/** Keeps the confidence evidence unchanged while selecting its one narrow explanation. */
export function proposalConfidenceReasonCopyV1(
  reason: ProposalConfidenceReasonV1,
  context: ProposalConfidenceOutcomeCopyContextV1 = null,
): string {
  return context === 'exact-local-visibility' && reason === 'outcome-unasserted'
    ? PROPOSAL_CONFIDENCE_EXACT_LOCAL_VISIBILITY_OUTCOME_COPY_V1
    : PROPOSAL_CONFIDENCE_REASON_COPY_V1[reason];
}

export const PROPOSAL_CONFIDENCE_BAND_COPY_V1: Readonly<
  Record<ProposalConfidenceBandV1, string>
> = Object.freeze({
  'well-supported': 'Local guess: well supported',
  mixed: 'Local guess: mixed signals',
  thin: 'Local guess: thin support',
});

export interface ProposalConfidenceInputV1 {
  readonly planRelation: ProposalPlanRelation;
  readonly expectationOk: boolean;
  readonly shortfallEntries: number;
  readonly deferredVerdicts: readonly ('pass' | 'fail' | 'unverifiable')[];
  readonly keptThisKindBefore: boolean;
  /** Workspace handoffs. `null` until supplied; never guessed, never read as 0. */
  readonly preflightScore: number | null;
  readonly repeatedPolicyRejections: number | null;
}

export interface ProposalConfidenceV1 {
  readonly band: ProposalConfidenceBandV1;
  readonly reasons: readonly ProposalConfidenceReasonV1[];
  readonly advisoryOnly: true;
}

/**
 * `preflightScore` is the preflight's deterministic weighted whole-word hit
 * count (ranking only; an anchor hit scores 3). At or above one anchor's
 * weight reads as strong; anything below — including 0 — as weak. `null`
 * contributes nothing.
 */
const PREFLIGHT_STRONG_MIN_SCORE = 3;
/** Mirrors the workspace's own strike fence, which acts from 2 rejections. */
const REPEATED_REJECTIONS_MIN = 2;

const SUPPORTING: ReadonlySet<ProposalConfidenceReasonV1> = new Set([
  'plan-proven',
  'outcome-asserted',
  'run-verdicts-passed',
  'kept-this-kind-before',
  'preflight-strong',
]);
const UNDERMINING: ReadonlySet<ProposalConfidenceReasonV1> = new Set([
  'plan-departed',
  'outcome-unasserted',
  'run-shortfall-observed',
  'run-verdict-failed',
  'preflight-weak',
  'policy-rejections-repeated',
]);

/** Orders the region's local evidence into a band. See the module header. */
export function deriveProposalConfidenceV1(
  input: ProposalConfidenceInputV1,
): ProposalConfidenceV1 {
  const reasons: ProposalConfidenceReasonV1[] = [];

  if (input.planRelation === 'matched') reasons.push('plan-proven');
  else if (input.planRelation === 'departed') reasons.push('plan-departed');
  else reasons.push('no-plan');

  reasons.push(input.expectationOk ? 'outcome-asserted' : 'outcome-unasserted');

  if (input.shortfallEntries > 0) reasons.push('run-shortfall-observed');

  if (input.deferredVerdicts.some((verdict) => verdict === 'fail'))
    reasons.push('run-verdict-failed');
  else if (
    input.deferredVerdicts.length > 0 &&
    input.deferredVerdicts.every((verdict) => verdict === 'pass')
  )
    reasons.push('run-verdicts-passed');

  if (input.keptThisKindBefore) reasons.push('kept-this-kind-before');

  if (input.preflightScore !== null)
    reasons.push(
      input.preflightScore >= PREFLIGHT_STRONG_MIN_SCORE
        ? 'preflight-strong'
        : 'preflight-weak',
    );

  if (
    input.repeatedPolicyRejections !== null &&
    input.repeatedPolicyRejections >= REPEATED_REJECTIONS_MIN
  )
    reasons.push('policy-rejections-repeated');

  let supporting = 0;
  let undermining = 0;
  for (const reason of reasons) {
    if (SUPPORTING.has(reason)) supporting += 1;
    else if (UNDERMINING.has(reason)) undermining += 1;
  }
  const band: ProposalConfidenceBandV1 =
    supporting >= 2 && undermining === 0
      ? 'well-supported'
      : undermining >= 2 && supporting === 0
        ? 'thin'
        : 'mixed';

  return Object.freeze({
    band,
    reasons: Object.freeze(reasons),
    advisoryOnly: true,
  });
}
