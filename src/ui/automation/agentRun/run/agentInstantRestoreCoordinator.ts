import type { Document as EditorDocument } from '@/model/Document';

import {
  admitsAgentInstantWindowV1,
  type AgentInstantAdmissionInputV1,
  type AgentInstantAdmissionRefusalV1,
  type AgentInstantAdmissionResultV1,
  type AgentInstantDocumentFenceV1,
  AGENT_INSTANT_SESSION_VERSION,
} from '@/lib/automation/agent/trust/agentInstantSession';
import type { AgentOperationPolicyResolutionV1 } from '@/lib/automation/agent/operation/agentOperationPolicy';
import type { AgentRunSourceV1 } from '@/lib/automation/agent/local/agentLocalPlanner';
import type { CapacitySafeVersionResultV1 } from '@/lib/library/libraryDb';
import type { TransientComparisonCheckpointHandleV1 } from '@/lib/effect/effectComparison';

import {
  mintAgentRunRestorePointV1,
  type MintAgentRunRestorePointDepsV1,
  type MintedAgentRunRestorePointResultV1,
} from './agentRunRestorePointMint';

/*
 * CR4 Half A § 3.3 — the AWAITED restore admission.
 *
 * The shipped AX21 trigger is deliberately non-blocking: it starts a mint at
 * stage `requesting` and says in as many words that the run never waits for it
 * (`AgentRunRestorePoint.tsx`). That is exactly right for a notice, and exactly
 * wrong for north-star § 4.4's rule that a restore point EXISTS before
 * autonomy. So Instant gets its own coordinator, and the ordinary trigger keeps
 * its current behaviour untouched.
 *
 * Two things make this different from calling the mint and hoping:
 *
 * 1. **The write is capacity-safe.** The injected push is Half B's
 *    `pushProjectDocumentVersionIfCapacityV1`, which performs the five-slot
 *    check and the head/version mutation in ONE tile-reference transaction.
 *    The mint's own precheck can pass and the ordinary push can then evict,
 *    because another writer filled the last slot in between; here a race-time
 *    refusal is reported as `version-slots-full` and nothing is destroyed.
 * 2. **Every await is followed by a fence re-read.** Source, document object,
 *    id, revision, publication generation, plan digest and admission epoch are
 *    read before the mint and again after it, and again after the comparison
 *    capture. A late success stays a perfectly legitimate saved Library
 *    version — it is simply not authority, and no compensation deletes it.
 *
 * On any refusal the caller clears transient handles, selects Ask, and applies
 * ZERO edits. A refusal is never an error and never a warning to click past.
 *
 * This module is JSX-free (the region-membership scanner walks these sources)
 * and holds no state: one call, one awaited answer.
 */

/** How the coordinator re-reads the world after each await. */
export interface AgentInstantAdmissionFenceReadV1 {
  /** `null` when there is no live document at all. */
  readonly document: EditorDocument | null;
  readonly documentGeneration: number;
  /** The source LOCKED for this child run. */
  readonly runSource: AgentRunSourceV1;
  readonly providerTransportsPresent: boolean;
  readonly planDigest: string;
}

