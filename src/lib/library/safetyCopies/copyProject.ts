/** Copies one project into the safety folder. */
import { photoDeliveryHeadWitness } from '@/lib/library/projectDeliveryLedger';
import { readLinkedFile, isAnyLinkedSource } from '@/lib/library/linkedSource';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { fullBackupManifest, projectArchiveEntryPath, type ProjectArchiveExclusion, type ProjectArchiveSourceKind } from '@/lib/project/projectArchive';
import type { ProjectArchiveProjectDetails } from '@/lib/project/projectArchiveDetails';
import { createId } from '@/model/Layer';
import {
  photoIsWhole, readSafetyCopy, removeReplacedPhotos, safetyCopyFileName, storePhoto, writeSafetyCopy,
  type SafetyCopyFolder, type SafetyCopyPhoto,
} from './safetyCopyFolder';

/** What this device knows of a project's copy. */
export interface CopiedProject {
  readonly projectId: string;
  readonly copyId: string;
  /** The last write this device made or brought back; another one in the folder means another device wrote since. */
  readonly writeId: string;
  /** The project as it was copied, as a hash. Empty: look again. */
  readonly stamp: string;
  readonly photos: Readonly<Record<string, SafetyCopyPhoto>>;
  /** Photos that could not be read and have no copy, or only an earlier one. */
  readonly unreadPhotos: number;
}

export interface CopyProjectDeps {
  /** The photo with its layers, as the bytes of a project file; null when its pixels are not on this device. */
  readonly readSnapshot: (tileDocumentId: string) => Promise<Uint8Array | null>;
  readonly details: Pick<ProjectArchiveProjectDetails, 'view' | 'looks'> & { readonly looksLeftOut?: boolean };
  readonly onPhoto?: (done: number, total: number) => void;
  readonly signal?: AbortSignal;
  readonly now?: () => number;
}

const READ_WAIT_MS = 60_000;

interface ReadPhoto { readonly key: string; readonly kind: ProjectArchiveSourceKind; readonly name: string; readonly bytes: () => Promise<Uint8Array | null> }

/** A file on a drive that went away, or still in the cloud, can take for ever; one photo must not hold up the rest. */
function inTime<T>(work: Promise<T>): Promise<T | null> {
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve(null), READ_WAIT_MS);
    work.then(resolve, () => resolve(null)).finally(() => clearTimeout(timer));
  });
}

async function photoNow(ref: LibraryDocumentRef, readSnapshot: CopyProjectDeps['readSnapshot']): Promise<ReadPhoto | null> {
  const { source } = ref;
  if (source.kind === 'snapshot') {
    return { key: photoKey(ref), kind: 'snapshot', name: '', bytes: () => readSnapshot(source.tileDocumentId) };
  }
  if (!isAnyLinkedSource(source)) return null;
  // Never asks: a copy runs by itself. A file that needs a permission keeps its last copy until the person opens it.
  const read = await inTime(readLinkedFile(source, { prompt: false }));
  if (!read?.ok) return null;
  const { file } = read;
  return { key: photoKey(ref, file), kind: 'handle', name: file.name, bytes: async () => { const bytes = await inTime(file.arrayBuffer()); return bytes && new Uint8Array(bytes); } };
}

/** Which state of a photo a copy holds. A linked file can change on disk without the project knowing, so its own facts count. */
export function photoKey(ref: LibraryDocumentRef, file?: File): string {
  return `${photoDeliveryHeadWitness(ref)}:${ref.storageBytes ?? ''}${file ? `:${file.size.toString()}:${file.lastModified.toString()}` : ''}`;
}

function endingOf(photo: ReadPhoto): string {
  if (photo.kind === 'snapshot') return 'gates';
  const dot = photo.name.lastIndexOf('.');
  return dot < 0 ? '' : photo.name.slice(dot + 1).toLowerCase();
}

/**
 * Writes the project's photos that changed, then its file. `known` is null for a project this device has not copied here.
 * A copy that another device wrote last is left alone, and this project gets a copy of its own beside it.
 */
export async function copyProject(
  folder: SafetyCopyFolder, project: LibraryProject, known: CopiedProject | null, stamp: string, deps: CopyProjectDeps,
): Promise<CopiedProject> {
  let copyId = known?.copyId ?? project.id;
  const there = await readSafetyCopy(folder, copyId);
  const whole = there && typeof there !== 'string' ? there : null;
  const ids = new Set(project.documents.map(ref => ref.id));
  // This build cannot read some of the project's photos, but the copy has photos this list lacks: they may be the same ones.
  const holdsMore = Boolean(project.unreadablePhotos?.length) && whole !== null && Object.keys(whole.photos).some(id => !ids.has(id));
  const foreign = there === 'newer' || holdsMore || (whole !== null && (known ? whole.writeId !== known.writeId
    : whole.manifest.project.updatedAt > project.updatedAt));
  if (foreign) copyId = createId('project-copy');
  const before = known?.photos ?? whole?.photos ?? {};

  const photos: Record<string, SafetyCopyPhoto> = {};
  const rows: { ref: LibraryDocumentRef; sourceKind: ProjectArchiveSourceKind; entry: string }[] = [];
  const excluded: ProjectArchiveExclusion[] = [];
  const replaced = new Set<string>();
  let unreadPhotos = 0;
  const keep = (ref: LibraryDocumentRef, photo: SafetyCopyPhoto) => {
    photos[ref.id] = photo;
    rows.push({ ref, sourceKind: photo.entry.startsWith('documents/') ? 'snapshot' : 'handle', entry: photo.entry });
  };
  for (const [index, ref] of project.documents.entries()) {
    deps.signal?.throwIfAborted();
    deps.onPhoto?.(index, project.documents.length);
    const last = before[ref.id];
    const lastIsWhole = last !== undefined && await photoIsWhole(folder, last);
    const now = await photoNow(ref, deps.readSnapshot);
    if (last && lastIsWhole && now?.key === last.key) { keep(ref, last); continue; }
    const bytes = await now?.bytes().catch(() => null);
    deps.signal?.throwIfAborted();
    if (!now || !bytes) {
      unreadPhotos += 1;
      // The last copy may be the only one left of this photo, so it is carried on, never dropped.
      if (last && lastIsWhole) keep(ref, last);
      else excluded.push({ title: ref.title, reason: 'It could not be read when the project was copied.' });
      continue;
    }
    const file = await storePhoto(folder, bytes, endingOf(now));
    // A photo that came back from a copy lies here under a made-up name; the copy keeps the one it had.
    const entry = last?.file === file ? last.entry : projectArchiveEntryPath(ref.id, now.kind, now.name);
    keep(ref, { file, bytes: bytes.byteLength, key: now.key, entry });
    if (last && last.file !== file) replaced.add(last.file);
  }
  for (const photo of project.unreadablePhotos ?? []) {
    unreadPhotos += 1;
    excluded.push({ title: photo.title?.slice(0, 256) ?? 'Untitled photo', reason: 'It could not be read when the project was copied.' });
  }

  const writeId = createId('write');
  await writeSafetyCopy(folder, {
    id: copyId, writeId, projectId: project.id, copiedAt: (deps.now ?? Date.now)(), photos,
    manifest: fullBackupManifest(project, rows, excluded, deps.details),
  });
  const back = await readSafetyCopy(folder, copyId);
  if (!back || typeof back === 'string' || back.writeId !== writeId) throw new Error(`The copy ${safetyCopyFileName(copyId)} is not whole.`);
  await removeReplacedPhotos(folder, replaced);
  return { projectId: project.id, copyId, writeId, stamp, photos, unreadPhotos };
}
