import { countNoun } from '@/lib/shell/copyFormat';

export const HISTORY_RECORDER_COPY = {
  title: 'Save These Steps as a Recipe…',
  body: 'Pick the first and last step to save. Steps that can’t be repeated stop the save; none are skipped.',
  boundary: 'Layer steps repeat on each target’s active layer. Whole-image adjustments add an adjustment layer. Saving doesn’t run the recipe.',
  libraryBoundary: 'Recipes are saved on this Mac.',
  from: 'From',
  through: 'Through',
  fromLabel: 'From history step',
  throughLabel: 'Through history step',
  historyList: 'Applied history commands',
  choose: 'Choose a history step',
  name: 'Recipe Name',
  nameLabel: 'Recipe name',
  description: 'Description',
  descriptionLabel: 'Recipe description',
  defaultName: 'Recorded History Recipe',
  preview: 'Saved Settings',
  values: 'Saved step settings',
  operation: 'Operation',
  params: 'Parameters',
  opacity: 'Opacity',
  visibility: 'Visibility',
  blendMode: 'Blend Mode',
  notStored: 'Default',
  noOverrides: 'No changed settings',
  unchanged: 'Unchanged',
  visible: 'Visible',
  hidden: 'Hidden',
  omitted: 'Settings not shown use their defaults.',
  blockers: 'Commands Blocking This Recipe',
  chooseRange: 'Pick a first and last step to see what will be saved.',
  blocked: 'Every selected step must be repeatable. Pick a different range to avoid the steps listed below.',
  invalidRange: 'The last step can’t come before the first. Pick them again.',
  endpointLost: 'A step you picked is no longer in History. Pick it again.',
  stale: 'History changed, so this preview is out of date. Choose Review Current History to update it. Your name and description stay.',
  retired: 'This dialog is out of date. Close it and open it again from History.',
  refresh: 'Review Current History',
  close: 'Close',
  save: 'Save Recipe',
  saved: 'Recipe saved on this Mac.',
  check: 'Check Saved Recipe',
  retry: 'Retry This Save',
  unreadable: 'Your recipes can’t be read, so nothing was saved. Fix the storage problem and try again.',
  refused: 'Couldn’t save. Nothing was changed. Try again.',
  drifted: 'Your recipes changed while saving. Nothing was overwritten. Review the recipe and try again.',
  conflict: 'A different recipe now has this ID. Nothing was overwritten. Close this dialog before saving another.',
  rolledBack: 'Couldn’t save. Your recipes are as they were. Retrying won’t make a duplicate.',
  uncertain: 'We couldn’t confirm the save. Check the recipe before retrying; a retry won’t make a duplicate.',
  readable: 'The recipe is saved. Nothing more to do.',
  absent: 'The recipe isn’t in your library. Try the save again; it won’t make a duplicate.',
  attemptBoundary: 'Retry and Check use the recipe as first tried, even if you edit the fields above.',
  replayLayer: 'Replay scope: active layer of each target',
  replayDocument: 'Replay scope: document',
  replayNative: 'Repeats this step as recorded',
} as const;
export function historyRecorderSource(name: string): string { return 'Reviewed document: “' + name + '”'; }
export function historyRecorderCounts(selected: number, emitted: number): string {
  return countNoun(selected, 'step') + ' selected · ' + countNoun(emitted, 'step') + ' to save';
}
export function historyRecorderRangeRow(index: number, label: string): string { return (index + 1).toString() + '. ' + label; }
export function historyRecorderSaved(name: string, id: string, steps: number): string {
  return 'Saved “' + name + '” on this Mac. Recipe ID: “' + id + '” · ' + countNoun(steps, 'step') + '.';
}
export function historyRecorderAttempt(name: string, id: string, steps: number): string {
  return 'Attempted recipe: “' + name + '” · ID: “' + id + '” · ' + countNoun(steps, 'step');
}
