import type { OpPreset } from '@/engine/ops/presets';
import { opFindsItsArea } from '@/engine/ops/registry';
import { newNodeForPhoto } from '@/lib/effect/patternSize';
import { holdPassingPreview } from '@/lib/shell/canvasDraftPresence';
import type { AdjustmentNode, AdjustmentOpType } from '@/model/AdjustmentNode';
import type { Document } from '@/model/Document';
import { createAdjustmentLayer, createId } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { insertLayer, insertionIndexAboveActive, parentForNewLayer } from '@/state/layerStateHelpers';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

/** The canvas publishes the end of a preview after its next render. */
const RELEASE_MS = 100;
const NO_WORDS = { announceCleared: '', announceShown: '', previewAtViewport: true, visualLabel: '' } as const;
let release: number | undefined;

/** The photo with an adjustment layer where adding one would put it, for a layer that takes none itself. */
export function withAdjustmentLayer(document: Document, effects: AdjustmentNode[] = []): Document {
  const parentId = parentForNewLayer(document);
  // A fixed id: the cache knows a photo by its layers, and a new one each time would draw every picture again.
  const layer = createAdjustmentLayer({ id: 'adjustment-picture:' + document.id, name: '', width: document.width, height: document.height, effects, parentId });
  return insertLayer(document, layer, insertionIndexAboveActive(document, parentId));
}

/** Tries `type` on the photo as the new layer a click would add, and returns what takes it off again; null when it cannot show. */
export function showNewAdjustmentLayer(actions: CanvasActions, type: AdjustmentOpType, example: OpPreset | null): (() => void) | null {
  const state = useEditorStore.getState();
  const source = state.document;
  // Without its area it would show on the whole photo.
  if (!source || opFindsItsArea(type) || state.effectDraft || state.opacityDraft || state.automationDocumentIsolationActive || state.automationIsolationQuarantine
    || actions.hasInlineTextDraft?.(source.id)) return null;
  const start = newNodeForPhoto(type, source);
  const node = { ...start, params: { ...start.params, ...example?.nodes[0]?.params } };
  const ownerToken = createId('new-adjustment-preview');
  const letGo = () => {
    window.clearTimeout(release);
    release = window.setTimeout(() => holdPassingPreview(false), RELEASE_MS);
  };
  window.clearTimeout(release);
  holdPassingPreview(true);
  const result = actions.previewTransientDocument({
    kind: 'show', affectedEffectNodeIds: [node.id], onCleared: letGo, ownerToken, presentation: NO_WORDS,
    // The canvas takes only a picture of this very revision, and inserting a layer counts one up.
    previewDocument: { ...withAdjustmentLayer(source, [node]), revision: source.revision }, sourceDocument: source,
  });
  if (result.code !== 'shown') { letGo(); return null; }
  const { leaseToken } = result;
  return () => { actions.previewTransientDocument({ kind: 'clear', leaseToken, ownerToken }); };
}
