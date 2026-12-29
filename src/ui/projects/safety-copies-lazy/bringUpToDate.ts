/**
 * Lays a later state of a project on the project that is here. The project stays the same one, so its film, pin, versions,
 * exports and runs stay with it. Only what differs between the two copies changes; a replaced photo becomes a version of
 * itself, and a photo that the copy no longer has stays. Everything is read first and written in one transaction, so a
 * stop at any point leaves the project as it was.
 */
import { MAX_DOCUMENT_VERSIONS, mutateProjectTileReferences } from '@/lib/library/libraryDb';
import { linkedFileFacts } from '@/lib/library/linkedSource';
import { readProjectBackupLooks, writeProjectBackupLooks } from '@/lib/library/projectBackupLooks';
import { contentHash, pastWith } from '@/lib/library/safetyCopies/copyContent';
import { photoKey, type CopiedProject } from '@/lib/library/safetyCopies/copyProject';
import { pairPhotos, photosToPair } from '@/lib/library/safetyCopies/pairPhotos';
import type { SafetyCopy, SafetyCopyFolder } from '@/lib/library/safetyCopies/safetyCopyFolder';
import type { LibraryDocumentRef, LibraryDocumentVersion, LibraryProject, LibraryProjectDecisionV1 } from '@/lib/library/types';
import type { ImportProjectArchiveResult } from '@/lib/project/projectArchive';
import { remapProductFamily } from '@/lib/project/projectArchiveDetails';
import { remapArchiveRecord } from '@/lib/project/projectArchiveRecord';
import { createId } from '@/model/Layer';
import { useLibraryStore } from '@/state/libraryStore';
import { saveRestoredProjectDetails } from '@/ui/projects/projectBackupDetails';
import { foundIn, importFromCopy } from './bringBackProject';
import type { FoundProject } from './ownThingsHere';

type Entry = SafetyCopy['manifest']['documents'][number];
type Fields = Readonly<Record<string, unknown>>;

export interface BroughtUpToDate {
  readonly result: ImportProjectArchiveResult;
  /** Null when a photo of the copy could not be read: then nothing here was changed. */
  readonly known: CopiedProject | null;
  readonly found: FoundProject;
  /** Photos that the later state no longer has. They stay here. */
  readonly onlyHere: readonly string[];
}

const isSame = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** What the person says about a photo, by the name of its field here. */
function fieldsOf({ title, rating, flag, product, productFamily, record }: Entry, ids: ReadonlyMap<string, string>): Fields {
  const { editedBefore: _editedBefore, ...rest } = record ? remapArchiveRecord(record, ids) as Record<string, unknown> : {};
  return { ...rest, title, rating, flag, product, productFamily: productFamily && remapProductFamily(productFamily, ids) };
}

/** `target` with every field that differs between the two states; a field the later one lacks is taken out. */
function withChanges<T extends object>(target: T, before: Fields, after: Fields): T {
  const next = { ...target } as Record<string, unknown>;
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (isSame(before[key], after[key])) continue;
    if (after[key] === undefined) delete next[key]; else next[key] = after[key];
  }
  return next as T;
}

const mayTakeHead = (ref: LibraryDocumentRef, entry: Entry): boolean => entry.sourceKind === 'snapshot'
  && (ref.source.kind !== 'snapshot' || (ref.versions ?? []).filter(version => !version.pinned).length < MAX_DOCUMENT_VERSIONS);

