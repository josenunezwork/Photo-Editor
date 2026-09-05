/**
 * The one-use, in-memory grant a Canvas Reply strength release mints.
 *
 * ## What this is, and what it is not
 * A release is the operator's hand on a displayed frame: they moved a slider
 * over the real speculative pixels and let go at one exact value. That is a
 * stronger source for THAT magnitude than model prose — and permission for
 * nothing else. This module turns the gesture into an opaque object that can
 * be validated once, consumed once, and used to authorize exactly one call
 * with exactly the args the operator saw.
 *
 * It does not execute, mutate, preview, render, persist, or send anything. It
 * grants no range, no second use, no neighbouring value, no provider shortcut,
 * and no new tool, operation, target, or family. The ordinary execution gate,
 * mutation checkpoint, commit witness, History entry, budget, and result
 * review all remain mandatory after a token is consumed.
 *
 * ## Two authorities, two readers, no merge
 * `approved-plan-step` and `proposed-plan-step` are the two plan-bound halves
 * of the ADR 0034 second amendment: a released magnitude inside ONE already
 * approved keyless preset step, or inside one step of the plan card still on
 * screen. `unplanned-keyless` is ADR 0069's separate authority (Accepted
 * 2026-09-03, keyless-only): the operator's hand on an ordinary keyless
 * proposal that no plan step backs at all.
 *
 * The token shape is shared; the authorities are not merged. The ADR 0034
 * readers accept only the two plan members, and ADR 0069's policy option
 * accepts only `unplanned-keyless` — each rejects the other's member. That is
 * why `consume` refuses an `unplanned-keyless` token that arrives with any plan
 * transition stated, and why the plan members can never reach the policy option.
 *
 * ## Why the token cannot be forged or replayed
 * The exported shape is readable data, but a value is a token only if THIS
 * module minted it: sealed records live in a module-private `WeakMap` keyed by
 * object identity, and the live set is a private `WeakSet`. An object literal
 * with every field copied is not a token. Consumption removes the token from
 * the live set BEFORE any validation, so a failed consume still burns it —
 * there is no probe-then-retry.
 *
 * ## Nothing durable, ever
 * A token is never serialized, persisted, journalled, or reconstructed, and no
 * field of it may enter a provider-visible DTO. Durable taste data may choose
 * where a handle STARTS; it can never satisfy, recreate, or extend a token.
 */
import { canonicalStableJson, type CanonicalJsonBudget } from '@/lib/automation/core/canonicalJson';
import { sha256Text, type Sha256Hex } from '@/lib/automation/core/digest';
import { getOpDefinition, type ParamSpec } from '@/engine/ops/registry';
import {
  parseAgentAddAdjustmentV1,
  type AgentAddAdjustmentV1,
} from '@/lib/automation/agent/agentAdjustment';
import {
  parseAgentManageEffectV1,
  type AgentEffectParamV1,
  type AgentManageEffectV1,
} from '@/lib/automation/agent/agentEffect';
import {
  parseAgentSetLayerPropertiesV1,
  type AgentSetLayerPropertiesV1,
} from '@/lib/automation/agent/agentDocumentGraph';
import {
  AGENT_OUTCOME_EXPECTATION_V1,
  AGENT_OUTCOME_METRICS,
  type AgentOutcomeAssertionV1,
  type AgentOutcomeExpectationV1,
} from '@/lib/automation/agent/agentOutcomeAssertion';
import type { AgentPlanStepV1 } from '@/lib/automation/agent/agentRunProtocol';
import type { AgentRunPlanStateV1 } from '@/lib/automation/agent/run/agentRunPlan';
import type { Document } from '@/model/Document';

export const AGENT_PROPOSAL_STRENGTH_RELEASE_KIND_V1 = 'agent-proposal-strength-release-v1' as const;

/** Only the local planner may supply a release. No provider path may. */
export const AGENT_PROPOSAL_STRENGTH_RELEASE_SOURCE_V1 = 'local-planner' as const;

/**
 * The three scalar previewable families, restated here rather than imported
 * from the automation runtime: `src/lib/automation` is UI-neutral and must not
 * reach into `src/automationRuntime`. A test pins the two lists equal.
 */
export const AGENT_PROPOSAL_STRENGTH_RELEASE_FAMILIES_V1 = Object.freeze([
  'manage-effect',
  'add-adjustment',
  'set-layer-properties',
] as const);
export type AgentProposalStrengthReleaseFamilyV1 =
  (typeof AGENT_PROPOSAL_STRENGTH_RELEASE_FAMILIES_V1)[number];

/**
 * The accepted authority kinds. The first two are plan-bound halves of the SAME
 * ADR 0034 second amendment; the third is ADR 0069's own, separately accepted
 * authority and is read by exactly one thing (the execution policy's
 * `operatorReleasedProposal` option).
 *
 * - `approved-plan-step` — the release happened at a proposal review that the
 *   run loop had already matched to a live approved step, so the exact
 *   before→after plan transition existed and is sealed into the token.
 * - `proposed-plan-step` — the release happened on the **plan card**, before
 *   `Approve Plan`. The transition does not exist yet, so what is sealed is the
 *   exact plan the operator was looking at (`planProposed`, status `proposed`)
 *   and which of its steps the handle was bound to. Consume then requires the
 *   live approved transition to be that same plan's own: the same proposal
 *   instant, the same step count, the same step shape, and a cursor advancing
 *   across exactly the sealed index — plus the run loop's own `planActionId`
 *   record of which plan card it approved. Step OBJECTS cannot be compared
 *   across that gap: `freezeState` clones every step on approval and on every
 *   advance. See the CR3c deviations in `.codex/cr3-the-handle.md`.
 * - `unplanned-keyless` — CR3d / ADR 0069. There is no plan step, and that is
 *   the member's whole content: an ordinary keyless proposal review, an already
 *   admissible proposal, and one exact magnitude the operator released over the
 *   displayed frame. It seals no plan, states no cursor, and carries no field
 *   beyond its `kind`; every identity, fingerprint, magnitude-purity, frame and
 *   exact-args term of the other members applies to it byte for byte.
 */
