/**
 * Keeping a set's drafts opens each photo in turn, and the hub comes and goes with every one. The pressed Keep button
 * goes with it, so the page that comes back needs to know that focus is owed to the drafts bar, not to the hub's rail.
 */

/** Longer than the hub is away between two photos. */
export const ASK_SET_KEEP_SETTLE_MS = 600;

let owed: string | null = null;

/** The person pressed the bar's Keep with focus on it. */
export function oweAskSetKeepFocus(projectId: string): void {
  forgive();
  owed = projectId;
  document.addEventListener('keydown', onPersonActs, true);
  document.addEventListener('pointerdown', onPersonActs, true);
}

/** From the person's next key or click on, focus is theirs again, whatever became of the Keep. */
function onPersonActs(event: Event): void {
  if (event instanceof KeyboardEvent && event.repeat) return;
  forgive();
}

function forgive(): void {
  owed = null;
  document.removeEventListener('keydown', onPersonActs, true);
  document.removeEventListener('pointerdown', onPersonActs, true);
}

export function askSetKeepFocusOwed(): boolean {
  return owed !== null;
}

/** The canvas behind the hub takes focus when the last photo closes; nobody chose it. */
function nobodyHasFocus(): boolean {
  const active = document.activeElement;
  return active === null || active === document.body || active.id === 'canvas-workspace';
}

/**
 * Pays the focus back to the bar, unless the person has moved on to another control in the meantime. True once nothing
 * is owed; false while the bar cannot take focus yet (the page is inert while the last photo closes).
 */
export function payAskSetKeepFocus(projectId: string, bar: HTMLElement | null): boolean {
  if (owed !== projectId) return true;
  if (!bar) return false;
  if (nobodyHasFocus()) bar.focus({ preventScroll: true });
  if (nobodyHasFocus()) return false;
  forgive();
  return true;
}
