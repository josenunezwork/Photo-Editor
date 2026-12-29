import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { estimateRetainedMemory } from '@/state/history';

import { isExactAgentCommitWitnessV1 } from './agentCommitWitness';
import { AutomationExecutionUnavailableError, automationExecutionGate, type AutomationExecutionGate } from '@/lib/automation/recipe/executionGate';

/**
 * The only resource-changing operations intended for the first Canvas adapter.
 * This is deliberately a closed local enum: provider tool arguments never
 * carry a renderer handle, layer id, snapshot, or arbitrary resource command.
 */
export const AGENT_RESOURCE_OPERATIONS_V1 = [
  'flip-horizontal', 'flip-vertical',
] as const;
export type AgentResourceOperationV1 = typeof AGENT_RESOURCE_OPERATIONS_V1[number];

export const EXACT_AGENT_RESOURCE_COMMAND_CODES = [
  'committed', 'committed-renderer-unavailable',
  'stale', 'locked', 'incompatible', 'selection', 'edit-session', 'capability',
  'cancelled', 'lock', 'prepare-failed', 'postcondition-failed',
  'rollback-integrity-failed', 'commit-failed', 'commit-state-uncertain',
] as const;
export type ExactAgentResourceCommandCode = typeof EXACT_AGENT_RESOURCE_COMMAND_CODES[number];

/** Fixed admission ceilings for explicitly retired history-owned raw snapshots. */
export const AGENT_RESOURCE_MAX_SNAPSHOT_BYTES_V1 = 64 * 1024 * 1024;
export const AGENT_RESOURCE_MAX_RETAINED_BYTES_V1 = 128 * 1024 * 1024;

/** Fixed inert data suitable for an activity feed. It is not a resource capability. */
export interface AgentExactResourceReceiptV1 {
  readonly operation: AgentResourceOperationV1;
  readonly revisionBefore: number;
  readonly revisionAfter: number;
  readonly requiresVisualReview: true;
}

export interface ExactAgentResourceCommandResult {
  readonly code: ExactAgentResourceCommandCode;
  readonly receipt?: AgentExactResourceReceiptV1;
}

/**
 * A Canvas-created plan. `binding` and `runtimeIdentity` are opaque identity
 * witnesses and must be obtained by trusted local preflight, never decoded
 * from an LLM/provider request.
 */
export interface AgentExactResourcePlan<TLocalPlan> {
  readonly operation: AgentResourceOperationV1;
  readonly localPlan: TLocalPlan;
  readonly binding: unknown;
  readonly runtimeIdentity: unknown;
  /** The resource command publishes this draft; the store owns its one bump. */
  readonly after: Document;
  readonly label: string;
  readonly memoryBytes?: number;
  readonly maxSnapshotBytes: number;
  readonly selectionPolicy: 'empty';
}

/**
 * Canvas owns this adapter and proves binding/runtime/target eligibility before
 * calling the harness. No compositor import is allowed here: this file is the
 * resource transaction boundary, not a second renderer implementation.
 *
 * Every callback is synchronous. Once `apply` starts, this harness performs no
 * await until it has either rolled back or classified publication, preventing a
 * resource write from being interleaved with another local command.
 */
export interface AgentExactResourceAdapter<TPlan, TSnapshot> {
  readonly resolveBinding: (document: Document) => unknown | null;
  readonly currentRuntimeIdentity: () => unknown | null;
  readonly editSessionIsIdle: () => boolean;
  /** Live Canvas/model target fence; never trust a stale plan boolean alone. */
  readonly assessTarget: (document: Document, plan: TPlan) => 'ok' | 'locked' | 'incompatible' | 'selection';
  /** Fast conservative budget estimate; it runs before capture/allocation. */
  readonly estimateSnapshotBytes: (plan: TPlan) => number;
  readonly capture: (plan: TPlan) => TSnapshot;
  readonly snapshotBytes: (snapshot: TSnapshot) => number;
  readonly apply: (plan: TPlan) => void;
  readonly captureAfter: (plan: TPlan) => TSnapshot;
  readonly verify: (plan: TPlan, before: TSnapshot, after: TSnapshot) => boolean;
  /**
   * Restores exactly this raw snapshot into the currently live Canvas runtime
   * and throws unless the install is checked. It is used for both history undo
   * and redo; it must not assume the runtime that originally captured it.
   */
  readonly restoreChecked: (plan: TPlan, snapshot: TSnapshot) => void;
  readonly snapshotsEqual: (left: TSnapshot, right: TSnapshot) => boolean;
  /** Releases transient verification snapshots only; history retirement explicitly releases retained snapshot boxes. */
  readonly disposeUnowned: (snapshot: TSnapshot) => void;
}