export const AGENT_PROPOSAL_STRENGTH_RELEASE_AUTHORITY_KINDS_V1 = Object.freeze([
  'approved-plan-step',
  'proposed-plan-step',
  'unplanned-keyless',
] as const);

/** The single member ADR 0069's policy option reads, and the only one it reads. */
export const AGENT_PROPOSAL_STRENGTH_UNPLANNED_AUTHORITY_KIND_V1 = 'unplanned-keyless' as const;

export const AGENT_PROPOSAL_STRENGTH_MIN_PERMILLE_V1 = 0;
export const AGENT_PROPOSAL_STRENGTH_MAX_PERMILLE_V1 = 2_000;

/**
 * The digest domain a released/source proposal fingerprint must have been
 * minted under — the derivation's `PROPOSAL_STRENGTH_VARIANT_FINGERPRINT_DOMAIN_V2`,
 * restated for the same layering reason as the family list. A test pins them
 * equal; if they ever drift, every mint fails closed rather than admitting an
 * unverified digest.
 */
export const AGENT_PROPOSAL_STRENGTH_FINGERPRINT_DOMAIN_V1 = 'gimpshop.proposal-strength-variant.v2';

/** Matches the derivation's canonicalization budget exactly. */
const RELEASE_CANONICAL_BUDGET: CanonicalJsonBudget = Object.freeze({
  maxDepth: 8,
  maxNodes: 256,
  maxStringCodeUnits: 8_192,
  maxUtf8Bytes: 32_768,
});

/**
 * The exact plan transition a release is sealed against. The plan objects are
 * in-memory identity witnesses, never serialized plan authority: an equal-
 * looking replacement is a different object and fails.
 */
export interface AgentProposalStrengthReleasePlanAuthorityV1 {
  readonly kind: 'approved-plan-step';
  readonly planBefore: AgentRunPlanStateV1;
  readonly planAfter: AgentRunPlanStateV1;
  readonly step: AgentPlanStepV1;
  readonly cursorBefore: number;
  readonly cursorAfter: number;
}

/**
 * The plan seat's authority: the exact **proposed** plan card the operator was
 * looking at when they let go, plus which of its steps the handle was bound to.
 *
 * `Approve Plan` has not happened yet, so there is no before→after transition
 * to seal — sealing a reconstructed one would be proving something the token
 * built rather than something that happened. What is sealed instead is the
 * exact `AgentRunPlanStateV1` the card rendered and which of its steps the
 * handle was bound to.
 *
 * Note what this seat CANNOT use: step object identity. `freezeState` clones
 * every step (`agentRunPlan.ts`), so the objects the card rendered are provably
 * not the objects the executing turn holds. The chain that survives is
 * `proposedAtMs` + `runId`/`documentId` + step count and shape + cursor index —
 * and, decisively, the run loop's own record of which plan action it approved,
 * which the token can never supply and which a run may set only once (a second
 * plan proposal is refused `plan-already-proposed`).
 */
export interface AgentProposalStrengthReleaseProposedPlanAuthorityV1 {
  readonly kind: 'proposed-plan-step';
  /** Status `proposed`, cursor 0 — the card as displayed, never approved here. */
  readonly planProposed: AgentRunPlanStateV1;
  /** `planProposed.steps[stepIndex]` as the card held it. */
  readonly step: AgentPlanStepV1;
  readonly stepIndex: number;
}

/**
 * CR3d / ADR 0069 — the unplanned keyless seat, in full.
 *
 * The interface is one literal field on purpose. A release that no plan step
 * backs must prove exactly what every other release proves — source, family,
 * identity, magnitude purity, both fingerprints, the displayed frame, and the
 * exact concrete proposal — and must prove **nothing about a plan**, because
 * there is no plan to be right or wrong about. Any extra own property is
 * refused at mint rather than ignored: an authority object carrying a
 * plan-shaped field is a caller that believes this member is plan-bound, and
 * the safest reading of that belief is that one of us is wrong.
 */
export interface AgentProposalStrengthReleaseUnplannedAuthorityV1 {
  readonly kind: typeof AGENT_PROPOSAL_STRENGTH_UNPLANNED_AUTHORITY_KIND_V1;
}

/**
 * The whole authority union — two plan-bound members of the ADR 0034 second
 * amendment, and ADR 0069's unplanned member. They share a token shape and
 * nothing else: the plan readers reject `unplanned-keyless`, and the policy
 * option rejects both plan members.
 */
export type AgentProposalStrengthReleaseAuthorityV1 =
  | AgentProposalStrengthReleasePlanAuthorityV1
  | AgentProposalStrengthReleaseProposedPlanAuthorityV1
  | AgentProposalStrengthReleaseUnplannedAuthorityV1;

export interface AgentProposalStrengthReleaseV1 {
  readonly kind: typeof AGENT_PROPOSAL_STRENGTH_RELEASE_KIND_V1;
  readonly source: typeof AGENT_PROPOSAL_STRENGTH_RELEASE_SOURCE_V1;
  readonly family: AgentProposalStrengthReleaseFamilyV1;
  readonly authority: AgentProposalStrengthReleaseAuthorityV1;
  readonly runId: string;
  readonly actionId: string;
  readonly documentId: string;
  readonly expectedDocument: Document;
  readonly expectedRevision: number;
  readonly documentGeneration: number;
  readonly sourceProposalFingerprint: Sha256Hex;
  readonly releasedProposalFingerprint: Sha256Hex;
  /** Safe integer 0…2000; 0 is the registry-neutral baseline, not numeric zero. */
  readonly strengthPermille: number;
  /** The opaque proof the exact displayed frame was live when this was sealed. */
  readonly displayedFrameProof: object;
}

