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

export interface AgentWorkspacePeekRegistration {
  /** The stable proposal/source fingerprint. Never a lease, never persisted. */
  readonly ownerToken: string;
  /**
   * The Canvas-minted lease, or `null` while the transition is still being
   * requested: peek has to commit before the canvas is reachable enough to
   * admit a frame, so on phone the lease cannot exist yet at registration time.
   */
  readonly leaseToken: string | null;
  readonly title: string;
  readonly target: string;
  /** False once the owner has released the canvas but is still under review. */
  readonly active: boolean;
  readonly requestCommittedFrame: () => void;
  readonly requestProposalFrame: () => void;
  readonly approve: () => void;
  readonly returnToReview: () => void;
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
  /** Returns its own unregister cleanup. */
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
