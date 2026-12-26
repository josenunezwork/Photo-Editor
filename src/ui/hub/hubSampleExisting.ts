import type { LibraryProject } from '@/lib/library/types';
import { DRAWN_SAMPLE_PRODUCTS, SAMPLE_PRODUCTS, type SampleProductSet } from './hubSampleProductNames';

const photoName = (name: string) => name.replace(/\.jpe?g$/iu, '');

/**
 * A sample carries no mark of its own, so it is known by its name and by holding only its set's photos: a person's own
 * folder of that name, or a sample they renamed or added photos to, is theirs.
 */
const holdsOnly = (set: SampleProductSet, { name, documents }: LibraryProject) => name === set.name && documents.length > 0
  && documents.every(photo => set.files.some(file => photoName(file) === photoName(photo.title)));

/** The sample project already on this device, or null. */
export function existingSampleProject(projects: readonly LibraryProject[]): LibraryProject | null {
  return projects.find(project => project.archivedAt === undefined && project.deletedAt === undefined && holdsOnly(SAMPLE_PRODUCTS, project)) ?? null;
}

/** Whether a project is a sample and not the person's own work, so that Start does not list it. The drawn set counts too. */
export const isSampleProject = (project: LibraryProject): boolean => holdsOnly(SAMPLE_PRODUCTS, project) || holdsOnly(DRAWN_SAMPLE_PRODUCTS, project);
