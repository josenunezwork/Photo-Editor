import type { ShowNotification } from '@/lib/platform/notifications';

import { PhotoDisplayRefusal } from './fileOpenRefusal';

export function displayReloadAction(error: unknown) {
  return error instanceof PhotoDisplayRefusal && !error.told
    ? { label: 'Reload', run: () => window.location.reload() }
    : undefined;
}

/** An open that failed, with Reload where only that brings the display back. */
export function showOpenFailureToast(showToast: ShowNotification, message: string, error: unknown): void {
  const action = displayReloadAction(error);
  if (action) showToast(message, 'error', action);
  else showToast(message, 'error');
}
