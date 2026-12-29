/**
 * Compares a safety copy against another copy or a local project: both whole-project equality (so identical copies from
 * another computer are not flagged as "Another version is here") and a per-photo/metadata diff (so changed copies say
 * what differs and can merge only what changed).
 */
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { photoHasOwnEdit } from '@/lib/library/projectPhotoHead';
import type { ProjectArchiveDocumentEntry } from '@/lib/project/projectArchive';
import { countNoun } from '@/lib/shell/copyFormat';
import type { SafetyCopy, SafetyCopyPhoto } from './safetyCopyFolder';

interface ComparablePhoto {
  readonly file: string;
  readonly title: string;
  readonly rating: number | null;
  readonly flag: 'pick' | 'reject' | null;
  readonly edited: boolean;
}

function normalizeText(value: string | undefined): string {
  return value ?? '';
}

function sortComparablePhotos(photos: ComparablePhoto[]): ComparablePhoto[] {
  return [...photos].sort((a, b) =>
    a.file.localeCompare(b.file)
    || a.title.localeCompare(b.title)
    || (a.rating ?? 0) - (b.rating ?? 0)
    || (a.flag ?? '').localeCompare(b.flag ?? '')
    || Number(a.edited) - Number(b.edited));
}

function normalizedDecisions(decisions: readonly { readonly at: number; readonly verdict: string; readonly note: string }[] | undefined) {
  return (decisions ?? []).map(({ at, verdict, note }) => [at, verdict, note]);
}

function normalizedBrief(brief: LibraryProject['brief'] | undefined) {
  return brief ? [brief.objective, brief.keep, brief.avoid, brief.successChecks] : null;
}

/** Canonical signature of a safety copy's meaningful content (independent of minted document ids and timestamps). */
export function copyContentSignature(copy: SafetyCopy): string {
  const { project } = copy.manifest;
  const photos = sortComparablePhotos(copy.manifest.documents.map((doc): ComparablePhoto => ({
    file: copy.photos[doc.id]?.file ?? '',
    title: doc.title,
    rating: doc.rating ?? null,
    flag: doc.flag ?? null,
    edited: doc.edited === true,
  })));
  return JSON.stringify([
    project.name,
    normalizeText(project.notes),
    project.colorTag ?? null,
    normalizedBrief(project.brief),
    normalizedDecisions(project.decisions),
    (project.looks ?? []).map(({ name, text }) => [name, text]),
    project.view ?? null,
    photos,
  ]);
}

/**
 * Canonical signature of a live local project, using its stored copy photos when every document has a known file hash.
 * Falls back to `ownCopy` when present for looks/view that live outside `LibraryProject`.
 */
export function localProjectContentSignature(
  project: LibraryProject,
  localPhotos: Readonly<Record<string, SafetyCopyPhoto>>,
  ownCopy?: SafetyCopy | null,
): string | null {
  if (project.documents.some(ref => localPhotos[ref.id]?.file === undefined)) return null;
  const photos = sortComparablePhotos(project.documents.map((ref): ComparablePhoto => ({
    file: localPhotos[ref.id]!.file,
    title: ref.title,
    rating: ref.rating ?? null,
    flag: ref.flag ?? null,
    edited: photoHasOwnEdit(ref),
  })));
  return JSON.stringify([
    project.name,
    normalizeText(project.notes),
    project.colorTag ?? null,
    normalizedBrief(project.brief),
    normalizedDecisions(project.decisions),
    (ownCopy?.manifest.project.looks ?? []).map(({ name, text }) => [name, text]),
    ownCopy?.manifest.project.view ?? null,
    photos,
  ]);
}

export interface SafetyCopyEditedPhoto {
  readonly localRefId: string;
  readonly incoming: ProjectArchiveDocumentEntry;
  readonly photo: SafetyCopyPhoto;
}

export interface SafetyCopyAddedPhoto {
  readonly incoming: ProjectArchiveDocumentEntry;
  readonly photo: SafetyCopyPhoto;
}

