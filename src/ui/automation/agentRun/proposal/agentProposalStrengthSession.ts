/**
 * One handle session: what the rail is doing, for which review, at which
 * sequence — and the fences that decide when it may exist at all.
 *
 * ## Why a state machine and not a pile of refs
 * A drag is a race. WebCrypto fingerprints resolve out of order, a frame can be
 * displayed after the pointer has already moved past it, and a pending review
 * can be replaced mid-gesture. Every one of those, handled ad hoc, produces the
 * same failure: the canvas shows one value while the readout claims another,
 * and a release approves whichever won. So the newest desired value carries a
 * monotonic `sequence`, and a derivation that resolves behind the current
 * sequence is **discarded**, never painted.
 *
 * ## Identity is compared by object, not by id
 * `ReviewIdentity` holds the exact pending-review object, the exact `Document`,
 * and (for the plan-bound cut) the exact plan/step objects. An ABA replacement
 * carrying the same ids and revision is a different review of different pixels
 * and fails, which is what stops a stale session from releasing into a new one.
 *
 * ## What this module cannot do
 * It is pure. It never renders, derives, approves, mints a token, touches
 * storage, reads a clock, or schedules a frame. It says which transitions are
 * legal; the painter performs them.
 */
import type {
  ProposalStrengthVariantExactValueV1,
  ProposalStrengthVariantV2,
} from '@/automationRuntime/proposalPreviewCoordinator';
import type { ProposalPreviewableRequestV1 } from '@/lib/automation/agent/review/agentProposalPreviewDocument';
import {
  agentSpeculativeRenderSettleTooSlowV1,
  agentSpeculativeRenderSourceTooLargeV1,
} from '@/lib/automation/agent/ghost/agentSpeculativeRenderLimits';
import type { AgentPlanStepV1 } from '@/lib/automation/agent/agentRunProtocol';
import type { AgentRunPlanStateV1 } from '@/lib/automation/agent/run/agentRunPlan';
import type { AgentProposalStrengthReleaseV1 } from '@/lib/automation/agent/trust/agentProposalStrengthRelease';
import type { AgentOperationClassV1 } from '@/lib/automation/agent/operation/agentOperationAllowlist';
import type { DisplayedTransientFrameV1 } from '@/ui/canvas/agent/agentDisplayedTransientFrameInspection';
import type { Document } from '@/model/Document';

/** The only run source that may ever see a handle. Never a build-mode guess. */
export const AGENT_PROPOSAL_STRENGTH_SOURCE_V1 = 'local-planner' as const;

/**
 * The exact plan transition a plan-bound release will be sealed against. It is
 * captured before review, because the run loop's own `livePlan` and evaluated
 * successor are locals that no longer exist by the time the operator lets go.
 */
export interface AgentProposalStrengthPlanCaptureV1 {
  readonly planBefore: AgentRunPlanStateV1;
  readonly planAfter: AgentRunPlanStateV1;
  readonly step: AgentPlanStepV1;
  readonly cursorBefore: number;
  readonly cursorAfter: number;
}

/**
 * CR3c — the plan card's own seat: one step of a plan that has NOT been
 * approved yet.
 *
 * There is no before→after transition here, because `Approve Plan` has not
 * happened; the release is sealed to the exact proposed plan object the card
 * rendered and the exact frozen step the handle is bound to. The run loop
 * proves the rest on the turn that step actually arrives. This is the seat
 * cr3b could not reach: cr2's preset-born steps are `defer-to-milestone`, so
 * no proposal review exists for them (ADR 0021 Decision 4 stands).
 */
export interface AgentProposalStrengthPlanSeatV1 {
  readonly planProposed: AgentRunPlanStateV1;
  readonly step: AgentPlanStepV1;
  readonly stepIndex: number;
}

/**
 * CR3c — the ordered previewable requests of one staged plan, and which of
 * them the handle scrubs.
 *
 * The base frame on the plan seat is the plan's staged whole (cr2b), so a
 * scrubbed value must be re-derived the same way it was staged: substitute the
 * scaled request at `index` and fold the list again. `null` on the proposal
 * seat, where a single request derives directly.
 */
export interface AgentProposalStrengthPlanFoldV1 {
  readonly requests: readonly ProposalPreviewableRequestV1[];
  readonly index: number;
}

