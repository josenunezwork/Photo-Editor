import { useEffect } from 'react';
import { pressedCommandMovedLast } from '@/lib/command/commandFollowUp';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import type { Command } from '@/state/history';
import type { CreativePartnerCanvasSessionV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';

/** Allow the canvas to render the restored or kept photo before asking its native session to admit it. */
export const UNDO_ADMISSION_DELAY_MS = 250;

/** The History steps that the engine's Keep made. */
const engineKeeps = new WeakSet<Command>();

/** Records a History step made by an Engine Keep so Ask reconciles it and never undoes a later manual edit above it. */
export function recordEngineKeepCommand(command: Command | undefined): void {
  if (command) engineKeeps.add(command);
}

/** True when an Engine Keep stands anywhere in `undoStack`. */
export function hasEngineKeepCommand(undoStack: readonly Command[]): boolean {
  return undoStack.some(command => engineKeeps.has(command));
}

/** Whether the newest thing that happened to the photo is an engine Keep, its Undo or its Redo. */
function engineKeepMovedLast(): boolean {
  const { undoStack, redoStack } = useEditorStore.getState().history;
  return [undoStack.at(-1), redoStack.at(-1)].some(command => command !== undefined && engineKeeps.has(command));
}

/**
 * Ask goes on by itself where the change of the photo is no news to the person: an editor selection, which marks the area
 * to change and leaves the photo as it was, the engine's Keep and a command they pressed here, or the Undo of either.
 * Without this Ask stands on "The photo changed" and the next Enter does nothing.
 */
export function useAskTakesUpPhoto({ session, changed, document, engineKept, drafted, checking, admit }: Readonly<{
  session: CreativePartnerCanvasSessionV1 | null;
  changed: boolean;
  document: Document | null;
  /** The newest step of History is a Keep of the engine's, made here. */
  engineKept: boolean;
  /** A draft waits for Keep: taking up the photo would drop it, so that stays the person's own press. */
  drafted: boolean;
  checking: () => boolean;
  admit: () => void;
}>): void {
  const resourceBridge = useEditorStore(state => state.resourceBridge);
  useEffect(() => {
    const kept = engineKept ? useEditorStore.getState().history.undoStack.at(-1) : undefined;
    if (kept) engineKeeps.add(kept);
  }, [engineKept, document]);
  useEffect(() => {
    if (!session || !changed || checking()) return undefined;
    if (session.selectionOnlyChange?.() || session.contextRestored?.()) { admit(); return undefined; }
    if (!engineKeepMovedLast() && (drafted || !pressedCommandMovedLast())) return undefined;
    const timer = window.setTimeout(admit, UNDO_ADMISSION_DELAY_MS);
    return () => window.clearTimeout(timer);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `admit` and `checking` read live refs; the photo, its status and the Keep decide when.
  }, [session, changed, document, engineKept, drafted, resourceBridge]);
}