export interface ExecuteExactAgentResourceCommandOptions<TPlan, TSnapshot> {
  readonly expectedDocument: Document;
  readonly plan: AgentExactResourcePlan<TPlan>;
  readonly adapter: AgentExactResourceAdapter<TPlan, TSnapshot>;
  readonly gate?: Pick<AutomationExecutionGate, 'runExclusive'>;
  readonly signal?: AbortSignal;
  /** Checked before queueing and once immediately before the first resource write. */
  readonly assertActive?: () => boolean;
  readonly onCheckedDocumentSuccessor?: (successor: Document) => void;
}

function frozen<T extends object>(value: T): Readonly<T> {
  return Object.freeze(Object.assign(Object.create(null), value)) as Readonly<T>;
}

function result(code: ExactAgentResourceCommandCode, receipt?: AgentExactResourceReceiptV1): ExactAgentResourceCommandResult {
  return frozen({ code, ...(receipt ? { receipt: frozen(receipt) } : {}) });
}

function active(options: Pick<ExecuteExactAgentResourceCommandOptions<unknown, unknown>, 'signal' | 'assertActive'>): boolean {
  try { return options.signal?.aborted !== true && options.assertActive?.() !== false; } catch { return false; }
}

function abortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

function publicationMayHaveOccurred(before: Document, historyBefore: ReturnType<typeof useEditorStore.getState>['history']): boolean {
  try {
    const state = useEditorStore.getState();
    return state.document !== before || state.history !== historyBefore;
  } catch { return true; }
}

function validDraft(before: Document, after: Document): boolean {
  try {
    if (after === before || Object.getPrototypeOf(after) !== Object.getPrototypeOf(before) || Object.getOwnPropertySymbols(before).length !== 0 || Object.getOwnPropertySymbols(after).length !== 0) return false;
    // V1 only executes whole-layer flips. A resource-only plan must preserve
    // every model own-property by identity; rotations stay unavailable until a
    // dedicated local metadata planner has an operation-specific proof.
    const beforeKeys = Object.getOwnPropertyNames(before); const afterKeys = Object.getOwnPropertyNames(after);
    return beforeKeys.length === afterKeys.length && beforeKeys.every((key) => {
      const left = Object.getOwnPropertyDescriptor(before, key); const right = Object.getOwnPropertyDescriptor(after, key);
      return !!left && !!right && left.enumerable && right.enumerable && 'value' in left && 'value' in right && left.value === right.value;
    });
  } catch { return false; }
}

