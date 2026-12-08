import { PROJECT_METHOD_FIX_COPY } from '@/ui/projects/project-methods-lazy/projectMethodFixCopy';

/** The check strip under the project's status band: one flagged photo at a time, one key per decision. */
export const CATALOGUE_CHECK_STRIP_COPY = {
  region: (position: number, total: number, reason: string) => `Check ${position} of ${total}: ${reason}`,
  progress: (position: number, total: number) => `Check ${position} of ${total}`,
  loading: 'Reading the photos that need a check…',
  unavailable: 'These photos could not be read here. Open the full review instead.',
  // The same names Review's Fix This Photo menu uses, so one decision has one name.
  original: PROJECT_METHOD_FIX_COPY.original,
  leftOut: PROJECT_METHOD_FIX_COPY.leftOut,
  ask: 'Fix with Ask',
  askNote: PROJECT_METHOD_FIX_COPY.askNote,
  askNotConnected: 'Connect Ask on this device to fix a photo with it.',
  cannotDecide: 'This photo changed since the run. Open the full review to settle it.',
  move: 'Move',
  undo: 'Undo',
  close: 'Close',
  closeLabel: 'Close checks',
  previous: 'Previous photo',
  next: 'Next photo',
  fullReview: 'Open Full Review',
  originalLabel: 'Original',
  beforeLabel: 'Before',
  draftLabel: 'Result so far',
  size: (width: number, height: number) => `${width} × ${height} px`,
  decided: (title: string, kind: 'original' | 'left-out') => `${title}: ${PROJECT_METHOD_FIX_COPY.recorded[kind].toLowerCase()}. Press U to undo.`,
  undone: (title: string) => `${title} needs a check again.`,
  askOpened: (title: string) => `${title} is open in Ask. It leaves this list once its fix is saved.`,
  notSaved: PROJECT_METHOD_FIX_COPY.notSaved,
  undoChanged: 'That decision changed since. Open the full review to see it.',
  legend: 'Keys',
} as const;
