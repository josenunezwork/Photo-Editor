import type { DocumentByteAdmissionRefusal } from '@/lib/document/documentByteAdmission';
import { operationNotificationPolicy, type NotificationAction, type NotificationPolicy, type NotificationSubject, type NotificationTone, type ShowNotification } from '@/lib/platform/notifications';
import { useEditorStore } from '@/state/editorStore';
import { memoryLimitNotice, type HistoryRoom, type MemoryLimitNotice } from '@/state/memoryLimitNotice';

const steps = (count: number, kind: string) => `${count.toString()} ${kind} ${count === 1 ? 'Step' : 'Steps'}`;

/** One card whatever was refused: the newest words take the place of the last. */
const onOneCard = (tone: NotificationTone, subject?: NotificationSubject): NotificationPolicy => (
  { ...operationNotificationPolicy(useEditorStore.getState().document?.id ?? null, tone), ...(subject ? { subject } : {}), replaceKey: 'memory-limit', untilNextEdit: true }
);

function clearRoomAction(showToast: ShowNotification, room: HistoryRoom, subject?: NotificationSubject): NotificationAction {
  const { undoSteps, undoneSteps } = room;
  const label = undoSteps === 0 ? `Clear ${steps(undoneSteps, 'Undone')}`
    : undoneSteps === 0 ? `Clear ${steps(undoSteps, 'Oldest Undo')}`
      : `Clear ${steps(undoSteps + undoneSteps, 'History')}`;
  return {
    label,
    run: () => {
      const cleared = useEditorStore.getState().clearHistoryRoom(room);
      if (cleared > 0) showToast(`Cleared ${cleared.toString()} History ${cleared === 1 ? 'step' : 'steps'}. Try again.`, 'success', undefined, undefined, onOneCard('success', subject));
      else showToast('History has changed since, so nothing was cleared. Try again.', 'info', undefined, undefined, onOneCard('info', subject));
    },
  };
}

/**
 * Says why the photo's memory limit refused an edit, with the button that makes the room. Nothing is cleared without it.
 * Nothing went wrong either, so the card leaves by itself and cannot stand beside the edit that later worked.
 */
export function showMemoryLimit(showToast: ShowNotification, refused: MemoryLimitNotice | DocumentByteAdmissionRefusal, subject?: NotificationSubject): void {
  const { history, document } = useEditorStore.getState();
  const { message, room } = 'code' in refused ? memoryLimitNotice(refused, history, document) : refused;
  showToast(message, 'refused', room ? clearRoomAction(showToast, room, subject) : undefined, undefined, onOneCard('refused', subject));
}
