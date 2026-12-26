import type { Compositor } from '@/engine/Compositor';
import { isEditorExecutionGateOwnedSynchronously } from '@/lib/automation/recipe/executionGate';
import { CLIPBOARD_COPY } from '@/lib/clipboard/clipboardCopy';
import { imageImportIntent } from '@/lib/document/imageImportIntent';
import { documentSelectionToSource } from '@/lib/layer/layerTransform';
import type { ShowNotification } from '@/lib/platform/notifications';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActionOutcome } from '@/ui/canvas/CanvasActionsContext';
import { canvasActionAppliedAtRevision, canvasActionNoOp } from '@/ui/canvas/canvasActionOutcomes';
import { PLACE_IMAGE_UNAVAILABLE_MESSAGE } from './openImportCopy';
import { clipboardPasteErrorMessage } from './useCanvasKeyboardInteraction';

/** Paste Into: the pasted layer with the selection as its mask. The mask is made with the layer, so both are one Undo step. */
export function maskedToSelection(layer: Layer, document: Document, compositor: Compositor): Layer {
  if (!document.selection?.bounds) return layer;
  const masked: Layer = { ...layer, hasMask: true, maskEnabled: true, maskLinked: false };
  const { data, height, width } = documentSelectionToSource(document.selection, masked);
  compositor.createMask(masked, 1);
  compositor.uploadMaskDataTopDown(layer.id, width, height, data);
  return masked;
}

export interface PasteClipboardImagePorts {
  readonly readFile: () => Promise<File | null>;
  readonly openImage: (
    file: File,
    mode: 'open' | 'place',
    options: { recordRecent: false; pasted: true; into?: boolean; executionGateAlreadyOwned?: boolean },
  ) => Promise<boolean>;
  readonly showToast: ShowNotification;
  readonly into: boolean;
}

/** Pastes the clipboard image into the current photo or a new tab, returning a witnessed outcome for automation callers. */
export async function pasteClipboardImage(ports: PasteClipboardImagePorts): Promise<CanvasActionOutcome> {
  // Capture gate ownership before the first await so `runEditorCommand` does not deadlock on `openImageInDocumentTab`.
  const executionGateAlreadyOwned = isEditorExecutionGateOwnedSynchronously();
  const before = useEditorStore.getState().document;
  const revisionBefore = before?.revision ?? null;
  try {
    const intent = imageImportIntent(useEditorStore.getState());
    const file = await ports.readFile();
    if (!file) {
      ports.showToast(CLIPBOARD_COPY.noImage, 'info');
      return canvasActionNoOp(CLIPBOARD_COPY.noImage, revisionBefore);
    }
    const opened = await ports.openImage(file, intent, {
      recordRecent: false,
      pasted: true,
      ...(executionGateAlreadyOwned ? { executionGateAlreadyOwned: true } : {}),
      ...(ports.into ? { into: true } : {}),
    });
    const after = useEditorStore.getState().document;
    if (!opened || !after) {
      return canvasActionNoOp(PLACE_IMAGE_UNAVAILABLE_MESSAGE, revisionBefore);
    }
    // When Paste opens a brand-new tab (e.g. from Start), its starting revision can equal the prior tab's revision.
    return canvasActionAppliedAtRevision('Paste', before?.id === after.id ? revisionBefore : null, after.revision);
  } catch (error) {
    const reason = clipboardPasteErrorMessage(error, typeof navigator.clipboard?.read === 'function');
    ports.showToast(reason, 'error');
    return canvasActionNoOp(reason, revisionBefore);
  }
}
