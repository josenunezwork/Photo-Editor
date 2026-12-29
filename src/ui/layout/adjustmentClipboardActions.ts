import type { Document } from '@/model/Document';
import type { ShowNotification } from '@/lib/platform/notifications';
import type { CopiedAdjustments } from '@/state/adjustmentClipboardStore';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';

/** Whether anything on the photo, or on one of `layerIds`, can be copied. Cheap: menus ask on every change. */
export function hasAdjustmentsToCopy(document: Document | null, layerIds?: readonly string[]): boolean {
  return document?.layers.some((layer) => (!layerIds || layerIds.includes(layer.id)) && layer.effects.some(({ enabled }) => enabled)) ?? false;
}

/** Whether Give This Edit has anything to give: an adjustment, or something put on the photo. As cheap, so its answer is a guess. */
export function hasEditToGive(document: Document | null): boolean {
  return hasAdjustmentsToCopy(document) || (document?.layers.some(({ sourceProvenance, text, vector }, at) => text || vector || (at > 0 && sourceProvenance)) ?? false);
}

/** Copies the adjustments of the photo on screen, or only those of `layerIds`. The copying itself loads on first use. */
export function copyAdjustmentsOnScreen(showToast: ShowNotification | undefined, layerIds?: readonly string[]): void {
  const { document } = useEditorStore.getState();
  if (!document) return;
  void import('@/ui/dialogs/pasteAdjustments').then(({ copyAdjustments }) => copyAdjustments(document, layerIds, showToast),
    () => showToast?.('Copy Adjustments did not load. Check your connection, then try again.', 'error'));
}

/** Opens Give This Edit for the photo on screen. */
export function giveEditOnScreen(showToast: ShowNotification | undefined): void {
  const { document } = useEditorStore.getState();
  if (!document) return;
  void import('@/ui/dialogs/pasteAdjustments').then(({ giveEditToProject }) => giveEditToProject(document, showToast),
    () => showToast?.('Give This Edit did not load. Check your connection, then try again.', 'error'));
}

/** The open photos other than the one the adjustments came from. */
export function useOtherPhotoCount(copied: CopiedAdjustments | null): number {
  return useDocumentTabsStore((state) => state.tabs.filter(({ session }) => session?.document && session.document.id !== copied?.documentId).length);
}
