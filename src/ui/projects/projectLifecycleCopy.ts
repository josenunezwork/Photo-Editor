import { countNoun } from '@/lib/shell/copyFormat';
export const PROJECT_LIFECYCLE_COPY = {
  views: 'Project views', active: 'Active', archived: 'Archived', deleted: 'Recently deleted',
  archive: 'Archive Project', unarchive: 'Unarchive', restore: 'Restore',
  undo: 'Undo', deletedNotice: 'Project deleted',
  retained: 'Deleted projects stay here for at least 30 days. Restore brings back their photos and saved versions. Nothing is removed permanently until you choose Delete Permanently.',
  archivedDescription: 'Archived projects stay on this device. Unarchive to return one to Projects.',
  emptyArchived: 'No archived projects', emptyDeleted: 'No recently deleted projects',
  emptyArchivedDescription: 'Projects you archive stay here until you bring them back.',
  emptyDeletedDescription: 'Deleted projects stay here for at least 30 days.',
  permanent: 'Delete Permanently…', permanentTitle: 'Delete Project Permanently', permanentConfirm: 'Delete Permanently',
  permanentBody: (name: string) => `Permanently delete “${name}”, including its stored photos and saved versions? This cannot be undone. Original disk files are never touched.`,
  restoredNotice: (name: string) => `“${name}” is restored and back in Projects.`,
  unarchivedNotice: (name: string) => `“${name}” is back in Projects.`,
  failure: 'The project could not be updated. Try again.',
  photos: (count: number) => countNoun(count, 'photo'),
  deleting: 'Deleting…',
} as const;
