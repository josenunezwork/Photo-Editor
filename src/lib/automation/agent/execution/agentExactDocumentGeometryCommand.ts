import {
  agentDocumentGeometryResourceBundleByteLength,
  agentDocumentGeometryResourceBundlesEqual,
  buildAgentDocumentGeometryResourcePlan,
  disposeAgentDocumentGeometryResourceBundle,
  transformAgentDocumentGeometryResourceBundle,
  type AgentDocumentGeometryResourceBundle,
  type AgentDocumentGeometryResourcePlanEntry,
} from '@/engine/agentDocumentGeometryResources';
import type { Document } from '@/model/Document';
import { publishPointMove } from '@/lib/document/canvasPointMoves';
import { planDocumentGeometry } from '@/lib/document/documentGeometry';
import { useEditorStore, type DocumentIsolationToken } from '@/state/editorStore';
import { buildDocumentGeometryDocumentV1, isRepresentableAgentRecipeDocumentV1 } from '@/lib/automation/agent/recipe/agentRecipeDocumentBuilders';
import { parseAgentResizeCanvasV1, type AgentDocumentGeometryV1 } from '@/lib/automation/agent/recipe/agentRecipeActions';
import {
  AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE,
  AutomationExecutionUnavailableError,
  automationExecutionGate,
  type AutomationExecutionGate,
} from '@/lib/automation/recipe/executionGate';
import { executeExactAgentDocumentCommand } from './agentExactStoreCommand';

export const AGENT_DOCUMENT_GEOMETRY_MAX_BUNDLE_BYTES_V1 = 64 * 1024 * 1024;
export const AGENT_DOCUMENT_GEOMETRY_MAX_RETAINED_BYTES_V1 = 128 * 1024 * 1024;

export type AgentDocumentGeometryExecutionCode =
  | 'committed' | 'committed-renderer-unavailable'
  | 'selection-active' | 'target-incompatible' | 'unsafe' | 'capability-unavailable'
  | 'aborted' | 'document-changed' | 'commit-failed' | 'recovery-required';

export interface AgentDocumentGeometryExecutionResult {
  readonly code: AgentDocumentGeometryExecutionCode;
  readonly receipt?: Readonly<{ revisionBefore: number; revisionAfter: number }>;
}

export interface AgentDocumentGeometryRuntimeAdapter<TRuntime extends object, TBridge extends object> {
  readonly currentRuntime: () => TRuntime | null;
  readonly currentBridge: () => TBridge | null;
  readonly runtimeHealthy: (runtime: TRuntime) => boolean;
  readonly editSessionIsIdle: () => boolean;
  readonly admitWorkingSet: (bytes: number) => boolean;
  /** Returns a fresh caller-owned CPU bundle; the transaction zeroizes it after use or History retirement. */
  readonly capture: (runtime: TRuntime, plan: readonly AgentDocumentGeometryResourcePlanEntry[], maxBytes: number) => AgentDocumentGeometryResourceBundle;
  readonly restoreChecked: (runtime: TRuntime, plan: readonly AgentDocumentGeometryResourcePlanEntry[], bundle: AgentDocumentGeometryResourceBundle, maxBytes: number) => void;
}

export interface ExecuteAgentDocumentGeometryOptions<TRuntime extends object, TBridge extends object> {
  readonly expectedDocument: Document;
  readonly expectedRevision: number;
  readonly adapter: AgentDocumentGeometryRuntimeAdapter<TRuntime, TBridge>;
  readonly gate?: Pick<AutomationExecutionGate, 'runExclusive'>;
  readonly signal?: AbortSignal;
  readonly assertActive?: () => boolean;
  readonly onCheckedDocumentSuccessor?: (successor: Document) => void;
}

function result(code: AgentDocumentGeometryExecutionCode, receipt?: { revisionBefore: number; revisionAfter: number }): AgentDocumentGeometryExecutionResult {
  return Object.freeze(Object.assign(Object.create(null), { code, ...(receipt ? { receipt: Object.freeze(Object.assign(Object.create(null), receipt)) } : {}) }));
}

function active(options: Pick<ExecuteAgentDocumentGeometryOptions<object, object>, 'signal' | 'assertActive'>): boolean {
  try { return options.signal?.aborted !== true && options.assertActive?.() !== false; } catch { return false; }
}

