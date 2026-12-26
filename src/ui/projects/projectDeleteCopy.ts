import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { countNoun } from '@/lib/shell/copyFormat';
import type { DialogFact } from '@/ui/primitives/dialogParts';
export function projectDeleteConfirmationBody(project: Pick<LibraryProject, 'name' | 'documents'>): string {
  return `Move “${project.name}” to Recently deleted? Its photos, edits and saved versions stay there, and you can restore it, until you delete it permanently. Photo files and exports on your computer and Cloud backups stay where they are.`;
}
/** What Delete Project does and does not touch, as the confirmation's rows (card, project page and Project panel). */
export function PROJECT_DELETE_FACTS(photoCount: number): readonly DialogFact[] {
  return [
    { label: 'Moves to Recently deleted', value: 'Restorable', tone: 'warn' },
    { label: photoCount === 0 ? 'Its notes' : `Its ${countNoun(photoCount, 'photo')}, edits and saved versions`, value: 'Kept until you delete permanently', tone: 'success' },
    { label: 'Photo files and exports on your computer, and Cloud backups', value: 'Untouched', tone: 'success' },
  ];
}
/**
 * Delete Permanently, as rows. Stored pixels another project still uses (a duplicate) survive, and nothing here
 * reaches the Cloud backup, so both are named as untouched.
 */
export function PROJECT_PERMANENT_DELETE_FACTS(photoCount: number): readonly DialogFact[] {
  return [
    { label: photoCount === 0 ? 'The project, its notes and saved looks' : `Its ${countNoun(photoCount, 'photo')}, edits, saved versions, notes and saved looks`, value: 'Deleted', tone: 'danger' },
    // Whether there are any is known only by reading the runs, so the row always shows.
    { label: 'Any runs of this project, even one still working, and their prepared photos', value: 'Deleted', tone: 'danger' },
    { label: 'This cannot be undone', tone: 'warn' },
    { label: 'Photo files and exports on your computer', value: 'Untouched', tone: 'success' },
    { label: 'Other projects and Cloud backups', value: 'Untouched', tone: 'success' },
  ];
}
/**
 * The end of every sentence that asks before removing photos from a project: one photo, a selection, or the rejects.
 * The project's copy may be the only one, so it is named. An imported original stays until the project is deleted for good. Removal advances `updatedAt`, so a backed-up project
 * pushes it: the Cloud copy loses the photos too, and "Cloud backups stay" would be false here.
 */
export function photoRemovalConsequence(project: Pick<LibraryProject, 'name' | 'sync'>): string {
  return removalConsequence('Any saved copy in this project is deleted, with its edits and saved versions.', project);
}
/**
 * The same for one photo, whose kind is known. A linked photo's picture is the person's own file and is never touched; a
 * stored photo's copy here may be the only one. A photo on another device has neither here, so it keeps the shared words.
 */
export function onePhotoRemovalConsequence(photo: Pick<LibraryDocumentRef, 'source'>, project: Pick<LibraryProject, 'name' | 'sync'>): string {
  switch (photo.source.kind) {
    case 'handle':
    case 'folder':
      return removalConsequence('The linked file stays on your device. Any edits and saved versions this project has of it are deleted.', project, false);
    case 'snapshot':
      return removalConsequence('The copy stored in this project is deleted, with its edits and saved versions.', project);
    case 'placeholder':
      return photoRemovalConsequence(project);
  }
}
function removalConsequence(lost: string, project: Pick<LibraryProject, 'sync'>, includeFilesSafe = true): string {
  const cloud = project.sync?.enabled ? ' The next Cloud backup makes the same removal in your account.' : '';
  const filesSafe = includeFilesSafe ? ' Photo files and exports on your computer are not deleted.' : '';
  return `${lost}${cloud} This can’t be undone.${filesSafe}`;
}
