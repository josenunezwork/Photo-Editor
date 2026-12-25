import { imageCopyInProgress } from '@/lib/clipboard/clipboardImageWrite';
import { NOTICE_KINDS, type NotificationPolicy } from '@/lib/platform/notifications';
import { hasOpenModalLayer } from '@/lib/shell/focusLayer';
import { isEditableTarget } from '@/lib/shell/shortcutBoundaries';
import { toolIdForKey } from '@/model/toolRegistry';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';

/**
 * Changing to another photo takes a moment, and presses must not reach the photo that is leaving. This is the one place that
 * decides what becomes of them. Keys wait here and are pressed again, in order, once the new photo is in front: tool letters,
 * the view, brush and color keys, Select All and a pasted picture, whose files must be read while its event lives and which
 * takes the place of what waited. An edit, Undo and Redo wait for the one photo that was on its way at the press and count for
 * no other. So does Save, which nothing pressed after it takes away: saved a moment later is still saved. What cannot wait,
 * such as a stroke or a click, is refused, and the caller says so: nothing is lost without a word.
 */
const HELD_KEY_MS = 8000;
const CHANGE_NOTED_MS = 200;
/** Zoom to fit, 100%, closer and farther. */
const ZOOM_KEYS = '01=+-';
/** Swap and default colors, full screen, Before and After and Two Up, brush size and hardness. */
const VIEW_AND_BRUSH_KEYS = ['x', 'd', 'f', 'y', 'Y', '[', ']', '{', '}'];

/** Files, the clipboard and the app itself: too late, or without the press that allows them, these do something else. */
const COMMANDS_THAT_CANNOT_WAIT = 'ckmnopqrstvwx,';

interface WaitingKey { readonly at: number; readonly press: () => void; readonly onlyTabId?: string; readonly isSave?: boolean }
let held: WaitingKey[] = [];
/** When a click or a stroke was last refused. It may have chosen a layer, so an edit after it cannot wait for the old one. */
let refusedAt = null as number | null;
let leavingPhotoId: string | null = null;

const keyboardTarget = (): EventTarget => document.activeElement ?? document.body;

/** Whether a blocked keydown must keep its default: without it the browser never sends the paste that follows. */
export function isPasteChord(event: Event): boolean {
  return event instanceof KeyboardEvent && (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'v';
}

/** A photo change has begun. The new photo is in place a moment before the change is over, so the old one is noted here. */
export function notePhotoLeaving(): void {
  // The tabs are held a moment before this runs, and a key pressed in between belongs to this change.
  const begun = performance.now() - CHANGE_NOTED_MS;
  held = held.filter(({ at, isSave: saves }) => saves || at >= begun);
  if (refusedAt !== null && refusedAt < begun) refusedAt = null;
  leavingPhotoId = useEditorStore.getState().document?.id ?? null;
}

const isOverCanvas = ({ clientX: x, clientY: y }: MouseEvent): boolean => {
  const box = document.getElementById('canvas-workspace')?.getBoundingClientRect();
  return box !== undefined && x >= box.left && x < box.right && y >= box.top && y < box.bottom;
};

/** An edit by key: Fill, Delete, a nudge, an opacity digit, and the chords for layers, selections and adjustments. */
function isEdit({ altKey, code, key }: KeyboardEvent, command: boolean): boolean {
  if (['Backspace', 'Delete', 'F5'].includes(key) || key.startsWith('Arrow')) return true;
  if (command) return key.length === 1 && !COMMANDS_THAT_CANNOT_WAIT.includes(altKey && code.startsWith('Key') ? code.slice(3).toLowerCase() : key.toLowerCase());
  return /^[0-9]$/.test(key) || (altKey && key.length === 1);
}

const isSave = ({ altKey, ctrlKey, key, metaKey, shiftKey }: KeyboardEvent): boolean =>
  (metaKey || ctrlKey) && !altKey && !shiftKey && key.toLowerCase() === 's';

const again = ({ altKey, code, ctrlKey, key, metaKey, shiftKey }: KeyboardEvent) => (): void => {
  for (const type of ['keydown', 'keyup']) {
    keyboardTarget().dispatchEvent(new KeyboardEvent(type, { altKey, bubbles: true, cancelable: true, code, ctrlKey, key, metaKey, shiftKey }));
  }
};

function holdSave(event: KeyboardEvent, isBeingWritten: (documentId: string) => boolean): boolean {
  const { arrivingTabId } = useDocumentTabsStore.getState();
  if (arrivingTabId !== null) {
    const isHeld = held.some((key) => key.isSave && key.onlyTabId === arrivingTabId);
    if (!isHeld && !event.repeat) held.push({ at: performance.now(), press: again(event), onlyTabId: arrivingTabId, isSave: true });
    return false;
  }
  // The save itself keeps the editor busy while it writes a file: pressed again, it is the same Save.
  const photo = useEditorStore.getState().document;
  return !event.repeat && !(photo && isBeingWritten(photo.id));
}

/** Takes a press made during a photo change. True when it is lost, or made an edit that waited lost, and must be spoken of. */
export function holdKeyForNextPhoto(event: Event, isBeingWritten: (documentId: string) => boolean): boolean {
  const wait = (press: () => void, onlyTabId?: string) => { held.push({ at: performance.now(), press, onlyTabId }); return false; };
  const dropAllButSave = () => { held = held.filter((key) => key.isSave); };
  const refuse = () => { dropAllButSave(); refusedAt = performance.now(); return true; };
  if (useEditorStore.getState().hubOpen) { held = []; return false; }
  // A press is newer than what was waiting.
  if (event.type === 'pointerdown') {
    if (event instanceof MouseEvent && isOverCanvas(event)) return refuse();
    const losesEdit = held.some((key) => key.onlyTabId !== undefined && !key.isSave);
    dropAllButSave();
    return losesEdit;
  }
  if (event.type === 'click' || event.type === 'contextmenu') return refuse();
  if (event instanceof KeyboardEvent && event.type === 'keydown' && isSave(event)) return holdSave(event, isBeingWritten);
  if (isEditableTarget(keyboardTarget())) return false;
  if (event instanceof ClipboardEvent && event.type === 'paste') {
    const files = Array.from(event.clipboardData?.files ?? []);
    // With a copy still being written the event carries the picture before it.
    if (files.length === 0 || imageCopyInProgress()) return true;
    dropAllButSave();
    return wait(() => {
      const clipboardData = new DataTransfer();
      for (const file of files) clipboardData.items.add(file);
      keyboardTarget().dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }));
    });
  }
  if (!(event instanceof KeyboardEvent) || event.type !== 'keydown' || event.repeat || event.isComposing) return false;
  // A chord's own Cmd, and Cmd+V ahead of its paste, say nothing yet.
  if (['Meta', 'Control', 'Shift', 'Alt'].includes(event.key) || isPasteChord(event)) return false;
  const { altKey, ctrlKey, key, metaKey, shiftKey } = event;
  const command = metaKey || ctrlKey;
  const pressAgain = again(event);
  if (!altKey && (command ? (!shiftKey && key.toLowerCase() === 'a') || ZOOM_KEYS.includes(key)
    : toolIdForKey(key.toLowerCase(), shiftKey) !== null || VIEW_AND_BRUSH_KEYS.includes(key))) return wait(pressAgain);
  if (isEdit(event, command)) {
    const { arrivingTabId } = useDocumentTabsStore.getState();
    return arrivingTabId === null || refusedAt !== null ? refuse() : wait(pressAgain, arrivingTabId);
  }
  return command && key.length === 1 ? refuse() : false;
}

