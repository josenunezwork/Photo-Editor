import { createContext, useContext } from 'react';

/**
 * The CR1 phone peek contract, inherited by every later Canvas Reply lane.
 *
 * Below ~900 px the workspace is a full-height modal sheet over the canvas.
 * That is right for review and wrong for a proposal that is *already showing on
 * the canvas*: the pixels the person is being asked about would sit behind a
 * backdrop, inert, and outside the focus trap. `peek` is the non-modal state
 * that makes them reachable.
 *
 * Ownership is split deliberately. `AgentWorkspaceShell` owns the registration
 * and asks for the transition; `AppShell` owns the single effective snapshot,
 * because it already owns the backdrop and the background isolation, and those
 * must change in the same render as `role="dialog"` and the focus containment.
 * A passive mirror on the Shell side would let the two disagree for a frame,
 * which is exactly the state where a person can tab into inert content.
 *
 * Registration carries callbacks. It mints no authority: nothing here approves,
 * rejects, stops, closes, or undoes anything.
 */

export type AgentWorkspaceSheetMode = 'review' | 'peek';

export interface AgentWorkspaceSheetModeRequest {
  readonly mode: AgentWorkspaceSheetMode;
  /** The strip's measured border-box block size; `0` outside peek. */
  readonly insetPx: number;
}

/**
 * Who is asking for the strip (north-star § 11.22, § 11.32, § 11.39).
 *
 * CR1 shipped one kind: a proposal whose speculative pixels are on the canvas.
 * CR4-mount then put the same chip host on screen for a live run-history group
 * — the state in which nothing is pending review — and that seat had no way to
 * ask for peek at all, so on a phone its Keep and its exit rendered nowhere.
 * CR6c adds the two remaining states in which the photograph, and not the
 * review column, is the thing the person needs: post-edit change marks that
 * have just been published over a committed frame (`look-marks`), and a Circle
 * It ring that has been armed and is waiting for someone to draw it
 * (`ring-assist`). Both were measured in Chromium behind an `aria-modal` sheet
 * that covered the canvas outright.
 *
 * The kind decides exactly two things and nothing else: who may request the
 * strip, and which owner wins when several exist. It mints no authority and
 * does not change peek entry, exit, focus hand-back, the re-entry guard, or the
 * 375-px geometry — all of which stay CR1's.
 */
export type AgentWorkspacePeekOwnerKind =
  | 'creative-partner'
  | 'creative-session'
  | 'canvas-reply'
  | 'run-history'
  | 'look-marks'
  | 'ring-assist';

/**
 * The precedence order, written once as data (north-star § 11.22's "a later
 * lane's owner kind is a row in a table instead of a paragraph").
 *
 * Earlier wins. The order is not arbitrary and each step is a statement about
 * what the person is being asked:
 *
 *   1. `canvas-reply` — pixels that are NOT applied yet and a decision is
 *      pending. Nothing may stand over an uncommitted view.
 *   2. `run-history` — pixels that ARE applied, inside a live Instant window
 *      whose marks are unsettled.
 *   3. `look-marks` — pixels that are applied and settled, annotated with what
 *      measurably changed. It explains; it never re-decides.
 *   4. `ring-assist` — nothing has happened at all yet; the canvas is waiting
 *      for a gesture that stages a region for review.
 */
const AGENT_WORKSPACE_PEEK_OWNER_PRECEDENCE_V1: readonly AgentWorkspacePeekOwnerKind[] = [
  'canvas-reply',
  'creative-partner',
  'creative-session',
  'run-history',
  'look-marks',
  'ring-assist',
];

/** What every owner supplies, whatever it is presenting. */
interface AgentWorkspacePeekOwnerIdentityV1 {
  /** The stable proposal/source fingerprint. Never a lease, never persisted. */
  readonly ownerToken: string;
  /** False once the owner has released the canvas but is still under review. */
  readonly active: boolean;
}

/** CR1's owner: a derived proposal or plan showing on the canvas. */
export interface AgentWorkspaceCanvasReplyPeekOwnerV1
  extends AgentWorkspacePeekOwnerIdentityV1 {
  readonly kind: 'canvas-reply';
  /**
   * The Canvas-minted lease, or `null` while the transition is still being
   * requested: peek has to commit before the canvas is reachable enough to
   * admit a frame, so on phone the lease cannot exist yet at registration time.
   */
  readonly leaseToken: string | null;
  readonly title: string;
  readonly target: string;
  readonly requestCommittedFrame: () => void;
  readonly requestProposalFrame: () => void;
  readonly approve: () => void;
  readonly returnToReview: () => void;
}

/**
 * CR4-peek's owner: an admitted Instant window whose witnessed edits are
 * already applied.
 *
 * It deliberately carries none of CR1's callbacks. There is no lease, because
 * nothing speculative is on the canvas; no `approve`, because nothing is
 * pending; and — most importantly — no `keep`, because the window's one
 * settlement path reaches the strip through the host's single `primaryAction`
 * slot, and a second route to it here would be a second decision surface.
 */
export interface AgentWorkspaceRunHistoryPeekOwnerV1
  extends AgentWorkspacePeekOwnerIdentityV1 {
  readonly kind: 'run-history';
}

/**
 * CR6c's owner (north-star § 11.32): the post-edit change marks, published over
 * a frame that has already committed.
 *
 * It carries identity and ONE verb, and the verb is deliberately the one this
 * seat cannot be given by anybody else. The run-history owner needs none
 * because its `Keep` reaches the strip through the shared chip host's single
 * `primaryAction` slot; there is no chip host here — the marks are on the
 * photograph, not in a listbox — so the seat's own settlement is what the strip
 * renders.
 *
 * `settle` is bound to the SAME retirement every other route already uses (the
 * next commit, Stop, Clear, a document replacement, closing the workspace). It
 * is not a second settlement path and it must never become one: retiring the
 * marks is presentation, it applies nothing, reverts nothing, and touches
 * neither History nor the run.
 */
