/**
 * The one first-run hint, remembered per device. A device that had no projects when the Library first
 * loaded is `waiting`: its first project with photos shows one nudge toward Make These Consistent.
 * Acting on it or dismissing it makes it `done` for good. A device that already had projects is `done`
 * from the start, and storage that is missing or throws reads as `done`, so the hint never nags.
 */
export const FIRST_RUN_HINT_STORAGE_KEY = 'gimpshop:firstRunNextStep';

export type FirstRunHintState = 'waiting' | 'done';

/** The hint needs a set to make consistent. */
export const FIRST_RUN_HINT_MIN_PHOTOS = 2;

function read(): FirstRunHintState | null {
  try {
    const value = localStorage.getItem(FIRST_RUN_HINT_STORAGE_KEY);
    return value === 'waiting' || value === 'done' ? value : null;
  } catch {
    return 'done';
  }
}

function write(value: FirstRunHintState): void {
  try {
    localStorage.setItem(FIRST_RUN_HINT_STORAGE_KEY, value);
  } catch {
    // Best effort: without storage the hint stays hidden.
  }
}

export function firstRunHintState(): FirstRunHintState {
  return read() ?? 'done';
}

/** True until the Library has loaded once on this device; missing storage reads as false. */
export function deviceNeverHadLibrary(): boolean {
  return read() === null;
}

/** Arms the hint once, from the project count the Library loaded with (archived and deleted included). */
export function noteLibraryHydrated(totalProjectCount: number): void {
  if (read() !== null) return;
  write(totalProjectCount === 0 ? 'waiting' : 'done');
}

export function shouldShowFirstRunHint(photoCount: number): boolean {
  return photoCount >= FIRST_RUN_HINT_MIN_PHOTOS && read() === 'waiting';
}

export function finishFirstRunHint(): void {
  write('done');
}
