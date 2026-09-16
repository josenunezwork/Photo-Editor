/**
 * CR4 Half A (`.codex/cr4-undo-is-the-consent.md` § 3.1–§ 3.2) — the Instant
 * posture's pure authority model. Every bare § below is a section of that spec.
 *
 * ADR 0070 (keyless Instant sessions with restore-backed review windows).
 *
 * One question is answered here and nowhere else: *may this exact keyless
 * child window apply up to four edits without pausing for each one?* Every
 * conjunct of that question is a separate arm, each of which fails closed on
 * its own, so neutralising any single one is observable as a test going red
 * rather than as a quietly widened seat.
 *
 * ## What this module is NOT
 * It is not a grant store, a timer, a codec, or a policy writer. The value it
 * returns lives in component memory for the life of one workspace session, is
 * never serialized, never reaches `localStorage`, and never edits a persisted
 * `AgentOperationPolicyV1` row. There is deliberately no `parse…V1` here: a
 * thing that cannot be written down cannot be read back.
 *
 * ## The three narrowings, restated (ADR 0066's doctrine)
 * - **Narrowed** — only the five ADR 0010/0021 plan-scoped classes, only for
 *   one exact plan digest on one exact document generation.
 * - **Counted** — at most `AGENT_INSTANT_MAX_UNREVIEWED_MUTATIONS_V1`
 *   unresolved witnessed mutations per child window, which is the protocol's
 *   own `maxMutations`, not a second number.
 * - **Revocable** — every caller holds `revokeAgentInstantGrantV1`, and the
 *   posture control's "Ask before each edit" exit stays visible throughout.
 *
 * Pure and synchronous: no DOM, no storage, no I/O, no wall clock, no React.
 */
import { AGENT_RUN_DEFAULT_BUDGET_V1 } from '@/lib/automation/agent/agentRunProtocol';
import {
  AGENT_ALLOWLISTABLE_OPERATION_CLASSES_V1,
  parseAgentOperationClassV1,
  type AgentOperationClassV1,
} from '@/lib/automation/agent/operation/agentOperationAllowlist';
import type { AgentOperationPolicyResolutionV1 } from '@/lib/automation/agent/operation/agentOperationPolicy';
import type { AgentRunRestorePointV1 } from '@/lib/automation/agent/run/agentRunRestorePoint';
import type { AgentRunSourceV1 } from '@/lib/automation/agent/local/agentLocalPlanner';
import type { TransientComparisonCheckpointHandleV1 } from '@/lib/effect/effectComparison';

export const AGENT_INSTANT_SESSION_VERSION = 1 as const;

/** Ask is the default on every workspace open and after every revocation. */
export type AgentInstantPostureV1 = 'ask' | 'instant';

/**
 * The window budget IS the protocol budget. Deriving it rather than restating
 * it is what makes "no counter reset inside one run" checkable: a child that
 * held five would be rejected by `agentRunProtocol`'s own request parser.
 */
export const AGENT_INSTANT_MAX_UNREVIEWED_MUTATIONS_V1 =
  AGENT_RUN_DEFAULT_BUDGET_V1.maxMutations;

/**
 * Every way admission can refuse. Closed on purpose: a caller renders one
 * sentence per code, and an added code without copy is a compile error.
 */
export type AgentInstantAdmissionRefusalV1 =
  | 'source-not-local'
  | 'provider-transport-present'
  | 'policy-blocked'
  | 'policy-unreadable'
  | 'persisted-ask-not-overridable'
  | 'document-not-in-library'
  | 'document-source-not-snapshot'
  | 'version-slots-full'
  | 'snapshot-capacity-unavailable'
  | 'capture-failed'
  | 'library-write-refused'
  | 'document-drifted'
  | 'comparison-checkpoint-refused';

export const AGENT_INSTANT_ADMISSION_REFUSAL_CODES_V1: readonly AgentInstantAdmissionRefusalV1[] =
  Object.freeze([
    'source-not-local',
    'provider-transport-present',
    'policy-blocked',
    'policy-unreadable',
    'persisted-ask-not-overridable',
    'document-not-in-library',
    'document-source-not-snapshot',
    'version-slots-full',
    'snapshot-capacity-unavailable',
    'capture-failed',
    'library-write-refused',
    'document-drifted',
    'comparison-checkpoint-refused',
  ] as const);

