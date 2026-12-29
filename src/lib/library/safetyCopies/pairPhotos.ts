/** Finds the photos of a copy again in a project here. Ids are new on every computer; the photo's file is not. */
import type { SafetyCopyPhoto } from './safetyCopyFolder';

export interface PhotoToPair { readonly id: string; readonly title: string; readonly file: string | null; readonly past?: readonly string[] | undefined }

export function photosToPair(documents: readonly { readonly id: string; readonly title: string }[], photos: Readonly<Record<string, SafetyCopyPhoto>>): PhotoToPair[] {
  return documents.map(({ id, title }) => ({ id, title, file: photos[id]?.file ?? null, past: photos[id]?.past }));
}

/**
 * For each id of `theirs` the photo here that it is: the same file first, then a file one of them had earlier, then a
 * title that only one photo on each side has. Each photo here is given once.
 */
export function pairPhotos(theirs: readonly PhotoToPair[], ours: readonly PhotoToPair[]): Map<string, PhotoToPair> {
  const pairs = new Map<string, PhotoToPair>();
  const free = new Set(ours);
  const pairWhere = (fits: (their: PhotoToPair, our: PhotoToPair) => boolean) => {
    for (const their of theirs) {
      if (pairs.has(their.id)) continue;
      const found = [...free].filter(our => fits(their, our));
      const our = found.find(({ title }) => title === their.title) ?? found[0];
      if (our) { pairs.set(their.id, our); free.delete(our); }
    }
  };
  pairWhere((their, our) => their.file !== null && their.file === our.file);
  pairWhere((their, our) => (our.file !== null && their.past?.includes(our.file) === true) || (their.file !== null && our.past?.includes(their.file) === true));
  const isOnly = (list: readonly PhotoToPair[], title: string) => list.filter(photo => photo.title === title).length === 1;
  pairWhere((their, our) => their.title === our.title && isOnly(theirs, their.title) && isOnly(ours, our.title));
  return pairs;
}
