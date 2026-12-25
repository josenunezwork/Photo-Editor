import type { DocumentByteAdmissionRefusal } from '@/lib/document/documentByteAdmission';
import { historyBilledLiveSelectionBytes } from '@/lib/document/documentTabs';
import { byteSizeText } from '@/lib/shell/byteFormat';
import type { Document } from '@/model/Document';

import { estimateRetainedMemory, type Command, type HistoryState } from './history';

/** The fewest History steps whose loss makes room for one refused edit. Named by their newest, so later edits are never among them. */
export interface HistoryRoom {
  readonly undoSteps: number;
  readonly undoneSteps: number;
  readonly lastUndo: WeakRef<Command> | null;
  readonly lastUndone: WeakRef<Command> | null;
}

export interface MemoryLimitNotice {
  readonly message: string;
  /** Null when History does not hold enough to make the room. */
  readonly room: HistoryRoom | null;
}

/** What History frees of a refused edit. Undone steps go first: the edit itself would drop them. */
export function historyRoomFor(history: HistoryState, document: Document | null, excessBytes: number): HistoryRoom | null {
  const { undoStack, redoStack } = history;
  // As the memory limit counts it: a selection the photo still shows is not freed with its step.
  const held = (undo: readonly Command[], redo: readonly Command[]) => estimateRetainedMemory(undo, redo)
    - (document ? historyBilledLiveSelectionBytes({ undoStack: [...undo], redoStack: [...redo] }, document) : 0);
  const now = held(undoStack, redoStack);
  if (excessBytes <= 0 || now === Number.MAX_SAFE_INTEGER) return null;
  const room = (undoSteps: number, undoneSteps: number): HistoryRoom => {
    const lastUndo = undoStack[undoSteps - 1];
    const lastUndone = undoneSteps > 0 ? redoStack.at(-1) : undefined;
    return { undoSteps, undoneSteps, lastUndo: lastUndo ? new WeakRef(lastUndo) : null, lastUndone: lastUndone ? new WeakRef(lastUndone) : null };
  };
  const undone = held(undoStack, []) < now ? redoStack.length : 0;
  const kept = undone > 0 ? [] : redoStack;
  const enough = (steps: number) => now - held(undoStack.slice(steps), kept) >= excessBytes;
  if (!enough(undoStack.length)) return null;
  // Every further step frees as much or more, so the fewest is found by halving.
  let low = 0;
  let high = undoStack.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (enough(middle)) high = middle; else low = middle + 1;
  }
  return room(low, undone);
}

/** What a person reads when the photo's memory limit refused an edit. Deleting a layer alone frees nothing: Undo still holds it. */
export function memoryLimitNotice(refusal: DocumentByteAdmissionRefusal, history: HistoryState, document: Document | null): MemoryLimitNotice {
  const room = refusal.code === 'document-bytes-over-ceiling'
    ? historyRoomFor(history, document, refusal.predictedBytes - refusal.ceilingBytes) : null;
  if (!room) return { message: refusal.message, room };
  // Short: beside its button the card shows four lines.
  const holds = room.undoSteps === 0 ? 'Undone steps' : room.undoneSteps === 0 ? 'Old Undo steps' : 'History steps';
  return {
    message: `This would pass the photo's ${byteSizeText(refusal.ceilingBytes)} memory limit, so nothing was changed. ${holds} hold the room.`,
    room,
  };
}
