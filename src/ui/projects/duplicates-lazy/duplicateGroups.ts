import type { LibraryDocumentRef } from '@/lib/library/types';
import { DuplicateSignatureMatcher, type DuplicateSignature } from './duplicateSignatures';

export interface DuplicatePhoto {
  readonly ref: LibraryDocumentRef;
  readonly signature: DuplicateSignature | null;
  readonly exact: string | null;
  readonly fileBytes: number | null;
  readonly notes: readonly string[];
  readonly looks: readonly string[];
  readonly edits: boolean;
}

function keeperOrder(a: DuplicatePhoto, b: DuplicatePhoto): number {
  const marked = (photo: DuplicatePhoto) => Number(!!(photo.looks.length || photo.ref.rating || photo.edits));
  return b.ref.width * b.ref.height - a.ref.width * a.ref.height
    || marked(b) - marked(a) || a.ref.addedAt - b.ref.addedAt || a.ref.id.localeCompare(b.ref.id);
}

export function duplicateExtras(photo: DuplicatePhoto, keeper: DuplicatePhoto) {
  return {
    otherDimensions: photo.ref.width !== keeper.ref.width || photo.ref.height !== keeper.ref.height,
    rating: photo.ref.rating !== undefined && photo.ref.rating !== keeper.ref.rating,
    flag: photo.ref.flag !== undefined && photo.ref.flag !== keeper.ref.flag,
    notes: photo.notes.some(note => !keeper.notes.includes(note)),
    looks: photo.looks.some(look => !keeper.looks.includes(look)),
    edits: photo.ref.id !== keeper.ref.id && photo.edits,
  };
}

export async function groupDuplicates(photos: readonly DuplicatePhoto[], pause: () => Promise<void>): Promise<DuplicatePhoto[][]> {
  const matcher = new DuplicateSignatureMatcher();
  const groups: DuplicatePhoto[][] = [];
  let sliceStart = performance.now();
  for (const photo of [...photos].sort(keeperOrder)) {
    let group: DuplicatePhoto[] | undefined;
    // Every member must match every other member because any of them can become keeper.
    for (const candidates of groups) {
      let matches = true;
      for (const other of candidates) {
        if (performance.now() - sliceStart > 5) {
          await pause();
          sliceStart = performance.now();
        }
        if (!samePhoto(photo, other, matcher)) { matches = false; break; }
      }
      if (matches) { group = candidates; break; }
    }
    if (group) group.push(photo);
    else groups.push([photo]);
  }
  return groups.filter(group => group.length > 1);
}

function samePhoto(a: DuplicatePhoto, b: DuplicatePhoto, matcher: DuplicateSignatureMatcher): boolean {
  if (a.exact && a.exact === b.exact) return true;
  if (!a.signature || !b.signature) return false;
  return matcher.matches(a.signature, b.signature, (a.ref.width / a.ref.height) / (b.ref.width / b.ref.height));
}
