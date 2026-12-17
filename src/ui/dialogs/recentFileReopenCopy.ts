export const recentFileReopenCopy = {
  reopen: 'Reopen',
  retry: 'Retry Reopen',
  pickAgain: 'Choose Again…',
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
  | 'open-unconfirmed';

export function recentFileReopenMessage(name: string, phase: RecentFileReopenPhase): string {
  switch (phase) {
    case 'permission': return `Requesting read access to “${name}”…`;
    case 'reading': return `Reading “${name}”…`;
    case 'opening': return `Opening “${name}” in the editor…`;
    case 'access-refused': return `Read access to “${name}” was not granted. Retry reopening or choose the file again.`;
    case 'access-failed': return `Could not obtain read access to “${name}”. Retry reopening or choose the file again.`;
    case 'read-failed': return `Could not read “${name}” from its saved file access. Retry reopening or choose the file again.`;
    case 'open-unconfirmed': return `The editor did not confirm an opened document for “${name}”. Check its notices before retrying or choosing a file again.`;
  }
}

export function recentFileReopenAction(name: string, retry: boolean): { ariaLabel: string; tooltip: string } {
  return {
    ariaLabel: retry ? `Retry reopening “${name}”` : `Reopen “${name}”`,
    tooltip: retry ? `Retry reopening “${name}” with its saved file access` : `Reopen “${name}” without choosing it again`,
  };
}

export function recentFilePickAgainLabel(name: string): string {
  return `Choose “${name}” again`;
}