export interface AgentInstantAdmissionDepsV1 {
  /**
   * Everything the AX21 mint needs, minus the push (supplied below) and the
   * document (read from the fence, so one attempt cannot mint against one
   * document object and fence against another).
   */
  readonly mintDeps: Omit<MintAgentRunRestorePointDepsV1, 'pushVersion' | 'document'>;
  /**
   * The capacity-safe Library write (`libraryStore.pushDocumentVersionIfCapacity`).
   * It must NEVER be the ordinary evicting push: a recovery precondition that
   * destroys an earlier recovery point is not a safety net.
   */
  readonly pushVersionIfCapacity: (
    projectId: string,
    refId: string,
    next: {
      tileDocumentId: string;
      estimatedBytes: number;
      fidelity?: 'editable' | 'flattened';
      title?: string;
      width?: number;
      height?: number;
      layerCount?: number;
      revision?: number;
    },
  ) => Promise<CapacitySafeVersionResultV1>;
  /** Re-read after every await. Cheap and synchronous by contract. */
  readonly readFence: () => AgentInstantAdmissionFenceReadV1;
  /** `null` means "nothing loaded yet", which reads as the catalog baseline. */
  readonly readPolicy: () => AgentOperationPolicyResolutionV1 | null;
  /** Half B's canvas port. Returns `null` when exact capture is impossible. */
  readonly captureComparisonCheckpoint: (
    document: EditorDocument,
  ) => TransientComparisonCheckpointHandleV1 | null;
  readonly releaseComparisonCheckpoint: (
    handle: TransientComparisonCheckpointHandleV1,
  ) => void;
  /**
   * The admission epoch this attempt was started under. Cancellation between
   * any two steps bumps the workspace's epoch, so a late resolution can see
   * that it is stale without being able to act on it.
   */
  readonly admissionEpoch: number;
  readonly currentAdmissionEpoch: () => number;
  readonly parentSessionId: string;
  readonly childRunId: string;
  readonly windowIndex: number;
}

/**
 * How the capacity-safe result maps onto the mint's own refusal vocabulary.
 *
 * `refused` is a ref that still exists and simply has no room (or is not a
 * snapshot); `unchanged` means the project or ref is gone. Both are refusals,
 * but only the first is worth telling the operator how to fix.
 */
function refusalForCapacityResult(
  result: CapacitySafeVersionResultV1,
): AgentInstantAdmissionRefusalV1 | null {
  if (result.status === 'changed') return null;
  if (result.status === 'unchanged') return 'library-write-refused';
  return result.reason === 'version-slots-full'
    ? 'version-slots-full'
    : 'document-source-not-snapshot';
}

function refused(reason: AgentInstantAdmissionRefusalV1): AgentInstantAdmissionResultV1 {
  return Object.freeze({ eligible: false as const, reason });
}

function fenceOf(
  read: AgentInstantAdmissionFenceReadV1,
  document: EditorDocument,
  admissionEpoch: number,
): AgentInstantDocumentFenceV1 {
  return Object.freeze({
    documentId: document.id,
    documentGeneration: read.documentGeneration,
    revision: document.revision,
    admissionEpoch,
  });
}

/**
 * The nine-step admission of § 3.3, in that exact order.
 *
 * It returns the same closed union the pure predicate returns, because the
 * predicate is what actually decides: everything here is evidence gathering,
 * and `admitsAgentInstantWindowV1` is still the only thing that can say yes.
 */