function safeBytes(value: number): number | null {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function targetResult(assessment: ReturnType<AgentExactResourceAdapter<unknown, unknown>['assessTarget']>): ExactAgentResourceCommandResult | null {
  return assessment === 'ok' ? null : result(assessment);
}

function sameExclusiveState(before: Document, historyBefore: ReturnType<typeof useEditorStore.getState>['history']): boolean {
  try {
    const state = useEditorStore.getState();
    return state.document === before && state.history === historyBefore;
  } catch { return false; }
}

/**
 * Restores the resource state after a pre-publication error.  A restore call
 * alone is not proof: capture the live resource again and require byte-exact
 * equality before disposing temporary snapshots.
 */
function rollback<TPlan, TSnapshot>(adapter: AgentExactResourceAdapter<TPlan, TSnapshot>, plan: TPlan, before: TSnapshot, after?: TSnapshot): boolean {
  let restored: TSnapshot | undefined;
  try {
    adapter.restoreChecked(plan, before);
    restored = adapter.captureAfter(plan);
    return adapter.snapshotsEqual(before, restored);
  } catch { return false; }
  finally {
    // The pre-commit branch owns every captured snapshot. Never let cleanup
    // mask a failed equality proof, and never call it after uncertain publish.
    try { if (after !== undefined) adapter.disposeUnowned(after); } catch { /* best effort */ }
    try { if (restored !== undefined) adapter.disposeUnowned(restored); } catch { /* best effort */ }
    try { adapter.disposeUnowned(before); } catch { /* best effort */ }
  }
}

/**
 * Executes one Canvas-registered resource plan under the shared Web Lock.
 * It intentionally accepts no provider request type; a caller must translate a
 * reviewed closed operation into a trusted local plan before reaching here.
 */
export async function executeExactAgentResourceCommand<TPlan, TSnapshot>(
  options: ExecuteExactAgentResourceCommandOptions<TPlan, TSnapshot>,
): Promise<ExactAgentResourceCommandResult> {
  if (!active(options)) return result('cancelled');
  try {
    const observed = useEditorStore.getState().document;
    if (!observed || observed !== options.expectedDocument) return result('stale');
  } catch { return result('commit-failed'); }
  try {
    return await (options.gate ?? automationExecutionGate).runExclusive(
      () => executeExactAgentResourceCommandWhileExclusive(options),
      { signal: options.signal },
    );
  } catch (error) {
    if (!active(options) || abortError(error)) return result('cancelled');
    return error instanceof AutomationExecutionUnavailableError ? result('lock') : result('commit-failed');
  }
}

/** @internal Call only while the provided cross-tab gate is exclusively held. */
function executeExactAgentResourceCommandWhileExclusive<TPlan, TSnapshot>(
  options: ExecuteExactAgentResourceCommandOptions<TPlan, TSnapshot>,
): ExactAgentResourceCommandResult {
  if (!active(options)) return result('cancelled');
  const { adapter, plan } = options;
  let beforeDocument: Document | null;
  let historyBefore: ReturnType<typeof useEditorStore.getState>['history'];
  try {
    const state = useEditorStore.getState();
    beforeDocument = state.document;
    historyBefore = state.history;
  } catch { return result('commit-failed'); }
  if (!beforeDocument || beforeDocument !== options.expectedDocument || beforeDocument.id !== options.expectedDocument.id || beforeDocument.revision !== options.expectedDocument.revision) return result('stale');
  if (!(AGENT_RESOURCE_OPERATIONS_V1 as readonly string[]).includes(plan.operation)) return result('incompatible');
  if (!validDraft(beforeDocument, plan.after)) return result('incompatible');
  // The plan flags are explanatory preflight metadata only. The adapter must
  // prove current target eligibility each time we approach a resource write.
  try {
    const target = targetResult(adapter.assessTarget(beforeDocument, plan.localPlan));
    if (target) return target;
  } catch { return result('capability'); }
  if (plan.selectionPolicy === 'empty' && beforeDocument.selection !== null) return result('selection');
  try { if (!adapter.editSessionIsIdle()) return result('edit-session'); } catch { return result('capability'); }
  try {
    if (adapter.resolveBinding(beforeDocument) !== plan.binding || adapter.currentRuntimeIdentity() !== plan.runtimeIdentity) return result('stale');
    const estimate = safeBytes(adapter.estimateSnapshotBytes(plan.localPlan));
    const extraHistoryBytes = plan.memoryBytes === undefined ? 0 : safeBytes(plan.memoryBytes);
    const retainedEstimate = estimate === null || extraHistoryBytes === null ? null : estimate * 2 + extraHistoryBytes;
    if (estimate === null || extraHistoryBytes === null || retainedEstimate === null || !Number.isSafeInteger(retainedEstimate) || retainedEstimate > AGENT_RESOURCE_MAX_RETAINED_BYTES_V1 || !Number.isSafeInteger(plan.maxSnapshotBytes) || plan.maxSnapshotBytes < 0 || plan.maxSnapshotBytes > AGENT_RESOURCE_MAX_SNAPSHOT_BYTES_V1 || estimate > plan.maxSnapshotBytes) return result('capability');
  } catch { return result('capability'); }
  if (!active(options)) return result('cancelled');

  let before: TSnapshot;
  let beforeSnapshotBytes: number;
  let extraHistoryBytes: number;
  try {
    before = adapter.capture(plan.localPlan);
    const bytes = safeBytes(adapter.snapshotBytes(before));
    if (bytes === null || bytes > plan.maxSnapshotBytes || bytes > AGENT_RESOURCE_MAX_SNAPSHOT_BYTES_V1) {
      try { adapter.disposeUnowned(before); } catch { /* best effort */ }
      return result('capability');
    }
    beforeSnapshotBytes = bytes;
    extraHistoryBytes = plan.memoryBytes === undefined ? 0 : safeBytes(plan.memoryBytes) ?? Number.NaN;
    if (!Number.isSafeInteger(extraHistoryBytes) || extraHistoryBytes < 0) {
      try { adapter.disposeUnowned(before); } catch { /* best effort */ }
      return result('capability');
    }
  } catch { return result('prepare-failed'); }
  if (!active(options)) {
    try { adapter.disposeUnowned(before); } catch { /* best effort */ }
    return result('cancelled');
  }

  // Recheck at the final boundary before the first resource write. Capture is
  // read-only, but a synchronous subscriber/tool can still replace the doc,
  // binding, runtime, or edit session between capture and apply.
  try {
    const liveTarget = targetResult(adapter.assessTarget(beforeDocument, plan.localPlan));
    if (!sameExclusiveState(beforeDocument, historyBefore) || liveTarget || (plan.selectionPolicy === 'empty' && beforeDocument.selection !== null) || !adapter.editSessionIsIdle()) {
      try { adapter.disposeUnowned(before); } catch { /* best effort */ }
      return !sameExclusiveState(beforeDocument, historyBefore) ? result('stale') : liveTarget ?? result(beforeDocument.selection !== null ? 'selection' : 'edit-session');
    }
    if (adapter.resolveBinding(beforeDocument) !== plan.binding || adapter.currentRuntimeIdentity() !== plan.runtimeIdentity) {
      try { adapter.disposeUnowned(before); } catch { /* best effort */ }
      return result('stale');
    }
  } catch {
    try { adapter.disposeUnowned(before); } catch { /* best effort */ }
    return result('capability');
  }
  if (!active(options)) {
    try { adapter.disposeUnowned(before); } catch { /* best effort */ }
    return result('cancelled');
  }

  // From this write through commit classification there are deliberately no awaits.
  let after: TSnapshot | undefined;
  let afterSnapshotBytes: number | undefined;
  let failure: 'prepare-failed' | 'postcondition-failed' | null = null;
  try {
    adapter.apply(plan.localPlan);
    after = adapter.captureAfter(plan.localPlan);
    const afterBytes = safeBytes(adapter.snapshotBytes(after));
    if (afterBytes === null || afterBytes > plan.maxSnapshotBytes || afterBytes > AGENT_RESOURCE_MAX_SNAPSHOT_BYTES_V1 || !adapter.verify(plan.localPlan, before, after)) failure = 'postcondition-failed';
    else afterSnapshotBytes = afterBytes;
  } catch { failure = 'prepare-failed'; }
  if (failure) return rollback(adapter, plan.localPlan, before, after) ? result(failure) : result('rollback-integrity-failed');
  if (!active(options)) return rollback(adapter, plan.localPlan, before, after) ? result('cancelled') : result('rollback-integrity-failed');

  // A renderer swap after the write is a pre-publication failure: return bytes
  // to the original runtime before any history command can retain them.
  try {
    const liveTarget = targetResult(adapter.assessTarget(beforeDocument, plan.localPlan));
    if (!sameExclusiveState(beforeDocument, historyBefore) || liveTarget || (plan.selectionPolicy === 'empty' && beforeDocument.selection !== null) || !adapter.editSessionIsIdle()) {
      const status = !sameExclusiveState(beforeDocument, historyBefore) ? result('stale') : liveTarget ?? result(beforeDocument.selection !== null ? 'selection' : 'edit-session');
      return rollback(adapter, plan.localPlan, before, after) ? status : result('rollback-integrity-failed');
    }
    if (adapter.resolveBinding(beforeDocument) !== plan.binding || adapter.currentRuntimeIdentity() !== plan.runtimeIdentity) {
      return rollback(adapter, plan.localPlan, before, after) ? result('stale') : result('rollback-integrity-failed');
    }
  } catch { return rollback(adapter, plan.localPlan, before, after) ? result('capability') : result('rollback-integrity-failed'); }

  const retainedBytes = afterSnapshotBytes === undefined ? null : beforeSnapshotBytes + afterSnapshotBytes + extraHistoryBytes;
  if (retainedBytes === null || !Number.isSafeInteger(retainedBytes) || beforeSnapshotBytes > AGENT_RESOURCE_MAX_SNAPSHOT_BYTES_V1 || afterSnapshotBytes === undefined || afterSnapshotBytes > AGENT_RESOURCE_MAX_SNAPSHOT_BYTES_V1 || retainedBytes > AGENT_RESOURCE_MAX_RETAINED_BYTES_V1) {
    return rollback(adapter, plan.localPlan, before, after) ? result('capability') : result('rollback-integrity-failed');
  }
  // The store invokes this disposer only after the command permanently leaves
  // undo/redo history. Closures resolve the mutable box at execution time so a
  // stale/retired command can never silently restore released bytes.
  const retained = { before: before as TSnapshot | null, after: after as TSnapshot | null, retired: false };
  const retainedSnapshot = (side: 'before' | 'after'): TSnapshot => {
    const snapshot = retained[side];
    if (retained.retired || snapshot === null) throw new Error('Agent resource history snapshot was retired.');
    return snapshot;
  };
  const releaseRetainedSnapshots = () => {
    if (retained.retired) return;
    retained.retired = true;
    retained.before = null;
    retained.after = null;
  };
  try {
    const witness = useEditorStore.getState().commitCompletedDocumentResourceCommand(
      plan.label,
      beforeDocument,
      plan.after,
      // Resource history is byte-exact, not operation-replay. `apply` may be
      // non-idempotent or depend on a retired renderer, so redo restores the
      // captured postcondition into whichever runtime Canvas currently owns.
      () => adapter.restoreChecked(plan.localPlan, retainedSnapshot('after')),
      () => adapter.restoreChecked(plan.localPlan, retainedSnapshot('before')),
      undefined,
      retainedBytes,
      { disposeRetainedSnapshots: releaseRetainedSnapshots },
    );
    const state = useEditorStore.getState();
    if (!isExactAgentCommitWitnessV1({ witness, before: beforeDocument, after: plan.after, published: state.document, historyBefore, historyAfter: state.history, label: plan.label })) {
      if (publicationMayHaveOccurred(beforeDocument, historyBefore)) return result('commit-state-uncertain');
      return rollback(adapter, plan.localPlan, before, after) ? result('commit-failed') : result('rollback-integrity-failed');
    }
    const newest = state.history.undoStack[state.history.undoStack.length - 1];
    // Older steps this push sends to disk already count as gone in History's total, but stay in memory until written.
    const accounted = newest?.memoryBytes === retainedBytes
      && state.history.estimatedMemoryBytes >= retainedBytes
      && state.history.estimatedMemoryBytes <= estimateRetainedMemory(state.history.undoStack, state.history.redoStack);
    if (!accounted) return result('commit-state-uncertain');
  } catch {
    if (publicationMayHaveOccurred(beforeDocument, historyBefore)) return result('commit-state-uncertain');
    return rollback(adapter, plan.localPlan, before, after) ? result('commit-failed') : result('rollback-integrity-failed');
  }

  // The exact store/history witness is already durable. Notify the local run
  // before renderer verification so a renderer-unavailable result still has a
  // checked document successor; callback failures cannot alter that proof.
  try { options.onCheckedDocumentSuccessor?.(useEditorStore.getState().document!); } catch { /* publication is already proven */ }

  // History owns both raw snapshots through its redo/undo closures. Do not
  // dispose either here or after an uncertain publication.
  try {
    // Publication notifies synchronous subscribers. Even when the renderer
    // identity did not change, one of those subscribers could have altered its
    // resources. Always capture and compare the final live state before a
    // success receipt. A changed runtime first receives the exact after bytes.
    const publishedRuntime = adapter.currentRuntimeIdentity();
    if (publishedRuntime === null) return result('committed-renderer-unavailable');
    if (publishedRuntime !== plan.runtimeIdentity) adapter.restoreChecked(plan.localPlan, after!);
    let verified: TSnapshot | undefined;
    try {
      verified = adapter.captureAfter(plan.localPlan);
      const verifiedBytes = safeBytes(adapter.snapshotBytes(verified));
      const stable = adapter.currentRuntimeIdentity();
      const exact = verifiedBytes !== null && verifiedBytes <= plan.maxSnapshotBytes && verifiedBytes <= AGENT_RESOURCE_MAX_SNAPSHOT_BYTES_V1
        && stable === publishedRuntime && adapter.snapshotsEqual(after!, verified);
      if (exact) {
        return result('committed', {
        operation: plan.operation,
        revisionBefore: beforeDocument.revision,
        revisionAfter: beforeDocument.revision + 1,
        requiresVisualReview: true,
        });
      }
    } finally {
      try { if (verified !== undefined) adapter.disposeUnowned(verified); } catch { /* temporary verification copy */ }
    }
    // Same-runtime subscriber work can alter bytes after publication. This is
    // not an undo: restore the history-owned exact postcondition once, then
    // prove that repaired current renderer before admitting success.
    let repaired: TSnapshot | undefined;
    try {
      adapter.restoreChecked(plan.localPlan, after!);
      repaired = adapter.captureAfter(plan.localPlan);
      const repairedBytes = safeBytes(adapter.snapshotBytes(repaired));
      const stable = adapter.currentRuntimeIdentity();
      if (repairedBytes === null || repairedBytes > plan.maxSnapshotBytes || repairedBytes > AGENT_RESOURCE_MAX_SNAPSHOT_BYTES_V1 || stable !== publishedRuntime || !adapter.snapshotsEqual(after!, repaired)) {
        return result('committed-renderer-unavailable');
      }
    } finally {
      try { if (repaired !== undefined) adapter.disposeUnowned(repaired); } catch { /* temporary verification copy */ }
    }
  } catch { return result('committed-renderer-unavailable'); }
  return result('committed', {
    operation: plan.operation,
    revisionBefore: beforeDocument.revision,
    revisionAfter: beforeDocument.revision + 1,
    requiresVisualReview: true,
  });
}
