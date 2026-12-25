import type { Document } from '@/model/Document';
import type { ShowNotification } from '@/lib/platform/notifications';
import { requestPasteAdjustments, useAdjustmentClipboardStore } from '@/state/adjustmentClipboardStore';
import { copyAdjustmentsOnScreen, hasAdjustmentsToCopy } from '@/ui/layout/adjustmentClipboardActions';
import { ADJUSTMENT_CLIPBOARD_COPY as COPY } from '@/ui/layout/adjustmentClipboardCopy';

/** The layers a row that acts on the batch means: the whole multi-selection when the clicked row is in it, else that row. */
export function layerStyleMenuTargets(layerId: string, selectedLayerIds: readonly string[]): readonly string[] {
  return selectedLayerIds.length > 1 && selectedLayerIds.includes(layerId) ? selectedLayerIds : [layerId];
}

/** The Adjustments rows of a layer's right-click menu. Built when the menu opens, and nothing can be copied while it is open. */
export function layerAdjustmentRows(document: Document, layerId: string, selectedLayerIds: ReadonlySet<string>) {
  return [
    { label: COPY.copy, action: 'adjustments-copy', disabledReason: COPY.nothingOnLayer,
      disabled: !hasAdjustmentsToCopy(document, layerStyleMenuTargets(layerId, [...selectedLayerIds])) },
    { label: COPY.paste, action: 'adjustments-paste', disabled: !useAdjustmentClipboardStore.getState().copied, disabledReason: COPY.nothingCopied },
  ];
}

/** Runs one of those rows; any other action is left alone. */
export function runLayerAdjustmentRow(action: string, layerId: string, selectedLayerIds: readonly string[], showToast: ShowNotification | undefined): void {
  if (action === 'adjustments-copy') copyAdjustmentsOnScreen(showToast, layerStyleMenuTargets(layerId, selectedLayerIds));
  if (action === 'adjustments-paste') requestPasteAdjustments({ into: 'this', layerId });
}
