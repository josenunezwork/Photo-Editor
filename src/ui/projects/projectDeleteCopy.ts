import type { LibraryProject } from '@/lib/library/types';
import { countNoun } from '@/lib/shell/copyFormat';
import type { DialogFact } from '@/ui/primitives/dialogParts';
export function projectDeleteConfirmationBody(project: Pick<LibraryProject, 'name' | 'documents'>): string {
  return `Move “${project.name}” to Recently deleted? You can restore it from there. Original files on disk and Cloud backups stay where they are.`;
}
/** What Delete Project does and does not touch, as the confirmation's rows (card and project page). */
export function PROJECT_DELETE_FACTS(photoCount: number): readonly DialogFact[] {
  return [
    { label: 'Moves to Recently deleted', value: 'Restorable', tone: 'warn' },
    { label: photoCount === 0 ? 'Saved versions' : `Its ${countNoun(photoCount, 'photo')} and saved versions`, value: 'Kept until you delete permanently', tone: 'success' },
    { label: 'Original files on disk and Cloud backups', value: 'Untouched', tone: 'success' },
  ];
}
