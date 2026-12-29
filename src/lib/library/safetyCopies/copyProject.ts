/** Copies one project into the safety folder. */
import { photoDeliveryHeadWitness } from '@/lib/library/projectDeliveryLedger';
import { isAnyLinkedSource, isLinkedSource, readLinkedFile } from '@/lib/library/linkedSource';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { fullBackupManifest, projectArchiveEntryPath, type ProjectArchiveExclusion, type ProjectArchiveSourceKind } from '@/lib/project/projectArchive';
import type { ProjectArchiveProjectDetails } from '@/lib/project/projectArchiveDetails';
import { createId } from '@/model/Layer';
import { contentHash, pastWith } from './copyContent';
import {
  checkPhoto, copyIsWhole, isWholeCopy, photoFileName, readSafetyCopy, removeReplacedPhotos, safetyCopyFileName, storePhoto, writeSafetyCopy,
  type CopyOrigin, type SafetyCopy, type SafetyCopyFolder, type SafetyCopyPhoto, type SeenFiles,
} from './safetyCopyFolder';

/** A photo whose present state has no copy: it could not be read, is empty now, or does not open any more. */
export interface UncopiedPhoto {
  readonly id: string;
  readonly title: string;
  readonly why: 'unread' | 'empty' | 'damaged';
  /** Its earlier copy in the folder: `kept` is whole, `unread` could not be checked just now, `gone` is missing or broken, `none` never was. */
  readonly copy: 'kept' | 'unread' | 'gone' | 'none';
}

/**
 * What this device knows of a project's copy. It is remembered after every photo and before the project's file is written, so
 * a stop at any point goes on from there. It is a memory of what was stored, not of what can be read this minute: a photo
 * leaves it only when the person takes the photo out of the project.
 */
export interface CopiedProject {
  readonly projectId: string;
  /** The file this device writes for the project; null while it was only brought back. */
  readonly copyId: string | null;
  /** This device's last write; another one in that file means something else wrote it. */
  readonly writeId: string;
  /** The write that was about to happen when this was remembered. The file may hold it already. */
  readonly nextWriteId?: string;
  readonly cameFrom?: CopyOrigin;
  /** See `SafetyCopy.past`. After bringing back, it ends with what was brought. */
  readonly past?: readonly string[];
  /** The project as it was copied, as a hash. Empty: look again. */
  readonly stamp: string;
  readonly photos: Readonly<Record<string, SafetyCopyPhoto>>;
  readonly uncopied: readonly UncopiedPhoto[];
  /** Photo files that a later state has replaced. They go once a whole project file no longer names them. */
  readonly replaced?: readonly string[];
}

export interface CopyProjectDeps {
  readonly deviceId: string;
  readonly seen: SeenFiles;
  /** Keeps what is known so far on the device. When that fails nothing more is written, or each round would add files. */
  readonly remember: (known: CopiedProject) => Promise<void>;
  /** Photo files that other projects' unfinished copies count on, though no project file names them yet. */
  readonly countedOn?: () => ReadonlySet<string>;
  /** Whether an original still opens as a picture. Asked only before it takes the place of an earlier copy. */
  readonly opens: (file: File) => Promise<boolean>;
  /** The photo with its layers, as the bytes of a project file; null when its pixels are not on this device. */
  readonly readSnapshot: (tileDocumentId: string) => Promise<Uint8Array | null>;
  readonly details: Pick<ProjectArchiveProjectDetails, 'view' | 'looks'> & { readonly looksLeftOut?: boolean };
  /** Whether the person edited this photo. The copy says so, because the original and the versions that show it stay here. */
  readonly isEdited?: (ref: LibraryDocumentRef) => boolean;
  readonly onPhoto?: (done: number, total: number) => void;
  readonly signal?: AbortSignal;
  readonly now?: () => number;
}

const READ_WAIT_MS = 60_000;
const MOST_PAST_FILES = 20;

interface ReadPhoto { readonly key: string; readonly kind: ProjectArchiveSourceKind; readonly name: string; readonly bytes: () => Promise<Uint8Array | null> }

/** A file on a drive that went away, or still in the cloud, can take for ever; one photo must not hold up the rest. */
function inTime<T>(work: Promise<T>, signal: AbortSignal | undefined): Promise<T | null> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(null), READ_WAIT_MS);
    const stop = () => reject(signal!.reason as Error);
    signal?.addEventListener('abort', stop, { once: true });
    work.then(resolve, () => resolve(null)).finally(() => { clearTimeout(timer); signal?.removeEventListener('abort', stop); });
  });
}

