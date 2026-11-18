import { countNoun } from '@/lib/shell/copyFormat';
import type { ProjectImportResult, ProjectImportRoute } from './projectImportResultModel';

export const PROJECT_IMPORT_RESULT_COPY = {
  title: 'Import Results',
  description: 'Photos added to your project and any files that need attention.',
  review: 'View Import Results…', close: 'Close', dismiss: 'Dismiss Result', cancel: 'Cancel Review',
  chooseResult: 'Import result',
  resultOption: (result: ProjectImportResult) => `${result.id} · ${PROJECT_IMPORT_RESULT_COPY.notice(result)}`,
  loading: 'Loading import results…', loadingUpgrade: 'Loading matching photos…', unavailable: 'Import results could not be opened. The retained result is still available; review it again when the optional view can load.',
  keepSeparate: 'Keep Separate', undoReplace: 'Undo Replace', undoingReplace: 'Undoing…',
  undoLifetime: 'Undo is available until you leave this page',
  replacingStatus: (done: number, total: number, stopping: boolean) =>
    stopping
      ? `Stopping after the current photo (${done.toLocaleString()} of ${total.toLocaleString()})…`
      : `Replacing ${done.toLocaleString()} of ${total.toLocaleString()}…`,
  details: 'Details', resolved: 'Files found', added: 'Photos added', skipped: 'Skipped', tail: 'Not added',
  unknown: 'Unknown', returned: 'Photos added', stopped: 'Import stopped', incomplete: 'Import interrupted',
  filename: 'Filename', outcome: 'Result', reason: 'Reason',
  skipRow: 'Skipped', tailRow: 'Not attempted', noReason: 'The importer did not attempt this input.',
  noRows: 'No files need attention.',
  incompleteBody: 'Import was interrupted. Some photos may have been added. Check the project before adding the same files again.',
  evidence: 'Reported additions are the importer’s count, not confirmation of durable writes. A skipped input may still have written data before its diagnostic was returned.',
  scope: 'Resolved sources do not inventory every excluded, unreadable, unsupported or depth-limited folder entry.',
  recovery: 'Inspect the project before explicitly choosing files again with Add Files. Repeated selection may create duplicates; filenames do not identify safe retry targets.',
  retention: 'Your latest import results are available here during this visit.',
  previous: 'Previous Page', next: 'Next Page', pagination: 'Import result pages',
  beforeAdding: 'Stopped during preparation before the importer started.',
  preparationFailed: 'The files could not be prepared.',
  importFailed: 'Import was interrupted.',
  noSources: 'No supported photos were found.',
  notice: (result: ProjectImportResult): string => `“${result.projectName.text}” · ${PROJECT_IMPORT_RESULT_COPY.route(result.route)} · ${result.kind === 'incomplete' ? PROJECT_IMPORT_RESULT_COPY.incomplete : result.stopped ? PROJECT_IMPORT_RESULT_COPY.stopped : PROJECT_IMPORT_RESULT_COPY.returned}`,
  route: (route: ProjectImportRoute): string => ({ files: 'Files', folder: 'Folder', 'detail-drop': 'Dropped photos', 'card-drop': 'Dropped photos' })[route],
  count: (value: number | null): string => value === null ? PROJECT_IMPORT_RESULT_COPY.unknown : value.toLocaleString(),
  summary: (result: ProjectImportResult): string => result.kind === 'incomplete' ? PROJECT_IMPORT_RESULT_COPY.incompleteBody
    : `Added ${countNoun(result.reportedAdded ?? 0, 'photo')}${result.skipped ? ` · ${result.skipped} skipped` : ''}${result.unattempted ? ` · ${result.unattempted} not added` : ''}`,
  omitted: (skips: number, tail: number) => `${countNoun(skips, 'skip diagnostic')} and ${countNoun(tail, 'unattempted filename')} omitted from this bounded result.`,
  truncated: (fields: number) => `${countNoun(fields, 'retained text field')} shortened to the display limit; an ellipsis marks each shortened value.`,
  page: (page: number, pages: number) => `Page ${page.toString()} of ${pages.toString()}`,
} as const;
