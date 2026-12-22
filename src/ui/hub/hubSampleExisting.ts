import type { LibraryProject } from '@/lib/library/types';
import { SAMPLE_PRODUCT_FOLDER_NAME, SAMPLE_PRODUCT_SPECS } from './hubSampleProductSpecs';

const photoName = (name: string) => name.replace(/\.jpe?g$/iu, '');

/**
 * The sample project already on this device, or null. It carries no mark of its own, so it is known by its name and by
 * holding only the drawn photos: a person's own "Sample products" folder, or a sample they renamed or added photos to,
 * is theirs and is never opened in its place.
 */
export function existingSampleProject(projects: readonly LibraryProject[]): LibraryProject | null {
  return projects.find(project => project.name === SAMPLE_PRODUCT_FOLDER_NAME
    && project.archivedAt === undefined && project.deletedAt === undefined && project.documents.length > 0
    && project.documents.every(photo => SAMPLE_PRODUCT_SPECS.some(spec => photoName(spec.file) === photoName(photo.title)))) ?? null;
}
