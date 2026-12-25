import { beginCloseAll, endCloseAll, saveAllOpenPhotos } from '@/lib/shell/saveAllPort';
import { hasOpenModalLayer } from '@/lib/shell/focusLayer';
import { canShowTwoUp } from '@/state/twoUpStore';
import { tabInFront, useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { menusAreCovered } from './menusAreCovered';

/** How long a press waits for a tab change someone else began; opening a large file must not end in a jump away from it. */
const OTHERS_WAIT_MS = 1500;
/** A press on one photo's own tab names it, so it still holds after a long save. */
const PRESS_WAIT_MS = 15_000;
/** Longer than the moment in which a key held for the new photo is pressed again (`pressKeyHeldForNextPhoto`). */
const HELD_KEY_FIRST_MS = 40;

/** Presses not yet acted on: forward counts up, back counts down. */
let stepsToGo = 0;
let stepping = false;

const tabsAreChanging = (): boolean => { const { busy, transitioning } = useDocumentTabsStore.getState(); return busy || transitioning; };

/** Agent work holds the tabs until it ends. */
const tabsAreLeased = (): boolean => { const { automationIsolation, automationLease } = useDocumentTabsStore.getState(); return automationLease !== null || automationIsolation !== null; };

export function tabsSettled(atMostMs = OTHERS_WAIT_MS): Promise<boolean> {
  if (!tabsAreChanging()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const end = (settled: boolean) => { window.clearTimeout(timer); stop(); resolve(settled); };
    const timer = window.setTimeout(() => end(false), atMostMs);
    const stop = useDocumentTabsStore.subscribe(() => { if (!tabsAreChanging()) end(true); });
  });
}

function photoTabAway(steps: number): string | null {
  const state = useDocumentTabsStore.getState();
  const photos = state.tabs.filter((tab) => tab.kind === 'document');
  const at = photos.findIndex((tab) => tab.id === tabInFront(state));
  if (photos.length === 0) return null;
  const from = at < 0 ? (steps > 0 ? -1 : 0) : at;
  return photos[(((from + steps) % photos.length) + photos.length) % photos.length]!.id;
}

/** The editor is switched off during the change, which drops the keyboard: it goes back where it was, or to the new tab. */
function keepKeyboard(focused: Element | null, framesLeft = 30): void {
  if (!(focused instanceof HTMLElement) || focused === document.body || document.activeElement !== document.body || stepping) return;
  const tab = focused.closest('[role="tab"]') && document.getElementById(`document-tab-${useDocumentTabsStore.getState().activeTabId}`);
  (tab || focused).focus({ preventScroll: true });
  // The editor is switched on again a few frames after the change has ended.
  if (document.activeElement === document.body && framesLeft > 0) requestAnimationFrame(() => keepKeyboard(focused, framesLeft - 1));
}

/**
 * Shows the next (1) or previous (-1) open photo, in the order of the tabs and round again at the ends. A press while a
 * photo is still arriving goes on from that one at once; one made during other work is counted and waits for it.
 */
export async function stepPhoto(step: 1 | -1, readActions: () => CanvasActions | null): Promise<void> {
  if (!stepping && !canShowTwoUp(useDocumentTabsStore.getState())) return;
  const { arrivingTabId, askForTab } = useDocumentTabsStore.getState();
  const beyond = arrivingTabId === null ? null : photoTabAway(step);
  if (beyond !== null && askForTab(beyond)) return;
  stepsToGo += step;
  if (stepping) return;
  stepping = true;
  const focused = document.activeElement;
  try {
    while (stepsToGo !== 0) {
      if (!(await tabsSettled())) return;
      const target = photoTabAway(stepsToGo);
      stepsToGo = 0;
      if (target === null) return;
      const left = useDocumentTabsStore.getState().activeTabId;
      if (target !== left) {
        askForTab(target);
        await readActions()?.switchDocumentTab(target);
        // Refused, and the editor has said why.
        if (useDocumentTabsStore.getState().activeTabId === left) return;
      }
    }
    if (useEditorStore.getState().hubOpen) useEditorStore.getState().setHubOpen(false);
  } finally {
    stepsToGo = 0;
    stepping = false;
    requestAnimationFrame(() => keepKeyboard(focused));
  }
}

/** Shows the photo whose tab was pressed while a change of photos, a save or an opening held the editor. */
export async function goToPhoto(tabId: string, readActions: () => Pick<CanvasActions, 'switchDocumentTab'> | null): Promise<void> {
  const { askForTab } = useDocumentTabsStore.getState();
  if (tabsAreLeased() || askForTab(tabId) || !(await tabsSettled(PRESS_WAIT_MS))) return;
  // Another press may have been first; the change it began then goes to this photo.
  if (askForTab(tabId) || hasOpenModalLayer()) return;
  await readActions()?.switchDocumentTab(tabId);
}

/** Photos whose Close was pressed while the tabs were held, in that order; the one being closed stays in it until it is done. */
const photosToClose: string[] = [];

