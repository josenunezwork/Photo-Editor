import type { ReadbackPixels } from '@/engine/CompositorReadback';
import { createDocument, type Document as EditorDocument } from '@/model/Document';
import { createId, createRasterLayer, layerSourceSize, type AiMade, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import type { SmartObjectContentsEdit } from '@/lib/document/documentTabs';

/** A document holding a Smart Object's pixels as its one layer, for Edit Contents. */
export function createSmartObjectContents(smartObject: { readonly name: string }, title: string, pixels: ReadbackPixels, aiMade?: AiMade): EditorDocument {
  const contents = createRasterLayer({ name: smartObject.name, width: pixels.width, height: pixels.height, aiMade });
  const nextDocument = createDocument({
    activeLayerId: contents.id,
    height: pixels.height,
    layers: [contents],
    name: title,
    width: pixels.width,
  });
  const liveBridge = useEditorStore.getState().resourceBridge;

  // Exact install or nothing: a partially uploaded contents document would commit garbage back
  // over the parent's pixels.
  if (liveBridge?.installLayerPixelsChecked?.(contents, pixels.width, pixels.height, pixels.data) !== true) {
    throw new Error('The Smart Object contents could not be installed exactly.');
  }

  return nextDocument;
}

/** Writes edited contents over the Smart Object's pixels in its parent document, as one History entry. */
export function writeSmartObjectContents(
  parentDocument: EditorDocument,
  layer: Layer,
  link: SmartObjectContentsEdit,
  flattened: ReadbackPixels,
  aiMade?: AiMade,
) {
  const sourceSize = layerSourceSize(layer);

  if (sourceSize.w !== flattened.width || sourceSize.h !== flattened.height) {
    throw new Error(
      `The contents are now ${flattened.width.toString()} × ${flattened.height.toString()} but "${link.layerName}" expects `
      + `${sourceSize.w.toString()} × ${sourceSize.h.toString()}. Restore the contents size before committing.`,
    );
  }

  const bridge = useEditorStore.getState().resourceBridge;

  if (!bridge) {
    throw new Error('The renderer is unavailable.');
  }

  const backupId = createId('smart-object-contents-before');
  bridge.copyLayer(layer.id, backupId);
  const apply = () => {
    const liveBridge = useEditorStore.getState().resourceBridge;
    liveBridge?.applyImage(layer.id, 'layer', flattened.width, flattened.height, flattened.data, 1, true);
  };
  const restore = () => {
    useEditorStore.getState().resourceBridge?.restoreLayer(backupId, layer.id);
  };

  apply();
  if (layer.aiMade !== aiMade) {
    const afterDocument: EditorDocument = {
      ...parentDocument,
      layers: parentDocument.layers.map((candidate) => {
        if (candidate.id !== layer.id) return candidate;
        const { aiMade: _previous, ...rest } = candidate;
        return aiMade ? { ...rest, aiMade } : rest;
      }),
    };
    return useEditorStore.getState().commitCompletedDocumentResourceCommand(
      'Commit Smart Object contents',
      parentDocument,
      afterDocument,
      apply,
      restore,
      [backupId],
      sourceSize.w * sourceSize.h * 8,
    );
  }
  return useEditorStore.getState().commitCompletedResourceCommand(
    'Commit Smart Object contents',
    apply,
    restore,
    [backupId],
    sourceSize.w * sourceSize.h * 8,
  );
}