/** The later picture in front, and the one before it kept: a saved one as a version, a linked file as the photo's original. */
function withHead(ref: LibraryDocumentRef, fresh: LibraryDocumentRef, now: number): LibraryDocumentRef {
  const { source, sourceByteHash, importedSnapshot: _importedSnapshot, photoMeasurements: _photoMeasurements, ...rest } = ref;
  const version: LibraryDocumentVersion | null = source.kind !== 'snapshot' ? null : {
    id: createId('library-doc-version'), tileDocumentId: source.tileDocumentId, savedAt: now, estimatedBytes: ref.storageBytes ?? 0, revisionAtSave: ref.revisionAtAdd ?? 0,
    ...(source.fidelity ? { fidelity: source.fidelity } : {}), title: ref.title, width: ref.width, height: ref.height, layerCount: ref.layerCount,
    ...(sourceByteHash ? { sourceByteHash } : {}),
  };
  const { width, height, layerCount, thumbnail, revisionAtAdd, storageBytes } = fresh;
  const linkedFile = linkedFileFacts(ref);
  return {
    ...rest, source: fresh.source, width, height, layerCount, thumbnail,
    ...(revisionAtAdd !== undefined ? { revisionAtAdd } : {}), ...(storageBytes !== undefined ? { storageBytes } : {}),
    ...(source.kind === 'handle' ? { originalHandle: source.handle } : source.kind === 'folder' ? { originalFolder: { grantId: source.grantId, path: source.path } } : {}),
    ...(linkedFile ? { linkedFile } : {}),
    ...(version ? { versions: [...ref.versions ?? [], version] } : {}),
  };
}

function projectFields({ name, notes, colorTag, brief, decisions, record }: SafetyCopy['manifest']['project'], ids: ReadonlyMap<string, string>): Fields {
  return { ...record ? remapArchiveRecord(record, ids) : {}, name, notes, colorTag, brief, decisions };
}

/** Looks wait beside the project until they are tried. One that has another text here under the same name stays, and gets a neighbor. */
function addLooks(projectId: string, here: SafetyCopy, copy: SafetyCopy): void {
  const texts = new Map((here.manifest.project.looks ?? []).map(look => [look.name, look.text]));
  const fresh = (copy.manifest.project.looks ?? []).filter(look => texts.get(look.name) !== look.text);
  if (fresh.length === 0) return;
  const nameOf = (name: string): string => { let next = name; for (let count = 2; texts.has(next); count += 1) next = `${name} (${count.toString()})`; texts.set(next, ''); return next; };
  writeProjectBackupLooks(projectId, [...readProjectBackupLooks(projectId), ...fresh.map(look => ({ ...look, name: nameOf(look.name) }))]);
}

/**
 * `here` is the project's own copy in the folder and says just what the project is now. Answers null, with nothing
 * changed, when the two cannot be laid together or the project changed meanwhile: then the copy comes as a project of its own.
 */
