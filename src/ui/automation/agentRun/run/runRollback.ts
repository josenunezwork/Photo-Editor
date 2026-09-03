import type { AgentJournalEntryV1 } from '@/lib/automation/agent/agentRunProtocol';
import type { AgentRunRewindRehydrationV1 } from '@/lib/automation/agent/run/agentRunRewindLedger';
import {
  deriveAgentRunRollbackLedgerV1,
  type AgentRunRollbackDocumentFenceV1,
  type AgentRunRollbackInputV1,
  type AgentRunRollbackMutationV1,
} from '@/lib/automation/agent/run/agentRunRollback';
import type { AgentRunStage } from '@/ui/automation/agentRun/workspace/types';

/**
 * Workspace plumbing for the run rollback/rewind plan (IMP15 lane A, extended
 * by IMP18 lane D): the captured run context and the pure translations from
 * live workspace state into the planner's plain-data input. Everything here is
 * store-free and deterministic over its arguments; the workspace passes
 * snapshots.
 *
 * A context has one of two origins, and the discriminator is load-bearing:
 *
 * - **witnessed** — captured live, at each proven commit, in in-tab component
 *   memory only. The exact document object it retains is a local identity fence
 *   in the same spirit as `PreparedPreview.document` and is never serialized.
 *   Only a witnessed context may be *advanced*: `nextRunRollbackContext` takes
 *   and returns witnessed contexts alone, so a rehydrated one cannot reach the
 *   reference-equality comparisons that advance a fence.
 * - **rehydrated** — reconstructed after the workspace remounted, from the
 *   persisted checkpoint ledger a page-session nonce, a document id, an integer
 *   generation, and the minted undo-command ids already proved
 *   (`agentRunRewindLedger.ts`). It is **strictly weaker**: it never watched a
 *   commit, so it carries its ledger with it instead of deriving one from a
 *   journal the remounted workspace no longer has, and its epoch is re-anchored
 *   from the live tracker rather than restored. It is never silently upgraded.
 */

/** Minimal exact-object identity witness; compared by reference only. */
export interface RunRollbackDocumentWitness {
  readonly id: string;
  readonly revision: number;
}

/** The epoch tracker's snapshot surface, compared by object identity. */
export interface RunRollbackEpochSnapshot {
  readonly document: object | null;
  readonly epoch: number;
}

/**
 * The run-side rollback evidence, witnessed at each proven commit:
 * the exact successor document object, the identity fence, the journal
 * anchors, and the undo-stack depth observed immediately after the run's
 * first proven mutation (the sound base for counting foreign commands —
 * depth arithmetic reconstructed later would silently absorb history trims).
 */
export interface RunRollbackWitnessedContext {
  readonly origin: 'witnessed';
  readonly runDocument: RunRollbackDocumentWitness;
  readonly fence: AgentRunRollbackDocumentFenceV1;
  readonly firstMutationActionId: string;
  readonly lastMutationActionId: string;
  readonly undoDepthAfterFirstMutation: number;
}

/**
 * A context proven from the persisted ledger after a remount. It carries the
 * exact document object it was proven against — generation equality already
 * established that this object IS the one the run edited — plus the ledger the
 * remounted workspace has no journal for.
 */
export interface RunRollbackRehydratedContext {
  readonly origin: 'rehydrated';
  readonly runDocument: RunRollbackDocumentWitness;
  readonly fence: AgentRunRollbackDocumentFenceV1;
  readonly firstMutationActionId: string;
  readonly lastMutationActionId: string;
  readonly undoDepthAfterFirstMutation: number;
  readonly ledger: readonly AgentRunRollbackMutationV1[];
}

export type RunRollbackWorkspaceContext =
  | RunRollbackWitnessedContext
  | RunRollbackRehydratedContext;

/**
 * Lifts a proven rehydration into a workspace context, pinned to the exact
 * document object the proof was taken against. Returns `null` for a refused
 * proof: a rehydrated offer is never constructed from an unproven ledger.
 */
