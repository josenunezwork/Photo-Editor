import {
  buildReplacementLayerGroup,
  type PlannedReplacementText,
  type ReplacementLayerGroup,
} from '@/lib/text/changeWords/layoutText';
import { renderTextToPixels } from '@/lib/text/text';
import { replaceLayers, type Document } from '@/model/Document';
import { useEditorStore, type DocumentCommitWitness } from '@/state/editorStore';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';
import { CHANGE_WORDS_COPY as COPY } from './changeWordsCopy';
import type { FilledStrokePatch } from './changeWordsWorkerHost';

function uploadGroupResources(
  bridge: LayerResourceBridge,
  group: ReplacementLayerGroup,
  textPixels: Uint8Array,
): boolean {
  const { fillLayer, textLayer, fillPixels } = group;
  try {
    if (bridge.installLayerPixelsChecked) {
      const okFill = bridge.installLayerPixelsChecked(fillLayer, fillLayer.sourceSize.w, fillLayer.sourceSize.h, fillPixels);
      if (!okFill) return false;
      const okText = bridge.installLayerPixelsChecked(textLayer, textLayer.sourceSize.w, textLayer.sourceSize.h, textPixels);
      if (!okText) {
        bridge.disposeLayer(fillLayer.id);
        return false;
      }
      return true;
    }
    bridge.createLayer(fillLayer);
    bridge.applyImage(fillLayer.id, 'layer', fillLayer.sourceSize.w, fillLayer.sourceSize.h, fillPixels, 1, true);
    bridge.createLayer(textLayer);
    bridge.applyImage(textLayer.id, 'layer', textLayer.sourceSize.w, textLayer.sourceSize.h, textPixels, 1, true);
    return true;
  } catch {
    try { bridge.disposeLayer(fillLayer.id); } catch { /* best-effort cleanup */ }
    try { bridge.disposeLayer(textLayer.id); } catch { /* best-effort cleanup */ }
    return false;
  }
}

function disposeGroupResources(bridge: LayerResourceBridge | null, group: ReplacementLayerGroup): void {
  if (!bridge) return;
  try { bridge.disposeLayer(group.fillLayer.id); } catch { /* already disposed */ }
  try { bridge.disposeLayer(group.textLayer.id); } catch { /* already disposed */ }
}

/**
 * Commits the replacement group (fill layer + ordinary editable text layer) above the photo in ONE Undo step.
 * Returns the commit witness + created group, or null when the document drifted or resources could not be allocated.
 */
export function commitChangedWords(
  expectedDocument: Document,
  plan: PlannedReplacementText,
  fillPatch: FilledStrokePatch,
): { readonly witness: DocumentCommitWitness; readonly group: ReplacementLayerGroup } | null {
  const live = useEditorStore.getState();
  const bridge = live.resourceBridge;
  if (!live.document || live.document !== expectedDocument || !bridge) return null;

  const built = buildReplacementLayerGroup(expectedDocument, plan, fillPatch);
  const textPixels = renderTextToPixels(built.textLayer.text!, built.textLayer.sourceSize.w, built.textLayer.sourceSize.h);
  const fillCopy = new Uint8Array(built.fillPixels);

  if (!uploadGroupResources(bridge, built, textPixels)) return null;

  const after = replaceLayers(
    expectedDocument,
    [...expectedDocument.layers, built.group, built.fillLayer, built.textLayer],
    built.textLayer.id,
  );
  const memoryBytes = fillCopy.byteLength + textPixels.byteLength;

  const redo = () => {
    const activeBridge = useEditorStore.getState().resourceBridge;
    if (!activeBridge) return;
    const redoneText = renderTextToPixels(built.textLayer.text!, built.textLayer.sourceSize.w, built.textLayer.sourceSize.h);
    uploadGroupResources(activeBridge, { ...built, fillPixels: fillCopy }, redoneText);
  };
  const undo = () => {
    disposeGroupResources(useEditorStore.getState().resourceBridge, built);
  };

  const witness = live.commitCompletedDocumentResourceCommand(
    COPY.history,
    expectedDocument,
    after,
    redo,
    undo,
    undefined,
    memoryBytes,
    { selectedLayerIdsAfter: [built.textLayer.id] },
  );
  if (!witness) {
    disposeGroupResources(bridge, built);
    return null;
  }
  return { witness, group: built };
}