export interface AgentProposalStrengthReviewIdentityV1 {
  /** The pending review object itself. Identity, not `actionId`. */
  readonly review: object;
  readonly runSource: string;
  readonly runId: string;
  readonly actionId: string;
  readonly documentId: string;
  readonly document: Document;
  readonly revision: number;
  readonly generation: number;
  readonly sourceProposalFingerprint: string;
  readonly operationClass: AgentOperationClassV1;
  /** CR1's slot owner token, so a re-admitted lease can be told from a new one. */
  readonly slotOwnerToken: string;
  /**
   * `null` when no approved plan step backs this review.
   *
   * CR3d: that is no longer a refusal by itself. With `planSeat` also null it is
   * ADR 0069's unplanned keyless seat, and `agentProposalStrengthReleaseAuthorityV1`
   * below decides — on the run source, and on nothing else.
   */
  readonly plan: AgentProposalStrengthPlanCaptureV1 | null;
  /** CR3c — `null` on the proposal seat; the proposed step on the plan seat. */
  readonly planSeat: AgentProposalStrengthPlanSeatV1 | null;
}

export type AgentProposalStrengthUnavailableReasonV1 =
  /** More than 24 MP: no slot lease is ever opened. */
  | 'source-too-large'
  /** A measured settle over 4,000 ms; withdrawn for the rest of the tab session. */
  | 'settle-too-slow'
  /** CR1's one speculative slot is held by someone else, or gone. */
  | 'slot-unavailable'
  /** The canvas-edge overlay host is occupied or absent. */
  | 'host-unavailable'
  /** Less than 160 px of usable rail — refuse rather than cramp the control. */
  | 'rail-too-short'
  /** No magnitude-pure scalar delta to scale. */
  | 'not-scalable'
  /** Review, document, run, action, or plan identity moved under the session. */
  | 'identity-drift'
  /** The exact frame stopped being displayed before it could be proved. */
  | 'frame-lost'
  /** Derivation, display, or the release token itself refused. */
  | 'release-refused';

export type AgentProposalStrengthSessionV1 =
  | Readonly<{ state: 'idle' }>
  | Readonly<{
      state: 'preparing';
      identity: AgentProposalStrengthReviewIdentityV1;
      desiredPermille: number;
      sequence: number;
    }>
  | Readonly<{
      state: 'active';
      identity: AgentProposalStrengthReviewIdentityV1;
      desiredPermille: number;
      displayed: ProposalStrengthVariantV2;
      frame: DisplayedTransientFrameV1;
      sequence: number;
    }>
  | Readonly<{
      state: 'settling';
      identity: AgentProposalStrengthReviewIdentityV1;
      desiredPermille: number;
      sequence: number;
    }>
  | Readonly<{
      state: 'unavailable';
      identity: AgentProposalStrengthReviewIdentityV1;
      reason: AgentProposalStrengthUnavailableReasonV1;
    }>;

export const IDLE_AGENT_PROPOSAL_STRENGTH_SESSION_V1: AgentProposalStrengthSessionV1 =
  Object.freeze({ state: 'idle' as const });

/**
 * The closed family → operation-class map for the three previewable families.
 *
 * There is no shipped tool→class resolver at this altitude, and the taste
 * ledger's row key must be an exact `AgentOperationClassV1`. Three entries,
 * stated once: `manage-effect` and `add-adjustment` are both the catalog's
 * "Non-Destructive Effects" class (its own description covers "adjustment and
 * filter effects"), and layer opacity is "Layer Properties". An unknown family
 * returns `null` and the rail is not offered at all — never a guessed class.
 */
const OPERATION_CLASS_BY_FAMILY_V1: Readonly<Record<string, AgentOperationClassV1>> = Object.freeze({
  'manage-effect': 'non-destructive-effects',
  'add-adjustment': 'non-destructive-effects',
  'set-layer-properties': 'layer-properties',
});

export function agentProposalStrengthOperationClassV1(
  family: unknown,
): AgentOperationClassV1 | null {
  return typeof family === 'string'
    ? OPERATION_CLASS_BY_FAMILY_V1[family] ?? null
    : null;
}

