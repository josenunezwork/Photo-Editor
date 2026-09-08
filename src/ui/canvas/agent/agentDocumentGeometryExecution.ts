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

  return executeAgentDocumentGeometryCommand(invocation.request, {
    expectedDocument: invocation.expectedDocument,
    expectedRevision: invocation.expectedRevision,
    signal: invocation.signal,
    assertActive: invocation.assertActive,
    onCheckedDocumentSuccessor: invocation.onCheckedDocumentSuccessor,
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
}