/**
 * The exact thing a grant is fenced to. Both a document *identity* and a
 * document *generation* are required because an id can be reused across a
 * close/reopen, and a generation moves when the editor republishes.
 */
export interface AgentInstantDocumentFenceV1 {
  readonly documentId: string;
  readonly documentGeneration: number;
  readonly revision: number;
  /** Monotonic per-admission epoch; a cancelled admission invalidates it. */
  readonly admissionEpoch: number;
}

/**
 * The coordinator's evidence, assembled BEFORE this predicate is called.
 *
 * The parameter name below is `input`, and two exact spellings inside
 * `admitsAgentInstantWindowV1` are load-bearing for § 11's mutation script:
 * the locked-source comparison against the local planner, and the restore
 * proof's status comparison against a minted point. The script greps both
 * literals under `set -eu` and aborts if either is absent — so neither may be
 * restated anywhere else in this file, comments included, or a non-global
 * substitution would mutate the prose and leave the guard untouched. (It
 * happened once during implementation; that is why this paragraph no longer
 * quotes them.)
 */
export interface AgentInstantAdmissionInputV1 {
  readonly version: typeof AGENT_INSTANT_SESSION_VERSION;
  /** The source LOCKED for this child run, never the selector's draft. */
  readonly runSource: AgentRunSourceV1;
  /**
   * True if any of browser-provider, hosted-proxy or Node-companion transport
   * is selected for this child. A null transport alone is not evidence of a
   * keyless seat, so the caller states this as a fact rather than letting the
   * predicate infer it from the source.
   */
  readonly providerTransportsPresent: boolean;
  /** `null` means "nothing loaded yet", which reads as the catalog baseline. */
  readonly policyRead: AgentOperationPolicyResolutionV1 | null;
  readonly restoreProof:
    | { readonly status: 'minted'; readonly restorePoint: AgentRunRestorePointV1 }
    | { readonly status: 'refused'; readonly reason: AgentInstantAdmissionRefusalV1 };
  readonly fence: AgentInstantDocumentFenceV1;
  readonly planDigest: string;
  readonly comparisonProof:
    | { readonly status: 'captured'; readonly handle: TransientComparisonCheckpointHandleV1 }
    | { readonly status: 'refused' };
  readonly parentSessionId: string;
  readonly childRunId: string;
  readonly windowIndex: number;
}

/**
 * The ephemeral proof one admitted child window holds.
 *
 * It is NOT an `AgentOperationAllowlistStateV1`: that record has a 30-minute
 * expiry, explicit toggles, and a revoke surface of its own, and Instant must
 * not mutate or repurpose it (§ 1.5). This one has no timer at all — it dies
 * with its window.
 */
export interface AgentInstantSessionGrantV1 {
  readonly version: typeof AGENT_INSTANT_SESSION_VERSION;
  readonly parentSessionId: string;
  readonly childRunId: string;
  readonly windowIndex: number;
  readonly documentId: string;
  readonly documentGeneration: number;
  readonly revisionAtAdmission: number;
  readonly admissionEpoch: number;
  readonly planDigest: string;
  readonly allowedClasses: readonly AgentOperationClassV1[];
  /** 0..AGENT_INSTANT_MAX_UNREVIEWED_MUTATIONS_V1 */
  readonly remainingUnreviewedMutations: number;
  readonly restorePoint: AgentRunRestorePointV1;
  readonly comparisonHandle: TransientComparisonCheckpointHandleV1;
  /**
   * Whether this window has already re-fenced onto an accepted plan.
   *
   * Admission necessarily happens before any ADR 0013 plan exists, so a window
   * is minted fenced to the operator's goal. `advanceAgentInstantGrantPlanFenceV1`
   * moves that fence onto the plan they then accepted — ONCE. A second plan in
   * the same window is a different thing to have approved, so it is refused and
   * the window falls back to ordinary review rather than inheriting the seat.
   */
  readonly planFenceRebound: boolean;
  /** Structural marker, mirroring the ADR 0010 allowlist's own. */
  readonly durability: 'in-memory-session-only';
  /** Always false: Instant changes review TIMING, never authority. */
  readonly authorityGranted: false;
}