export type AgentProposalStrengthReleaseRefusalCodeV1 =
  /** Anything but the literal `local-planner`. No provider seat may mint one. */
  | 'release-source-not-keyless'
  /** A family outside the three scalar previewable families. */
  | 'release-family-not-previewable'
  /** A malformed authority object, or an authority kind this Cut does not admit. */
  | 'release-authority-invalid'
  /** The before→after plan/step/cursor transition is not the one it claims. */
  | 'release-plan-transition-invalid'
  /** Run, action, document, revision, or generation identity is missing or inconsistent. */
  | 'release-identity-invalid'
  /** `strengthPermille` is not an uncoerced safe integer inside 0…2000. */
  | 'release-strength-invalid'
  /** A fingerprint is malformed, or does not match the proposal it claims to cover. */
  | 'release-fingerprint-invalid'
  /** The closed family parser refuses the source or released proposal. */
  | 'release-proposal-invalid'
  /** Either proposal mixes magnitude with an orthogonal enum/boolean/visibility/blend delta. */
  | 'release-not-magnitude-pure'
  /** The released proposal changed something other than its scalable magnitude. */
  | 'release-proposal-drift'
  /** The exact frame was not displayed and live when the release was sealed. */
  | 'release-frame-not-displayed'
  /** The value handed to consume was never minted here. */
  | 'release-not-minted'
  /** One release, one use: this token was already spent, successfully or not. */
  | 'release-already-consumed'
  /** Run, action, document, plan transition, or frame proof drifted before consume. */
  | 'release-drifted'
  /** The proposal about to execute is not the exact one the operator released. */
  | 'release-proposal-mismatch';

export type AgentProposalStrengthReleaseMintOutcomeV1 =
  | Readonly<{ ok: true; release: AgentProposalStrengthReleaseV1 }>
  | Readonly<{ ok: false; code: AgentProposalStrengthReleaseRefusalCodeV1 }>;

export type AgentProposalStrengthReleaseConsumeOutcomeV1 =
  | Readonly<{ ok: true; release: AgentProposalStrengthReleaseV1 }>
  | Readonly<{ ok: false; code: AgentProposalStrengthReleaseRefusalCodeV1 }>;

export interface AgentProposalStrengthReleaseMintRequestV1 {
  readonly source: string;
  readonly family: string;
  readonly authority: unknown;
  readonly runId: string;
  readonly actionId: string;
  readonly documentId: string;
  readonly expectedDocument: Document;
  readonly expectedRevision: number;
  readonly documentGeneration: number;
  /** The admitted base proposal, exactly as the review holds it. */
  readonly sourceProposal: unknown;
  readonly sourceProposalFingerprint: string;
  /** The concrete proposal the operator released, already parser-revalidated. */
  readonly releasedProposal: unknown;
  readonly releasedProposalFingerprint: string;
  readonly strengthPermille: number;
  readonly displayedFrameProof: object;
  /**
   * Whether the exact released frame was still the live displayed frame at the
   * moment of release. `false` refuses; there is no "probably displayed".
   */
  readonly displayedFrameLive: boolean;
}

export interface AgentProposalStrengthReleaseConsumeRequestV1 {
  readonly token: unknown;
  readonly source: string;
  readonly runId: string;
  readonly actionId: string;
  readonly documentId: string;
  readonly currentDocument: Document;
  readonly currentRevision: number;
  readonly documentGeneration: number;
  /**
   * The live plan transition this call is executing under.
   *
   * Optional since CR3d, and the optionality is a fence rather than a
   * convenience: an `unplanned-keyless` release must arrive with **every** one
   * of these five absent, and a plan-bound release must arrive with all of them
   * present and matching. A caller that states a transition for an unplanned
   * token is refused, not tolerated.
   */
  readonly planBefore?: AgentRunPlanStateV1;
  readonly planAfter?: AgentRunPlanStateV1;
  readonly step?: AgentPlanStepV1;
  readonly cursorBefore?: number;
  readonly cursorAfter?: number;
  /** The exact proposal object the run loop is about to hand the executor. */
  readonly approvedProposal: unknown;
  readonly sourceProposalFingerprint: string;
  readonly displayedFrameProof: object;
  /**
   * The action id of the **plan proposal** whose card carried the handle, read
   * from the run loop's own record of the plan it approved — never from the
   * token being validated. Required by, and only consulted for, a
   * `proposed-plan-step` release: the executing step arrives on a later turn
   * with an action id of its own, so `actionId` above cannot be the sealed one.
   */
  readonly planActionId?: string;
}

interface SealedReleaseRecordV1 {
  readonly family: AgentProposalStrengthReleaseFamilyV1;
  readonly sourceCanonical: string;
  readonly releasedCanonical: string;
}

/**
 * Module-private. A value is a token ONLY if it is a key here — copying every
 * field of a real token produces an object this map has never seen.
 */
const SEALED = new WeakMap<object, SealedReleaseRecordV1>();
/** Minted and not yet spent. Consume removes before it validates anything. */
const LIVE = new WeakSet<object>();
/**
 * Spent AND fully validated — the only tokens `agentProposalStrengthReleaseAdmitsCallV1`
 * will speak for.
 *
 * A failed consume never lands here, so the policy option cannot be reached by
 * a token that was minted and revoked, minted and drifted, or handed straight
 * to the policy without ever passing the run loop's consume. Membership is
 * permanent within the tab session on purpose: one-use is `consume`'s fence,
 * and a predicate that flipped to `false` under a second read would turn a
 * retried classification of the SAME call into a refusal.
 */
const CONSUMED = new WeakSet<object>();

const FAMILIES = new Set<string>(AGENT_PROPOSAL_STRENGTH_RELEASE_FAMILIES_V1);
const HEX_64 = /^[0-9a-f]{64}$/;

