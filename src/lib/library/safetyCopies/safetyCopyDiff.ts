/**
 * Compares a safety copy against another copy or a local project: both whole-project equality (so identical copies from
 * another computer are not flagged as "Another version is here") and a count per kind of what differs. Neither says which
 * side is newer.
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
  readonly product: string;
}

function normalizeText(value: string | undefined): string {
  return value ?? '';
}

/** What was typed about a photo's product. The group's id is named after a photo, so it differs on every computer. */
function productText({ product, productFamily }: Pick<LibraryDocumentRef, 'product' | 'productFamily'>, shot: unknown): string {
  return JSON.stringify([product?.sku, product?.handle, product?.title, product?.imagePosition,
    productFamily?.kind === 'family' ? productFamily.label : productFamily?.kind, shot]);
}

function productListText(sheet: LibraryProject['productSheet'] | undefined): string {
  return JSON.stringify([sheet?.shots?.map(({ id, label }) => [id, label]), (sheet?.products ?? []).map(({ name, code, variant, note }) => [name, code, variant, note])]);
}
const sheetOf = (copy: SafetyCopy) => copy.manifest.project.record?.productSheet as LibraryProject['productSheet'] | undefined;

function sortComparablePhotos(photos: ComparablePhoto[]): ComparablePhoto[] {
  return [...photos].sort((a, b) =>
    a.file.localeCompare(b.file)
    || a.title.localeCompare(b.title)
    || (a.rating ?? 0) - (b.rating ?? 0)
    || (a.flag ?? '').localeCompare(b.flag ?? '')
    || Number(a.edited) - Number(b.edited)
    || a.product.localeCompare(b.product));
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
    product: productText(doc, doc.record?.shot),
  })));
  return JSON.stringify([
    project.name,
    normalizeText(project.notes),
    project.colorTag ?? null,
    normalizedBrief(project.brief),
    normalizedDecisions(project.decisions),
    (project.looks ?? []).map(({ name, text }) => [name, text]),
    project.view ?? null,
    productListText(sheetOf(copy)),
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
    product: productText(ref, ref.shot),
  })));
  return JSON.stringify([
    project.name,
    normalizeText(project.notes),
    project.colorTag ?? null,
    normalizedBrief(project.brief),
    normalizedDecisions(project.decisions),
    (ownCopy?.manifest.project.looks ?? []).map(({ name, text }) => [name, text]),
    ownCopy?.manifest.project.view ?? null,
    productListText(project.productSheet),
    photos,
  ]);
}

export interface SafetyCopyDiff {
  /** Photos whose stored bytes differ. One whose bytes here are not known yet is not counted. */
  readonly edited: number;
  readonly added: number;
  readonly removed: number;
  readonly ratings: number;
  readonly flags: number;
  readonly renamed: number;
  readonly products: number;
  readonly notesChanged: boolean;
  readonly nameChanged: boolean;
  readonly colorTagChanged: boolean;
  readonly detailsChanged: boolean;
}

/** True when a diff has at least one user-visible change. */
export const hasSafetyCopyChanges = (diff: SafetyCopyDiff): boolean => Object.values(diff).some(Boolean);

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

  const count = (differs: (each: (typeof pairs)[number]) => boolean) => pairs.filter(differs).length;
  const edited = count(({ local, incomingPhoto }) => {
    const localFile = localPhotos[local.id]?.file;
    return localFile !== undefined && incomingPhoto !== undefined && localFile !== incomingPhoto.file;
  });
  const ratings = count(({ local, incoming }) => local.rating !== incoming.rating);
  const flags = count(({ local, incoming }) => local.flag !== incoming.flag);
  const renamed = count(({ local, incoming }) => local.title !== incoming.title);
  const products = count(({ local, incoming }) => productText(local, local.shot) !== productText(incoming, incoming.record?.shot));
  const added = copy.manifest.documents.length - matchedIncomingIds.size;
  const removed = localProject.documents.length - matchedLocalIds.size;

  const incomingProject = copy.manifest.project;
  const notesChanged = normalizeText(incomingProject.notes) !== normalizeText(localProject.notes);
  const nameChanged = incomingProject.name !== localProject.name;
  const colorTagChanged = (incomingProject.colorTag ?? undefined) !== (localProject.colorTag ?? undefined);
  const detailsChanged = JSON.stringify([normalizedBrief(incomingProject.brief), normalizedDecisions(incomingProject.decisions)])
    !== JSON.stringify([normalizedBrief(localProject.brief), normalizedDecisions(localProject.decisions)])
    || productListText(sheetOf(copy)) !== productListText(localProject.productSheet)
    || (ownCopy !== undefined && ownCopy !== null && JSON.stringify([incomingProject.looks ?? [], incomingProject.view ?? null])
      !== JSON.stringify([ownCopy.manifest.project.looks ?? [], ownCopy.manifest.project.view ?? null]));

  return { edited, added, removed, ratings, flags, renamed, products, notesChanged, nameChanged, colorTagChanged, detailsChanged };
}

/** Short, plain English list of what differs in another computer's copy (e.g. "1 photo, 2 ratings, notes"). */
export function describeSafetyCopyDiff(diff: SafetyCopyDiff): string {
  const parts: string[] = [];
  if (diff.edited > 0) parts.push(countNoun(diff.edited, 'photo'));
  if (diff.added > 0) parts.push(`${countNoun(diff.added, 'photo')} only there`);
  if (diff.removed > 0) parts.push(`${countNoun(diff.removed, 'photo')} only here`);
  if (diff.ratings > 0) parts.push(countNoun(diff.ratings, 'rating'));
  if (diff.flags > 0) parts.push(countNoun(diff.flags, 'flag'));
  if (diff.renamed > 0) parts.push(countNoun(diff.renamed, 'photo name'));
  if (diff.products > 0) parts.push(`products of ${countNoun(diff.products, 'photo')}`);
  if (diff.notesChanged) parts.push('notes');
  if (diff.colorTagChanged) parts.push('color');
  if (diff.nameChanged) parts.push('project name');
  if (diff.detailsChanged) parts.push('project details');
  return parts.join(', ');
}
