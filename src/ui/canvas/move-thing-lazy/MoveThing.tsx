import { useEffect, useRef, useState } from 'react';

import { askForModel, useAsksForModel } from '@/lib/shell/modelQuestion';
import { closeMoveThing } from '@/lib/shell/moveThingState';
import { enlargeMask } from '@/lib/selection/areaMaskFeather';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { showDocumentEditSuccess } from '@/ui/canvas/documentEditNotifications';
import { lookWithFinder } from '@/ui/canvas/put-behind-lazy/lookWithFinder';
import { lookAhead, type PressPoint } from '@/ui/canvas/put-behind-lazy/thingInPicture';
import { createThingPick } from '@/ui/dialogs/add-from-photo-lazy/pickThing';
import { PhotoPickSurface, photoPointAt } from '@/ui/panels/adjust/PhotoPickSurface';
import { BusyMark } from '@/ui/primitives/BusyMark';

import { offerOtherVersion } from '@/ui/canvas/otherVersion';
import { liftThing, openPhotoHere, THING_REFUSAL_COPY, type PhotoHere } from './liftThing';

const COPY = {
  label: 'Move a thing',
  description: 'Press what you want to move. Escape stops.',
  press: 'Press what you want to move. Esc stops.',
  finding: 'Finding it…',
  lifting: 'Filling the place behind it…',
  nothing: 'Nothing stands out there. Press the middle of it, or select it with the Lasso first.',
  outside: 'Press inside the photo.',
  done: 'It is on its own layer now. Drag it where you want it.',
  touchUp: ' The place behind may need a touch-up. Try the Healing Brush.',
} as const;
const FAILED = { refused: 'failed' } as const;

/** Waits for one press on the photo, takes what is there off it, and gives it to the Move tool. What is selected already needs no press. */
export function MoveThing({ documentId }: { documentId: string }) {
  const actions = useCanvasActions(), asking = useAsksForModel();
  const [hint, setHint] = useState<string>(() => (useEditorStore.getState().document?.selection?.bounds ? COPY.finding : COPY.press));
  const document = useEditorStore((state) => (!state.hubOpen && state.document?.id === documentId ? state.document : null));
  const held = useRef<{ readonly here: ReturnType<typeof openPhotoHere>; readonly closed: AbortSignal } | null>(null);
  const pressed = useRef<AbortController | null>(null), lifting = useRef(false);

  const close = () => {
    closeMoveThing();
    window.document.querySelector<HTMLElement>('#canvas-workspace > [data-canvas-tool-surface]')?.focus({ preventScroll: true });
  };
  const lift = async (here: PhotoHere, mark: Float32Array | null, guessed: boolean, signal: AbortSignal) => {
    if (signal.aborted) return;
    const before = useEditorStore.getState();
    lifting.current = true;
    setHint(COPY.lifting);
    const lifted = mark ? await liftThing(here, mark, guessed, signal).catch(() => FAILED) : FAILED;
    if (signal.aborted && 'refused' in lifted) return;
    lifting.current = false;
    if ('refused' in lifted) { setHint(THING_REFUSAL_COPY[lifted.refused]); return; }
    close();
    useEditorStore.getState().setActiveTool('move');
    const message = COPY.done + (guessed || lifted.hardPlace ? COPY.touchUp : ''), [shown, other] = lifted.ways;
    if (other) offerOtherVersion(actions?.showToast, useEditorStore.getState().history.undoStack.at(-1) ?? null, { message, lay: [shown, other] });
    else showDocumentEditSuccess(actions?.showToast, message, before);
  };
  const latest = useRef(lift);
  latest.current = lift;

  useEffect(() => { if (!document) closeMoveThing(); }, [document]);
  useEffect(() => {
    if (!document) return undefined;
    const closing = new AbortController(), closed = closing.signal, here = openPhotoHere(closed).catch(() => FAILED);
    // What is selected is taken at once, so a press has to wait.
    const isSelected = Boolean(document.selection?.bounds);
    held.current = { closed, here };
    lifting.current = isSelected;
    setHint(isSelected ? COPY.finding : COPY.press);
    void here.then((opened) => {
      if (closed.aborted) return;
      if ('refused' in opened) {
        lifting.current = false;
        setHint(THING_REFUSAL_COPY[opened.refused]);
        return;
      }
      const { height, selection, width } = opened.document, { photo } = opened;
      if (!selection?.bounds) { void lookAhead(photo, closed); return; }
      // Drawn by hand it holds some of the ground.
      const drawn = enlargeMask(selection.data, width, height, photo.width, photo.height);
      void photo.settle(drawn.slice(), drawn).then((mark) => latest.current(opened, mark, false, closed), () => latest.current(opened, null, false, closed));
    });
    return () => { closing.abort(); pressed.current?.abort(); lifting.current = false; askForModel(null); };
  }, [document]);

  const press = async (point: PressPoint) => {
    if (!document || !held.current || lifting.current) return;
    if (point.x < 0 || point.y < 0 || point.x >= document.width || point.y >= document.height) { setHint(COPY.outside); return; }
    pressed.current?.abort();
    const { closed, here } = held.current, signal = AbortSignal.any([closed, (pressed.current = new AbortController()).signal]);
    setHint(COPY.finding);
    const opened = await here;
    if (signal.aborted) return;
    if ('refused' in opened) { setHint(THING_REFUSAL_COPY[opened.refused]); return; }
    const { photo } = opened, pick = createThingPick(photo, () => undefined, signal);
    const answer = await lookWithFinder(
      (options) => pick.click({ x: (point.x * photo.width) / document.width, y: (point.y * photo.height) / document.height }, false, options),
      () => { void press(point); }, signal,
    ).catch(() => ({ found: false, finder: 'used' as const }));
    if (!answer || signal.aborted) return;
    if (!answer.found) { setHint(COPY.nothing); return; }
    await latest.current(opened, await pick.chosen(), answer.finder !== 'used', signal);
  };

  const busy = hint === COPY.finding || hint === COPY.lifting;
  return document ? (
    <PhotoPickSurface
      description={COPY.description} label={COPY.label} onClose={close}
      hint={asking ? null : busy ? <span className="flex items-center gap-2"><BusyMark size={14} />{hint}</span> : hint}
      onPointerDown={(event, workspace) => { void press(photoPointAt(workspace, event)); }}
    />
  ) : null;
}
