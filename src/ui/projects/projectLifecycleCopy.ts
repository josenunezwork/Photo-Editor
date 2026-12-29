import { countNoun, countText } from '@/lib/shell/copyFormat';
import { whenFragment } from '@/lib/shell/timeFormat';

const photoCount = (count: number): string => count === 0 ? 'No photos' : countNoun(count, 'photo');

export const PROJECT_LIFECYCLE_COPY = {
  views: 'Project views', active: 'Active', archived: 'Archived', deleted: 'Recently deleted',
  archive: 'Archive Project', unarchive: 'Unarchive', restore: 'Restore',
  undo: 'Undo',
  /** Closes the Undo bar. The project stays where it went, and its list still brings it back. */
  dismissUndo: 'Dismiss',
  archivedNotice: (name: string) => `“${name}” archived`,
  deletedNotice: (name: string) => `“${name}” moved to Recently deleted`,
  deleteProject: 'Delete Project…', deleteTitle: 'Delete Project', deleteConfirm: 'Delete Project',
  retained: 'Deleted projects stay here until you delete them permanently. Restore brings back their photos, edits and saved versions.',
  archivedDescription: 'Archived projects keep their photos, edits and saved versions on this device. Unarchive to return one to Projects.',
  emptyArchived: 'No archived projects', emptyDeleted: 'No recently deleted projects',
  emptyArchivedDescription: 'Projects you archive stay here until you bring them back.',
  emptyDeletedDescription: 'Deleted projects stay here until you delete them permanently.',
  permanent: 'Delete Permanently…', permanentTitle: 'Delete Project Permanently', permanentConfirm: 'Delete Permanently',
  permanentBody: (name: string) => `Permanently delete “${name}”? Everything saved in it is deleted, including photos, edits, saved versions, notes and saved looks. This cannot be undone. Photo files and exports on your computer, other projects and Cloud backups stay where they are.`,
  restoredNotice: (name: string) => `“${name}” is restored and back in Projects.`,
  /** It was archived before it was deleted, so Restore returns it to Archived. */
  restoredArchivedNotice: (name: string) => `“${name}” is restored and back in Archived.`,
  unarchivedNotice: (name: string) => `“${name}” is back in Projects.`,
  nothingToUndo: 'Nothing to undo here.',
  /** What ⌘Z on the list did, and to which project. */
  undoneIn: (name: string, message: string) => `“${name}”: ${message}`,
  goToActive: 'View in Active',
  goToArchived: 'View in Archived',
  find: (view: 'archived' | 'deleted') => view === 'deleted' ? 'Find a recently deleted project' : 'Find an archived project',
  findPlaceholder: 'Find a project…',
  findCount: (shown: number, total: number) => `${countText(shown)} of ${countText(total)} shown`,
  findEmpty: (view: 'archived' | 'deleted', words: string) => view === 'deleted'
    ? `No recently deleted projects match “${words}”.` : `No archived projects match “${words}”.`,
  findClear: 'Clear Search',
  failure: 'The project could not be updated. Try again.',
  photos: photoCount,
  archivedMeta: (count: number, when: string, size: string | null = null) => `${photoCount(count)}${size ? ` · ${size}` : ''} · Archived ${whenFragment(when)}`,
  deletedMeta: (count: number, when: string, size: string | null = null) => `${photoCount(count)}${size ? ` · ${size}` : ''} · Deleted ${whenFragment(when)}`,
  deleting: 'Deleting…',
} as const;