export interface SafetyCopyDiff {
  readonly edited: readonly SafetyCopyEditedPhoto[];
  readonly added: readonly SafetyCopyAddedPhoto[];
  readonly removed: readonly LibraryDocumentRef[];
  readonly ratings: readonly { readonly localRefId: string; readonly rating: number | undefined }[];
  readonly flags: readonly { readonly localRefId: string; readonly flag: 'pick' | 'reject' | undefined }[];
  readonly renamed: readonly { readonly localRefId: string; readonly title: string }[];
  readonly notesChanged: boolean;
  readonly nameChanged: boolean;
  readonly colorTagChanged: boolean;
  readonly detailsChanged: boolean;
}

/** True when a diff has at least one user-visible change. */
export function hasSafetyCopyChanges(diff: SafetyCopyDiff): boolean {
  return diff.edited.length > 0 || diff.added.length > 0 || diff.removed.length > 0
    || diff.ratings.length > 0 || diff.flags.length > 0 || diff.renamed.length > 0
    || diff.notesChanged || diff.nameChanged || diff.colorTagChanged || diff.detailsChanged;
}

/**
 * Matches photos between an incoming safety copy and a local project:
 *   1. exact photo id
 *   2. exact content hash (`file`), 1-to-1
 *   3. exact photo title (case-insensitive fallback), 1-to-1, so an edited photo whose bytes changed still pairs up
 */