/**
 * Everything the run loop hands the rail, and the three callbacks it hands
 * back. It is `null` for every provider seat, every non-previewable proposal,
 * and every source over the device fuse.
 */
export interface AgentProposalStrengthBindingV1 {
  readonly review: object;
  readonly runSource: string;
  readonly runId: string;
  readonly actionId: string;
  readonly document: Document;
  readonly generation: number;
  readonly operationClass: AgentOperationClassV1;
  /** CR1's slot owner token for this proposal's frame. */
  readonly ownerToken: string;
  readonly previewRequest: ProposalPreviewableRequestV1;
  /**
   * CR1's own sentence for the proposal already on the canvas.
   *
   * At the proposed 1000 per mille the rail is displaying exactly what CR1
   * displayed, so it re-announces CR1's sentence rather than replacing the
   * name of the edit with a strength reading nobody asked for. Only a value
   * the operator actually moved to earns the `Previewing <N>% strength …`
   * form. Same live region, same politeness, one sentence per displayed frame.
   */
  readonly proposedAnnouncement: string;
  readonly plan: AgentProposalStrengthPlanCaptureV1 | null;
  /**
   * CR3c — the plan card seat, or `null`.
   *
   * Exactly one of `plan` and `planSeat` may be non-null: they are the two
   * halves of the ADR 0034 second amendment, and a rail that claimed both would
   * be claiming two different authorities for one release.
   */
  readonly planSeat: AgentProposalStrengthPlanSeatV1 | null;
  /** CR3c — the plan's ordered requests when the base frame is a staged plan. */
  readonly planFold: AgentProposalStrengthPlanFoldV1 | null;
  /** Displays one derived document and resolves when it is actually presented. */
  readonly showStrengthFrame: (
    ownerToken: string,
    previewDocument: Document,
    affectedEffectNodeIds: readonly string[],
    announceShown: string,
  ) => Promise<DisplayedTransientFrameV1 | null>;
  /**
   * Stages the atomic pair; never consumes the token.
   *
   * On the proposal seat it also resolves the review as an ordinary approve —
   * that is cr3b's declared AX33 § 3.5 narrowing. On the plan seat it resolves
   * nothing at all: it records the released values so the card can re-display
   * them, and the labelled `Approve Plan` press remains the only approval. A
   * release there is a value decision, never a review decision.
   */
  readonly releaseStrength: (handoff: AgentProposalStrengthHandoffV1) => void;
  /**
   * What a release at exactly the proposed 1000 per mille means on this seat.
   *
   * The concrete proposal there IS the one already under review — same
   * canonical form, same digest — so no token is minted. On the proposal seat
   * that is today's unchanged approval of today's proposal; on the plan seat it
   * means "the shipped values, please", and the workspace binds it to dropping
   * any staged release so the card returns to the preset row it always had.
   */
  readonly approveProposedStrength: () => void;
  /**
   * CR3c, plan seat only: the handle moved off a value that had been released,
   * so the staged token and the card's released row must end together.
   *
   * Absent on the proposal seat, where a release resolves the review in the
   * same breath and nothing can be staged across a later move.
   */
  readonly discardReleasedStrength?: () => void;
}

/** The atomic pair a release stages for the resumed run loop. */
export interface AgentProposalStrengthHandoffV1 {
  /** The exact concrete proposal the operator saw, already parser-revalidated. */
  readonly proposal: unknown;
  readonly release: AgentProposalStrengthReleaseV1;
  readonly strengthPermille: number;
  readonly operationClass: AgentOperationClassV1;
  /**
   * CR3c — the registry-derived rows the rail was displaying at the instant of
   * release, so the plan card can re-display the released values on the step
   * row before commit (ADR 0034 second amendment). Presentation only: nothing
   * downstream reads a number from here, and the token is the sole authority.
   */
  readonly exactValues?: readonly ProposalStrengthVariantExactValueV1[];
  /** CR3c — the rail's settled percentage readout, exactly as displayed. */
  readonly percentText?: string;
}

function identityOf(
  session: AgentProposalStrengthSessionV1,
): AgentProposalStrengthReviewIdentityV1 | null {
  return session.state === 'idle' ? null : session.identity;
}