export type AgentInstantAdmissionResultV1 =
  | Readonly<{ readonly eligible: true; readonly grant: AgentInstantSessionGrantV1 }>
  | Readonly<{ readonly eligible: false; readonly reason: AgentInstantAdmissionRefusalV1 }>;

function refuse(reason: AgentInstantAdmissionRefusalV1): AgentInstantAdmissionResultV1 {
  return Object.freeze({ eligible: false as const, reason });
}

function boundedIndex(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 2 ** 31 - 1;
}

function boundedText(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 256;
}

/**
 * The persisted-policy arm, stated once.
 *
 * ADR 0014 makes `ask` structurally irreducible — the evaluator's return union
 * has no member meaning "defer" — so a stored `ask` on ANY admissible class
 * simply removes Instant from this plan. There is no branch here that narrows,
 * shadows, suspends or rewrites a stored row, and none that produces less
 * review than the stored value.
 */
function refusePersistedPolicy(
  resolution: AgentOperationPolicyResolutionV1 | null,
): AgentInstantAdmissionRefusalV1 | null {
  if (!resolution) return null;
  if (resolution.status === 'unreadable') return 'policy-unreadable';
  for (const operationClass of AGENT_ALLOWLISTABLE_OPERATION_CLASSES_V1) {
    const state = resolution.policy.classes[operationClass];
    if (state === 'block') return 'policy-blocked';
    if (state === 'ask') return 'persisted-ask-not-overridable';
  }
  return null;
}

/**
 * The one place that can return `eligible: true`.
 *
 * Layered by construction: source, transport, policy, durable restore, and
 * comparison are five independent arms, and the tests falsify each one while
 * every other conjunct is satisfied.
 */
export function admitsAgentInstantWindowV1(
  input: AgentInstantAdmissionInputV1,
): AgentInstantAdmissionResultV1 {
  if (input.version !== AGENT_INSTANT_SESSION_VERSION) return refuse('source-not-local');

  // 1. Exact keyless source. Keyed on the LOCKED run source, never on a build
  //    default: companion builds default to Gemini
  //    (`.codex/north-star-canvas-reply.md` § 1).
  if (!(input.runSource === 'local-planner')) return refuse('source-not-local');

  // 2. …and the absence of every provider transport, stated separately so a
  //    null client can never stand in as proof of a keyless seat.
  if (input.providerTransportsPresent) return refuse('provider-transport-present');

  // 3. Persisted policy. Block is absolute; a stored `ask` is equally absolute
  //    for Instant (ADR 0070 decision 7, ADR 0014 amendment).
  const policyRefusal = refusePersistedPolicy(input.policyRead);
  if (policyRefusal) return refuse(policyRefusal);

  // 4. The durable recovery precondition (`.codex/north-star-canvas-reply.md`
  //    § 4 row 4). A refused mint
  //    carries its own coded reason straight through to the operator.
  if (!(input.restoreProof.status === 'minted')) {
    return refuse(input.restoreProof.reason);
  }

  // 5. The comparison before-source. Without it the operator could not see
  //    what the window changed, so admission refuses rather than degrading.
  if (input.comparisonProof.status !== 'captured') {
    return refuse('comparison-checkpoint-refused');
  }

  // 6. The fence must be a fence. A malformed identity is drift by another
  //    name, and drift applies zero edits.
  if (
    !boundedText(input.fence.documentId) ||
    !boundedIndex(input.fence.documentGeneration) ||
    !boundedIndex(input.fence.revision) ||
    !boundedIndex(input.fence.admissionEpoch) ||
    !boundedText(input.planDigest) ||
    !boundedText(input.parentSessionId) ||
    !boundedText(input.childRunId) ||
    !boundedIndex(input.windowIndex)
  ) {
    return refuse('document-drifted');
  }

  // The catalog intersection is re-read here rather than copied: a class the
  // capability catalog stops describing as a reviewed, non-destructive
  // agent-run capability silently stops being admissible.
  if (AGENT_ALLOWLISTABLE_OPERATION_CLASSES_V1.length === 0) return refuse('policy-blocked');

  return Object.freeze({
    eligible: true as const,
    grant: Object.freeze({
      version: AGENT_INSTANT_SESSION_VERSION,
      parentSessionId: input.parentSessionId,
      childRunId: input.childRunId,
      windowIndex: input.windowIndex,
      documentId: input.fence.documentId,
      documentGeneration: input.fence.documentGeneration,
      revisionAtAdmission: input.fence.revision,
      admissionEpoch: input.fence.admissionEpoch,
      planDigest: input.planDigest,
      allowedClasses: AGENT_ALLOWLISTABLE_OPERATION_CLASSES_V1,
      remainingUnreviewedMutations: AGENT_INSTANT_MAX_UNREVIEWED_MUTATIONS_V1,
      restorePoint: input.restoreProof.restorePoint,
      comparisonHandle: input.comparisonProof.handle,
      planFenceRebound: false,
      durability: 'in-memory-session-only' as const,
      authorityGranted: false as const,
    }),
  });
}