export async function admitAgentInstantWindowV1(
  deps: AgentInstantAdmissionDepsV1,
): Promise<AgentInstantAdmissionResultV1> {
  const { admissionEpoch } = deps;
  const stale = (): boolean => deps.currentAdmissionEpoch() !== admissionEpoch;

  // 1. Capture the locked source and the exact document object/id/revision/
  //    publication generation this attempt is about.
  const before = deps.readFence();
  const document = before.document;
  if (!document) return refused('document-drifted');

  // 2. Prove exactly local-planner with no provider transport, before any
  //    await: an ineligible seat must not even capture pixels.
  if (before.runSource !== 'local-planner') return refused('source-not-local');
  if (before.providerTransportsPresent) return refused('provider-transport-present');

  // 3. Read persisted policy. Block and an unreadable read both refuse, and a
  //    stored `ask` on any admissible class refuses too — the predicate below
  //    owns that judgment, so it is passed through rather than pre-decided.
  const policyRead = deps.readPolicy();

  // A cheap dry run BEFORE the expensive capture. It cannot admit — the
  // restore and comparison proofs are still refused here — but it can refuse
  // on source, transport, or policy, and refusing early means never writing a
  // Library version for a window that was never going to be admitted.
  const preflight = admitsAgentInstantWindowV1({
    version: AGENT_INSTANT_SESSION_VERSION,
    runSource: before.runSource,
    providerTransportsPresent: before.providerTransportsPresent,
    policyRead,
    restoreProof: { status: 'refused', reason: 'capture-failed' },
    fence: fenceOf(before, document, admissionEpoch),
    planDigest: before.planDigest,
    comparisonProof: { status: 'refused' },
    parentSessionId: deps.parentSessionId,
    childRunId: deps.childRunId,
    windowIndex: deps.windowIndex,
  });
  if (!preflight.eligible && preflight.reason !== 'capture-failed') return preflight;

  // 4. The capacity-safe AX21 mint, awaited. `changed` or nothing.
  let minted: MintedAgentRunRestorePointResultV1;
  let capacityRefusal: AgentInstantAdmissionRefusalV1 | null = null;
  try {
    minted = await mintAgentRunRestorePointV1({
      ...deps.mintDeps,
      document,
      pushVersion: async (projectId, refId, next) => {
        const result = await deps.pushVersionIfCapacity(projectId, refId, next);
        capacityRefusal = refusalForCapacityResult(result);
        // The mint requires `changed`; every other capacity outcome maps to a
        // durable result it will treat as a refused write, and the specific
        // reason is carried out of band so the operator sees the real cause.
        return result.status === 'changed'
          ? { status: 'changed', project: result.project }
          : { status: 'missing' };
      },
    });
  } catch {
    return refused('library-write-refused');
  }
  // Read out of the closure through an explicitly typed binding: control-flow
  // analysis cannot see an assignment made inside the callback above.
  const capacity: AgentInstantAdmissionRefusalV1 | null = capacityRefusal;
  const restoreProof: AgentInstantAdmissionInputV1['restoreProof'] =
    minted.status === 'minted'
      ? { status: 'minted', restorePoint: minted.point }
      : { status: 'refused', reason: capacity ?? minted.reason };

  // 5. Re-read everything after the first await. A stale success remains a
  //    legitimate saved version; it is simply not authority.
  if (stale()) return refused('document-drifted');
  const afterMint = deps.readFence();
  if (
    afterMint.document !== document ||
    afterMint.documentGeneration !== before.documentGeneration ||
    afterMint.runSource !== before.runSource ||
    afterMint.providerTransportsPresent ||
    afterMint.planDigest !== before.planDigest
  ) {
    return refused('document-drifted');
  }
  if (restoreProof.status !== 'minted') return refused(restoreProof.reason);

  // 6. Capture the run-checkpoint comparison handle through Half B's port.
  //    Admission refuses if exact capture is impossible; it never degrades to
  //    an effects-bypassed stand-in, which would show the wrong before.
  const handle = deps.captureComparisonCheckpoint(document);

  // 7. Re-read the fence a second time. A checkpoint captured against a
  //    document that has since moved is released rather than held.
  const afterCapture = stale() ? null : deps.readFence();
  const drifted =
    afterCapture === null ||
    afterCapture.document !== document ||
    afterCapture.documentGeneration !== before.documentGeneration ||
    afterCapture.runSource !== before.runSource ||
    afterCapture.providerTransportsPresent ||
    afterCapture.planDigest !== before.planDigest ||
    afterCapture.document.revision !== document.revision;
  if (drifted) {
    if (handle) deps.releaseComparisonCheckpoint(handle);
    return refused('document-drifted');
  }

  // 8/9. The pure predicate decides, and the caller publishes the grant and
  //      dispatches. Nothing above this line could return `eligible: true`.
  const result = admitsAgentInstantWindowV1({
    version: AGENT_INSTANT_SESSION_VERSION,
    runSource: afterCapture.runSource,
    providerTransportsPresent: afterCapture.providerTransportsPresent,
    policyRead: deps.readPolicy(),
    restoreProof,
    fence: fenceOf(afterCapture, document, admissionEpoch),
    planDigest: afterCapture.planDigest,
    comparisonProof: handle ? { status: 'captured', handle } : { status: 'refused' },
    parentSessionId: deps.parentSessionId,
    childRunId: deps.childRunId,
    windowIndex: deps.windowIndex,
  });
  if (!result.eligible && handle) deps.releaseComparisonCheckpoint(handle);
  return result;
}