/**
 * The photo change is over. A key for whichever photo came is dropped when the same one is still in front: the change was
 * refused, and says so itself. An edit or a save that finds another photo in front than its own does not count, and `say` hears of it.
 */
export function pressKeyHeldForNextPhoto(say: ((message: string, policy: NotificationPolicy) => void) | null): void {
  const keys = held;
  held = [];
  refusedAt = null;
  const { document: photo, hubOpen } = useEditorStore.getState();
  if (keys.length === 0 || !photo || hubOpen) return;
  const { activeTabId, tabs } = useDocumentTabsStore.getState();
  let lost = null as string | null;
  for (const { at, isSave: saves, onlyTabId, press } of keys) {
    const isElsewhere = onlyTabId !== undefined && onlyTabId !== activeTabId;
    // A key before this one may have opened a dialog.
    if (isElsewhere || hasOpenModalLayer()) {
      // Closing a photo has asked about its changes, so no more is said of one that is gone.
      const unsaved = saves && isElsewhere ? tabs.find(({ id }) => id === onlyTabId) : undefined;
      if (unsaved) lost = notSavedNotice(unsaved.title);
      else if (onlyTabId !== undefined && !(saves && isElsewhere)) lost ??= pressRefusedNotice();
      continue;
    }
    if (onlyTabId !== undefined || (photo.id !== leavingPhotoId && performance.now() - at <= HELD_KEY_MS)) press();
  }
  if (lost !== null) say?.(lost, PRESS_REFUSED_POLICY);
}

/** The notice of a refused press belongs to no photo: with the one that leaves, it would go before anyone could read it. */
export const PRESS_REFUSED_POLICY: NotificationPolicy = {
  subject: { kind: 'application', key: 'press-refused' }, ending: { kind: 'timed', delayMs: NOTICE_KINDS.info.delayMs }, replaceKey: 'press-refused',
};

/** For a save that waited for a photo while the person went on to another one. */
export const notSavedNotice = (photo: string): string => `“${photo}” was not saved, because another photo came to the front first.`;

/** What a refused press says. It names the photo that is on its way. */
export function pressRefusedNotice(): string {
  const { arrivingTabId, tabs } = useDocumentTabsStore.getState();
  const photo = tabs.find(({ id }) => id === arrivingTabId)?.title;
  return photo ? `“${photo}” is still opening, so that did not count. Try again when it is here.`
    : 'The editor was busy for a moment, so that did not count. Try again.';
}
