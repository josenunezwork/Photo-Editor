import { byteSizeAndLimit } from '@/lib/shell/byteFormat';
import { countNoun, countText } from '@/lib/shell/copyFormat';

/** Actionable copy for the typed per-document Cloud archive size refusal. */
export function syncArchiveTooLargeErrorText(
  title: string,
  actualBytes: number,
  maxBytes: number,
): string {
  const [size, limit] = byteSizeAndLimit(actualBytes, maxBytes);
  return `“${title}” is too large for Cloud backup (${size}; limit ${limit}). Reduce its size, then try again.`;
}

/** `hasOlderCopy`: the account holds this project from when it was smaller, so only what came later is missing there. */
export function syncTooManyPhotosErrorText(count: number, max: number, hasOlderCopy: boolean): string {
  const missing = hasOlderCopy ? 'newer changes are' : 'it is';
  return `This project has ${countNoun(count, 'photo')}. Cloud backup takes up to ${countText(max)}, so ${missing} not backed up.`;
}

/** The refusals somebody can do something about, or that trying again does not mend. */
const REFUSAL_TEXT: ReadonlyMap<string, string> = new Map([
  ['project_backup_cap_exceeded',
    'Your account holds as many projects as Cloud backup takes. Delete a cloud copy you no longer need, then try again.'],
  ['project_backup_project_id_history_cap_exceeded',
    'Your account has backed up as many different projects as Cloud backup takes. A new project cannot be backed up.'],
  ['project_backup_write_operation_history_cap_exceeded',
    'Your account has made as many backups as Cloud backup takes in 30 days. Try again tomorrow.'],
  ['project_backup_prepared_operation_cap_exceeded',
    'Too many backups are still unfinished. Try again in 15 minutes.'],
]);

/** Words for a refusal the backup service names only in code (`project_backup_…`); null for any other text. */
export function syncRefusalErrorText(serverText: string): string | null {
  if (!serverText.startsWith('project_backup_')) return null;
  return REFUSAL_TEXT.get(serverText) ?? 'The Cloud backup service could not do this. Try again in a few minutes.';
}
