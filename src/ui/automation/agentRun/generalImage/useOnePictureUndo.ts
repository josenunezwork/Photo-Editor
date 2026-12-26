import { useEffect, useRef } from 'react';
import { noteCanvasDraft, redoCanvasDraft, refreshCanvasDraftLabels, registerCanvasDraftUndo, undoCanvasDraft } from '@/lib/shell/canvasDraftUndo';
import { hasOpenModalLayer } from '@/lib/shell/focusLayer';
import { documentHistoryShortcut, isAutomationWorkspaceTarget, isStandardEditableTarget } from '@/lib/shell/shortcutBoundaries';

const UNDO_OWNER = 'ask-picture';

interface OnePictureUndo {
  /** The picture's task while it is on the open photo and waits for Keep; null everywhere else, so no other photo's Undo reaches it. */
  readonly picture: string | null;
  /** Its Discard; false, and nothing happens, while that could not be taken back. */
  readonly takeBack: () => boolean;
  /** It was discarded and still offers its Undo. */
  readonly discarded: boolean;
  /** The same, read at the press and not from the last render. */
  readonly canReturn: () => boolean;
  readonly bringBack: () => void;
}

/**
 * One picture that waits for Keep is the newest thing on the photo: Undo takes back this picture and not the edit it was made
 * from, and Redo returns it for as long as its Discard offers Undo.
 */
export function useOnePictureUndo(input: OnePictureUndo): void {
  const latest = useRef(input);
  latest.current = input;
  const { picture, discarded } = input;
  useEffect(() => {
    if (picture === null) return undefined;
    let taken = false;
    const read = () => (taken ? null : { kind: UNDO_OWNER, label: 'Ask: new picture', mark: picture });
    const release = registerCanvasDraftUndo({
      read,
      stepBack: () => {
        taken = latest.current.takeBack();
        return taken ? { canRestore: () => (latest.current.canReturn() ? true : 'never'), restore: () => { latest.current.bringBack(); return true; } } : undefined;
      },
    }, UNDO_OWNER);
    noteCanvasDraft(read(), UNDO_OWNER);
    return release;
  }, [picture]);
  // The menu's Redo names the picture until its way back has ended.
  useEffect(() => (discarded ? refreshCanvasDraftLabels : undefined), [discarded]);

  const listens = picture !== null || discarded;
  useEffect(() => {
    if (!listens) return undefined;
    // The photo's keys stop at Ask while an engine turn is open, and that is where the focus is when the picture arrives.
    const onKeyDown = (event: KeyboardEvent) => {
      const { target } = event;
      const typing = isStandardEditableTarget(target) && !(target instanceof HTMLTextAreaElement && target.value === '');
      const step = isAutomationWorkspaceTarget(target) && !typing ? documentHistoryShortcut(event) : null;
      if (step === null || event.defaultPrevented || event.repeat || event.isComposing || hasOpenModalLayer()) return;
      if (step === 'undo' ? undoCanvasDraft() : redoCanvasDraft()) event.preventDefault();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [listens]);
}