export async function bringUpToDate(
  folder: SafetyCopyFolder, copy: SafetyCopy, here: SafetyCopy, row: CopiedProject, project: LibraryProject,
  onPhoto: (done: number, total: number) => void, signal: AbortSignal,
): Promise<BroughtUpToDate | null> {
  const { manifest } = copy;
  const pairs = pairPhotos(photosToPair(manifest.documents, copy.photos), photosToPair(here.manifest.documents, here.photos));
  const refs = new Map(project.documents.map(ref => [ref.id, ref]));
  const entriesHere = new Map(here.manifest.documents.map(entry => [entry.id, entry]));
  if (refs.size !== entriesHere.size || [...entriesHere.keys()].some(id => !refs.has(id))) return null;
  const newIds = new Map(manifest.documents.map(({ id }) => [id, pairs.get(id)?.id ?? createId('library-doc-ref')]));
  const toRead = manifest.documents.filter(({ id }) => { const ours = pairs.get(id); return !ours || ours.file !== copy.photos[id]?.file; });
  if (toRead.some(entry => { const ref = refs.get(pairs.get(entry.id)?.id ?? ''); return ref && !mayTakeHead(ref, entry); })) return null;

  const read = new Map<string, LibraryDocumentRef>();
  const undo: (() => Promise<unknown>)[] = [];
  const { name, createdAt, updatedAt } = manifest.project;
  const result = await importFromCopy(folder, copy, { ...manifest, project: { name, createdAt, updatedAt }, documents: toRead }, signal, onPhoto, {
    newIds, undo, existingProjectNames: [], createProject: async () => project, saveDetails: async () => [],
    add: async (_projectId, ref, copyPhotoId) => { read.set(copyPhotoId, ref); },
  });
  const found = foundIn(project.id, copy, newIds);
  const discardAll = async () => { for (const discard of undo) await discard().catch(() => undefined); };
  if (result.added !== result.total || result.storageFull !== undefined || signal.aborted) {
    await discardAll();
    return { result, known: null, found, onlyHere: [] };
  }

  const taken = new Set([...pairs.values()].map(photo => photo.id));
  const onlyHere = project.documents.filter(ref => !taken.has(ref.id));
  const same = new Map(project.documents.map(ref => [ref.id, ref.id]));
  const now = Date.now();
  const layOn = (fresh: LibraryProject): LibraryProject | null => {
    // Whatever was changed since the two were compared is the person's, and is not written over.
    if (fresh.updatedAt !== project.updatedAt || fresh.deletedAt !== undefined || fresh.documents.length !== project.documents.length) return null;
    const present = new Map(fresh.documents.map(ref => [ref.id, ref]));
    const documents = manifest.documents.map((entry): LibraryDocumentRef => {
      const ours = pairs.get(entry.id);
      const incoming = read.get(entry.id);
      if (!ours) return incoming!;
      const ref = present.get(ours.id)!;
      return withChanges(incoming ? withHead(ref, incoming, now) : ref, fieldsOf(entriesHere.get(ours.id)!, same), fieldsOf(entry, newIds));
    });
    const { decisions, ...changes } = projectFields(manifest.project, newIds);
    const before = projectFields(here.manifest.project, same);
    // Bringing back numbers a name that is taken. That is no change of the person's.
    const plain = (text: string) => text.replace(/ \(\d+\)$/u, '');
    const name = plain(manifest.project.name) === plain(here.manifest.project.name) ? before.name : changes.name;
    const next = withChanges(fresh, before, {
      ...changes, name, decisions: isSame(decisions, before.decisions) ? before.decisions : manifest.project.decisions?.map((entry): LibraryProjectDecisionV1 => ({ id: createId('library-project-decision'), ...entry })),
    });
    return { ...next, documents: [...documents, ...onlyHere.map(ref => present.get(ref.id)!)], updatedAt: Math.max(now, fresh.updatedAt + 1) };
  };
  let written: Awaited<ReturnType<typeof mutateProjectTileReferences>>;
  try {
    written = await mutateProjectTileReferences(project.id, layOn, 'version-eviction', now);
  } catch { await discardAll(); return null; }
  if (written.status !== 'changed') { await discardAll(); return null; }
  useLibraryStore.getState().applySyncProjectPostimage(written.project);

  const { view } = manifest.project;
  if (view && !isSame(view, here.manifest.project.view)) await saveRestoredProjectDetails(project.id, { view }).catch(() => undefined);
  addLooks(project.id, here, copy);
  const photos = { ...row.photos };
  const after = new Map(written.project.documents.map(ref => [ref.id, ref]));
  for (const { id } of manifest.documents) {
    const photo = copy.photos[id];
    const ref = read.has(id) ? after.get(newIds.get(id)!) : undefined;
    const last = photos[newIds.get(id)!];
    if (!photo || (last && !ref)) continue;
    const past = [...new Set([...photo.past ?? [], ...last?.past ?? [], ...last && last.file !== photo.file ? [last.file] : []])].filter(file => file !== photo.file);
    photos[newIds.get(id)!] = { ...photo, key: ref?.source.kind === 'snapshot' ? photoKey(ref) : '', ...(past.length > 0 ? { past } : {}) };
  }
  const past = pastWith([...new Set([...row.past ?? [], ...here.past ?? [], await contentHash(here), ...copy.past ?? []])], await contentHash(copy));
  return { result, known: { ...row, past, stamp: '', photos }, found, onlyHere: onlyHere.map(ref => ref.title) };
}