function unsupported(document: Document): AgentDocumentGeometryExecutionCode | null {
  if (document.selection !== null) return 'selection-active';
  for (const layer of document.layers) {
    if (layer.quad || (layer.type === 'raster' && (layer.text || layer.vector))) return 'target-incompatible';
  }
  return null;
}

function transformedOperation(operation: AgentDocumentGeometryV1['operation']) {
  return operation === 'rotate-90-cw' ? 'rotate-90-clockwise' as const
    : operation === 'rotate-90-ccw' ? 'rotate-90-counterclockwise' as const
      : operation;
}

function label(operation: AgentDocumentGeometryV1['operation']): string {
  return operation === 'flip-horizontal' ? 'Agent Flip Horizontal'
    : operation === 'flip-vertical' ? 'Agent Flip Vertical'
      : operation === 'rotate-90-cw' ? 'Agent Rotate 90° CW' : 'Agent Rotate 90° CCW';
}

function estimateBundleBytes(plan: readonly AgentDocumentGeometryResourcePlanEntry[]): number {
  let bytes = 0;
  for (const entry of plan) {
    bytes += entry.width * entry.height * ((entry.source ? 16 : 0) + (entry.mask ? 4 : 0));
    if (!Number.isSafeInteger(bytes)) return Number.MAX_SAFE_INTEGER;
  }
  return bytes;
}

function sameState(document: Document, history: ReturnType<typeof useEditorStore.getState>['history']): boolean {
  try { const state = useEditorStore.getState(); return state.document === document && state.history === history; } catch { return false; }
}

export async function executeAgentDocumentGeometryCommand<TRuntime extends object, TBridge extends object>(
  requestInput: AgentDocumentGeometryV1,
  options: ExecuteAgentDocumentGeometryOptions<TRuntime, TBridge>,
): Promise<AgentDocumentGeometryExecutionResult> {
  const parsed = parseAgentResizeCanvasV1(requestInput);
  if (!parsed || !('operation' in parsed)) return result('target-incompatible');
  if (!active(options)) return result('aborted');
  try {
    return await (options.gate ?? automationExecutionGate).runExclusive(
      () => executeWhileExclusive(parsed, options),
      { signal: options.signal },
    );
  } catch (error) {
    if (!active(options)) return result('aborted');
    return result(error instanceof AutomationExecutionUnavailableError ? 'capability-unavailable' : 'commit-failed');
  }
}

