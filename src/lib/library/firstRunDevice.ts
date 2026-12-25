/** Kept by the first-run hint (`hubFirstRun.ts`): absent until the Library has loaded once on this device. */
export const FIRST_RUN_HINT_STORAGE_KEY = 'gimpshop:firstRunNextStep';

/** True until the Library has loaded once on this device; missing storage reads as false. */
export function deviceNeverHadLibrary(): boolean {
  try {
    const value = localStorage.getItem(FIRST_RUN_HINT_STORAGE_KEY);
    return value !== 'waiting' && value !== 'done';
  } catch {
    return false;
  }
}
