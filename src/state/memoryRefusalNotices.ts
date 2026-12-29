import { graphicsMemoryJustRefused, TextureRefusedError } from '@/engine/gl/textureRefusedError';
import type { Document } from '@/model/Document';

import type { EditorState } from './editorStore';
import { graphicsMemoryNotice } from './graphicsMemoryNotice';
import { HistoryStepOverLimitError, isMemoryRefusal, memoryLimitNotice, type HistoryRoom } from './memoryLimitNotice';

type NoticeState = Pick<EditorState, 'automationIsolationQuarantine' | 'document' | 'history'>;
type Notices = Partial<Pick<EditorState, 'documentByteAdmissionWarning' | 'historyMemoryWarning'>>;

/** The store's one way to say that an edit or a History step changed nothing, most often for want of memory. */
export function createMemoryRefusalNotices(get: () => NoticeState, set: (notices: Notices) => void) {
  let lastRefusalId = 0;

  /** Says why an edit changed nothing. Each refusal has its own id, so the canvas shows it once. */
  const tellRefusedEdit = (message: string, room: HistoryRoom | null = null): void => {
    lastRefusalId += 1;
    set({ documentByteAdmissionWarning: { id: lastRefusalId, message, room } });
  };

  /** Steps kept on this device's disk could not be read back. The next press tries again, but the files may be gone for good. */
  const tellStepsUnread = (direction: 'undo' | 'redo' | 'jump'): void => {
    const name = direction === 'undo' ? 'Undo' : direction === 'redo' ? 'Redo' : 'History';
    tellRefusedEdit(`${name} could not read a step from this device’s storage, so your photo stayed as it is. Try again. If it fails again, the step may be gone: stored steps can be lost when the disk is full. Editing and exporting still work.`);
  };

  /** The photo's memory limit refused an edit, or the History step `during`. */
  const tellOverLimit = (...refused: Parameters<typeof memoryLimitNotice>): void => {
    const { message, room } = memoryLimitNotice(...refused);
    tellRefusedEdit(message, room);
  };

  /** True when `error` was a full graphics card, which the person then reads about. */
  const tellGraphicsMemoryRefusal = (error: unknown, during: 'edit' | 'undo' | 'redo'): boolean => {
    const historyMemoryWarning = graphicsMemoryNotice(error, during);
    if (historyMemoryWarning) set({ historyMemoryWarning });
    return historyMemoryWarning !== null;
  };

  /** True when a History step had no memory of either kind. The person then reads about it. */
  const tellHistoryStepRefusal = (error: unknown, during: 'undo' | 'redo'): boolean => {
    if (!(error instanceof HistoryStepOverLimitError)) return tellGraphicsMemoryRefusal(error, during);
    const { document, history } = get();
    tellOverLimit(error.refusal, history, document, during);
    return true;
  };

  /**
   * What stopped a History step that left the photo where it was. A checked restore reports only that its pixels did not
   * come out right; when the graphics card has just refused memory, that is why.
   */
  const historyStepError = (error: unknown, documentBefore: Document | null): unknown => (
    !isMemoryRefusal(error) && graphicsMemoryJustRefused() && get().document === documentBefore && !get().automationIsolationQuarantine
      ? new TextureRefusedError('No graphics memory for this History step.', { cause: error }) : error
  );

  return { historyStepError, tellGraphicsMemoryRefusal, tellHistoryStepRefusal, tellOverLimit, tellRefusedEdit, tellStepsUnread };
}