async function executeWhileExclusive<TRuntime extends object, TBridge extends object>(
  request: AgentDocumentGeometryV1,
  options: ExecuteAgentDocumentGeometryOptions<TRuntime, TBridge>,
): Promise<AgentDocumentGeometryExecutionResult> {
  if (!active(options)) return result('aborted');
  const initial = useEditorStore.getState();
  const beforeDocument = initial.document;
  const historyBefore = initial.history;
  if (!beforeDocument || beforeDocument !== options.expectedDocument || beforeDocument.revision !== options.expectedRevision) return result('document-changed');
  const refused = unsupported(beforeDocument);
  if (refused) return result(refused);
  try { if (!options.adapter.editSessionIsIdle()) return result('target-incompatible'); } catch { return result('capability-unavailable'); }

  let beforePlan: readonly AgentDocumentGeometryResourcePlanEntry[];
  let afterPlan: readonly AgentDocumentGeometryResourcePlanEntry[];
  let afterDocument: Document;
  try {
    beforePlan = buildAgentDocumentGeometryResourcePlan(beforeDocument);
    afterDocument = buildDocumentGeometryDocumentV1(beforeDocument, request.operation);
    if (!isRepresentableAgentRecipeDocumentV1(afterDocument)) return result('unsafe');
    afterPlan = buildAgentDocumentGeometryResourcePlan(afterDocument);
    const estimate = estimateBundleBytes(beforePlan);
    if (estimate > AGENT_DOCUMENT_GEOMETRY_MAX_BUNDLE_BYTES_V1 || estimate * 2 > AGENT_DOCUMENT_GEOMETRY_MAX_RETAINED_BYTES_V1
      || !options.adapter.admitWorkingSet(estimate)) return result('capability-unavailable');
  } catch { return result('unsafe'); }

  const runtime = options.adapter.currentRuntime();
  const bridge = options.adapter.currentBridge();
  if (!runtime || !bridge || !options.adapter.runtimeHealthy(runtime)) return result('capability-unavailable');
  let token: DocumentIsolationToken;
  try { token = useEditorStore.getState().acquireDocumentIsolation(beforeDocument.id, { mode: 'strict' }); }
  catch { return result('capability-unavailable'); }
  let released = false;
  const quarantine = () => {
    try { useEditorStore.getState().quarantineDocumentIsolation(token, 'restore-integrity-failed'); } catch { /* already quarantined */ }
  };
  const coherent = () => sameState(beforeDocument, historyBefore)
    && options.adapter.currentRuntime() === runtime && options.adapter.currentBridge() === bridge
    && options.adapter.runtimeHealthy(runtime) && active(options);
  const release = (postcondition: () => boolean) => {
    useEditorStore.getState().releaseDocumentIsolation(token, postcondition);
    released = true;
  };

  let before: AgentDocumentGeometryResourceBundle | null = null;
  let expectedAfter: AgentDocumentGeometryResourceBundle | null = null;
  try {
    if (!coherent()) throw new Error('Geometry transaction changed before capture.');
    before = options.adapter.capture(runtime, beforePlan, AGENT_DOCUMENT_GEOMETRY_MAX_BUNDLE_BYTES_V1);
    expectedAfter = transformAgentDocumentGeometryResourceBundle(beforePlan, before, transformedOperation(request.operation), AGENT_DOCUMENT_GEOMETRY_MAX_BUNDLE_BYTES_V1);
    const beforeBytes = agentDocumentGeometryResourceBundleByteLength(beforePlan, before, AGENT_DOCUMENT_GEOMETRY_MAX_BUNDLE_BYTES_V1);
    const afterBytes = agentDocumentGeometryResourceBundleByteLength(afterPlan, expectedAfter, AGENT_DOCUMENT_GEOMETRY_MAX_BUNDLE_BYTES_V1);
    if (beforeBytes + afterBytes > AGENT_DOCUMENT_GEOMETRY_MAX_RETAINED_BYTES_V1 || !coherent()) throw new Error('Geometry transaction exceeded its retained budget.');
  } catch {
    if (before) disposeAgentDocumentGeometryResourceBundle(before);
    if (expectedAfter) disposeAgentDocumentGeometryResourceBundle(expectedAfter);
    try { release(() => sameState(beforeDocument, historyBefore)); } catch { quarantine(); }
    return result(released ? (active(options) ? 'commit-failed' : 'aborted') : 'recovery-required');
  }
  if (!before || !expectedAfter) {
    quarantine();
    return result('recovery-required');
  }

  const captureEquals = (targetRuntime: TRuntime, plan: readonly AgentDocumentGeometryResourcePlanEntry[], expected: AgentDocumentGeometryResourceBundle): boolean => {
    let live: AgentDocumentGeometryResourceBundle | null = null;
    try {
      live = options.adapter.capture(targetRuntime, plan, AGENT_DOCUMENT_GEOMETRY_MAX_BUNDLE_BYTES_V1);
      return agentDocumentGeometryResourceBundlesEqual(plan, expected, live, AGENT_DOCUMENT_GEOMETRY_MAX_BUNDLE_BYTES_V1);
    } finally {
      if (live && live !== expected) disposeAgentDocumentGeometryResourceBundle(live);
    }
  };
  const rollback = (): boolean => {
    try {
      options.adapter.restoreChecked(runtime, beforePlan, before, AGENT_DOCUMENT_GEOMETRY_MAX_BUNDLE_BYTES_V1);
      return captureEquals(runtime, beforePlan, before) && sameState(beforeDocument, historyBefore)
        && options.adapter.currentRuntime() === runtime && options.adapter.currentBridge() === bridge;
    } catch { return false; }
  };

  try {
    if (!coherent()) throw new Error('Geometry transaction changed before apply.');
    options.adapter.restoreChecked(runtime, afterPlan, expectedAfter, AGENT_DOCUMENT_GEOMETRY_MAX_BUNDLE_BYTES_V1);
    if (!captureEquals(runtime, afterPlan, expectedAfter) || !coherent()) throw new Error('Geometry transaction postcondition failed.');
  } catch {
    const clean = rollback();
    disposeAgentDocumentGeometryResourceBundle(before);
    disposeAgentDocumentGeometryResourceBundle(expectedAfter);
    if (!clean) { quarantine(); return result('recovery-required'); }
    try { release(() => sameState(beforeDocument, historyBefore)); } catch { quarantine(); return result('recovery-required'); }
    return result(active(options) ? 'commit-failed' : 'aborted');
  }

  const retained = { before, after: expectedAfter, retired: false };
  const snapshot = (side: 'before' | 'after') => {
    if (retained.retired) throw new Error('Geometry history snapshots were retired.');
    return retained[side];
  };
  const retire = () => {
    if (retained.retired) return;
    retained.retired = true;
    disposeAgentDocumentGeometryResourceBundle(retained.before);
    disposeAgentDocumentGeometryResourceBundle(retained.after);
  };
  let replayVerification: Readonly<{
    runtime: TRuntime;
    bridge: TBridge;
    plan: readonly AgentDocumentGeometryResourcePlanEntry[];
    bundle: AgentDocumentGeometryResourceBundle;
  }> | null = null;
  // History has already matched the document to this step; a Redo republishes it as a new object, so only the pixels are compared here.
  const replay = (predecessorPlan: readonly AgentDocumentGeometryResourcePlanEntry[], predecessorBundle: AgentDocumentGeometryResourceBundle,
    desiredPlan: readonly AgentDocumentGeometryResourcePlanEntry[], desiredBundle: AgentDocumentGeometryResourceBundle) => {
    replayVerification = null;
    const replayRuntime = options.adapter.currentRuntime();
    const replayBridge = options.adapter.currentBridge();
    if (!replayRuntime || !replayBridge || !options.adapter.runtimeHealthy(replayRuntime)
      || !captureEquals(replayRuntime, predecessorPlan, predecessorBundle)) throw new Error('Geometry history predecessor is unavailable.');
    options.adapter.restoreChecked(replayRuntime, desiredPlan, desiredBundle, AGENT_DOCUMENT_GEOMETRY_MAX_BUNDLE_BYTES_V1);
    if (options.adapter.currentRuntime() !== replayRuntime || options.adapter.currentBridge() !== replayBridge
      || !options.adapter.runtimeHealthy(replayRuntime) || !captureEquals(replayRuntime, desiredPlan, desiredBundle)) {
      throw new Error('Geometry history restore could not be verified.');
    }
    replayVerification = Object.freeze({ runtime: replayRuntime, bridge: replayBridge, plan: desiredPlan, bundle: desiredBundle });
  };
  const compensate = (plan: readonly AgentDocumentGeometryResourcePlanEntry[], desiredBundle: AgentDocumentGeometryResourceBundle) => {
    replayVerification = null;
    const recoveryRuntime = options.adapter.currentRuntime();
    const recoveryBridge = options.adapter.currentBridge();
    if (!recoveryRuntime || !recoveryBridge || !options.adapter.runtimeHealthy(recoveryRuntime)) {
      throw new Error('Geometry history compensation runtime is unavailable.');
    }
    options.adapter.restoreChecked(recoveryRuntime, plan, desiredBundle, AGENT_DOCUMENT_GEOMETRY_MAX_BUNDLE_BYTES_V1);
    if (options.adapter.currentRuntime() !== recoveryRuntime || options.adapter.currentBridge() !== recoveryBridge
      || !options.adapter.runtimeHealthy(recoveryRuntime) || !captureEquals(recoveryRuntime, plan, desiredBundle)) {
      throw new Error('Geometry history compensation could not be verified.');
    }
  };
  const verifyPublishedReplay = () => {
    const witness = replayVerification;
    if (!witness || options.adapter.currentRuntime() !== witness.runtime || options.adapter.currentBridge() !== witness.bridge
      || !options.adapter.runtimeHealthy(witness.runtime) || !captureEquals(witness.runtime, witness.plan, witness.bundle)) {
      throw new Error('Published geometry history resources could not be verified.');
    }
  };

  let publishedAfter: Document | null = null;
  let publishedHistory: ReturnType<typeof useEditorStore.getState>['history'] | null = null;
  let publishedCommand: ReturnType<typeof useEditorStore.getState>['history']['undoStack'][number] | null = null;
  const publishedHistoryIntact = (): boolean => {
    const state = useEditorStore.getState();
    return publishedHistory !== null && publishedCommand !== null
      && state.history === publishedHistory
      && state.history.undoStack[state.history.undoStack.length - 1] === publishedCommand;
  };

  const move = planDocumentGeometry(beforeDocument, { kind: request.operation });
  const exact = await executeExactAgentDocumentCommand<{ revisionBefore: number; revisionAfter: number }>({
    expectedDocument: beforeDocument,
    ...(move.kind === 'planned' ? { withPublication: (publish) => publishPointMove(move, publish) } : {}),
    executionAuthority: AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE,
    isolationToken: token,
    signal: options.signal,
    assertActive: options.assertActive,
    label: label(request.operation),
    validateAfter: (_before, after) => isRepresentableAgentRecipeDocumentV1(after),
    resourceMemoryBytes: before.byteLength + expectedAfter.byteLength,
    resourceDisposeRetainedData: retire,
    resourceRedo: () => replay(beforePlan, snapshot('before'), afterPlan, snapshot('after')),
    resourceUndo: () => replay(afterPlan, snapshot('after'), beforePlan, snapshot('before')),
    resourceReplayRecovery: {
      compensateRedo: () => compensate(beforePlan, snapshot('before')),
      compensateUndo: () => compensate(afterPlan, snapshot('after')),
      verifyPublishedRedo: verifyPublishedReplay,
      verifyPublishedUndo: verifyPublishedReplay,
    },
    onExactPublication: ({ published, historyAfter }) => {
      publishedAfter = published;
      publishedHistory = historyAfter;
      publishedCommand = historyAfter.undoStack[historyAfter.undoStack.length - 1] ?? null;
      options.onCheckedDocumentSuccessor?.(published);
    },
    build: (current) => current === beforeDocument
      ? { ok: true, after: afterDocument, receipt: { revisionBefore: current.revision, revisionAfter: current.revision + 1 } }
      : { ok: false, code: 'plan-rejected' },
  });

  if (exact.code !== 'committed') {
    const state = useEditorStore.getState();
    const publicationUncertain = publishedAfter !== null || state.document !== beforeDocument || state.history !== historyBefore;
    if (publicationUncertain) { quarantine(); return result('recovery-required'); }
    const restored = rollback();
    retire();
    if (!restored) { quarantine(); return result('recovery-required'); }
    try { release(() => sameState(beforeDocument, historyBefore)); } catch { quarantine(); return result('recovery-required'); }
    return result(exact.code === 'cancelled' ? 'aborted' : exact.code === 'document-changed' ? 'document-changed' : 'commit-failed');
  }

  let published: Document | null;
  let liveRuntime: TRuntime | null;
  let liveBridge: TBridge | null;
  let liveRuntimeHealthy: boolean;
  try {
    published = useEditorStore.getState().document;
    liveRuntime = options.adapter.currentRuntime();
    liveBridge = options.adapter.currentBridge();
    liveRuntimeHealthy = !!liveRuntime && options.adapter.runtimeHealthy(liveRuntime);
  } catch {
    quarantine();
    return result('recovery-required');
  }
  if (!published || !publishedAfter || published !== publishedAfter || published.revision !== beforeDocument.revision + 1) {
    quarantine();
    return result('recovery-required');
  }
  const exactPublished = published;
  if (!liveRuntime || !liveBridge || !liveRuntimeHealthy) {
    try { release(() => useEditorStore.getState().document === exactPublished && publishedHistoryIntact()); } catch { quarantine(); return result('recovery-required'); }
    return result('committed-renderer-unavailable', exact.receipt);
  }
  try {
    if (liveRuntime !== runtime) options.adapter.restoreChecked(liveRuntime, afterPlan, expectedAfter, AGENT_DOCUMENT_GEOMETRY_MAX_BUNDLE_BYTES_V1);
    if (!captureEquals(liveRuntime, afterPlan, expectedAfter)) throw new Error('Published geometry resources are unavailable.');
    release(() => useEditorStore.getState().document === exactPublished && publishedHistoryIntact() && options.adapter.currentRuntime() === liveRuntime
      && options.adapter.currentBridge() === liveBridge
      && options.adapter.runtimeHealthy(liveRuntime) && captureEquals(liveRuntime, afterPlan, expectedAfter));
  } catch { quarantine(); return result('recovery-required'); }
  return result('committed', exact.receipt);
}
