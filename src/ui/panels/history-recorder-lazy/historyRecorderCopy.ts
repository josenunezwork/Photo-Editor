import { countNoun } from '@/lib/shell/copyFormat';

export const HISTORY_RECORDER_COPY = {
  title: 'Save These Steps',
  body: 'Pick the first and last step to save. If one of them can’t be repeated, nothing is saved; no step is left out quietly.',
  boundary: 'Layer steps change each photo’s selected layer. Whole-photo adjustments add a layer on top. Saving doesn’t change any photo.',
  libraryBoundary: 'Steps are saved on this device.',
  where: 'To use them, open a project and choose Apply Recorded Steps… in its ⋯ menu.',
  apply: 'Apply to Photos…',
  how: 'How saved steps work',
  from: 'From',
  through: 'Through',
  fromLabel: 'From history step',
  throughLabel: 'Through history step',
  historyList: 'Steps in History',
  choose: 'Choose a history step',
  name: 'Name',
  nameLabel: 'Name for these steps',
  description: 'Description',
  descriptionLabel: 'Description of these steps',
  descriptionHint: 'Optional: when to use these steps',
  defaultName: 'My Steps',
  preview: 'What Will Be Saved',
  values: 'Saved step settings',
  params: 'Settings',
  opacity: 'Opacity',
  visibility: 'Visibility',
  blendMode: 'Blend Mode',
  notStored: 'Default',
  noOverrides: 'No changed settings',
  on: 'On',
  off: 'Off',
  custom: 'Custom',
  unchanged: 'Unchanged',
  visible: 'Visible',
  hidden: 'Hidden',
  omitted: 'Settings not shown use their defaults.',
  chooseRange: 'Pick a first and last step to see what will be saved.',
  blocked: 'Some of these steps can’t be repeated on other photos. Pick a range without them.',
  narrowed: 'Some steps can’t be repeated on other photos, so this starts with the longest part that can.',
  invalidRange: 'The last step can’t come before the first. Pick them again.',
  endpointLost: 'A step you picked is no longer in History. Pick it again.',
  stale: 'History changed, so this preview is out of date. Choose Review Current History to update it. Your name and description stay.',
  retired: 'This dialog is out of date. Close it and open it again from History.',
  refresh: 'Review Current History',
  close: 'Close',
  save: 'Save Steps',
  saved: 'Steps saved on this device.',
  check: 'Check Saved Steps',
  retry: 'Retry This Save',
  unreadable: 'Your saved steps can’t be read, so nothing was saved. Fix the storage problem and try again.',
  refused: 'Couldn’t save. Nothing was changed. Try again.',
  drifted: 'Your saved steps changed while saving. Nothing was overwritten. Check these steps and try again.',
  conflict: 'Different steps were already saved under this ID. Nothing was overwritten. Close this dialog before saving again.',
  rolledBack: 'Couldn’t save. Your saved steps are as they were. Retrying won’t make a duplicate.',
  uncertain: 'We couldn’t confirm the save. Check the saved steps before retrying; a retry won’t make a duplicate.',
  readable: 'The steps are saved. Nothing more to do.',
  absent: 'These steps aren’t saved yet. Try the save again; it won’t make a duplicate.',
  attemptBoundary: 'Retry and Check use the steps as first tried, even if you edit the fields above.',
  replayLayer: 'Changes each photo’s selected layer',
  replayDocument: 'Changes the whole photo',
  replayNative: 'Repeats this step as recorded',
} as const;

/** "My Steps", then "My Steps 2", so saving twice never leaves two rows that read the same. */
export function historyRecorderDefaultName(taken: readonly string[]): string {
  const used = new Set(taken.map((name) => name.trim().toLowerCase()));
  let name: string = HISTORY_RECORDER_COPY.defaultName;
  for (let next = 2; used.has(name.toLowerCase()); next += 1) name = `${HISTORY_RECORDER_COPY.defaultName} ${next.toString()}`;
  return name;
}
export function historyRecorderCounts(selected: number, emitted: number): string {
  return countNoun(selected, 'step') + ' selected · ' + countNoun(emitted, 'step') + ' to save';
}
export function historyRecorderRangeRow(index: number, label: string): string { return (index + 1).toString() + '. ' + label; }
export function historyRecorderSaved(name: string, id: string, steps: number): string {
  return 'Saved “' + name + '” on this device. ID: “' + id + '” · ' + countNoun(steps, 'step') + '.';
}
export function historyRecorderAttempt(name: string, id: string, steps: number): string {
  return 'Tried to save: “' + name + '” · ID: “' + id + '” · ' + countNoun(steps, 'step');
}
