import type { MutableRefObject } from 'react';
import type { Compositor } from '@/engine/Compositor';
import type { LayerResourceSnapshot } from '@/engine/ResourceManager';
import { agentLayerResourceSnapshotByteLength, agentLayerResourceSnapshotsEqual, transformAgentLayerResourceSnapshot } from '@/engine/agentResourceSnapshot';
import type { Document as EditorDocument } from '@/model/Document';
import { findLayerById, layerSourceSize, type Layer } from '@/model/Layer';
import { parseAgentRasterTransformV1, type AgentRasterTransformV1 } from '@/lib/automation/agent/agentRasterTransform';
import { resolveAgentLayerHandleV1, type AgentLayerBindingV1 } from '@/lib/automation/agent/agentDocumentGraph';
import type { ExactAgentResourceCommandResult } from '@/lib/automation/agent/execution/agentExactResourceCommand';
import { useEditorStore } from '@/state/editorStore';

/** Returns only a healthy live compositor; callers retain its identity locally. */
export function agentRasterTransformLiveRuntime(compositor: Compositor | null): Compositor | null {
  return compositor && !compositor.isContextLost() ? compositor : null;
}

/**
 * The renderer resource must exactly match the local layer model before a
 * resource command can write. This closes hydration/recovery drift without
 * exposing either dimensions or bytes through the provider-facing seam.
 */
export function agentRasterTransformSnapshotMatchesLayer(snapshot: LayerResourceSnapshot, layer: Layer): boolean {
  const size = layerSourceSize(layer);
  return snapshot.id === layer.id
    && snapshot.source.width === size.w
    && snapshot.source.height === size.h
    && (snapshot.mask !== null) === layer.hasMask;
}

export interface AgentRasterTransformLocalPlan {
  readonly layerId: string;
  readonly horizontal: boolean;
  readonly vertical: boolean;
  readonly transform: AgentRasterTransformV1['operation'];
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  readonly hasMask: boolean;
}

/** Live, lock-held target fence for the opaque raster flip binding. */
export function assessAgentRasterTransformTarget(
  document: EditorDocument,
  observed: EditorDocument,
  binding: AgentLayerBindingV1,
  plan: AgentRasterTransformLocalPlan,
): 'ok' | 'locked' | 'incompatible' | 'selection' {
  if (document !== observed) return 'incompatible';
  if (document.selection !== null) return 'selection';
  let resolvedLayerId: string | null = null;
  try {
    const resolved = resolveAgentLayerHandleV1(document, binding);
    if (!resolved.ok || resolved.layerId !== plan.layerId) return 'incompatible';
    resolvedLayerId = resolved.layerId;
  } catch {
    return 'incompatible';
  }
  const layer = findLayerById(document.layers, resolvedLayerId) ?? null;
  if (!layer || layer.type !== 'raster') return 'incompatible';
  if (document.activeLayerId !== resolvedLayerId || layer.locked) return 'locked';
  const sourceSize = layerSourceSize(layer);
  return sourceSize.w === plan.sourceWidth
    && sourceSize.h === plan.sourceHeight
    && layer.hasMask === plan.hasMask
    ? 'ok'
    : 'incompatible';
}

