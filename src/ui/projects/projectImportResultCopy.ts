import { countNoun } from '@/lib/shell/copyFormat';
import type { ProjectImportResult, ProjectImportRoute } from './projectImportResultModel';

export const PROJECT_IMPORT_RESULT_COPY = {
  title: 'Import Results',
  description: 'These results describe the resolved inputs passed to the importer during this Projects visit.',
  review: 'Review Import Results…', close: 'Close', dismiss: 'Dismiss Result', cancel: 'Cancel Review',
  loading: 'Loading import results…', unavailable: 'Import results could not be opened. The retained result is still available; review it again when the optional view can load.',
  resolved: 'Resolved Sources', added: 'Reported Additions', skipped: 'Attempted Skips', tail: 'Not Attempted',
  unknown: 'Unknown', returned: 'Importer returned', stopped: 'Import stopped', incomplete: 'Incomplete Result',
  filename: 'Filename', outcome: 'Importer Outcome', reason: 'Reported Reason',
  skipRow: 'Skipped', tailRow: 'Not attempted', noReason: 'The importer did not attempt this input.',
  noRows: 'No diagnostic rows were reported for these resolved inputs.',
  incompleteBody: 'The request did not return an import summary. Per-file outcomes and an unattempted tail are unknown; an operation may have written before failing.',
  evidence: 'Reported additions are the importer’s count, not confirmation of durable writes. A skipped input may still have written data before its diagnostic was returned.',
  scope: 'Resolved sources do not inventory every excluded, unreadable, unsupported or depth-limited folder entry.',
  recovery: 'Inspect the project before explicitly choosing files again with Add Files. Repeated selection may create duplicates; filenames do not identify safe retry targets.',
  retention: 'The latest four results remain available in this Projects visit. Older results are replaced when another import settles.',
  previous: 'Previous Page', next: 'Next Page', pagination: 'Import diagnostic pages',
  beforeAdding: 'Stopped during preparation before the importer started.',
  preparationFailed: 'Source preparation did not complete.',
  importFailed: 'The import did not return a summary.',
  noSources: 'No supported sources were resolved for import.',
  notice: (result: ProjectImportResult): string => `“${result.projectName.text}” · ${PROJECT_IMPORT_RESULT_COPY.route(result.route)} · ${result.kind === 'incomplete' ? PROJECT_IMPORT_RESULT_COPY.incomplete : result.stopped ? PROJECT_IMPORT_RESULT_COPY.stopped : PROJECT_IMPORT_RESULT_COPY.returned}`,
  route: (route: ProjectImportRoute): string => ({ files: 'Add Files', folder: 'Add Folder', 'detail-drop': 'Project Detail Drop', 'card-drop': 'Project Card Drop' })[route],
  count: (value: number | null): string => value === null ? PROJECT_IMPORT_RESULT_COPY.unknown : countNoun(value, 'input'),
  summary: (result: ProjectImportResult): string => result.kind === 'incomplete' ? PROJECT_IMPORT_RESULT_COPY.incompleteBody
    : `${countNoun(result.reportedAdded ?? 0, 'reported addition')} · ${countNoun(result.skipped ?? 0, 'attempted skip')} · ${countNoun(result.unattempted ?? 0, 'unattempted input')}`,
  omitted: (skips: number, tail: number) => `${countNoun(skips, 'skip diagnostic')} and ${countNoun(tail, 'unattempted filename')} omitted from this bounded result.`,
  truncated: (fields: number) => `${countNoun(fields, 'retained text field')} shortened to the display limit; an ellipsis marks each shortened value.`,
  page: (page: number, pages: number) => `Page ${page.toString()} of ${pages.toString()}`,
} as const;
