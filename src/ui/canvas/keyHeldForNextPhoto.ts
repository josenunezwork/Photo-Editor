import { imageCopyInProgress } from '@/lib/clipboard/clipboardImageWrite';
import { hasOpenModalLayer } from '@/lib/shell/focusLayer';
import { isEditableTarget } from '@/lib/shell/shortcutBoundaries';
import { toolIdForKey } from '@/model/toolRegistry';
import { useEditorStore } from '@/state/editorStore';

/**
 * Changing to another photo takes a moment, and keys must not reach the photo that is leaving. A quick hand presses the
 * next key in that moment, so the last one waits here and is pressed again once the new photo is in front. Only what is
 * safe to do late: a tool letter, Select All, and a pasted picture, whose files must be read while its event lives.
 */
const HELD_KEY_MS = 3000;

let held: { readonly at: number; readonly press: () => void } | null = null;
let leavingPhotoId: string | null = null;

const keyboardTarget = (): EventTarget => document.activeElement ?? document.body;

/** Whether a blocked keydown must keep its default: without it the browser never sends the paste that follows. */
export function isPasteChord(event: Event): boolean {
  return event instanceof KeyboardEvent && (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'v';
}

/** A photo change has begun. The new photo is in place a moment before the change is over, so the old one is noted here. */
export function notePhotoLeaving(): void {
  held = null;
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
  const waits = !altKey && (command ? !shiftKey && key.toLowerCase() === 'a' : toolIdForKey(key.toLowerCase(), shiftKey) !== null);
  if (!waits) { held = null; return; }
  wait(() => {
    for (const type of ['keydown', 'keyup']) {
      keyboardTarget().dispatchEvent(new KeyboardEvent(type, { bubbles: true, cancelable: true, code, ctrlKey, key, metaKey, shiftKey }));
    }
  });
}

/** The photo change is over. With the same photo still in front it was refused, and the key was not meant for that one. */
export function pressKeyHeldForNextPhoto(): void {
  const key = held;
  held = null;
  const { document: photo, hubOpen } = useEditorStore.getState();
  if (!key || !photo || hubOpen || photo.id === leavingPhotoId || performance.now() - key.at > HELD_KEY_MS || hasOpenModalLayer()) return;
  key.press();
}