export function rehydratedRunRollbackContext(
  proof: AgentRunRewindRehydrationV1,
  document: RunRollbackDocumentWitness,
): RunRollbackRehydratedContext | null {
  if (!proof.ok) return null;
  return Object.freeze({
    origin: 'rehydrated' as const,
    runDocument: document,
    fence: proof.run.fence,
    firstMutationActionId: proof.run.firstMutationActionId,
    lastMutationActionId: proof.run.lastMutationActionId,
    undoDepthAfterFirstMutation: proof.undoDepthAfterFirstMutation,
    ledger: proof.ledger,
  });
}

export interface RunRollbackContextView {
  readonly journal: readonly AgentJournalEntryV1[];
  readonly document: RunRollbackDocumentWitness | null;
  /** The workspace's exact live-run successor object, or null. */
  readonly runDocument: object | null;
  readonly epochSnapshot: RunRollbackEpochSnapshot | null;
  readonly undoableCommandCount: number;
  /** Invoked only at a capture; publishing a generation is a write. */
  readonly readGeneration: () => number;
}

/**
 * Advances the captured rollback context for one observed workspace state.
 *
 * Fail-closed rules, each deliberate:
 * - an empty proven ledger clears the context (a new run may begin);
 * - a context anchored to a different first mutation is kept unchanged, so
 *   the planner refuses on the anchor mismatch instead of re-anchoring to a
 *   truncated journal;
 * - the first capture happens only while witnessing exactly one proven
 *   mutation on the run's exact successor object — a missed first commit
 *   leaves the run permanently fence-unproven;
 * - later commits advance the fence only from the exact live-run successor;
 * - with no new commit, only the exact same witnessed object may refresh the
 *   fence epoch (this blesses settled disposable preview branches while any
 *   divergent recommit — a different object — keeps the stale, refusing fence).
 */
export function nextRunRollbackContext(
  prior: RunRollbackWitnessedContext | null,
  view: RunRollbackContextView,
): RunRollbackWitnessedContext | null {
  const ledger = deriveAgentRunRollbackLedgerV1(view.journal);
  if (ledger.length === 0) return null;
  const first = ledger[0]!;
  const last = ledger[ledger.length - 1]!;
  if (prior && prior.firstMutationActionId !== first.actionId) return prior;
  const document = view.document;
  const snapshot = view.epochSnapshot;
  if (!document || !snapshot || snapshot.document !== document) return prior;
  if (document.revision !== last.revisionAfter) return prior;

  const capturedFence = (): AgentRunRollbackDocumentFenceV1 =>
    Object.freeze({
      documentId: document.id,
      epoch: snapshot.epoch,
      generation: view.readGeneration(),
    });

  if (prior === null) {
    if (ledger.length !== 1) return null;
    if (view.runDocument !== document) return null;
    return Object.freeze({
      origin: 'witnessed' as const,
      runDocument: document,
      fence: capturedFence(),
      firstMutationActionId: first.actionId,
      lastMutationActionId: last.actionId,
      undoDepthAfterFirstMutation: view.undoableCommandCount,
    });
  }
  if (prior.lastMutationActionId !== last.actionId) {
    if (view.runDocument !== document) return prior;
    return Object.freeze({
      origin: 'witnessed' as const,
      runDocument: document,
      fence: capturedFence(),
      firstMutationActionId: prior.firstMutationActionId,
      lastMutationActionId: last.actionId,
      undoDepthAfterFirstMutation: prior.undoDepthAfterFirstMutation,
    });
  }
  if (prior.runDocument !== document) return prior;
  if (prior.fence.epoch === snapshot.epoch) return prior;
  return Object.freeze({
    origin: 'witnessed' as const,
    runDocument: prior.runDocument,
    fence: capturedFence(),
    firstMutationActionId: prior.firstMutationActionId,
    lastMutationActionId: prior.lastMutationActionId,
    undoDepthAfterFirstMutation: prior.undoDepthAfterFirstMutation,
  });
}