/**
 * Whether the session still describes the live review. Object identity on the
 * review, the document, and (when present) the plan/step is what makes an ABA
 * replacement fail; the scalar ids are a cheap first filter, not the proof.
 */
export function agentProposalStrengthIdentityIsCurrentV1(
  identity: AgentProposalStrengthReviewIdentityV1 | null | undefined,
  live: Readonly<{
    review: object | null;
    runSource: string;
    runId: string;
    actionId: string;
    document: Document | null;
    generation: number;
    plan: AgentProposalStrengthPlanCaptureV1 | null;
    planSeat: AgentProposalStrengthPlanSeatV1 | null;
  }> | null | undefined,
): boolean {
  if (!identity || !live) return false;
  if (identity.runSource !== AGENT_PROPOSAL_STRENGTH_SOURCE_V1) return false;
  if (live.runSource !== identity.runSource) return false;
  if (live.review !== identity.review) return false;
  if (live.runId !== identity.runId || live.actionId !== identity.actionId) return false;
  if (live.document !== identity.document) return false;
  if (live.document.id !== identity.documentId) return false;
  if (live.document.revision !== identity.revision) return false;
  if (live.generation !== identity.generation) return false;
  // CR3c — the plan card seat, compared the same way and for the same reason:
  // the exact proposed plan object and the exact frozen step. A card rebuilt
  // from equal wire steps is a different plan and a different set of pixels.
  const seat = identity.planSeat;
  if (seat === null) {
    if (live.planSeat !== null) return false;
  } else {
    if (!live.planSeat) return false;
    if (live.planSeat.planProposed !== seat.planProposed) return false;
    if (live.planSeat.step !== seat.step) return false;
    if (live.planSeat.stepIndex !== seat.stepIndex) return false;
  }
  const plan = identity.plan;
  if (plan === null) return live.plan === null;
  if (!live.plan) return false;
  return live.plan.planBefore === plan.planBefore
    && live.plan.planAfter === plan.planAfter
    && live.plan.step === plan.step
    && live.plan.cursorBefore === plan.cursorBefore
    && live.plan.cursorAfter === plan.cursorAfter;
}

/**
 * CR3d / ADR 0069 — which authority, if any, a release on this identity may be
 * minted under.
 *
 * The rail had this decision inline while Cut 1 was the whole story, and it
 * moves here because it is now a three-way answer that an ADR governs rather
 * than a two-line fallback:
 *
 * - a captured approved plan step → the ADR 0034 amendment's first half;
 * - the plan card's own step → its second half;
 * - **neither**, on the keyless seat → ADR 0069's `unplanned-keyless`;
 * - **neither**, on any other seat → `null`, and the rail says so in words.
 *
 * The last two are the whole reason this is a function. The seat is read from
 * the identity the session was opened under — the run's own source, captured
 * with the review — and it is compared against the literal keyless planner. No
 * default, no build flag, and no "if there is no provider, it must be keyless"
 * inference: a source this module does not recognise refuses, which is what
 * keeps ADR 0069 keyless-only at the surface as well as in the token.
 *
 * Exactly one authority is ever returned. An identity that somehow carried both
 * plan seats is a contradiction — two amendments claiming one release — and the
 * plan-step half wins only because it is the one the run loop can still prove
 * this turn; the rail's own invariant is that the workspace never sets both.
 */
export function agentProposalStrengthReleaseAuthorityV1(
  identity: AgentProposalStrengthReviewIdentityV1,
):
  | Readonly<{ kind: 'approved-plan-step' } & AgentProposalStrengthPlanCaptureV1>
  | Readonly<{ kind: 'proposed-plan-step' } & AgentProposalStrengthPlanSeatV1>
  | Readonly<{ kind: 'unplanned-keyless' }>
  | null {
  if (identity.plan !== null) {
    return Object.freeze({ kind: 'approved-plan-step' as const, ...identity.plan });
  }
  if (identity.planSeat !== null) {
    return Object.freeze({ kind: 'proposed-plan-step' as const, ...identity.planSeat });
  }
  if (identity.runSource !== AGENT_PROPOSAL_STRENGTH_SOURCE_V1) return null;
  return Object.freeze({ kind: 'unplanned-keyless' as const });
}

