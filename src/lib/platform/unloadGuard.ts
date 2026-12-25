// Same event names as desktop/src/main.ts, AutomationJobCoordinatorProvider.tsx, and ExportDepartureConfirm.tsx
// (not imported so callers do not pull heavy runtime modules into their chunks).
export const DESKTOP_QUIT_ANSWERED_EVENT = 'gimpshop-desktop-quit-answered';
export const DESKTOP_QUIT_WITHDRAWN_EVENT = 'gimpshop-desktop-quit-withdrawn';

type GuardEntry = {
  readonly isActive: () => boolean;
};

const guards = new Set<GuardEntry>();
let attached = false;
let quitAnswered = false;

function onQuitAnswered(): void {
  quitAnswered = true;
}

function onQuitWithdrawn(): void {
  quitAnswered = false;
}

function onBeforeUnload(event: BeforeUnloadEvent): void {
  if (quitAnswered) return;
  for (const guard of guards) {
    if (guard.isActive()) {
      event.preventDefault();
      // Chromium before 119 and Safari still need returnValue to show the prompt.
      event.returnValue = '';
      return;
    }
  }
}

function attachListeners(): void {
  if (attached || typeof window === 'undefined') return;
  attached = true;
  quitAnswered = false;
  window.addEventListener(DESKTOP_QUIT_ANSWERED_EVENT, onQuitAnswered);
  window.addEventListener(DESKTOP_QUIT_WITHDRAWN_EVENT, onQuitWithdrawn);
  window.addEventListener('beforeunload', onBeforeUnload);
}

function detachListeners(): void {
  if (!attached || typeof window === 'undefined') return;
  attached = false;
  quitAnswered = false;
  window.removeEventListener(DESKTOP_QUIT_ANSWERED_EVENT, onQuitAnswered);
  window.removeEventListener(DESKTOP_QUIT_WITHDRAWN_EVENT, onQuitWithdrawn);
  window.removeEventListener('beforeunload', onBeforeUnload);
}

/** Whether anything registered here would still ask before the window goes. */
export function hasActiveUnloadGuard(): boolean {
  return [...guards].some((guard) => guard.isActive());
}

/**
 * Registers a predicate that prompts before tab/window unload (`beforeunload`) whenever it returns `true`,
 * while honouring the desktop app's quit-sheet events so Electron never double-prompts.
 * Listeners stay attached only while at least one guard is registered.
 */
export function registerUnloadGuard(isActive: () => boolean): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const entry: GuardEntry = { isActive };
  guards.add(entry);
  attachListeners();
  return () => {
    if (!guards.delete(entry)) return;
    if (guards.size === 0) detachListeners();
  };
}
