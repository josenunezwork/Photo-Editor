export const recentFileReopenCopy = {
  subtitle: 'What you worked on, newest first',
  reopen: 'Reopen',
  retry: 'Try Again',
  pickAgain: 'Choose Again…',
  removeFromList: 'Remove from List',
  retainedOutsideSearch: 'Still shown while you search.',
  pendingLifetime: 'Closing this does not stop a file that is already opening.',
};

export type RecentFileReopenPhase =
  | 'permission'
  | 'reading'
  | 'opening'
  | 'access-refused'
  | 'access-failed'
  | 'read-failed'
  | 'not-found'
  | 'open-unconfirmed';

export function recentFileReopenMessage(name: string, phase: RecentFileReopenPhase): string {
  switch (phase) {
    case 'permission': return `Waiting for permission to open “${name}”…`;
    case 'reading': return `Reading “${name}”…`;
    case 'opening': return `Opening “${name}” in the editor…`;
    case 'access-refused': return `Read access to “${name}” was not granted. Try again or choose the file again.`;
    case 'access-failed': return `Could not get read access to “${name}”. Try again or choose the file again.`;
    case 'read-failed': return `“${name}” could not be read. Try again or choose the file again.`;
    case 'not-found': return `“${name}” is no longer where it was. It may have been moved or deleted. Choose it again to open it from its new place.`;
    case 'open-unconfirmed': return `“${name}” may not have opened. Check the editor’s notices before you try again.`;
  }
}

/** Starts with the row's visible word, so a spoken command finds it. */
export function recentFileReopenLabel(name: string, retry: boolean): string {
  return retry ? `Try again to reopen “${name}”` : `Reopen “${name}”`;
}

export function recentFileRemoveLabel(name: string): string {
  return `Remove “${name}” from the list`;
}

export function recentFileRemoveFailedMessage(name: string): string {
  return `“${name}” could not be removed from the list. Try again.`;
}

export function recentFilePickAgainLabel(name: string): string {
  return `Choose “${name}” again`;
}