export interface AgentWorkspaceLookMarksPeekOwnerV1
  extends AgentWorkspacePeekOwnerIdentityV1 {
  readonly kind: 'look-marks';
  /** Retires the published marks. Presentation only; nothing else. */
  readonly settle: () => void;
}

/**
 * CR6c's fourth owner (north-star § 11.39): a Circle It ring that has been
 * armed and is waiting for a gesture on the canvas.
 *
 * Like the run-history owner it carries no verb at all. The ring's one
 * acceptance is `Use Selected Region` on the candidate review the canvas mounts
 * for itself, and giving this registration a second route to it would be the
 * "second decision surface" § 11.22 already refused once.
 */
export interface AgentWorkspaceRingAssistPeekOwnerV1
  extends AgentWorkspacePeekOwnerIdentityV1 {
  readonly kind: 'ring-assist';
}

/** Creative Session uses the same photograph strip and carries no authority. */
export interface AgentWorkspaceCreativeSessionPeekOwnerV1 extends AgentWorkspacePeekOwnerIdentityV1 {
  readonly kind: 'creative-session';
}

/** Ask publishes a separate status strip while its composer stays mounted. */
export interface AgentWorkspaceCreativePartnerPeekOwnerV1 extends AgentWorkspacePeekOwnerIdentityV1 {
  readonly kind: 'creative-partner';
}

export type AgentWorkspacePeekRegistration =
  | AgentWorkspaceCreativePartnerPeekOwnerV1
  | AgentWorkspaceCreativeSessionPeekOwnerV1
  | AgentWorkspaceCanvasReplyPeekOwnerV1
  | AgentWorkspaceRunHistoryPeekOwnerV1
  | AgentWorkspaceLookMarksPeekOwnerV1
  | AgentWorkspaceRingAssistPeekOwnerV1;

/**
 * Which registered owner holds the strip (north-star § 11.22, § 11.32).
 *
 * A pending review outranks a settled window, always: its strip's primary is
 * `Approve` over pixels that are not applied yet, and the run-history seat's is
 * `Keep` over pixels that are. Showing the second while the first is waiting
 * would put the post-commit verb over an uncommitted view — so `canvas-reply`
 * wins whenever both are active, which is also what makes § 11.21's "second
 * control is `Back to Review` only if a review is pending" true by
 * construction rather than by a second condition somewhere else. The same
 * argument extends down the table: change marks explain a frame that is
 * already settled, and an armed ring is a state in which nothing has been
 * proposed at all, so neither may take the strip from a live decision.
 *
 * An inactive owner is not an owner: CR1 sets `active: false` once its frame
 * is released but its review is still up, and that state must hand the strip
 * back rather than hold it empty.
 *
 * Exported as a rule rather than written inline so a later lane's owner kind is
 * a row in a table instead of a paragraph in a component. Registration order is
 * deliberately not consulted: effect order is not a safety property.
 */
export function agentWorkspacePeekOwnerV1(
  registrations: readonly AgentWorkspacePeekRegistration[],
): AgentWorkspacePeekRegistration | null {
  let held: AgentWorkspacePeekRegistration | null = null;
  let heldRank = Number.POSITIVE_INFINITY;
  for (const registration of registrations) {
    if (!registration.active) continue;
    const rank = AGENT_WORKSPACE_PEEK_OWNER_PRECEDENCE_V1.indexOf(registration.kind);
    // An unranked kind cannot silently win the strip: it is not an owner at all
    // until it is a row in the table above.
    if (rank < 0 || rank >= heldRank) continue;
    held = registration;
    heldRank = rank;
  }
  return held;
}

export interface AgentWorkspacePeekContextValue {
  /** The one committed snapshot, passed down from AppShell. */
  readonly effectiveSheetMode: AgentWorkspaceSheetMode;
  /**
   * True while this workspace is presenting as the narrow sheet. A registered
   * owner needs it to tell "desktop, show now" from "phone, wait for the peek
   * transition to commit before touching the canvas".
   */
  readonly sheetPresentation: boolean;
  /**
   * The dedicated host the Shell renders as a sibling of the review subtree —
   * never a descendant of it, so a portalled child can never end up inside
   * content that peek marks `inert`.
   */
  readonly peekHost: HTMLElement | null;
  /**
   * Returns its own unregister cleanup. One registration per owner KIND: a
   * second `canvas-reply` replaces the first, and a `run-history` owner stands
   * beside it rather than evicting it, so the precedence above is what decides
   * between them instead of registration order.
   */
  readonly registerPeek: (registration: AgentWorkspacePeekRegistration) => () => void;
}

const INERT_PEEK_CONTEXT: AgentWorkspacePeekContextValue = Object.freeze({
  effectiveSheetMode: 'review' as const,
  sheetPresentation: false,
  peekHost: null,
  registerPeek: () => () => undefined,
});

const AgentWorkspacePeekContext = createContext<AgentWorkspacePeekContextValue>(INERT_PEEK_CONTEXT);

export const AgentWorkspacePeekProvider = AgentWorkspacePeekContext.Provider;

/**
 * Outside a sheet-capable shell this returns the inert default: `review` mode,
 * no host, and a registration that does nothing. A desktop column therefore
 * needs no special case.
 */
export function useAgentWorkspacePeek(): AgentWorkspacePeekContextValue {
  return useContext(AgentWorkspacePeekContext);
}