async function photoNow(ref: LibraryDocumentRef, { readSnapshot, signal }: CopyProjectDeps): Promise<ReadPhoto | null> {
  const { source } = ref;
  if (source.kind === 'snapshot') {
    return { key: photoKey(ref), kind: 'snapshot', name: '', bytes: () => readSnapshot(source.tileDocumentId) };
  }
  if (!isAnyLinkedSource(source)) return null;
  // Never asks: a copy runs by itself. A file that needs a permission keeps its last copy until the person opens it.
  const read = await inTime(readLinkedFile(source, { mustBe: ref, prompt: false }), signal);
  if (!read?.ok) return null;
  const { file } = read;
  return { key: photoKey(ref, file), kind: 'handle', name: file.name, bytes: async () => { const bytes = await inTime(file.arrayBuffer(), signal); return bytes && new Uint8Array(bytes); } };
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
 * Only this device's own copy of this very project is written over; beside any other one the project gets a new file.
 */
export async function copyProject(
  folder: SafetyCopyFolder, project: LibraryProject, known: CopiedProject | null, stamp: string, deps: CopyProjectDeps,
): Promise<CopiedProject & { readonly copyId: string }> {
  const { deviceId, seen, signal } = deps;
  let copyId = known?.copyId ?? `${project.id}_${deviceId}`;
  let cameFrom = known?.cameFrom;
  const there = await readSafetyCopy(folder, copyId);
  if (there === 'unread') throw new Error(`${safetyCopyFileName(copyId)} cannot be read now.`);
  let whole = isWholeCopy(there) ? there : null;
  const before = known?.photos ?? whole?.photos ?? {};
  let past = known?.past ?? whole?.past ?? [];
  if (whole) past = pastWith(past, await contentHash(whole));
  let writeId = whole?.writeId ?? known?.writeId ?? '';
  if (there === 'newer' || (whole && !isOwnCopy(whole, project, known, deviceId))) {
    if (known?.copyId) cameFrom = { copyId, writeId: known.writeId };
    copyId = createId('project-copy');
    whole = null;
    writeId = '';
  }

  const photos: Record<string, SafetyCopyPhoto> = {};
  const rows: { ref: LibraryDocumentRef; sourceKind: ProjectArchiveSourceKind; entry: string }[] = [];
  const excluded: ProjectArchiveExclusion[] = [];
  const uncopied: UncopiedPhoto[] = [];
  const replaced = new Set(known?.replaced);
  const unchanged = known !== null && stamp !== '' && known.stamp === stamp;
  // Their present state is not in the folder. One that only lacked a readable copy is settled when that copy reads again.
  const waiting = new Set(known?.uncopied.filter(photo => photo.why !== 'unread' || photo.copy === 'kept').map(photo => photo.id));
  const soFar = (more: Partial<CopiedProject> = {}): CopiedProject => ({
    projectId: project.id, copyId, writeId, ...(cameFrom ? { cameFrom } : {}), past, stamp: '',
    photos: { ...before, ...photos }, uncopied: known?.uncopied ?? [], replaced: [...replaced], ...more,
  });
  const keep = (ref: LibraryDocumentRef, photo: SafetyCopyPhoto) => {
    photos[ref.id] = photo;
    rows.push({ ref: deps.isEdited?.(ref) ? { ...ref, editedBefore: true } : ref, sourceKind: photo.entry.startsWith('documents/') ? 'snapshot' : 'handle', entry: photo.entry });
  };
  for (const [index, ref] of project.documents.entries()) {
    signal?.throwIfAborted();
    deps.onPhoto?.(index, project.documents.length);
    const last = before[ref.id];
    const copy = last ? await checkPhoto(folder, last, seen) : 'none';
    const holdsThisState = last !== undefined && (last.key === photoKey(ref) || last.key.startsWith(`${photoKey(ref)}:`));
    const isSettled = holdsThisState && unchanged && !waiting.has(ref.id);
    // A linked original can change in another app without the project knowing, so its size and date are always looked at.
    if (last && copy === 'whole' && isSettled && !isLinkedSource(ref.source)) { keep(ref, last); continue; }
    const now = await photoNow(ref, deps);
    // While an original waits for permission, nothing says that it changed.
    if (last && copy === 'whole' && (now ? now.key === last.key : isSettled)) { keep(ref, last); continue; }
    const bytes = await now?.bytes().catch(() => null);
    signal?.throwIfAborted();
    const file = now && bytes?.byteLength ? await photoFileName(bytes, endingOf(now)) : null;
    let why: UncopiedPhoto['why'] | null = file ? null : bytes ? 'empty' : 'unread';
    if (now?.kind === 'handle' && bytes && file && last && file !== last.file
      && !await deps.opens(new File([bytes as Uint8Array<ArrayBuffer>], now.name))) why = 'damaged';
    if (!now || !bytes || !file || why) {
      uncopied.push({ id: ref.id, title: ref.title, why: why ?? 'unread', copy: copy === 'whole' ? 'kept' : copy });
      // The last copy may be the only one left of this photo. Even one that cannot be read now may read again later, and
      // only the project's file says which photo it is, so it is always carried on.
      if (last) keep(ref, last);
      else excluded.push({ title: ref.title, reason: 'It could not be read when the project was copied.' });
      continue;
    }
    await storePhoto(folder, file, bytes, seen);
    // A photo that came back from a copy lies here under a made-up name; the copy keeps the one it had.
    const entry = last?.file === file ? last.entry : projectArchiveEntryPath(ref.id, now.kind, now.name);
    const past = last && last.file !== file ? [...(last.past ?? []).filter(earlier => earlier !== file), last.file].slice(-MOST_PAST_FILES) : last?.past;
    keep(ref, { file, bytes: bytes.byteLength, key: now.key, entry, ...(past ? { past } : {}) });
    if (last && last.file !== file) replaced.add(last.file);
    await deps.remember(soFar());
  }
  for (const photo of project.unreadablePhotos ?? []) {
    const title = photo.title?.slice(0, 256) ?? 'Untitled photo';
    uncopied.push({ id: `unreadable-${photo.index.toString()}`, title, why: 'unread', copy: 'none' });
    excluded.push({ title, reason: 'It could not be read when the project was copied.' });
  }
  // A photo that still cannot be read is no reason to write the same file again.
  if (unchanged && whole && JSON.stringify([photos, excluded]) === JSON.stringify([whole.photos, whole.manifest.excluded])) return { ...known, copyId, writeId, uncopied };

  const nextWriteId = createId('write');
  await deps.remember(soFar({ nextWriteId }));
  const manifest = fullBackupManifest(project, rows, excluded, deps.details);
  const now = await contentHash({ manifest, photos });
  past = past.filter(hash => hash !== now);
  await writeSafetyCopy(folder, {
    id: copyId, deviceId, ...(cameFrom ? { cameFrom } : {}), writeId: nextWriteId, projectId: project.id, copiedAt: (deps.now ?? Date.now)(), past, photos, manifest,
  });
  const unsure = new Set(uncopied.filter(photo => photo.copy !== 'kept').map(photo => photo.id));
  const sure = Object.fromEntries(Object.entries(photos).filter(([id]) => !unsure.has(id)));
  if (!await copyIsWhole(folder, { copyId, writeId: nextWriteId, photos: sure }, seen)) throw new Error(`The copy ${safetyCopyFileName(copyId)} is not whole.`);
  for (const file of deps.countedOn?.() ?? []) replaced.delete(file);
  const left = await removeReplacedPhotos(folder, replaced);
  return { projectId: project.id, copyId, writeId: nextWriteId, ...(cameFrom ? { cameFrom } : {}), past, stamp, photos, uncopied, ...(left.length > 0 ? { replaced: left } : {}) };
}

function isOwnCopy(copy: SafetyCopy, project: LibraryProject, known: CopiedProject | null, deviceId: string): boolean {
  if (copy.deviceId !== deviceId || copy.projectId !== project.id) return false;
  // A browser profile that was copied to another Mac has the same device id there, but not the same last write.
  if (known?.copyId ? copy.writeId !== known.writeId && copy.writeId !== known.nextWriteId : copy.manifest.project.updatedAt > project.updatedAt) return false;
  // This build cannot read some of the project's photos, but the copy has photos this list lacks: they may be the same ones.
  const ids = new Set(project.documents.map(ref => ref.id));
  return !project.unreadablePhotos?.length || Object.keys(copy.photos).every(id => ids.has(id));
}