export function diffSafetyCopyAgainstProject(
  copy: SafetyCopy,
  localProject: LibraryProject,
  localPhotos: Readonly<Record<string, SafetyCopyPhoto>>,
  ownCopy?: SafetyCopy | null,
): SafetyCopyDiff {
  const localById = new Map(localProject.documents.map(ref => [ref.id, ref]));
  const matchedLocalIds = new Set<string>();
  const matchedIncomingIds = new Set<string>();
  const pairs: { local: LibraryDocumentRef; incoming: ProjectArchiveDocumentEntry; incomingPhoto: SafetyCopyPhoto | undefined }[] = [];

  const pair = (local: LibraryDocumentRef, incoming: ProjectArchiveDocumentEntry) => {
    matchedLocalIds.add(local.id);
    matchedIncomingIds.add(incoming.id);
    pairs.push({ local, incoming, incomingPhoto: copy.photos[incoming.id] });
  };

  // Pass 1: identical id.
  for (const incoming of copy.manifest.documents) {
    const local = localById.get(incoming.id);
    if (local && !matchedLocalIds.has(local.id)) pair(local, incoming);
  }

  // Pass 2: identical content file hash (handles photos brought back with fresh ids).
  const unmatchedByFile = new Map<string, LibraryDocumentRef[]>();
  for (const local of localProject.documents) {
    if (matchedLocalIds.has(local.id)) continue;
    const file = localPhotos[local.id]?.file;
    if (!file) continue;
    const bucket = unmatchedByFile.get(file) ?? [];
    bucket.push(local);
    unmatchedByFile.set(file, bucket);
  }
  for (const incoming of copy.manifest.documents) {
    if (matchedIncomingIds.has(incoming.id)) continue;
    const file = copy.photos[incoming.id]?.file;
    if (!file) continue;
    const bucket = unmatchedByFile.get(file);
    if (!bucket?.length) continue;
    // Prefer same title when duplicate photos share bytes.
    const sameTitle = bucket.findIndex(candidate => candidate.title === incoming.title);
    const local = bucket.splice(sameTitle >= 0 ? sameTitle : 0, 1)[0]!;
    pair(local, incoming);
  }

  // Pass 3: identical title (catches photos edited on the other computer, whose bytes changed).
  const unmatchedByTitle = new Map<string, LibraryDocumentRef[]>();
  for (const local of localProject.documents) {
    if (matchedLocalIds.has(local.id)) continue;
    const key = local.title.trim().toLowerCase();
    const bucket = unmatchedByTitle.get(key) ?? [];
    bucket.push(local);
    unmatchedByTitle.set(key, bucket);
  }
  for (const incoming of copy.manifest.documents) {
    if (matchedIncomingIds.has(incoming.id)) continue;
    const key = incoming.title.trim().toLowerCase();
    const bucket = unmatchedByTitle.get(key);
    if (!bucket?.length) continue;
    const exact = bucket.findIndex(candidate => candidate.title === incoming.title);
    const local = bucket.splice(exact >= 0 ? exact : 0, 1)[0]!;
    pair(local, incoming);
  }

  const edited: SafetyCopyEditedPhoto[] = [];
  const ratings: { localRefId: string; rating: number | undefined }[] = [];
  const flags: { localRefId: string; flag: 'pick' | 'reject' | undefined }[] = [];
  const renamed: { localRefId: string; title: string }[] = [];

  for (const { local, incoming, incomingPhoto } of pairs) {
    const localFile = localPhotos[local.id]?.file;
    if (incomingPhoto && localFile !== incomingPhoto.file) {
      edited.push({ localRefId: local.id, incoming, photo: incomingPhoto });
    }
    if ((local.rating ?? undefined) !== (incoming.rating ?? undefined)) {
      ratings.push({ localRefId: local.id, rating: incoming.rating });
    }
    if ((local.flag ?? undefined) !== (incoming.flag ?? undefined)) {
      flags.push({ localRefId: local.id, flag: incoming.flag });
    }
    if (local.title !== incoming.title) {
      renamed.push({ localRefId: local.id, title: incoming.title });
    }
  }

  const added: SafetyCopyAddedPhoto[] = [];
  for (const incoming of copy.manifest.documents) {
    if (matchedIncomingIds.has(incoming.id)) continue;
    const photo = copy.photos[incoming.id];
    if (photo) added.push({ incoming, photo });
  }
  const removed = localProject.documents.filter(local => !matchedLocalIds.has(local.id));

  const incomingProject = copy.manifest.project;
  const notesChanged = normalizeText(incomingProject.notes) !== normalizeText(localProject.notes);
  const nameChanged = incomingProject.name !== localProject.name;
  const colorTagChanged = (incomingProject.colorTag ?? undefined) !== (localProject.colorTag ?? undefined);
  const detailsChanged = JSON.stringify([normalizedBrief(incomingProject.brief), normalizedDecisions(incomingProject.decisions)])
    !== JSON.stringify([normalizedBrief(localProject.brief), normalizedDecisions(localProject.decisions)])
    || (ownCopy !== undefined && ownCopy !== null && JSON.stringify([incomingProject.looks ?? [], incomingProject.view ?? null])
      !== JSON.stringify([ownCopy.manifest.project.looks ?? [], ownCopy.manifest.project.view ?? null]));

  return { edited, added, removed, ratings, flags, renamed, notesChanged, nameChanged, colorTagChanged, detailsChanged };
}

/** Short, plain English summary of what differs in another computer's copy (e.g. "1 photo edited, 2 ratings, notes"). */
export function describeSafetyCopyDiff(diff: SafetyCopyDiff): string {
  const parts: string[] = [];
  if (diff.edited.length > 0) parts.push(`${countNoun(diff.edited.length, 'photo')} edited`);
  if (diff.added.length > 0) parts.push(`${countNoun(diff.added.length, 'new photo')}`);
  if (diff.removed.length > 0) parts.push(`${countNoun(diff.removed.length, 'photo')} removed`);
  if (diff.ratings.length > 0) parts.push(countNoun(diff.ratings.length, 'rating'));
  if (diff.flags.length > 0) parts.push(countNoun(diff.flags.length, 'flag'));
  if (diff.renamed.length > 0) parts.push(`${countNoun(diff.renamed.length, 'photo')} renamed`);
  if (diff.notesChanged) parts.push('notes');
  if (diff.colorTagChanged) parts.push('color');
  if (diff.nameChanged) parts.push('project name');
  if (diff.detailsChanged) parts.push('project details');
  return parts.join(', ');
}
