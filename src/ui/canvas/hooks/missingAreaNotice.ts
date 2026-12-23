import { missingAreaMessage } from '@/model/AdjustmentArea';
import type { Document } from '@/model/Document';
import { operationNotificationPolicy, type ShowNotification } from '@/lib/platform/notifications';

/**
 * Says which adjustments opened switched off. The notice names the document that was just put on the canvas: without
 * that it belongs to the one open before, and its card is dropped as soon as the new document shows.
 */
export function showMissingAreaNotice(document: Pick<Document, 'layers'>, documentId: string, showToast: ShowNotification): void {
  const message = missingAreaMessage(document);
  if (message) showToast(message, 'error', undefined, undefined, operationNotificationPolicy(documentId, 'error'));
}
