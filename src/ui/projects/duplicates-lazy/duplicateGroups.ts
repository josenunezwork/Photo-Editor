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
  const marked = (photo: DuplicatePhoto) => Number(!!(photo.looks.length || photo.ref.rating || photo.edits
    || photo.notes.length || photo.ref.product || photo.ref.productFamily || photo.ref.shot));
  return b.ref.width * b.ref.height - a.ref.width * a.ref.height
    || marked(b) - marked(a) || a.ref.addedAt - b.ref.addedAt || a.ref.id.localeCompare(b.ref.id);
}

/** The photo carries `value` and the keeper does not carry the same. */
function isOnlyHere(value: unknown, kept: unknown): boolean {
  return value !== undefined && JSON.stringify(value) !== JSON.stringify(kept);
}

/** Each true entry leaves the photo unselected until the person decides. */
export function duplicateExtras(photo: DuplicatePhoto, keeper: DuplicatePhoto) {
  return {
    // Small previews cannot tell "250 ml" from "500 ml" or a retouched photo from its original: only equal content is proof.
    onlyAlike: photo.exact === null || photo.exact !== keeper.exact,
    otherDimensions: photo.ref.width !== keeper.ref.width || photo.ref.height !== keeper.ref.height,
    rating: photo.ref.rating !== undefined && photo.ref.rating !== keeper.ref.rating,
    flag: photo.ref.flag !== undefined && photo.ref.flag !== keeper.ref.flag,
    notes: photo.notes.some(note => !keeper.notes.includes(note)),
    looks: photo.looks.some(look => !keeper.looks.includes(look)),
    edits: photo.ref.id !== keeper.ref.id && photo.edits,
    product: isOnlyHere(photo.ref.product, keeper.ref.product) || isOnlyHere(photo.ref.productFamily, keeper.ref.productFamily),
    shot: isOnlyHere(photo.ref.shot, keeper.ref.shot),
  };
}

interface DuplicateGroupEntry {
  /** Creation order: a photo joins the earliest group it matches, as in a plain first-fit scan. */
  readonly index: number;
  readonly members: DuplicatePhoto[];
  /** Non-null while every member in `members` shares this exact digest. */
  pureExact: string | null;
  /** True only while every member in `members` has a visual signature. */
  allHaveSignature: boolean;
}

function addExactBucket(buckets: Map<string, DuplicateGroupEntry[]>, exact: string, entry: DuplicateGroupEntry): void {
  let list = buckets.get(exact);
  if (!list) {
    list = [];
    buckets.set(exact, list);
  }
  if (!list.includes(entry)) list.push(entry);
}

export async function groupDuplicates(photos: readonly DuplicatePhoto[], pause: () => Promise<void>): Promise<DuplicatePhoto[][]> {
  const matcher = new DuplicateSignatureMatcher();
  const groups: DuplicateGroupEntry[] = [];
  const exactBuckets = new Map<string, DuplicateGroupEntry[]>();
  const signatureGroups: DuplicateGroupEntry[] = [];
  let sliceStart = performance.now();
  for (const photo of [...photos].sort(keeperOrder)) {
    if (performance.now() - sliceStart > 5) {
      await pause();
      sliceStart = performance.now();
    }
    let group: DuplicateGroupEntry | undefined;
    const exactCandidates = photo.exact ? exactBuckets.get(photo.exact) : undefined;
    // Bucket by exact digest first so identical files/snapshots join in O(1) without scanning unrelated groups.
    for (const entry of exactCandidates ?? []) {
      if (group && entry.index > group.index) continue;
      let matches = photo.exact !== null && entry.pureExact === photo.exact;
      if (!matches) {
        matches = true;
        for (const other of entry.members) {
          if (performance.now() - sliceStart > 5) {
            await pause();
            sliceStart = performance.now();
          }
          if (!samePhoto(photo, other, matcher)) { matches = false; break; }
        }
      }
      if (matches) group = entry;
    }
    // Every member must match every other member because any of them can become keeper.
    // A photo without a visual signature cannot match a different exact digest, so skip visual scanning.
    // Groups are scanned in creation order and only until the exact-bucket choice, so the first fit wins.
    if (photo.signature) {
      for (const entry of signatureGroups) {
        if (group && entry.index >= group.index) break;
        if (!entry.allHaveSignature || exactCandidates?.includes(entry)) continue;
        let matches = true;
        for (const other of entry.members) {
          if (performance.now() - sliceStart > 5) {
            await pause();
            sliceStart = performance.now();
          }
          if (!samePhoto(photo, other, matcher)) { matches = false; break; }
        }
        if (matches) { group = entry; break; }
      }
    }
    if (group) {
      group.members.push(photo);
      if (group.pureExact !== photo.exact) group.pureExact = null;
      if (!photo.signature) group.allHaveSignature = false;
      if (photo.exact) addExactBucket(exactBuckets, photo.exact, group);
    } else {
      const created: DuplicateGroupEntry = {
        index: groups.length,
        members: [photo],
        pureExact: photo.exact,
        allHaveSignature: photo.signature !== null,
      };
      groups.push(created);
      if (created.allHaveSignature) signatureGroups.push(created);
      if (photo.exact) addExactBucket(exactBuckets, photo.exact, created);
    }
  }
  return groups.filter(entry => entry.members.length > 1).map(entry => entry.members);
}

function samePhoto(a: DuplicatePhoto, b: DuplicatePhoto, matcher: DuplicateSignatureMatcher): boolean {
  if (a.exact && a.exact === b.exact) return true;
  if (!a.signature || !b.signature) return false;
  return matcher.matches(a.signature, b.signature, (a.ref.width / a.ref.height) / (b.ref.width / b.ref.height));
}