/** Opens a session at the supplied starting position; nothing is displayed yet. */
export function beginAgentProposalStrengthSessionV1(
  identity: AgentProposalStrengthReviewIdentityV1,
  startPermille: number,
): AgentProposalStrengthSessionV1 {
  return Object.freeze({
    state: 'preparing' as const,
    identity,
    desiredPermille: startPermille,
    sequence: 1,
  });
}

/**
 * Stores the newest desired value and bumps the sequence.
 *
 * Coalescing lives here: a request while one is resolving replaces the desired
 * value rather than queueing behind it, so a fast drag never builds a FIFO of
 * frames the operator has already moved past. `settling` is frozen — a value
 * being finalised cannot be moved by a late pointer event.
 */
export function requestAgentProposalStrengthV1(
  session: AgentProposalStrengthSessionV1,
  desiredPermille: number,
): AgentProposalStrengthSessionV1 {
  if (session.state !== 'preparing' && session.state !== 'active') return session;
  return Object.freeze({
    state: 'preparing' as const,
    identity: session.identity,
    desiredPermille,
    sequence: session.sequence + 1,
  });
}

/**
 * Admits a derived, displayed frame — but only if it belongs to the sequence
 * that is still current. A result arriving behind the newest request is
 * discarded, because painting it would make the canvas disagree with the
 * readout.
 */
export function settleAgentProposalStrengthFrameV1(
  session: AgentProposalStrengthSessionV1,
  settled: Readonly<{
    sequence: number;
    displayed: ProposalStrengthVariantV2;
    frame: DisplayedTransientFrameV1;
  }>,
): AgentProposalStrengthSessionV1 {
  if (session.state !== 'preparing') return session;
  if (session.sequence !== settled.sequence) return session;
  if (session.desiredPermille !== settled.displayed.strengthPermille) return session;
  return Object.freeze({
    state: 'active' as const,
    identity: session.identity,
    desiredPermille: session.desiredPermille,
    displayed: settled.displayed,
    frame: settled.frame,
    sequence: session.sequence,
  });
}

/**
 * Freezes the value for release.
 *
 * `preparing` settles too, and deliberately: a pointerup lands between the
 * captured desired value and its displayed frame all the time, and refusing
 * there would drop a real release on the floor. What protects the operator is
 * not the state name — it is that settling ALWAYS re-derives and re-displays
 * the final value and waits for that exact acknowledgement before approving.
 * An `unavailable` or `idle` session has nothing to settle.
 */
export function beginAgentProposalStrengthSettleV1(
  session: AgentProposalStrengthSessionV1,
): AgentProposalStrengthSessionV1 {
  if (session.state !== 'active' && session.state !== 'preparing') return session;
  return Object.freeze({
    state: 'settling' as const,
    identity: session.identity,
    desiredPermille: session.desiredPermille,
    sequence: session.sequence,
  });
}

export function markAgentProposalStrengthUnavailableV1(
  session: AgentProposalStrengthSessionV1,
  reason: AgentProposalStrengthUnavailableReasonV1,
): AgentProposalStrengthSessionV1 {
  const identity = identityOf(session);
  if (!identity) return session;
  return Object.freeze({ state: 'unavailable' as const, identity, reason });
}

/** Escape, pointercancel, lost capture, unmount, teardown. */
export function cancelAgentProposalStrengthSessionV1(): AgentProposalStrengthSessionV1 {
  return IDLE_AGENT_PROPOSAL_STRENGTH_SESSION_V1;
}

/**
 * The device fuse's source half — checked BEFORE a slot lease is opened or the
 * rail module is imported, so an oversized document never pays for either.
 */
export function agentProposalStrengthSourceAdmissibleV1(
  document: Readonly<{ width: number; height: number }> | null | undefined,
): boolean {
  return !agentSpeculativeRenderSourceTooLargeV1(document);
}

/**
 * The fuse's duration half, measured from an accepted desired value to the
 * displayed acknowledgement.
 *
 * It reuses the ghost stage's thresholds and deliberately **not** its session
 * state: one shared "this device is slow" verdict would let a slow handle
 * silently withdraw the storyboard, and the reverse.
 */
export function agentProposalStrengthSettleAdmissibleV1(durationMs: number): boolean {
  return !agentSpeculativeRenderSettleTooSlowV1(durationMs);
}
