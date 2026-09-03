import { useMemo } from 'react';

import type { AutomationRuntime } from '@/lib/automation/recipe/runtime';
import type { AutomationExecutionAuthority } from '@/lib/automation/agent/canvasPort';
import { activeLayerOf } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import {
  useCanvasActions,
  type AutomationDocumentMutationAuthority,
} from '@/ui/canvas/CanvasActionsContext';

function documentMutationOptions(authority?: AutomationDocumentMutationAuthority) {
  if (!authority) return undefined;
  authority.assertActive();
  return { isolationToken: authority.isolationToken };
}

/**
 * Connects automation recipes to the current editor without capturing document
 * metadata in a render. The name and presence checks intentionally read the
 * store when a recipe runs, so a memoized runtime always sees the active tab.
 *
 * The dependency list below is this memo's own closure and nothing else's.
 * `AutomationBridge` used to lean on it: the bridge captured `actions` without
 * declaring it, and only re-ran because `actions` happens to appear here and so
 * changed the returned runtime's identity. The bridge now declares every value
 * it captures, so changing this list can no longer freeze the bridge on a stale
 * `actions === null`.
 */
export function useAutomationRuntime(): AutomationRuntime {
  const actions = useCanvasActions();
  const applyLookPreset = useEditorStore((state) => state.applyPreset);
  const applyCapturedLookPreset = useEditorStore((state) => state.applyPresetDefinition);
  const applyLayerStylePreset = useEditorStore((state) => state.applyLayerStylePreset);
  const applyTextStylePreset = useEditorStore((state) => state.applyTextStylePreset);
  const addTextLayer = useEditorStore((state) => state.addTextLayer);
  const setForegroundColor = useEditorStore((state) => state.setForegroundColor);
  const setBackgroundColor = useEditorStore((state) => state.setBackgroundColor);

  return useMemo<AutomationRuntime>(() => ({
    actions,
    editor: {
      addTextLayer: (request, authority) => addTextLayer(request, documentMutationOptions(authority)),
      applyLayerStylePreset: (presetId, authority) => applyLayerStylePreset(presetId, documentMutationOptions(authority)),
      applyLookPreset: (presetId, authority) => applyLookPreset(presetId, documentMutationOptions(authority)),
      applyCapturedLookPreset: (preset, authority) => applyCapturedLookPreset(preset, documentMutationOptions(authority)),
      applyTextStylePreset: (presetId, authority) => applyTextStylePreset(presetId, documentMutationOptions(authority)),
      getDocumentWitness: () => {
        const document = useEditorStore.getState().document;
        return document ? { documentId: document.id, revision: document.revision } : null;
      },
      getDocumentName: () => useEditorStore.getState().document?.name ?? null,
      hasDocument: () => useEditorStore.getState().document !== null,
      measureAdaptiveTarget: () => {
        const document = useEditorStore.getState().document;
        const layer = activeLayerOf(document);
        if (!layer) return null;
        return { 'opacity-basis-points': Math.round(layer.opacity * 10_000), 'visibility-basis-points': layer.visible ? 10_000 : 0 };
      },
      applyAdaptiveDecision: async (decision, authority, executionAuthority?: AutomationExecutionAuthority) => {
        authority?.assertActive();
        // Hoisted so the exact-store command graph stays on the reviewed
        // first-use side instead of being dragged into a precached chunk by
        // this hook's static import. It is awaited before the `before`
        // snapshot is taken, so the optimistic-concurrency window the
        // `expectedDocument` guard closes is not widened by the fetch.
        const { executeExactAgentDocumentCommand } = await import('@/lib/automation/agent/execution/agentExactStoreCommand');
        const before = useEditorStore.getState().document;
        const layer = activeLayerOf(before);
        if (!before || !layer || layer.locked) return false;
        const exact = await executeExactAgentDocumentCommand<{ readonly revisionBefore: number; readonly revisionAfter: number }, 'invalid-decision' | 'no-op'>({
          expectedDocument: before,
          label: 'Apply Adaptive Batch Treatment',
          assertActive: authority?.assertActive,
          isolationToken: authority?.isolationToken,
          executionAuthority,
          rejectionCodes: ['invalid-decision', 'no-op'] as const,
          build: (current) => {
          const target = activeLayerOf(current);
          if (!target || target.id !== layer.id || target.locked) return { ok: false, code: 'invalid-decision' };
          let layers = current.layers;
          for (const entry of decision) {
          if (entry.operation === 'set-layer-opacity') {
            const value = entry.params.opacityBps;
            if (!Number.isInteger(value) || value < 0 || value > 10_000) return { ok: false, code: 'invalid-decision' };
            layers = layers.map((candidate) => candidate.id === layer.id ? { ...candidate, opacity: value / 10_000 } : candidate);
          } else if (entry.operation === 'set-layer-visibility') {
            const value = entry.params.visibleBps;
            if (value !== 0 && value !== 10_000) return { ok: false, code: 'invalid-decision' };
            layers = layers.map((candidate) => candidate.id === layer.id ? { ...candidate, visible: value === 10_000 } : candidate);
          } else {
            const index = entry.params.effectIndex; const enabled = entry.params.enabledBps;
            if (!Number.isInteger(index) || index < 0 || index >= target.effects.length || (enabled !== 0 && enabled !== 10_000)) return { ok: false, code: 'invalid-decision' };
            layers = layers.map((candidate) => candidate.id === layer.id ? { ...candidate, effects: candidate.effects.map((effect, effectIndex) => effectIndex === index ? { ...effect, enabled: enabled === 10_000 } : effect) } : candidate);
          }
        }
        const after = { ...current, layers };
        // A successful adaptive receipt is a genuine semantic mutation. A
        // no-op is not an applied treatment and must never earn an N→N+1
        // witness or proceed to export.
        if (after === current || JSON.stringify(after.layers) === JSON.stringify(current.layers)) return { ok: false, code: 'no-op' };
        return { ok: true, after, receipt: { revisionBefore: current.revision, revisionAfter: current.revision + 1 } };
          },
        });
        return exact.code === 'committed';
      },
      setBackgroundColor,
      setForegroundColor,
    },
  }), [
    actions,
    addTextLayer,
    applyLayerStylePreset,
    applyLookPreset,
    applyCapturedLookPreset,
    applyTextStylePreset,
    setBackgroundColor,
    setForegroundColor,
  ]);
}
