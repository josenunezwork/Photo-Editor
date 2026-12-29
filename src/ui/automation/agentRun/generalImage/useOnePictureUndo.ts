import { useEffect, useRef } from 'react';
import { noteCanvasDraft, refreshCanvasDraftLabels, registerCanvasDraftUndo } from '@/lib/shell/canvasDraftUndo';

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
}
