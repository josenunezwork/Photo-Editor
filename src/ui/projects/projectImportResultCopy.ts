import { countNoun } from '@/lib/shell/copyFormat';
import type { ProjectImportResult, ProjectImportRoute } from './projectImportResultModel';

export function importResultHasDiagnostics(result: ProjectImportResult): boolean {
  return result.kind !== 'returned'
    || result.stopped
    || result.scanLimitReached
    || (result.folderNotes?.length ?? 0) > 0
    || (result.skipped ?? 0) > 0
    || (result.unattempted ?? 0) > 0
    || (result.alreadyInProject ?? 0) > 0;
}

export function isCleanImportResult(result: ProjectImportResult): boolean {
  return !importResultHasDiagnostics(result) && !result.upgrade;
}

/** Reasons named in the summary itself; the rest are one click away in Import Results. */
const SHOWN_SKIP_REASONS = 3;

export const PROJECT_IMPORT_RESULT_COPY = {
  title: 'Import Results',
  description: 'Photos added to your project and any files that need attention.',
  review: 'View Import Results…', close: 'Close', done: 'Done', dismiss: 'Dismiss Result', cancel: 'Cancel Review',
  showNewPhotos: 'Show New Photos',
  chooseResult: 'Import result',
  /** One line per reason files were skipped, then what the folder scan left out. */
  why: (result: ProjectImportResult): readonly string[] => {
    const reasons = result.skipReasons ?? [];
    const lines = reasons.slice(0, SHOWN_SKIP_REASONS).map(entry => `${entry.name ?? countNoun(entry.count, 'file')}: ${entry.reason}`);
    const rest = reasons.slice(SHOWN_SKIP_REASONS).reduce((sum, entry) => sum + entry.count, 0);
    if (rest > 0) lines.push(`${countNoun(rest, 'more file')} skipped for other reasons`);
    // “Import interrupted.” is already the lead.
    const failure = result.failure && result.failure.text !== PROJECT_IMPORT_RESULT_COPY.importFailed ? [result.failure.text] : [];
    return [...failure, ...lines, ...(result.folderNotes ?? [])];
  },
  attentionHeading: 'Files needing attention',
  moreFiles: (count: number) => countNoun(count, 'more file'),
  subtitleContext: (result: ProjectImportResult) => `“${result.projectName.text}” · ${PROJECT_IMPORT_RESULT_COPY.route(result.route)}`,
  resultOption: (result: ProjectImportResult) => `${result.id} · ${PROJECT_IMPORT_RESULT_COPY.notice(result)}`,
  loading: 'Loading import results…', loadingUpgrade: 'Loading matching photos…', unavailable: 'Import results could not open. They are still here; choose View Import Results… to try again.',
  details: 'Details', resolved: 'Files found', added: 'Photos added', skipped: 'Skipped', tail: 'Not reached',
  unknown: 'Unknown', returned: 'Photos added', replacedStatus: 'Photos replaced', undoneStatus: 'Replace undone', alreadyInProjectStatus: 'Already in project', stopped: 'Import stopped', incomplete: 'Import interrupted',
  filename: 'Filename', outcome: 'Result', reason: 'Reason',
  skipRow: 'Skipped', tailRow: 'Not reached', noReason: 'Stopped before reaching this file.',
  noRows: 'No files need attention.',
  incompleteBody: 'Import was interrupted. Some photos may have been added. Check the project before adding the same files again.',
  evidence: 'Check the project to see which photos were added. A skipped file can leave part of a photo behind.',
  scope: 'Only files checked within the folder scan limit are listed here; deeper subfolders or excluded files are not counted.',
  recovery: 'Before adding the same files again, check the project. Adding them twice makes duplicates.',
  retention: 'Your latest import results are available here during this visit.',
  previous: 'Previous Page', next: 'Next Page', pagination: 'Import result pages',
  beforeAdding: 'Stopped before any photos were added.',
  preparationFailed: 'The files could not be prepared, so no photos were added. Check the files and try importing again.',
  importFailed: 'Import was interrupted.',
  noSources: 'No supported photos were found.',
  alreadyInProject: (count: number): string =>
    `${countNoun(count, 'photo')} ${count === 1 ? 'is' : 'are'} already in this project.`,
  banner: (result: ProjectImportResult): string => {
    const name = `“${result.projectName.text}”`;
    if (result.kind === 'incomplete') {
      if (result.stopped) return `${PROJECT_IMPORT_RESULT_COPY.stopped} for ${name}`;
      return result.resolvedTotal === 0 ? `No photos added to ${name}` : `${PROJECT_IMPORT_RESULT_COPY.incomplete} · ${name}`;
    }
    const replacedCount = result.upgrade?.phase === 'replaced' ? result.upgrade.replacedCount : 0;
    const rawAdded = result.reportedAdded ?? 0;
    const added = replacedCount > 0 ? Math.max(0, rawAdded - replacedCount) : rawAdded;
    const already = result.alreadyInProject ?? 0;
    const diagnostics: string[] = [];
    let lead: string;
    if (result.upgrade?.phase === 'replaced' && replacedCount > 0) {
      lead = `Replaced ${countNoun(replacedCount, 'photo')} in ${name}`;
      if (added > 0) diagnostics.push(`Added ${countNoun(added, 'photo')}`);
      if (result.stopped) diagnostics.push(PROJECT_IMPORT_RESULT_COPY.stopped);
      if (already > 0) diagnostics.push(`${already} already in project`);
    } else if (result.upgrade?.phase === 'undone') {
      lead = `${PROJECT_IMPORT_RESULT_COPY.undoneStatus} in ${name}`;
      if (result.stopped) diagnostics.push(PROJECT_IMPORT_RESULT_COPY.stopped);
      if (already > 0) diagnostics.push(`${already} already in project`);
    } else if (added === 0 && already > 0) {
      lead = `${countNoun(already, 'photo')} ${already === 1 ? 'is' : 'are'} already in ${name}`;
      if (result.stopped) diagnostics.push(PROJECT_IMPORT_RESULT_COPY.stopped);
    } else if (added === 0 && (result.stopped || result.skipped || result.unattempted)) {
      lead = result.stopped ? `${PROJECT_IMPORT_RESULT_COPY.stopped} for ${name}` : `No photos added to ${name}`;
    } else {
      lead = `Added ${countNoun(added, 'photo')} to ${name}`;
      if (result.stopped) diagnostics.push(PROJECT_IMPORT_RESULT_COPY.stopped);
      if (already > 0) diagnostics.push(`${already} already in project`);
    }
    if (result.skipped) diagnostics.push(`${result.skipped} skipped`);
    if (result.unattempted) diagnostics.push(`${result.unattempted} not added`);
    return diagnostics.length ? `${lead} · ${diagnostics.join(' · ')}` : lead;
  },
  notice: (result: ProjectImportResult): string => {
    const status = result.kind === 'incomplete'
      ? PROJECT_IMPORT_RESULT_COPY.incomplete
      : result.upgrade?.phase === 'replaced' && result.upgrade.replacedCount > 0
        ? PROJECT_IMPORT_RESULT_COPY.replacedStatus
        : result.upgrade?.phase === 'undone'
          ? PROJECT_IMPORT_RESULT_COPY.undoneStatus
          : result.stopped
            ? PROJECT_IMPORT_RESULT_COPY.stopped
            : (result.reportedAdded ?? 0) === 0 && (result.alreadyInProject ?? 0) > 0
              ? PROJECT_IMPORT_RESULT_COPY.alreadyInProjectStatus
              : PROJECT_IMPORT_RESULT_COPY.returned;
    return `“${result.projectName.text}” · ${PROJECT_IMPORT_RESULT_COPY.route(result.route)} · ${status}`;
  },
  route: (route: ProjectImportRoute): string => ({ files: 'Files', folder: 'Folder', 'detail-drop': 'Dropped photos', 'card-drop': 'Dropped photos' })[route],
  count: (value: number | null): string => value === null ? PROJECT_IMPORT_RESULT_COPY.unknown : value.toLocaleString(),
  summary: (result: ProjectImportResult): string => {
    if (result.kind === 'incomplete') return PROJECT_IMPORT_RESULT_COPY.incompleteBody;
    const replacedCount = result.upgrade?.phase === 'replaced' ? result.upgrade.replacedCount : 0;
    const rawAdded = result.reportedAdded ?? 0;
    const added = replacedCount > 0 ? Math.max(0, rawAdded - replacedCount) : rawAdded;
    const already = result.alreadyInProject ?? 0;
    const parts: string[] = [];
    if (result.upgrade?.phase === 'undone') {
      if (already > 0) parts.push(PROJECT_IMPORT_RESULT_COPY.alreadyInProject(already));
      if (result.skipped) parts.push(`${result.skipped} skipped`);
      if (result.unattempted) parts.push(`${result.unattempted} not added`);
      return parts.join(' · ');
    }
    if (added > 0 || (replacedCount === 0 && already === 0 && !result.skipped && !result.unattempted)) {
      parts.push(`Added ${countNoun(added, 'photo')}`);
    }
    if (already > 0) parts.push(PROJECT_IMPORT_RESULT_COPY.alreadyInProject(already));
    if (result.skipped) parts.push(`${result.skipped} skipped`);
    if (result.unattempted) parts.push(`${result.unattempted} not added`);
    return parts.join(' · ');
  },
  omitted: (skips: number, tail: number) => {
    const parts: string[] = [];
    if (skips > 0) parts.push(countNoun(skips, 'more skipped', 'more skipped'));
    if (tail > 0) parts.push(countNoun(tail, 'more not reached', 'more not reached'));
    return parts.length > 0
      ? `Showing the first files only. Not listed: ${parts.join(' and ')}.`
      : 'Showing the first files only.';
  },
  truncated: (fields: number) => `${countNoun(fields, 'long name or reason', 'long names or reasons')} shortened with “…” to fit.`,
  page: (page: number, pages: number) => `Page ${page.toString()} of ${pages.toString()}`,
} as const;