export async function executeCanvasAgentRasterTransform(
      candidate: AgentRasterTransformV1,
      options: Readonly<{
        expectedDocument: EditorDocument;
        binding: AgentLayerBindingV1;
        signal?: AbortSignal;
        assertActive?: () => boolean;
        onCheckedDocumentSuccessor?: (successor: EditorDocument) => void;
      }>,
    ports: Readonly<{ compositorRef: MutableRefObject<Compositor | null>; sourceDocumentEditIsActive: () => boolean }>,
): Promise<ExactAgentResourceCommandResult> {
  const { compositorRef, sourceDocumentEditIsActive } = ports;
      const request = parseAgentRasterTransformV1(candidate);
      const observed = useEditorStore.getState().document;
      if (!request || !observed || observed !== options.expectedDocument) return Object.freeze({ code: 'stale' });

      let resolvedLayerId: string | null = null;
      try {
        const resolved = resolveAgentLayerHandleV1(observed, options.binding);
        if (!resolved.ok || options.binding.handle !== request.layer) return Object.freeze({ code: 'stale' });
        resolvedLayerId = resolved.layerId;
      } catch {
        return Object.freeze({ code: 'stale' });
      }

      const layer = findLayerById(observed.layers, resolvedLayerId) ?? null;
      const runtime = compositorRef.current;
      if (!layer || !runtime || runtime.isContextLost()) return Object.freeze({ code: 'capability' });

      const maxSnapshotBytes = 64 * 1024 * 1024;
      const sourceSize = layerSourceSize(layer);
      // Raw float color snapshots take 16 bytes per pixel; a mask is RGBA8.
      // This is deliberately a conservative pre-readback guard.
      const estimatedBytes = sourceSize.w * sourceSize.h * (layer.hasMask ? 20 : 16);
      const localPlan = Object.freeze({
        layerId: resolvedLayerId,
        horizontal: request.operation === 'flip-horizontal',
        vertical: request.operation === 'flip-vertical',
        transform: request.operation,
        sourceWidth: sourceSize.w,
        sourceHeight: sourceSize.h,
        hasMask: layer.hasMask,
      });
      const stableRuntime = (): Compositor | null => {
        const current = compositorRef.current;
        return current === runtime && !current.isContextLost() ? current : null;
      };
      const liveRuntime = (): Compositor | null => agentRasterTransformLiveRuntime(compositorRef.current);
      const captureChecked = (compositor: Compositor | null, label: string): LayerResourceSnapshot => {
        const snapshot = compositor?.captureLayerResourceSnapshot(localPlan.layerId, maxSnapshotBytes) ?? null;
        if (!snapshot || !agentRasterTransformSnapshotMatchesLayer(snapshot, layer)) {
          throw new Error(`The raster ${label} snapshot is unavailable or does not match the active layer.`);
        }
        return snapshot;
      };

      const { executeExactAgentResourceCommand } = await import('@/lib/automation/agent/execution/agentExactResourceCommand');
      return executeExactAgentResourceCommand({
        expectedDocument: observed,
        signal: options.signal,
        assertActive: options.assertActive,
        onCheckedDocumentSuccessor: options.onCheckedDocumentSuccessor,
        plan: {
          operation: request.operation,
          localPlan,
          binding: options.binding,
          runtimeIdentity: runtime,
          // The store performs the one committed revision bump. No document
          // fields change for a resource-only flip, so retain a shallow,
          // revision-neutral draft for its checked completed-command API.
          after: { ...observed },
          label: request.operation === 'flip-horizontal' ? 'Agent Flip Horizontal' : 'Agent Flip Vertical',
          maxSnapshotBytes,
          selectionPolicy: 'empty',
        },
        adapter: {
          resolveBinding: (document) => {
            try {
              const resolved = document === observed ? resolveAgentLayerHandleV1(document, options.binding) : null;
              return resolved?.ok && resolved.layerId === localPlan.layerId ? options.binding : null;
            } catch { return null; }
          },
          // Before publication the harness compares this against `runtime`, so
          // a renderer replacement still fails closed. After publication it
          // must surface the replacement so the harness can re-home captured
          // final bytes into the current live compositor and re-capture them.
          currentRuntimeIdentity: () => liveRuntime(),
          editSessionIsIdle: () => !sourceDocumentEditIsActive(),
          assessTarget: (currentDocument, currentPlan) => assessAgentRasterTransformTarget(
            currentDocument,
            observed,
            options.binding,
            currentPlan,
          ),
          estimateSnapshotBytes: () => Number.isSafeInteger(estimatedBytes) && estimatedBytes >= 0 ? estimatedBytes : Number.MAX_SAFE_INTEGER,
          capture: () => {
            return captureChecked(stableRuntime(), 'source');
          },
          snapshotBytes: (snapshot: LayerResourceSnapshot) => agentLayerResourceSnapshotByteLength(snapshot, maxSnapshotBytes),
          apply: () => {
            const compositor = stableRuntime();
            if (!compositor) throw new Error('The raster renderer changed.');
            compositor.flipLayerResources(localPlan.layerId, localPlan.horizontal, localPlan.vertical);
          },
          captureAfter: () => {
            return captureChecked(liveRuntime(), 'postcondition');
          },
          verify: (_plan, before: LayerResourceSnapshot, after: LayerResourceSnapshot) => {
            const expected = transformAgentLayerResourceSnapshot(before, localPlan.transform, maxSnapshotBytes);
            return agentLayerResourceSnapshotsEqual(expected, after, maxSnapshotBytes);
          },
          // Resolve compositorRef at every history restore; the old WebGL
          // instance may be retired by undo/redo time.
          restoreChecked: (_plan, snapshot: LayerResourceSnapshot) => {
            const compositor = compositorRef.current;
            if (!compositor || compositor.isContextLost()) throw new Error('The raster renderer is unavailable.');
            compositor.restoreLayerResourceSnapshotChecked(snapshot, maxSnapshotBytes);
          },
          snapshotsEqual: (left: LayerResourceSnapshot, right: LayerResourceSnapshot) => agentLayerResourceSnapshotsEqual(left, right, maxSnapshotBytes),
          disposeUnowned: () => undefined,
        },
      });
}
