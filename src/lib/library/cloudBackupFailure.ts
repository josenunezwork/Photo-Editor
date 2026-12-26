/** How a stopped Cloud backup was recorded, read both by the backup engine and by the project screens. */

/** Stored as `lastError` when the cloud copy was deleted on another device; the screen words it in `syncModel`. */
export const CLOUD_BACKUP_REMOVED_ELSEWHERE = 'Cloud backup removed on another device';

// The words `projectSync` records when a request never reached the service. They live here so that the test for
// "no connection" below reads the very strings that are stored: rewording one there must not stop automatic retry.
export const SYNC_UNAVAILABLE_MESSAGE = 'The cloud backup service could not be reached.';
export const SYNC_OFFLINE_MESSAGE = 'This device is offline, so Cloud backup could not be reached. Reconnect, then try again.';
export const SYNC_TIMEOUT_MESSAGE = 'The Cloud backup service did not respond in time. Check your connection and try again.';

const CONNECTION_MESSAGES: ReadonlySet<string> = new Set([
  SYNC_UNAVAILABLE_MESSAGE,
  SYNC_OFFLINE_MESSAGE,
  SYNC_TIMEOUT_MESSAGE,
]);

// What browsers say when a request never reached the server (Chromium, Firefox, Safari, fetch polyfills), for a
// failure recorded before `projectSync` put it in its own words.
const NO_CONNECTION_ERROR = /failed to fetch|networkerror|\bload failed\b|network request failed|network connection was lost|\boffline\b/i;

/** True when a recorded backup failure means the service could not be reached, so trying again later can mend it. */
export function isNoConnectionSyncError(lastError: string | null | undefined): boolean {
  if (typeof lastError !== 'string') return false;
  return CONNECTION_MESSAGES.has(lastError.trim()) || NO_CONNECTION_ERROR.test(lastError);
}
