import { countNoun } from '@/lib/shell/copyFormat';

export const PROJECT_SNAPSHOT_OPEN_COPY = {
  /** The window's title: the question, the wait, or what came of it. */
  title: ({ phase, count, opening }: { readonly phase: 'question' | 'running' | 'settled'; readonly count: number; readonly opening: number }) => (
    phase === 'question' ? `Open the First ${opening.toString()} of ${countNoun(count, 'Photo')}?`
      : phase === 'running' ? `Opening ${countNoun(opening, 'Photo')}` : 'Open Photos'),
  /** Under the question: why not all of them. */
  most: (most: number, left: number) => `Up to ${countNoun(most, 'photo')} open at once, each in its own tab. Press Open again for the other ${left.toString()}.`,
  room: (left: number) => `There are no tabs left for more. Save and close some to open the other ${left.toString()}.`,
  open: (count: number) => `Open ${countNoun(count, 'Photo')}`,
  cancel: 'Cancel',
  unavailable: 'The photos could not be opened. Check your connection, then close this and try again.',
  notHere: 'These photos are on another device, so they cannot be opened here.',
  stop: 'Stop',
  stopping: 'Stopping after the current photo…',
  result: (opened: number, count: number, away: number, stopped: boolean) => `${stopped ? 'Stopped. ' : ''}${opened === 0 ? 'No photo' : `${opened.toString()} of ${countNoun(count, 'photo')}`} opened.${away > 0 ? ` ${away.toString()} ${away === 1 ? 'is' : 'are'} on another device.` : ''}`,
  continue: 'Continue Editing',
  close: 'Close',
  list: 'Photos',
  progress: 'Opening progress',
  unconfirmed: 'Some photos may have opened. Check your tabs before opening them again.',
  refused: 'This photo could not be opened; the saved photo is unchanged. Close this and try opening it on its own.',
  busy: 'Another document action is in progress. Close this and try again when it finishes.',
  opened: 'Opened',
  opening: 'Opening…',
  openingDocument: (title: string) => `Opening “${title}”…`,
  notStarted: 'Not started',
  refusedLabel: 'Not opened',
  unconfirmedLabel: 'Not confirmed',
  linkageUnconfirmed: 'The tab opened, but it may not be linked to this project. Check your tabs before opening it again.',
} as const;
