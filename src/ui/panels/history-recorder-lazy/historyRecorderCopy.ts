import { countNoun } from '@/lib/shell/copyFormat';

export const HISTORY_RECORDER_COPY = {
  title: 'Save These Steps as a Recipe…',
  body: 'Review an exact interval of applied History. Unsupported commands block the whole recipe; they are never guessed or omitted.',
  boundary: 'Layer-scoped steps replay on each target’s active layer. Document-scoped adjustments add an adjustment layer. Several tuning commands may emit one step containing their final values. Saving does not queue or run the recipe.',
  libraryBoundary: 'This device’s recipe library uses localStorage. Another window can change it between reads; this save is not a transaction across windows.',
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
  preview: 'Frozen Replay Values',
  values: 'Exact stored step values',
  operation: 'Operation',
  params: 'Parameters',
  opacity: 'Opacity',
  visibility: 'Visibility',
  blendMode: 'Blend Mode',
  notStored: 'Not stored — native default',
  noOverrides: 'No stored parameter overrides',
  unchanged: 'Not stored — unchanged',
  visible: 'Visible',
  hidden: 'Hidden',
  omitted: 'Fields absent from the stored step use the native replay defaults; absence is not an explicit value.',
  blockers: 'Commands Blocking This Recipe',
  chooseRange: 'Choose both endpoints to review a contiguous interval. No preferred interval is selected for you.',
  blocked: 'Every selected command must retain an exact reusable form. Resolve the blockers by choosing the intended interval explicitly.',
  invalidRange: 'Through must follow or equal From. Choose the intended endpoints again.',
  endpointLost: 'A selected endpoint is no longer applied History. Choose that endpoint explicitly; its numeric position has not been substituted.',
  stale: 'The source changed. The frozen preview is unavailable. Review Current History to renew the source while keeping your name, description and surviving endpoint identities.',
  retired: 'This review visit has retired. Close it and open a new review from History.',
  refresh: 'Review Current History',
  close: 'Close',
  save: 'Save Recipe',
  saved: 'The recipe was saved to this device.',
  check: 'Check Saved Recipe',
  retry: 'Retry This Save',
  unreadable: 'The recipe library cannot be read completely. Nothing was appended. Resolve storage access or malformed records before saving.',
  refused: 'The save was not admitted. Nothing was appended. Renew the source review before another explicit save; a retained attempt keeps its ID and content.',
  drifted: 'The recipe library changed before the append. Stored bytes were not rewritten. Review the attempted recipe and explicitly retry when ready.',
  conflict: 'This attempted recipe ID now has different content. Nothing was overwritten. Close this review before starting a different save.',
  rolledBack: 'The recipe could not be saved. The exact previous library bytes were restored. An explicit retry keeps this attempt’s ID and content.',
  uncertain: 'The original save could not be confirmed. Check the exact attempted recipe before retrying; another save will use the same ID and content.',
  readable: 'The exact attempted recipe is readable now. This does not prove the original write completed. No further write is needed while this content is present.',
  absent: 'The attempted recipe is absent from the fully readable library now. This does not prove what happened during the original write. An explicit retry uses the same ID and content.',
  attemptBoundary: 'Retry and Check use this frozen attempted content, including its original name and description, even if you edit the fields above.',
  replayLayer: 'Replay scope: active layer of each target',
  replayDocument: 'Replay scope: document',
  replayNative: 'Replay scope follows this exact native step',
} as const;
export function historyRecorderSource(name: string): string { return 'Reviewed document: “' + name + '”'; }
export function historyRecorderCounts(selected: number, emitted: number): string {
  return countNoun(selected, 'selected command') + ' · ' + countNoun(emitted, 'emitted replay step');
}
export function historyRecorderRangeRow(index: number, label: string): string { return (index + 1).toString() + '. ' + label; }
export function historyRecorderSaved(name: string, id: string, steps: number): string {
  return 'Saved “' + name + '” to this device. Recipe ID: “' + id + '” · ' + countNoun(steps, 'replay step') + '.';
}
export function historyRecorderAttempt(name: string, id: string, steps: number): string {
  return 'Attempted recipe: “' + name + '” · ID: “' + id + '” · ' + countNoun(steps, 'replay step');
}
