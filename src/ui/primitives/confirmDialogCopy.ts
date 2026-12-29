export const CONFIRMATION_FAILED = 'The action could not be confirmed. Review what changed before trying again.';
const DEVICE_FULL = 'Storage is full, so nothing was changed. Make some room on this device, then try again.';

/** Carries an authored recovery message that the confirmation dialog can display. */
export class ConfirmDialogRefusal extends Error {}

/** What to say about a change that did not happen: its own reason, a full device, or `fallback`. */
export function refusedChangeWords(error: unknown, fallback: string): string {
  if (error instanceof ConfirmDialogRefusal) return error.message;
  // By name, not through `errorLog`: this file is in the start-up chunk and that one loads another.
  if (!(error instanceof Error)) return fallback;
  // A newer version of the app has the data: trying again cannot help, and the error names what does.
  if (error.name === 'ProjectFromNewerVersionError') return error.message;
  return error.name === 'QuotaExceededError' ? DEVICE_FULL : fallback;
}
