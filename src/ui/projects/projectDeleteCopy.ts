import type { LibraryProject } from '@/lib/library/types';
export function projectDeleteConfirmationBody(project: Pick<LibraryProject, 'name' | 'documents'>): string {
  return `Move “${project.name}” to Recently deleted? You can restore the project, its photos and saved versions for at least 30 days. Original disk files and Cloud backups stay where they are.`;
}