/**
 * Whether this exact proposal may skip its per-edit pause.
 *
 * Every term is a re-proof rather than a memory of admission: the grant could
 * have been minted several edits ago, and the document, plan or window may
 * have moved since. A `false` here means the ordinary review runs, which is
 * the shipped behaviour — never an error.
 */
export function agentInstantGrantAdmitsMutationV1(
  grant: AgentInstantSessionGrantV1 | null,
  probe: {
    readonly operationClass: unknown;
    readonly documentId: string;
    readonly documentGeneration: number;
    readonly planDigest: string;
    readonly childRunId: string;
    readonly admissionEpoch: number;
  },
): boolean {
  if (!grant) return false;
  if (grant.remainingUnreviewedMutations <= 0) return false;
  if (grant.documentId !== probe.documentId) return false;
  if (grant.documentGeneration !== probe.documentGeneration) return false;
  if (grant.planDigest !== probe.planDigest) return false;
  if (grant.childRunId !== probe.childRunId) return false;
  if (grant.admissionEpoch !== probe.admissionEpoch) return false;
  const operationClass = parseAgentOperationClassV1(probe.operationClass);
  if (operationClass === null) return false;
  return grant.allowedClasses.includes(operationClass);
}

/**
 * Whether a closed inspect READ may auto-approve under the accepted plan
 * (§ 3.4). Deliberately narrower than the mutation arm: the read must be
 * listed by the plan the operator accepted, and it must create no file,
 * network, UI or spatial authority — a read outside that plan still pauses.
 */
export function agentInstantGrantAdmitsReadV1(
  grant: AgentInstantSessionGrantV1 | null,
  probe: {
    readonly toolId: string;
    readonly sideEffect: 'none' | 'visual-inspection' | 'other';
    readonly listedByAcceptedPlan: boolean;
    readonly documentId: string;
    readonly documentGeneration: number;
    readonly planDigest: string;
    readonly childRunId: string;
    readonly admissionEpoch: number;
    readonly policyBlocksRead: boolean;
  },
): boolean {
  if (!grant) return false;
  if (probe.policyBlocksRead) return false;
  if (!probe.listedByAcceptedPlan) return false;
  if (probe.sideEffect !== 'none' && probe.sideEffect !== 'visual-inspection') return false;
  if (!boundedText(probe.toolId)) return false;
  if (grant.documentId !== probe.documentId) return false;
  if (grant.documentGeneration !== probe.documentGeneration) return false;
  if (grant.planDigest !== probe.planDigest) return false;
  if (grant.childRunId !== probe.childRunId) return false;
  return grant.admissionEpoch === probe.admissionEpoch;
}

