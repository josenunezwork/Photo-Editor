import { creativeAssignmentHistoryLabelV1 } from '@/lib/automation/agent/creativePartner/replyLine';
import { admitPredictedDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { estimateDocumentRetainedBytes } from '@/lib/document/documentTabs';
import type { CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { MarkRemovalPatch } from '@/lib/automation/agent/creativePartner/markRemovalPatch';
import { addLayer, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { commandPublishedForWitness, useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import type { Command, HistoryState } from '@/state/history';
import type { Compositor } from '@/engine/Compositor';

export const MARK_REMOVAL_LAYER_NAME = 'Mark Removal';

export function markRemovalLayer(patch: MarkRemovalPatch) {
  return createRasterLayer({ name: MARK_REMOVAL_LAYER_NAME, width: patch.width, height: patch.height,
    offset: { x: patch.x, y: patch.y } });
}

export function addMarkRemovalLayer(document: Document, layer: ReturnType<typeof markRemovalLayer>): Document {
  return { ...addLayer(document, layer), activeLayerId: document.activeLayerId, revision: document.revision };
}

export function commitMarkRemovalKeep(input: Readonly<{
  document: Document;
  history: HistoryState;
  renderer: Compositor;
  bridge: LayerResourceBridge;
  graph: CreativeAssignmentGraphV1;
  patch: MarkRemovalPatch;
  pixels: Uint8Array;
  isCurrent: () => boolean;
}>): { code: 'committed'; historyCommand: Command } | { code: 'refused' } | { code: 'uncertain' } {
  const { document, history, renderer, bridge, graph, patch, pixels, isCurrent } = input;
  const layer = markRemovalLayer(patch);
  const draft = addMarkRemovalLayer(document, layer);
  const admission = admitPredictedDocumentByteGrowth({
    beforeDocument: document,
    predictedAfterRetainedBytes: estimateDocumentRetainedBytes(draft),
    historyBytes: history.estimatedMemoryBytes,
    additionalCommandHistoryBytes: pixels.byteLength,
  });
  const install = (target: LayerResourceBridge | null) => {
    if (!target?.installLayerPixelsChecked?.(layer, patch.width, patch.height, pixels)) {
      throw new Error('Mark removal layer could not be installed.');
    }
  };
  const current = () => {
    const live = useEditorStore.getState();
    return live.document === document && live.history === history && live.resourceBridge === bridge && isCurrent();
  };
  if (!admission.admitted || !current() || !renderer.layerResourceAbsent(layer.id)) return { code: 'refused' };
  try {
    install(bridge);
    const installed = renderer.captureLayerResourceWitness(layer.id, patch.width, patch.height);
    if (installed && current() && renderer.layerResourceWitnessMatches(installed)) {
      const witness = useEditorStore.getState().commitCompletedDocumentResourceCommand(
        creativeAssignmentHistoryLabelV1(graph), document, draft,
        () => install(useEditorStore.getState().resourceBridge),
        () => useEditorStore.getState().resourceBridge?.disposeLayer(layer.id),
        undefined, pixels.byteLength,
      );
      const command = commandPublishedForWitness(witness);
      if (command) return { code: 'committed', historyCommand: command };
    }
  } catch { /* The live document and resource below distinguish refusal from publication uncertainty. */ }
  const live = useEditorStore.getState();
  if (live.document !== document || live.history !== history || live.resourceBridge !== bridge
    || live.automationIsolationQuarantine) return { code: 'uncertain' };
  try { bridge.disposeLayer(layer.id); } catch { /* Absence determines whether keeping can safely retry. */ }
  return { code: renderer.layerResourceAbsent(layer.id) ? 'refused' : 'uncertain' };
}