/**
 * The stage a plan is proven against.
 *
 * A witnessed context always uses this workspace instance's real stage: the
 * `run-not-terminal` refusal is a fail-closed guard against pressing native
 * Undo underneath a live run, and nothing may weaken it.
 *
 * A rehydrated context belongs to a run that ended in an *earlier* mount, so
 * this instance's own `idle` — no run started here — is that run's terminal
 * state and reads as `stopped`. Every other stage is passed through unchanged:
 * the moment this workspace prepares, dispatches, executes, or pauses a run of
 * its own, a stale rehydrated offer must refuse with `run-not-terminal` like
 * any other non-terminal offer, rather than staying pressable across the start
 * of a run whose authority it would silently detach.
 */
export function runRollbackPlanStage(
  context: RunRollbackWorkspaceContext | null,
  stage: AgentRunStage,
): AgentRunStage {
  if (context?.origin !== 'rehydrated') return stage;
  return stage === 'idle' ? 'stopped' : stage;
}

export interface RunRollbackPlanView {
  readonly context: RunRollbackWorkspaceContext | null;
  readonly document: RunRollbackDocumentWitness | null;
  readonly epochSnapshot: RunRollbackEpochSnapshot | null;
  readonly history: {
    readonly undoStack: readonly unknown[];
    readonly redoStack: readonly unknown[];
  };
  readonly journal: readonly AgentJournalEntryV1[];
  readonly stage: AgentRunStage;
}

/**
 * Translates live workspace state into the planner's plain-data input.
 *
 * Two documented identity translations keep the pure planner store-free:
 * - the current epoch is the tracker's count only while the tracker's own
 *   snapshot names the exact current document; any lag reads as one further
 *   publication, so the planner refuses rather than trusts a stale count;
 * - the current generation equals the captured fence generation exactly when
 *   the current document IS the captured successor object (identity is the
 *   generation authority); any other object reads as a later generation.
 *
 * The ledger comes from the live journal for a witnessed context and from the
 * context itself for a rehydrated one — a remounted workspace has no journal,
 * and deriving an empty ledger from it would read as `no-proven-mutations`
 * rather than as the proven ledger the persisted row carries.
 *
 * The stage is translated by {@link runRollbackPlanStage}; see its own note for
 * why a rehydrated offer may not simply declare itself terminal.
 */
export function buildRunRollbackPlanInput(
  view: RunRollbackPlanView,
): AgentRunRollbackInputV1 {
  const { context, document } = view;
  const runFence = context?.fence ?? null;
  const epoch =
    view.epochSnapshot && document !== null && view.epochSnapshot.document === document
      ? view.epochSnapshot.epoch
      : runFence
        ? runFence.epoch + 1
        : 0;
  const generation =
    context && document !== null && context.runDocument === document
      ? context.fence.generation
      : runFence
        ? runFence.generation + 1
        : 0;
  return Object.freeze({
    ledger:
      context?.origin === 'rehydrated'
        ? context.ledger
        : deriveAgentRunRollbackLedgerV1(view.journal),
    run: context
      ? Object.freeze({
          fence: context.fence,
          firstMutationActionId: context.firstMutationActionId,
          lastMutationActionId: context.lastMutationActionId,
        })
      : null,
    current: Object.freeze({
      fence: Object.freeze({
        documentId: document?.id ?? '',
        epoch,
        generation,
      }),
      revision: document?.revision ?? -1,
    }),
    runStage: runRollbackPlanStage(context, view.stage),
    history: Object.freeze({
      totalDepth: view.history.undoStack.length + view.history.redoStack.length,
      undoableCommandCount: view.history.undoStack.length,
      commandsAboveFirstRunMutation: context
        ? view.history.undoStack.length - context.undoDepthAfterFirstMutation
        : 0,
    }),
  });
}
