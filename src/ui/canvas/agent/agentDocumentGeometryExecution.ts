import type { Compositor } from '@/engine/Compositor';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import {
  executeAgentDocumentGeometryCommand,
  type AgentDocumentGeometryExecutionResult,
} from '@/lib/automation/agent/execution/agentExactDocumentGeometryCommand';
import { estimateAgentDocumentGeometryCapability, type AgentCanvasRenderPrecision } from '@/lib/automation/agent/execution/agentCanvasCapability';
import { parseAgentResizeCanvasV1, type AgentDocumentGeometryV1 } from '@/lib/automation/agent/recipe/agentRecipeActions';

interface CanvasAgentDocumentGeometryHost {
  readonly awaitExactDocumentFrame: (
    expectedDocument: Document,
    expectedRevision: number,
    signal?: AbortSignal,
  ) => Promise<boolean>;
  readonly currentRuntime: () => Compositor | null;
  readonly editSessionIsIdle: () => boolean;
  readonly renderPrecision: AgentCanvasRenderPrecision | null;
}

interface CanvasAgentDocumentGeometryOptions {
  readonly expectedDocument: Document;
  readonly expectedRevision: number;
  readonly signal?: AbortSignal;
  readonly assertActive?: () => boolean;
  readonly onCheckedDocumentSuccessor?: (successor: Document) => void;
}

/** First-use canvas adapter for the closed whole-document geometry transaction. */
export async function executeCanvasAgentDocumentGeometry(
  request: AgentDocumentGeometryV1,
  options: CanvasAgentDocumentGeometryOptions,
  host: CanvasAgentDocumentGeometryHost,
): Promise<AgentDocumentGeometryExecutionResult> {
  const parsed = parseAgentResizeCanvasV1(request);
  if (!parsed || !('operation' in parsed)) return { code: 'target-incompatible' };
  const invocation = Object.freeze({
    request: parsed,
    expectedDocument: options.expectedDocument,
    expectedRevision: options.expectedRevision,
    signal: options.signal,
    assertActive: options.assertActive,
    onCheckedDocumentSuccessor: options.onCheckedDocumentSuccessor,
    awaitExactDocumentFrame: host.awaitExactDocumentFrame,
    currentRuntime: host.currentRuntime,
    editSessionIsIdle: host.editSessionIsIdle,
    renderPrecision: host.renderPrecision,
  });
  const active = (): boolean => {
    try { return !invocation.signal?.aborted && (invocation.assertActive?.() ?? true); }
    catch { return false; }
  };
  if (!active()) return { code: 'aborted' };

  const initial = useEditorStore.getState();
  if (initial.document !== invocation.expectedDocument || initial.document?.revision !== invocation.expectedRevision) {
    return { code: 'document-changed' };
  }
  const runtime = invocation.currentRuntime();
  const bridge = initial.resourceBridge;
  if (!runtime || !bridge) return { code: 'capability-unavailable' };
  try {
    if (invocation.currentRuntime() !== runtime || runtime.isContextLost()) return { code: 'capability-unavailable' };
    await runtime.prepareAgentDocumentGeometryResources();
  } catch {
    return { code: active() ? 'capability-unavailable' : 'aborted' };
  }

  if (!active()) return { code: 'aborted' };
  const prepared = useEditorStore.getState();
  if (prepared.document !== invocation.expectedDocument || prepared.document?.revision !== invocation.expectedRevision) {
    return { code: 'document-changed' };
  }
  try {
    if (invocation.currentRuntime() !== runtime || prepared.resourceBridge !== bridge || runtime.isContextLost()) {
      return { code: 'capability-unavailable' };
    }
  } catch {
    return { code: 'capability-unavailable' };
  }

  const publication: { successor: Document | null } = { successor: null };
  const outcome = await executeAgentDocumentGeometryCommand(invocation.request, {
    expectedDocument: invocation.expectedDocument,
    expectedRevision: invocation.expectedRevision,
    signal: invocation.signal,
    assertActive: invocation.assertActive,
    onCheckedDocumentSuccessor: (successor) => {
      publication.successor = successor;
      invocation.onCheckedDocumentSuccessor?.(successor);
    },
    adapter: {
      currentRuntime: invocation.currentRuntime,
      currentBridge: () => useEditorStore.getState().resourceBridge,
      runtimeHealthy: (runtime) => invocation.currentRuntime() === runtime && !runtime.isContextLost(),
      editSessionIsIdle: invocation.editSessionIsIdle,
      admitWorkingSet: (bytes) => {
        const runtime = invocation.currentRuntime();
        const precision = invocation.renderPrecision;
        if (!runtime || !precision || !Number.isSafeInteger(bytes) || bytes < 0 || bytes > 64 * 1024 * 1024
          || !invocation.expectedDocument.layers.every((layer) => layer.sourceSize.w <= runtime.caps.maxTextureSize && layer.sourceSize.h <= runtime.caps.maxTextureSize)) {
          return false;
        }
        return estimateAgentDocumentGeometryCapability({
          contextLost: runtime.isContextLost(),
          document: invocation.expectedDocument,
          maxTextureSize: runtime.caps.maxTextureSize,
          precision,
          stagedBytes: bytes,
        }).allowed;
      },
      capture: (runtime, plan, maxBytes) => runtime.captureAgentDocumentGeometryResources(plan, maxBytes),
      restoreChecked: (runtime, plan, bundle, maxBytes) => runtime.restoreAgentDocumentGeometryResourcesChecked(plan, bundle, maxBytes),
    },
  });
  const publishedSuccessor = publication.successor;
  if (
    (outcome.code !== 'committed' && outcome.code !== 'committed-renderer-unavailable')
  ) {
    return outcome;
  }
  if (!outcome.receipt) return outcome;
  if (
    !publishedSuccessor
    || publishedSuccessor.revision !== outcome.receipt.revisionAfter
    || useEditorStore.getState().document !== publishedSuccessor
  ) {
    return Object.freeze({ code: 'committed-renderer-unavailable', receipt: outcome.receipt });
  }
  let frameReady = false;
  try {
    frameReady = await invocation.awaitExactDocumentFrame(
      publishedSuccessor,
      outcome.receipt.revisionAfter,
      invocation.signal,
    );
  } catch {
    // Publication is already exact. A lost presentation waiter can only
    // downgrade renderer availability; it cannot turn the commit into a
    // rejected mutation or discard its receipt.
  }
  if (
    useEditorStore.getState().document !== publishedSuccessor
    || publishedSuccessor.revision !== outcome.receipt.revisionAfter
  ) {
    return Object.freeze({ code: 'committed-renderer-unavailable', receipt: outcome.receipt });
  }
  if (invocation.signal?.aborted) return outcome;
  if (!frameReady) return Object.freeze({ code: 'committed-renderer-unavailable', receipt: outcome.receipt });
  return Object.freeze({ code: 'committed', receipt: outcome.receipt });
}