/**
 * The generation fence, re-armed at the mark
 * (`.codex/north-star-canvas-reply.md` § 11.23).
 *
 * `agentInstantGrantAdmitsMutationV1` fences on the exact document generation
 * the window was admitted over, and every applied edit publishes a NEW
 * generation. Left alone that makes the second proposal in a window
 * unmatchable, so "apply up to four supported local edits without pausing" was
 * at most one. The fence therefore advances — but only where the caller has
 * PROVEN the edit was the agent's own, which is the mark: the one boundary at
 * which the mutation checkpoint and the commit witness agree on the exact
 * newly published top command.
 *
 * It is a re-arm, not a widening. Three conjuncts refuse:
 *
 * - a different document is not this window's document at all;
 * - a generation that is not a bounded index is not a generation;
 * - a generation at or behind the fence was not published by this mark, so it
 *   is either a replay or a movement the window did not cause.
 *
 * Every refusal returns the grant UNCHANGED, which leaves the old fence
 * standing — so the next proposal fails `agentInstantGrantAdmitsMutationV1`
 * and takes the ordinary review. There is no path here that produces a grant
 * admitting more than the caller proved.
 */
export function advanceAgentInstantGrantGenerationV1(
  grant: AgentInstantSessionGrantV1,
  marked: {
    readonly documentId: string;
    readonly markedGeneration: number;
  },
): AgentInstantSessionGrantV1 {
  if (marked.documentId !== grant.documentId) return grant;
  if (!boundedIndex(marked.markedGeneration)) return grant;
  if (marked.markedGeneration <= grant.documentGeneration) return grant;
  return Object.freeze({ ...grant, documentGeneration: marked.markedGeneration });
}

/**
 * The plan fence, taken once, at the operator's approval
 * (`.codex/north-star-canvas-reply.md` § 11.23).
 *
 * A window is admitted BEFORE any ADR 0013 plan can exist (§ 3.3 awaits the
 * durable restore first, and the plan is offered on the child run's first
 * turn), so its fence is minted over the goal the operator locked. When they
 * then approve a multi-step plan, every later proposal is fenced to that plan
 * instead — and without this transition the window refuses its own first step,
 * because the goal fence and the plan fence are different strings.
 *
 * Narrow by construction, and never a second time:
 *
 * - `planFenceRebound` makes it once-per-window, so a torn-down plan replaced
 *   by another does not silently inherit the seat;
 * - a window that has already spent a slot cannot re-fence at all — a plan
 *   accepted after edits have landed describes work this window did not do;
 * - an empty or unchanged digest changes nothing.
 *
 * Refusals return the grant unchanged, so the window keeps the fence it was
 * admitted with and its next proposal takes the ordinary review.
 */
export function advanceAgentInstantGrantPlanFenceV1(
  grant: AgentInstantSessionGrantV1,
  accepted: { readonly acceptedPlanDigest: string },
): AgentInstantSessionGrantV1 {
  if (grant.planFenceRebound) return grant;
  if (grant.remainingUnreviewedMutations !== AGENT_INSTANT_MAX_UNREVIEWED_MUTATIONS_V1) {
    return grant;
  }
  if (!boundedText(accepted.acceptedPlanDigest)) return grant;
  if (accepted.acceptedPlanDigest === grant.planDigest) return grant;
  return Object.freeze({
    ...grant,
    planDigest: accepted.acceptedPlanDigest,
    planFenceRebound: true,
  });
}

/**
 * Spends one window slot. Returns the same grant object when there is nothing
 * left to spend, so a caller that forgets to check cannot manufacture a fifth
 * slot by calling this again.
 */
export function spendAgentInstantWindowSlotV1(
  grant: AgentInstantSessionGrantV1,
): AgentInstantSessionGrantV1 {
  if (grant.remainingUnreviewedMutations <= 0) return grant;
  return Object.freeze({
    ...grant,
    remainingUnreviewedMutations: grant.remainingUnreviewedMutations - 1,
  });
}

/** True once the fifth proposal must wait for a fresh child window (§ 3.5). */
export function agentInstantWindowExhaustedV1(
  grant: AgentInstantSessionGrantV1 | null,
): boolean {
  return grant !== null && grant.remainingUnreviewedMutations <= 0;
}

/**
 * The revocation. There is exactly one, it is synchronous, and it returns the
 * posture the workspace must now be in — so "revoked" and "still Instant"
 * cannot drift apart in a caller's own state.
 */
export function revokeAgentInstantGrantV1(): AgentInstantPostureV1 {
  return 'ask';
}
