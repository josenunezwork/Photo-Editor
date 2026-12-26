import { TextureRefusedError } from '@/engine/gl/textureRefusedError';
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

/** Undo or Redo of a step that would pass the photo's memory limit. Thrown before anything is written. */
export class HistoryStepOverLimitError extends Error {
  constructor(readonly refusal: DocumentByteAdmissionRefusal) {
    super(refusal.message);
  }
}

/** Whether a History step stopped for want of memory. The person has read why, and the step is still in History. */
export function isMemoryRefusal(error: unknown): boolean {
  return error instanceof TextureRefusedError || error instanceof HistoryStepOverLimitError;
}

/** Moves History one step. False when there was no memory for it, which the person has then read about. */
export function historyStepTaken(step: () => void): boolean {
  try {
    step();
    return true;
  } catch (error) {
    if (isMemoryRefusal(error)) return false;
    throw error;
  }
}

/**
 * What History frees of a refused edit. Undone steps go first: the edit itself would drop them. The step an Undo or
 * Redo is about to take (`during`) is never among them.
 */
export function historyRoomFor(history: HistoryState, document: Document | null, excessBytes: number, during?: 'undo' | 'redo'): HistoryRoom | null {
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
  const undone = during !== 'redo' && held(undoStack, []) < now ? redoStack.length : 0;
  const most = Math.max(0, undoStack.length - (during === 'undo' ? 1 : 0));
  const kept = undone > 0 ? [] : redoStack;
  const enough = (steps: number) => now - held(undoStack.slice(steps), kept) >= excessBytes;
  if (!enough(most)) return null;
  // Every further step frees as much or more, so the fewest is found by halving.
  let low = 0;
  let high = most;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (enough(middle)) high = middle; else low = middle + 1;
  }
  return room(low, undone);
}

/**
 * What a person reads when the photo's memory limit refused an edit. Deleting a layer alone frees nothing: Undo still
 * holds it. `otherPhotosBytes` is what the other open photos take of the refused sum, where they are counted in it.
 */
export function memoryLimitNotice(
  refusal: DocumentByteAdmissionRefusal, history: HistoryState, document: Document | null, during?: 'undo' | 'redo', otherPhotosBytes = 0,
): MemoryLimitNotice {
  const isOver = refusal.code === 'document-bytes-over-ceiling';
  const excess = refusal.predictedBytes - refusal.ceilingBytes;
  const room = isOver ? historyRoomFor(history, document, excess, during) : null;
  const limit = `${byteSizeText(refusal.ceilingBytes)} memory limit`;
  const lead = `This would pass the photo's ${limit}, so `;
  const kept = during ? `the step could not be ${during === 'undo' ? 'undone' : 'redone'} yet.` : 'nothing was changed.';
  if (!room) {
    if (isOver && during) return { message: `${lead}${kept} It is still in History. Close other photos, then try again.`, room };
    if (isOver && otherPhotosBytes >= excess) {
      return { message: `With your other open photos this would pass the ${limit}, so ${kept} Close other photos, then try again, or choose a smaller size.`, room };
    }
    return { message: refusal.message, room };
  }
  // Short: beside its button the card shows four lines.
  const holds = room.undoSteps === 0 ? 'Undone steps' : room.undoneSteps === 0 ? 'Old Undo steps' : 'History steps';
  return {
    message: `${lead}${kept} ${holds} hold the room.`,
    room,
  };
}
