import type { Compositor } from '@/engine/Compositor';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import {
  executeAgentDocumentGeometryCommand,
  type AgentDocumentGeometryExecutionResult,
} from '@/lib/automation/agent/execution/agentExactDocumentGeometryCommand';
import { estimateAgentDocumentGeometryCapability, type AgentCanvasRenderPrecision } from '@/lib/automation/agent/execution/agentCanvasCapability';
import type { AgentDocumentGeometryV1 } from '@/lib/automation/agent/recipe/agentRecipeActions';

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
export function executeCanvasAgentDocumentGeometry(
  request: AgentDocumentGeometryV1,
  options: CanvasAgentDocumentGeometryOptions,
  host: CanvasAgentDocumentGeometryHost,
): Promise<AgentDocumentGeometryExecutionResult> {
  return executeAgentDocumentGeometryCommand(request, {
    expectedDocument: options.expectedDocument,
    expectedRevision: options.expectedRevision,
    signal: options.signal,
    assertActive: options.assertActive,
    onCheckedDocumentSuccessor: options.onCheckedDocumentSuccessor,
    adapter: {
      currentRuntime: host.currentRuntime,
      currentBridge: () => useEditorStore.getState().resourceBridge,
      runtimeHealthy: (runtime) => host.currentRuntime() === runtime && !runtime.isContextLost(),
      editSessionIsIdle: host.editSessionIsIdle,
      admitWorkingSet: (bytes) => {
        const runtime = host.currentRuntime();
        const precision = host.renderPrecision;
        if (!runtime || !precision || !Number.isSafeInteger(bytes) || bytes < 0 || bytes > 64 * 1024 * 1024
          || !options.expectedDocument.layers.every((layer) => layer.sourceSize.w <= runtime.caps.maxTextureSize && layer.sourceSize.h <= runtime.caps.maxTextureSize)) {
          return false;
        }
        return estimateAgentDocumentGeometryCapability({
          contextLost: runtime.isContextLost(),
          document: options.expectedDocument,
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
