import { countNoun, countText, shortenName } from '@/lib/shell/copyFormat';
import type { PutOnEffect } from '@/ui/dialogs/putOnPhoto';
import { NAMES_SHOWN, photosByReason } from '@/ui/projects/photosByReason';

const quoted = (name: string): string => `“${shortenName(name, 40)}”`;

export const GIVE_EDIT_COPY = {
  title: 'Give This Edit to…',
  from: (photo: string, project: string): string => `${shortenName(photo, 32)} in “${shortenName(project, 32)}”`,
  photos: 'Photos',
  selectAll: 'Select all',
  selectNone: 'Select none',
  keeps: 'Each photo keeps its earlier version.',
  give: (photos: number): string => (photos === 0 ? 'Give' : `Give to ${countNoun(photos, 'Photo')}`),
  nothingChosen: 'Tick at least one thing to give',
  noPhotos: 'Tick at least one photo',
  rejected: 'Rejected',
  unsaved: 'Has unsaved changes in the editor',
  placeholder: 'Is not on this device',
  layered: 'Not everything in its file can be read. Open it in a tab first',
  unavailable: 'The editor is not ready. Try again in a moment.',
  failed: 'The edit could not be given. Photos already done keep it.',
  alreadyUndone: 'The edit was already taken back.',
  undoFailed: 'The edit could not be taken back. Try again.',
  running: (done: number, all: number): string => `${done.toString()} of ${countNoun(all, 'photo')} done`,
  stop: 'Stop',
  stopping: 'Stopping…',
  given: (photos: number): string => `Gave the edit to ${countNoun(photos, 'photo')}`,
  givenNone: 'No photo got the edit',
  /** The run ends on the project's page, where a notice's details cannot be opened: it says itself how many photos were left out, and why. */
  told: (what: string, left: readonly { readonly title: string; readonly reason: string }[]): string => (left.length === 0 ? what : [
    what, `${countNoun(left.length, 'photo')} left as ${left.length === 1 ? 'it was' : 'they were'}`, ...photosByReason(left.slice(0, NAMES_SHOWN)),
    ...(left.length > NAMES_SHOWN ? [`And ${countText(left.length - NAMES_SHOWN)} more`] : []),
  ].map((part) => part.replace(/\.$/u, '')).join('. ')),
  undo: 'Undo',
  /** The step's name in Edit > Undo and in each photo's History. */
  step: 'Give Edit',
  parts: 'What to give',
  putOn: { badge: 'Badge', words: 'Words', shape: 'Shape', picture: 'Picture' },
  putOnPlace: 'On each photo in the same corner and as large. What was given before is replaced, and so is an old price.',
  looking: 'Looking at what is on the photos',
  /** In the order of what a person loses. */
  putOnWill: {
    goes: (name: string): string => `${quoted(name)} goes`,
    covered: (name: string): string => `${quoted(name)} gets covered`,
    partly: (name: string): string => `${quoted(name)} may get partly covered`,
  } satisfies Record<keyof PutOnEffect, (name: string) => string>,
  putOnDid: ({ covered, goes, partly }: PutOnEffect): string[] => [...goes.map((name) => `${quoted(name)} was replaced`), ...covered.map((name) => `${quoted(name)} is covered`),
    ...partly.map((name) => `${quoted(name)} may be partly covered`)],
  notLookedAt: {
    unread: 'Could not be looked at. Something on it may go or get covered',
    'linked-price': 'Linked file, only read when you give. An old price may go or stay, so look afterwards',
    linked: 'Linked file, only read when you give. Something on it may get covered',
  },
  showAll: (things: number): string => `Show all ${countText(things)}`,
  showFewer: 'Show fewer',
  staysHere: (names: readonly string[]): string => `${names.map(quoted).join(', ')} ${names.length === 1 ? 'stays' : 'stay'} on this photo. Something with a mask, or fitted to the photo, cannot be given`,
  /** On which photos something goes or went, for the first few of them. */
  byPhoto: (photos: readonly { readonly title: string; readonly reason: string }[]): string[] => {
    const lines = photosByReason(photos);
    return lines.length <= NAMES_SHOWN ? lines : [...lines.slice(0, NAMES_SHOWN), `And ${countText(lines.length - NAMES_SHOWN)} more`];
  },
  late: (photos: number, from: string): string => `${countNoun(photos, 'new photo')} without the edit from “${shortenName(from, 28)}”`,
  lateGive: (photos: number): string => (photos === 1 ? 'Give It the Edit…' : 'Give Them the Edit…'),
  already: 'Already has this edit',
  noPicture: 'Has no picture layer to adjust',
  lut: 'Has no room for another LUT file',
  busy: 'Is open in another window',
  missing: 'Is no longer in this project',
  notSaved: 'Could not be opened or saved',
  unreadable: 'Its original file could not be read',
} as const;