function refuse(code: AgentProposalStrengthReleaseRefusalCodeV1): Readonly<{
  ok: false;
  code: AgentProposalStrengthReleaseRefusalCodeV1;
}> {
  return Object.freeze({ ok: false as const, code });
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function isSafeIndex(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

type ParsedProposalV1 =
  | Readonly<{ family: 'manage-effect'; parsed: AgentManageEffectV1 }>
  | Readonly<{ family: 'add-adjustment'; parsed: AgentAddAdjustmentV1 }>
  | Readonly<{ family: 'set-layer-properties'; parsed: AgentSetLayerPropertiesV1 }>;

function parseProposal(
  family: AgentProposalStrengthReleaseFamilyV1,
  proposal: unknown,
): ParsedProposalV1 | null {
  switch (family) {
    case 'manage-effect': {
      const parsed = parseAgentManageEffectV1(proposal);
      return parsed ? { family, parsed } : null;
    }
    case 'add-adjustment': {
      const parsed = parseAgentAddAdjustmentV1(proposal);
      return parsed ? { family, parsed } : null;
    }
    case 'set-layer-properties': {
      const parsed = parseAgentSetLayerPropertiesV1(proposal);
      return parsed ? { family, parsed } : null;
    }
  }
}

function registrySpecs(op: string): ReadonlyMap<string, ParamSpec> {
  return new Map(
    getOpDefinition(op as Parameters<typeof getOpDefinition>[0]).params.map((spec) => [spec.name, spec]),
  );
}

/**
 * Magnitude purity, the same rule the derivation proves: every mutable field
 * is a numeric registry slider/angle parameter or optional opacity. An enum,
 * checkbox, colour, fixed numeric array, visibility, or blend-mode field makes
 * the proposal ineligible, because there is no defined fraction of one and the
 * operator's hand never authored it.
 */
function paramsAreMagnitudePure(
  specs: ReadonlyMap<string, ParamSpec>,
  params: Readonly<Record<string, AgentEffectParamV1>> | undefined,
): boolean {
  if (params === undefined) return true;
  for (const [key, value] of Object.entries(params)) {
    const spec = specs.get(key);
    if (!spec) return false;
    if (spec.kind !== 'slider' && spec.kind !== 'angle') return false;
    if (typeof value !== 'number') return false;
    if (typeof spec.defaultValue !== 'number') return false;
  }
  return true;
}

function isMagnitudePure(candidate: ParsedProposalV1): boolean {
  switch (candidate.family) {
    case 'manage-effect': {
      const { parsed } = candidate;
      if (parsed.action !== 'add' && parsed.action !== 'update') return false;
      if (parsed.enabled !== undefined) return false;
      return paramsAreMagnitudePure(registrySpecs(parsed.op), parsed.params);
    }
    case 'add-adjustment':
      return paramsAreMagnitudePure(registrySpecs(candidate.parsed.op), candidate.parsed.params);
    case 'set-layer-properties': {
      const { parsed } = candidate;
      return parsed.opacityBps !== undefined
        && parsed.visible === undefined
        && parsed.blendMode === undefined;
    }
  }
}

/**
 * Whether the released proposal changed ONLY its scalable magnitude. Same
 * family, tool, operation, target, and bindings; same parameter key set. This
 * is the structural half of "one exact displayed release, never a range" — the
 * numeric half is the canonical/fingerprint match beside it.
 */
function sameNonMagnitudeShape(source: ParsedProposalV1, released: ParsedProposalV1): boolean {
  if (source.family !== released.family) return false;
  switch (source.family) {
    case 'manage-effect': {
      const left = source.parsed;
      const right = (released as Extract<ParsedProposalV1, { family: 'manage-effect' }>).parsed;
      if (left.action !== right.action) return false;
      if (left.target !== right.target) return false;
      if (left.layer !== right.layer) return false;
      if (left.effectIndex !== right.effectIndex) return false;
      if (left.op !== right.op) return false;
      if ((left.params === undefined) !== (right.params === undefined)) return false;
      if ((left.opacityBps === undefined) !== (right.opacityBps === undefined)) return false;
      const leftKeys = Object.keys(left.params ?? {}).sort();
      const rightKeys = Object.keys(right.params ?? {}).sort();
      return leftKeys.length === rightKeys.length
        && leftKeys.every((key, index) => key === rightKeys[index]);
    }
    case 'add-adjustment': {
      const left = source.parsed;
      const right = (released as Extract<ParsedProposalV1, { family: 'add-adjustment' }>).parsed;
      if (left.action !== right.action) return false;
      if (left.target !== right.target) return false;
      if (left.layer !== right.layer) return false;
      if (left.op !== right.op) return false;
      if ((left.opacityBps === undefined) !== (right.opacityBps === undefined)) return false;
      const leftKeys = Object.keys(left.params).sort();
      const rightKeys = Object.keys(right.params).sort();
      return leftKeys.length === rightKeys.length
        && leftKeys.every((key, index) => key === rightKeys[index]);
    }
    case 'set-layer-properties': {
      const left = source.parsed;
      const right = (released as Extract<ParsedProposalV1, { family: 'set-layer-properties' }>).parsed;
      return left.layer === right.layer;
    }
  }
}

function canonicalProposal(
  family: AgentProposalStrengthReleaseFamilyV1,
  candidate: ParsedProposalV1,
): string | null {
  try {
    return canonicalStableJson({ family, proposal: candidate.parsed }, RELEASE_CANONICAL_BUDGET);
  } catch {
    return null;
  }
}

/**
 * Structural equality for one plan step, over its exact own keys.
 *
 * Object identity cannot be used across the plan-seat gap: `freezeState`
 * **clones every step** on approval and on every cursor advance
 * (`agentRunPlan.ts`), so the frozen object the card rendered is provably not
 * the object the executing turn holds. What survives is the step's content, the
 * plan's `proposedAtMs`, its `runId`/`documentId`, and the run loop's own
 * record of which plan action it approved — and those together are what this
 * seat is proved by. A three-field closed shape is small enough to compare
 * exactly rather than deeply.
 */
function samePlanStepShape(left: AgentPlanStepV1, right: unknown): boolean {
  if (typeof right !== 'object' || right === null) return false;
  const candidate = right as AgentPlanStepV1;
  if (left.tool !== candidate.tool) return false;
  if (left.targetKind !== candidate.targetKind) return false;
  if (left.operation !== candidate.operation) return false;
  const leftKeys = Object.getOwnPropertyNames(left);
  const rightKeys = Object.getOwnPropertyNames(candidate);
  if (leftKeys.length !== rightKeys.length) return false;
  return leftKeys.every((key) => rightKeys.includes(key));
}

function validProposedPlanAuthority(
  candidate: Record<string, unknown>,
  runId: string,
  documentId: string,
): AgentProposalStrengthReleaseProposedPlanAuthorityV1 | AgentProposalStrengthReleaseRefusalCodeV1 {
  const planProposed = candidate['planProposed'] as AgentRunPlanStateV1 | undefined;
  const step = candidate['step'] as AgentPlanStepV1 | undefined;
  const stepIndex = candidate['stepIndex'];
  if (!planProposed || typeof planProposed !== 'object') return 'release-authority-invalid';
  if (!step || typeof step !== 'object') return 'release-authority-invalid';
  if (!isSafeIndex(stepIndex)) return 'release-authority-invalid';
  // The card the operator was looking at: proposed, un-advanced, not torn down.
  if (planProposed.status !== 'proposed') return 'release-plan-transition-invalid';
  if (planProposed.cursor !== 0) return 'release-plan-transition-invalid';
  if (planProposed.teardownCode !== null) return 'release-plan-transition-invalid';
  if (stepIndex >= planProposed.steps.length) return 'release-plan-transition-invalid';
  // Identity, not equality: the exact frozen step object of the exact card.
  if (planProposed.steps[stepIndex] !== step) return 'release-plan-transition-invalid';
  if (planProposed.runId !== runId) return 'release-plan-transition-invalid';
  if (planProposed.documentId !== documentId) return 'release-plan-transition-invalid';
  return Object.freeze({
    kind: 'proposed-plan-step' as const,
    planProposed,
    step,
    stepIndex,
  });
}

function validReleaseAuthority(
  authority: unknown,
  runId: string,
  documentId: string,
): AgentProposalStrengthReleaseAuthorityV1 | AgentProposalStrengthReleaseRefusalCodeV1 {
  if (typeof authority !== 'object' || authority === null || Array.isArray(authority)) {
    return 'release-authority-invalid';
  }
  const candidate = authority as Record<string, unknown>;
  // Three accepted kinds, and nothing else. A kind outside the frozen list —
  // including a future member some other lane has only drafted — lands here.
  if (!AGENT_PROPOSAL_STRENGTH_RELEASE_AUTHORITY_KINDS_V1.includes(candidate['kind'] as never)) {
    return 'release-authority-invalid';
  }
  if (candidate['kind'] === AGENT_PROPOSAL_STRENGTH_UNPLANNED_AUTHORITY_KIND_V1) {
    // ADR 0069's member is its `kind` and nothing else. A plan-shaped field
    // smuggled alongside it is refused rather than dropped, so no later reader
    // can find a transition on a token that never had one.
    if (Object.getOwnPropertyNames(candidate).length !== 1) return 'release-authority-invalid';
    return Object.freeze({ kind: AGENT_PROPOSAL_STRENGTH_UNPLANNED_AUTHORITY_KIND_V1 });
  }
  if (candidate['kind'] === 'proposed-plan-step') {
    return validProposedPlanAuthority(candidate, runId, documentId);
  }
  const planBefore = candidate['planBefore'] as AgentRunPlanStateV1 | undefined;
  const planAfter = candidate['planAfter'] as AgentRunPlanStateV1 | undefined;
  const step = candidate['step'] as AgentPlanStepV1 | undefined;
  const cursorBefore = candidate['cursorBefore'];
  const cursorAfter = candidate['cursorAfter'];
  if (!planBefore || typeof planBefore !== 'object') return 'release-authority-invalid';
  if (!planAfter || typeof planAfter !== 'object') return 'release-authority-invalid';
  if (!step || typeof step !== 'object') return 'release-authority-invalid';
  if (!isSafeIndex(cursorBefore) || !isSafeIndex(cursorAfter)) return 'release-authority-invalid';
  // A cursor only ever moves forward by exactly one matched step.
  if (cursorAfter !== cursorBefore + 1) return 'release-plan-transition-invalid';
  if (planBefore.cursor !== cursorBefore) return 'release-plan-transition-invalid';
  if (planAfter.cursor !== cursorAfter) return 'release-plan-transition-invalid';
  // Identity, not equality: the exact step object of the exact pre-evaluation
  // plan. An equal-looking replacement is a different plan.
  if (planBefore.steps[cursorBefore] !== step) return 'release-plan-transition-invalid';
  if (planBefore.status !== 'approved') return 'release-plan-transition-invalid';
  if (planBefore.runId !== runId || planAfter.runId !== runId) return 'release-plan-transition-invalid';
  if (planBefore.documentId !== documentId || planAfter.documentId !== documentId) {
    return 'release-plan-transition-invalid';
  }
  return Object.freeze({
    kind: 'approved-plan-step' as const,
    planBefore,
    planAfter,
    step,
    cursorBefore,
    cursorAfter,
  });
}

/**
 * Mints one release. Every admission term of the ADR 0034 second amendment is
 * checked here; a single failure returns a closed code and no token exists.
 *
 * The fingerprints are not taken on trust: each is RECOMPUTED over the
 * canonical JSON of the re-parsed proposal it claims to cover. A caller cannot
 * hand in a digest of one proposal and the args of another.
 */
export async function mintAgentProposalStrengthReleaseV1(
  request: AgentProposalStrengthReleaseMintRequestV1,
): Promise<AgentProposalStrengthReleaseMintOutcomeV1> {
  if (request.source !== AGENT_PROPOSAL_STRENGTH_RELEASE_SOURCE_V1) {
    return refuse('release-source-not-keyless');
  }
  if (!FAMILIES.has(request.family)) return refuse('release-family-not-previewable');
  const family = request.family as AgentProposalStrengthReleaseFamilyV1;

  if (!isNonEmptyString(request.runId) || !isNonEmptyString(request.actionId)) {
    return refuse('release-identity-invalid');
  }
  if (!isNonEmptyString(request.documentId)) return refuse('release-identity-invalid');
  const document = request.expectedDocument;
  if (typeof document !== 'object' || document === null) return refuse('release-identity-invalid');
  if (document.id !== request.documentId) return refuse('release-identity-invalid');
  if (!Number.isSafeInteger(request.expectedRevision)) return refuse('release-identity-invalid');
  if (document.revision !== request.expectedRevision) return refuse('release-identity-invalid');
  if (!Number.isSafeInteger(request.documentGeneration)) return refuse('release-identity-invalid');

  const authority = validReleaseAuthority(request.authority, request.runId, request.documentId);
  if (typeof authority === 'string') return refuse(authority);

  if (
    typeof request.strengthPermille !== 'number'
    || !Number.isSafeInteger(request.strengthPermille)
    || request.strengthPermille < AGENT_PROPOSAL_STRENGTH_MIN_PERMILLE_V1
    || request.strengthPermille > AGENT_PROPOSAL_STRENGTH_MAX_PERMILLE_V1
  ) {
    return refuse('release-strength-invalid');
  }

  if (!HEX_64.test(request.sourceProposalFingerprint)) return refuse('release-fingerprint-invalid');
  if (!HEX_64.test(request.releasedProposalFingerprint)) return refuse('release-fingerprint-invalid');

  if (typeof request.displayedFrameProof !== 'object' || request.displayedFrameProof === null) {
    return refuse('release-frame-not-displayed');
  }
  if (request.displayedFrameLive !== true) return refuse('release-frame-not-displayed');

  const source = parseProposal(family, request.sourceProposal);
  const released = parseProposal(family, request.releasedProposal);
  if (source === null || released === null) return refuse('release-proposal-invalid');
  if (!isMagnitudePure(source) || !isMagnitudePure(released)) return refuse('release-not-magnitude-pure');
  if (!sameNonMagnitudeShape(source, released)) return refuse('release-proposal-drift');

  const sourceCanonical = canonicalProposal(family, source);
  const releasedCanonical = canonicalProposal(family, released);
  if (sourceCanonical === null || releasedCanonical === null) return refuse('release-proposal-invalid');

  // The digests must actually describe these proposals.
  const [sourceDigest, releasedDigest] = await Promise.all([
    sha256Text(sourceCanonical, { domain: AGENT_PROPOSAL_STRENGTH_FINGERPRINT_DOMAIN_V1 }),
    sha256Text(releasedCanonical, { domain: AGENT_PROPOSAL_STRENGTH_FINGERPRINT_DOMAIN_V1 }),
  ]);
  if (sourceDigest !== request.sourceProposalFingerprint) return refuse('release-fingerprint-invalid');
  if (releasedDigest !== request.releasedProposalFingerprint) return refuse('release-fingerprint-invalid');

  const release: AgentProposalStrengthReleaseV1 = Object.freeze({
    kind: AGENT_PROPOSAL_STRENGTH_RELEASE_KIND_V1,
    source: AGENT_PROPOSAL_STRENGTH_RELEASE_SOURCE_V1,
    family,
    authority,
    runId: request.runId,
    actionId: request.actionId,
    documentId: request.documentId,
    expectedDocument: document,
    expectedRevision: request.expectedRevision,
    documentGeneration: request.documentGeneration,
    sourceProposalFingerprint: request.sourceProposalFingerprint,
    releasedProposalFingerprint: request.releasedProposalFingerprint,
    strengthPermille: request.strengthPermille,
    displayedFrameProof: request.displayedFrameProof,
  });
  SEALED.set(release, Object.freeze({ family, sourceCanonical, releasedCanonical }));
  LIVE.add(release);
  return Object.freeze({ ok: true as const, release });
}

/** Whether a value is a token this module minted (spent or not). */
export function isAgentProposalStrengthReleaseV1(
  value: unknown,
): value is AgentProposalStrengthReleaseV1 {
  return typeof value === 'object' && value !== null && SEALED.has(value);
}

/**
 * Kills a token without consuming it against an expectation: Escape,
 * pointercancel, Stop, source change, pending-review replacement, slow-device
 * withdrawal, unmount, or any failed check upstream. Returns whether a live
 * token was actually revoked.
 */
export function revokeAgentProposalStrengthReleaseV1(token: unknown): boolean {
  if (typeof token !== 'object' || token === null) return false;
  if (!LIVE.has(token)) return false;
  LIVE.delete(token);
  return true;
}

/**
 * Validates and consumes one release against the exact call about to run.
 *
 * Consumption is unconditional: a live token is removed from the live set
 * BEFORE any check, so a failed validation still spends it. There is no
 * probe-then-retry and no second attempt with a different proposal.
 *
 * A success authorizes exactly one call with exactly these args. It does not
 * bypass the executor, the mutation checkpoint, the commit witness, the
 * History entry, the budget, or result review.
 */
export function consumeAgentProposalStrengthReleaseV1(
  request: AgentProposalStrengthReleaseConsumeRequestV1,
): AgentProposalStrengthReleaseConsumeOutcomeV1 {
  const token = request.token;
  if (typeof token !== 'object' || token === null) return refuse('release-not-minted');
  const sealed = SEALED.get(token);
  if (sealed === undefined) return refuse('release-not-minted');
  if (!LIVE.has(token)) return refuse('release-already-consumed');
  // Spend first: a refusal below must never leave a retryable token.
  LIVE.delete(token);
  const release = token as AgentProposalStrengthReleaseV1;

  if (request.source !== AGENT_PROPOSAL_STRENGTH_RELEASE_SOURCE_V1) return refuse('release-source-not-keyless');
  if (release.source !== AGENT_PROPOSAL_STRENGTH_RELEASE_SOURCE_V1) return refuse('release-source-not-keyless');
  if (request.runId !== release.runId) return refuse('release-drifted');
  // The action a release is sealed to. On the proposal seat it is the executing
  // action itself; on the plan seat it is the plan proposal whose card carried
  // the handle, and the run loop must state it from its OWN record of the plan
  // it approved rather than from the token it is validating.
  if (release.authority.kind === 'proposed-plan-step') {
    if (!isNonEmptyString(request.actionId)) return refuse('release-drifted');
    if (request.planActionId !== release.actionId) return refuse('release-drifted');
  } else if (request.actionId !== release.actionId) {
    return refuse('release-drifted');
  }
  if (request.documentId !== release.documentId) return refuse('release-drifted');
  if (request.currentDocument !== release.expectedDocument) return refuse('release-drifted');
  if (request.currentRevision !== release.expectedRevision) return refuse('release-drifted');
  if (request.documentGeneration !== release.documentGeneration) return refuse('release-drifted');
  if (request.displayedFrameProof !== release.displayedFrameProof) return refuse('release-drifted');
  if (request.sourceProposalFingerprint !== release.sourceProposalFingerprint) return refuse('release-drifted');

  const authority = release.authority;
  if (authority.kind === AGENT_PROPOSAL_STRENGTH_UNPLANNED_AUTHORITY_KIND_V1) {
    /**
     * CR3d / ADR 0069 — the unplanned seat proves no plan, and refuses to be
     * consumed as though it did.
     *
     * Every identity, fingerprint, frame and exact-args term above and below
     * already ran. What is left is the negative half of the ADR's "either
     * reader rejects the other member": a stated transition here means the run
     * loop is executing a plan step and reached for the wrong token, so the
     * call fails closed instead of borrowing a proof this member never had.
     */
    if (request.planBefore !== undefined) return refuse('release-plan-transition-invalid');
    if (request.planAfter !== undefined) return refuse('release-plan-transition-invalid');
    if (request.step !== undefined) return refuse('release-plan-transition-invalid');
    if (request.cursorBefore !== undefined) return refuse('release-plan-transition-invalid');
    if (request.cursorAfter !== undefined) return refuse('release-plan-transition-invalid');
  } else if (authority.kind === 'proposed-plan-step') {
    // The five plan terms are required on this seat; `undefined` is drift, not
    // an omission the checks below could survive by comparison alone.
    if (!request.planBefore || !request.planAfter || !request.step) {
      return refuse('release-plan-transition-invalid');
    }
    // The plan seat's whole proof: the live approved transition must be the
    // continuation of the exact card the operator scrubbed on. Approval carries
    // the same `steps` array object and `proposedAtMs` forward, so an
    // equal-looking replacement plan — a second admission of the same wire
    // steps, or a re-proposal after Start Over — is a different array and fails.
    const proposed = authority.planProposed;
    if (request.planBefore.status !== 'approved') return refuse('release-plan-transition-invalid');
    if (request.planBefore.teardownCode !== null) return refuse('release-plan-transition-invalid');
    if (request.planBefore.steps.length !== proposed.steps.length) {
      return refuse('release-plan-transition-invalid');
    }
    // The plan-card instant, carried unchanged through approval and every
    // cursor advance. One plan may be proposed per run (`plan-already-proposed`
    // refuses a second), so this plus the loop's own approved-plan action id is
    // what says "the card the operator scrubbed on became this plan".
    if (request.planBefore.proposedAtMs !== proposed.proposedAtMs) {
      return refuse('release-plan-transition-invalid');
    }
    if (request.planAfter.proposedAtMs !== proposed.proposedAtMs) {
      return refuse('release-plan-transition-invalid');
    }
    if (request.planBefore.runId !== release.runId) return refuse('release-plan-transition-invalid');
    if (request.planAfter.runId !== release.runId) return refuse('release-plan-transition-invalid');
    if (request.planBefore.documentId !== release.documentId) return refuse('release-plan-transition-invalid');
    if (request.planAfter.documentId !== release.documentId) return refuse('release-plan-transition-invalid');
    // …advancing across exactly the step the handle was bound to.
    if (!isSafeIndex(request.cursorBefore) || !isSafeIndex(request.cursorAfter)) {
      return refuse('release-plan-transition-invalid');
    }
    if (request.cursorAfter !== request.cursorBefore + 1) return refuse('release-plan-transition-invalid');
    if (request.cursorBefore !== authority.stepIndex) return refuse('release-plan-transition-invalid');
    if (request.planBefore.cursor !== request.cursorBefore) return refuse('release-plan-transition-invalid');
    if (request.planAfter.cursor !== request.cursorAfter) return refuse('release-plan-transition-invalid');
    // The step's content, not its identity — and it must be the one the live
    // plan is actually pointing at, by identity, within this turn.
    if (!samePlanStepShape(authority.step, request.step)) {
      return refuse('release-plan-transition-invalid');
    }
    if (request.planBefore.steps[request.cursorBefore] !== request.step) {
      return refuse('release-plan-transition-invalid');
    }
    if (!samePlanStepShape(authority.step, proposed.steps[authority.stepIndex])) {
      return refuse('release-plan-transition-invalid');
    }
  } else {
    if (request.planBefore !== authority.planBefore) return refuse('release-plan-transition-invalid');
    if (request.planAfter !== authority.planAfter) return refuse('release-plan-transition-invalid');
    if (request.step !== authority.step) return refuse('release-plan-transition-invalid');
    if (request.cursorBefore !== authority.cursorBefore) return refuse('release-plan-transition-invalid');
    if (request.cursorAfter !== authority.cursorAfter) return refuse('release-plan-transition-invalid');
  }

  // The exact-args matcher. A one-per-mille neighbour, a same-family forged
  // object, or any other concrete proposal canonicalizes differently and is
  // refused; a clamped collision canonicalizes identically and IS the same
  // concrete proposal, not a second grant.
  const approved = parseProposal(release.family, request.approvedProposal);
  if (approved === null) return refuse('release-proposal-invalid');
  const approvedCanonical = canonicalProposal(release.family, approved);
  if (approvedCanonical === null) return refuse('release-proposal-invalid');
  if (approvedCanonical !== sealed.releasedCanonical) return refuse('release-proposal-mismatch');

  CONSUMED.add(token);
  return Object.freeze({ ok: true as const, release });
}

/**
 * CR3d / ADR 0069 — the execution policy's whole question, answered
 * synchronously: *is this exact call the magnitude the operator released, on a
 * token that already proved itself?*
 *
 * It is deliberately narrow on all four axes:
 *
 * - **Minted here.** A field-for-field copy, a deserialized token, or any
 *   object literal is not a key of `SEALED` and answers `false`.
 * - **Consumed here.** Only a token that survived a complete
 *   `consumeAgentProposalStrengthReleaseV1` is in `CONSUMED`, so the policy can
 *   never be the first thing to look at a release. Every drift, identity,
 *   frame and fingerprint term ran before this function can say `true`.
 * - **ADR 0069's member only.** A plan-bound release answers `false` here, and
 *   the plan readers answer `false` for this one. The authorities never merge.
 * - **Exactly these args.** The call is re-parsed by the token's own family
 *   parser and canonicalized with the sealed budget; a one-per-mille neighbour,
 *   a different target, or an extra field canonicalizes differently. The
 *   caller's own `family` label must agree too, so a manage-effect classifier
 *   cannot be answered by an add-adjustment token.
 *
 * It grants nothing by itself. It replaces one term — the literal numeric proof
 * the goal text would otherwise have to carry — inside a classifier whose every
 * other check (provider fence, region review, target availability, document
 * fence, operation naming) still runs unchanged.
 */
export function agentProposalStrengthReleaseAdmitsCallV1(
  token: unknown,
  family: string,
  call: unknown,
): boolean {
  if (typeof token !== 'object' || token === null) return false;
  const sealed = SEALED.get(token);
  if (sealed === undefined) return false;
  if (!CONSUMED.has(token)) return false;
  const release = token as AgentProposalStrengthReleaseV1;
  if (release.source !== AGENT_PROPOSAL_STRENGTH_RELEASE_SOURCE_V1) return false;
  if (release.authority.kind !== AGENT_PROPOSAL_STRENGTH_UNPLANNED_AUTHORITY_KIND_V1) return false;
  if (family !== sealed.family) return false;
  const parsed = parseProposal(sealed.family, call);
  if (parsed === null) return false;
  const canonical = canonicalProposal(sealed.family, parsed);
  return canonical !== null && canonical === sealed.releasedCanonical;
}

const INSPECTION_METRICS = new Set<string>(
  Object.entries(AGENT_OUTCOME_METRICS)
    .filter(([, spec]) => spec.source === 'inspection')
    .map(([metric]) => metric),
);

/** The widest honest direction-only band, in basis points. */
export const AGENT_PROPOSAL_STRENGTH_DIRECTION_RANGE_BP_V1 = Object.freeze([1, 10_000] as const);

/**
 * Narrows a proposal's outcome expectation for a released strength.
 *
 * A magnitude band predicted for the model's or preset's value is not a claim
 * about a number the operator chose; reusing it would launder a prediction
 * into evidence about a human. So at 0 per mille every assertion is dropped —
 * the registry-neutral value may move the document in either direction — and
 * above 0 only inspection-sourced `increase`/`decrease` assertions survive,
 * with metric and direction kept and magnitude widened to the direction-only
 * band. `within`, `unchanged`, and diff-sourced assertions always drop.
 *
 * The result is outcome evidence, never a term of admission.
 */
export function narrowAgentProposalStrengthExpectationV1(
  expectation: AgentOutcomeExpectationV1 | null | undefined,
  strengthPermille: number,
): AgentOutcomeExpectationV1 | null {
  if (!expectation) return null;
  if (
    typeof strengthPermille !== 'number'
    || !Number.isSafeInteger(strengthPermille)
    || strengthPermille <= AGENT_PROPOSAL_STRENGTH_MIN_PERMILLE_V1
  ) {
    return null;
  }
  const assertions: AgentOutcomeAssertionV1[] = [];
  for (const assertion of expectation.assertions) {
    if (assertion.comparator !== 'increase' && assertion.comparator !== 'decrease') continue;
    if (!INSPECTION_METRICS.has(assertion.metric)) continue;
    assertions.push(Object.freeze({
      metric: assertion.metric,
      comparator: assertion.comparator,
      rangeBp: [
        AGENT_PROPOSAL_STRENGTH_DIRECTION_RANGE_BP_V1[0],
        AGENT_PROPOSAL_STRENGTH_DIRECTION_RANGE_BP_V1[1],
      ] as const,
    }));
  }
  if (assertions.length === 0) return null;
  return Object.freeze({
    version: AGENT_OUTCOME_EXPECTATION_V1,
    scope: 'whole-image' as const,
    assertions: Object.freeze(assertions),
  });
}
