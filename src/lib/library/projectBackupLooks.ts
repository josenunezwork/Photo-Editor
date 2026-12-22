/**
 * Looks that came back with a project backup, waiting in this browser until the person tries them on the project's own
 * photos. A look is saved to a project only with proof from that project's samples, and a backup file carries none, so
 * these are kept beside the project and offered in Looks, never listed as saved looks and never able to run by themselves.
 *
 * One bounded row per project, read look by look. `removeProjectDeviceLeftovers` deletes it with its project.
 */

import { isRecord } from '@/lib/guards';
import { looksWithinArchiveLimits, type ProjectArchiveLook } from '@/lib/project/projectArchiveDetails';

export const PROJECT_BACKUP_LOOKS_PREFIX = 'gimpshop.projectBackupLooks.v1:';
const SCHEMA = 'gimpshop-project-backup-looks-v1';

export function readProjectBackupLooks(projectId: string): readonly ProjectArchiveLook[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(PROJECT_BACKUP_LOOKS_PREFIX + projectId) ?? 'null');
    if (!isRecord(stored) || stored.schema !== SCHEMA || !Array.isArray(stored.looks)) return [];
    return looksWithinArchiveLimits(stored.looks.filter((row): row is ProjectArchiveLook => isRecord(row)
      && typeof row.name === 'string' && typeof row.text === 'string')).kept;
  } catch {
    return [];
  }
}

/** False when the browser refused the write. */
export function writeProjectBackupLooks(projectId: string, looks: readonly ProjectArchiveLook[]): boolean {
  try {
    localStorage.setItem(PROJECT_BACKUP_LOOKS_PREFIX + projectId, JSON.stringify({ schema: SCHEMA, looks }));
    return true;
  } catch {
    return false;
  }
}
