import { imageCopyInProgress } from '@/lib/clipboard/clipboardImageWrite';
import { hasOpenModalLayer } from '@/lib/shell/focusLayer';
import { isEditableTarget } from '@/lib/shell/shortcutBoundaries';
import { toolIdForKey } from '@/model/toolRegistry';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';

/**
 * Changing to another photo takes a moment, and keys must not reach the photo that is leaving. A quick hand presses the
 * next keys in that moment, so they wait here and are pressed again, in order, once the new photo is in front. Only what is
 * safe to do late: a tool letter, the view, brush and color keys, Select All, and a pasted picture, whose files must be read
 * while its event lives and which takes the place of what waited. Undo and Redo wait too, as often as they were pressed, for the one photo that was in front at the press and for no other.
 */
const HELD_KEY_MS = 8000;
const CHANGE_NOTED_MS = 200;
/** Zoom to fit, 100%, closer and farther. */
const ZOOM_KEYS = '01=+-';
/** Swap and default colors, full screen, Before and After and Two Up, brush size and hardness. */
const VIEW_AND_BRUSH_KEYS = ['x', 'd', 'f', 'y', 'Y', '[', ']', '{', '}'];

let held: { readonly at: number; readonly press: () => void; readonly onlyTabId?: string } | null = null;
let leavingPhotoId: string | null = null;

const keyboardTarget = (): EventTarget => document.activeElement ?? document.body;

/** Whether a blocked keydown must keep its default: without it the browser never sends the paste that follows. */
export function isPasteChord(event: Event): boolean {
  return event instanceof KeyboardEvent && (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'v';
}

/** A photo change has begun. The new photo is in place a moment before the change is over, so the old one is noted here. */
export function notePhotoLeaving(): void {
  // The tabs are held a moment before this runs, and a key pressed in between belongs to this change.
  if (held !== null && performance.now() - held.at > CHANGE_NOTED_MS) held = null;
  leavingPhotoId = useEditorStore.getState().document?.id ?? null;
}

export function holdKeyForNextPhoto(event: Event): void {
  const wait = (press: () => void) => { held = { at: performance.now(), press }; };
  // A press, or any other key, is newer than what was waiting. A chord's own Cmd, and Cmd+V ahead of its paste, are not.
  if (event.type === 'pointerdown') { held = null; return; }
  if (useEditorStore.getState().hubOpen || isEditableTarget(keyboardTarget())) return;
  if (event instanceof ClipboardEvent && event.type === 'paste') {
    const files = Array.from(event.clipboardData?.files ?? []);
    // With a copy still being written the event carries the picture before it.
    if (files.length === 0 || imageCopyInProgress()) return;
    wait(() => {
      const clipboardData = new DataTransfer();
      for (const file of files) clipboardData.items.add(file);
      keyboardTarget().dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }));
    });
    return;
  }
  if (!(event instanceof KeyboardEvent) || event.type !== 'keydown' || event.repeat || event.isComposing) return;
  if (['Meta', 'Control', 'Shift', 'Alt'].includes(event.key) || isPasteChord(event)) return;
  const { altKey, code, ctrlKey, key, metaKey, shiftKey } = event;
  const command = metaKey || ctrlKey;
  const pressAgain = () => {
    for (const type of ['keydown', 'keyup']) {
      keyboardTarget().dispatchEvent(new KeyboardEvent(type, { bubbles: true, cancelable: true, code, ctrlKey, key, metaKey, shiftKey }));
    }
  };
  const { arrivingTabId } = useDocumentTabsStore.getState();
  if (command && !altKey && key.toLowerCase() === 'z' && arrivingTabId !== null) {
    const earlier = held?.onlyTabId === arrivingTabId ? held.press : null;
    wait(() => { earlier?.(); pressAgain(); });
    held = { ...held!, onlyTabId: arrivingTabId };
    return;
  }
  const waits = !altKey && (command ? (!shiftKey && key.toLowerCase() === 'a') || ZOOM_KEYS.includes(key)
    : toolIdForKey(key.toLowerCase(), shiftKey) !== null || VIEW_AND_BRUSH_KEYS.includes(key));
  if (!waits) { held = null; return; }
  const earlier = held?.onlyTabId === undefined ? held?.press : undefined;
  wait(() => { earlier?.(); pressAgain(); });
}

/** The photo change is over. With the same photo still in front it was refused, and the key was not meant for that one. */
export function pressKeyHeldForNextPhoto(): void {
  const key = held;
  held = null;
  const { document: photo, hubOpen } = useEditorStore.getState();
  if (!key || !photo || hubOpen || hasOpenModalLayer()) return;
  if (key.onlyTabId !== undefined ? useDocumentTabsStore.getState().activeTabId !== key.onlyTabId
    : photo.id === leavingPhotoId || performance.now() - key.at > HELD_KEY_MS) return;
  key.press();
}
