import { saveFailedPolicy, saveOperation, saveRecoveredPolicy, type NotificationPolicy, type NotificationTone } from '@/lib/platform/notifications';
import { projectDownloadName } from '@/lib/project/projectFileKinds';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';

/** Names a file save by its photo and file, so a later save of the two takes the card of a failed one away. */
export function fileSavePolicy(document: Document | null, tone: NotificationTone, fileName: string | undefined): NotificationPolicy | undefined {
  if (!document || (tone !== 'error' && tone !== 'success')) return undefined;
  const file = fileName ?? useEditorStore.getState().savedProjectName ?? projectDownloadName(document);
  return (tone === 'error' ? saveFailedPolicy : saveRecoveredPolicy)(document.id, saveOperation(document.id, `file/${file}`));
}
