// Whether the app outlives its closed window, and what it says when it does. Pure: main.ts asks the
// loaded sections and wires the answers to the window's `close` and the app's `before-quit`.
//
// Only a live awake hold (a run, a waiting schedule or an export working) or a live folder watch keeps
// the app alive. The window then hides instead of closing, and the app stays in the Dock until the
// person shows the window or quits; a quit is never turned into a hide.

import type { DesktopSection } from './ipcRouter';
import { APP_SHORT_NAME } from './brand';

export type AliveReason = 'work' | 'watch';

/** `work` wins over `watch`; nothing live is `null`. */
export function aliveReason(sections: Iterable<Pick<DesktopSection, 'keepsAppAlive'>>): AliveReason | null {
  let reason = null as AliveReason | null;
  for (const section of sections) {
    const answer = section.keepsAppAlive?.() ?? null;
    if (answer === 'work') return 'work';
    if (answer === 'watch') reason = 'watch';
  }
  return reason;
}

/** A close while quitting always closes; otherwise a live reason hides the window. */
export function closeAction(input: { readonly reason: AliveReason | null; readonly quitting: boolean }): 'hide' | 'close' {
  return input.reason !== null && !input.quitting ? 'hide' : 'close';
}

export type UnloadKind = 'quit' | 'close' | 'reload';

export interface UnloadSheet {
  readonly type: 'warning';
  readonly message: string;
  readonly detail: string;
  readonly buttons: string[];
  readonly defaultId: number;
  readonly cancelId: number;
}

/**
 * The native warning for an unsaved page. Cancel is the default and the Escape answer. `kept`: a copy of every unsaved
 * edit has just been stored, so leaving loses nothing and is the default.
 */
export function unsavedChangesMessage(kind: UnloadKind, kept = false): UnloadSheet {
  const verb = kind === 'quit' ? 'Quit' : kind === 'close' ? 'Close' : 'Reload';
  if (kept) {
    return {
      type: 'warning',
      message: `${verb} without saving?`,
      detail: `${APP_SHORT_NAME} keeps a copy of your unsaved edits on this Mac and offers it the next time you open the app.`,
      buttons: [verb, 'Cancel'],
      defaultId: 0,
      cancelId: 1,
    };
  }
  return {
    type: 'warning',
    message: 'You have unsaved changes',
    detail: `If you ${verb.toLowerCase()} now, your unsaved edits are lost.`,
    buttons: [`${verb} Anyway`, 'Cancel'],
    defaultId: 1,
    cancelId: 1,
  };
}

/**
 * The sheet for a quit while photos are being worked on; any other unload keeps the unsaved-changes sheet.
 * Unsaved edits are asked about after it, on the unsaved-changes sheet, as on a quit with no work on. The
 * awake hold behind `work` may be a run, a waiting schedule or an export, which main cannot tell apart, so the
 * words promise no pause and no resume: an export is cut, not paused.
 */
export function quitSheet(input: { readonly reason: AliveReason | null; readonly kind: UnloadKind; readonly kept?: boolean }): UnloadSheet {
  if (input.reason !== 'work' || input.kind !== 'quit') return unsavedChangesMessage(input.kind, input.kept);
  return {
    type: 'warning',
    message: 'Photos are still being worked on',
    detail: 'If you quit now, the work stops where it is. What has been made so far stays on this device.',
    buttons: ['Quit Anyway', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
  };
}

/** The one notice shown, once per launch, when the window first hides instead of closing. */
export function hiddenNotice(reason: AliveReason, folderName: string | null): { readonly title: string; readonly body: string } {
  if (reason === 'work') {
    return { title: `${APP_SHORT_NAME} is still working`, body: 'Closing the window doesn’t stop it. Click the Dock icon to see how it’s going.' };
  }
  const name = folderName === null || folderName.trim() === '' ? 'a folder' : `“${folderName}”`;
  return { title: `${APP_SHORT_NAME} is still watching ${name}`, body: 'New photos are added while the window is closed. Click the Dock icon to open it.' };
}

/** Asked when the page has crashed: its window would otherwise stay empty, with nothing in it to press. */
export const CRASHED_PAGE_SHEET = {
  message: `${APP_SHORT_NAME} stopped unexpectedly`,
  detail: 'Open it again to go on. Edits it had kept a copy of are offered to you.',
  buttons: ['Open Again', 'Quit'],
  defaultId: 0,
  cancelId: 1,
};