/** Closes the photo named by a press made while a change of photos, a save or an opening held the editor, with the question any close asks. */
export async function closePhotoWhenFree(tabId: string, readActions: () => Pick<CanvasActions, 'closeDocumentTab'> | null): Promise<void> {
  // A second press on a photo already waiting says the same thing again.
  if (tabsAreLeased() || photosToClose.includes(tabId)) return;
  photosToClose.push(tabId);
  if (photosToClose.length > 1) return;
  try {
    for (let next = photosToClose[0]; next !== undefined; next = photosToClose[0]) {
      do {
        if (!(await tabsSettled(PRESS_WAIT_MS))) return;
        await new Promise((resolve) => { window.setTimeout(resolve, HELD_KEY_FIRST_MS); });
      } while (tabsAreChanging());
      if (tabsAreLeased() || hasOpenModalLayer()) return;
      const wanted = next;
      if (useDocumentTabsStore.getState().tabs.some((tab) => tab.id === wanted)) await readActions()?.closeDocumentTab(wanted);
      photosToClose.shift();
    }
  } finally { photosToClose.length = 0; }
}

/**
 * Closes every open photo, each with the question any close asks. The unsaved ones go first, so a Cancel at the first
 * question leaves everything open; any photo that stays open ends it. Save All and Close, the one answer for all of them,
 * leaves open only what could not be saved.
 */
export async function closeAllPhotos(readActions: () => Pick<CanvasActions, 'closeDocumentTab'> | null): Promise<void> {
  const { activeTabId, tabs } = useDocumentTabsStore.getState();
  if (tabsAreLeased() || photosToClose.length > 0) return;
  // Every photo that is not on screen before the one that is, so the canvas changes photo as seldom as it can.
  const order = tabs.filter((tab) => tab.kind === 'document').map(({ id, dirty }) => {
    const shown = id === activeTabId;
    return { id, turn: ((shown ? useEditorStore.getState().dirty : dirty) ? 0 : 2) + (shown ? 1 : 0) };
  }).sort((a, b) => a.turn - b.turn);
  const isOpen = (id: string) => useDocumentTabsStore.getState().tabs.some((tab) => tab.id === id);
  const close = async (ids: readonly string[]) => {
    for (const id of ids) {
      if (!(await tabsSettled(PRESS_WAIT_MS))) return;
      if (isOpen(id)) await readActions()?.closeDocumentTab(id);
      if (isOpen(id)) return;
    }
  };
  const run = beginCloseAll(order.filter(({ turn }) => turn < 2).length);
  try {
    await close(order.map(({ id }) => id));
    if (!run.saveAll) return;
    const unsaved = new Set((await saveAllOpenPhotos()).left.map(({ tabId }) => tabId));
    await close(order.map(({ id }) => id).filter((id) => !unsaved.has(id)));
  } finally { endCloseAll(); }
}

/**
 * Ctrl+Tab and Ctrl+Shift+Tab, as in every Mac app with tabs; a browser keeps them for its own. Start it before the
 * canvas mounts: the canvas swallows every key while a tab change runs, and a quick second press must still be counted.
 * Cmd+W is the system menu's, except while a photo is on its way: the menu's row is off then, and the press means that photo.
 */
export function startPhotoKeys(readActions: () => CanvasActions | null): () => void {
  let pointerHeld = false;
  const hold = () => { pointerHeld = true; };
  // Heard on the way down, a field losing the keyboard also passes here as `blur`.
  const free = (event: Event) => { if (event.type !== 'blur' || event.target === window) pointerHeld = false; };
  const closeOnKey = (event: KeyboardEvent) => {
    const { arrivingTabId } = useDocumentTabsStore.getState();
    if (event.key.toLowerCase() !== 'w' || !event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || arrivingTabId === null) return;
    if (pointerHeld || hasOpenModalLayer() || useEditorStore.getState().hubOpen) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!event.repeat) void closePhotoWhenFree(arrivingTabId, readActions);
  };
  const stepOnKey = (event: KeyboardEvent) => {
    if (event.key !== 'Tab' || !event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    // Not in the middle of a stroke or a drag. The editor is inert while a photo arrives too: a press then counts, the repeats of a held key do not.
    if (pointerHeld || hasOpenModalLayer() || tabsAreLeased()) return;
    if (stepping || tabsAreChanging() ? event.repeat : menusAreCovered()) return;
    void stepPhoto(event.shiftKey ? -1 : 1, readActions);
  };
  window.addEventListener('keydown', stepOnKey, true);
  window.addEventListener('keydown', closeOnKey, true);
  window.addEventListener('pointerdown', hold, true);
  const ends = ['pointerup', 'pointercancel', 'blur'] as const;
  for (const end of ends) window.addEventListener(end, free, true);
  return () => {
    window.removeEventListener('keydown', stepOnKey, true);
    window.removeEventListener('keydown', closeOnKey, true);
    window.removeEventListener('pointerdown', hold, true);
    for (const end of ends) window.removeEventListener(end, free, true);
  };
}
