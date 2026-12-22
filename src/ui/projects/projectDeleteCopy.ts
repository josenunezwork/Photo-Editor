import type { LibraryProject } from '@/lib/library/types';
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
    { label: photoCount === 0 ? 'The project and its notes' : `Its ${countNoun(photoCount, 'photo')}, edits, saved versions and notes`, value: 'Deleted', tone: 'danger' },
    { label: 'This cannot be undone', tone: 'warn' },
    { label: 'Photo files and exports on your computer', value: 'Untouched', tone: 'success' },
    { label: 'Other projects and Cloud backups', value: 'Untouched', tone: 'success' },
  ];
}
/** The end of every sentence that asks before removing photos from a project: one photo, a selection, or the rejects. */
export function photoRemovalConsequence(photoCount: number): string {
  const edits = photoCount === 1 ? 'Its edits' : 'Their edits';
  return `${edits} and saved versions in this project are deleted too. This can’t be undone. Photo files and exports on your computer are not deleted.`;
}
