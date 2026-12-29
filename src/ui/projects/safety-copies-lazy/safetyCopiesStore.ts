/**
 * Safety copies while the app is open: every changed project is copied into the folder the person picked, a little after
 * the last change, and what lies in the folder is looked at again when the app starts and in quiet times. One window works
 * in the folder at a time (a lock); which folder it is, is read inside the lock, because another window may have changed it.
 */
import { create } from 'zustand';

import type { CopiedProject, UncopiedPhoto } from '@/lib/library/safetyCopies/copyProject';
import type { OwnThings } from '@/lib/library/safetyCopies/ownThingsFolder';
import type { SafetyCopy, SafetyCopyFolder } from '@/lib/library/safetyCopies/safetyCopyFolder';
import type { LibraryProject } from '@/lib/library/types';
import { isLinkedSource } from '@/lib/library/linkedSource';
import { rememberSafetyCopiesOn } from '@/lib/platform/safetyCopiesStart';
import { useLibraryStore } from '@/state/libraryStore';
// The Projects page has these two already. An `import()` would add a table of the whole module to every install.
import { hasOwnEdit } from '@/ui/projects/overview/projectOverview';
import { getProjectDocumentLink } from '@/ui/projects/projectDocumentLinkState';
import type { BroughtBack } from './bringBackProject';
import type { BroughtUpToDate } from './bringUpToDate';
import type { FoundProject, FoundProjects, OwnThingsBack } from './ownThingsHere';
import { SAFETY_COPIES_COPY as COPY } from './safetyCopiesCopy';
import {
  loadCopiedProjects, loadCopyRecords, loadDeviceId, loadRememberedFolder, loadSeenFiles, saveCopiedAt, saveCopiedProject, saveRememberedFolder, saveSeenFiles,
  type RememberedFolder,
} from './safetyCopiesDb';

// The page that shows the line loads this file for everyone; what copies and brings back loads when a folder is in use.
const loadFolder = () => import('@/lib/library/safetyCopies/safetyCopyFolder');

const LOCK = 'gimpshop-safety-copies';
/** Copies start this long after the last change, so a photo being worked on is copied once. */
const QUIET_MS = 15_000;
/** Work that never rests is copied after this long all the same. */
const LONGEST_MS = 2 * 60_000;
/** A folder that could not be reached is tried again after this. */
const AGAIN_MS = 5 * 60_000;
/** With nothing changed, the copies in the folder are looked at again this often. */
const LOOK_MS = 10 * 60_000;
/** A button says what it does for this long at most, then the line tells how things stand. */
const LOOKING_MS = 10_000;
/** Looks, styles and unsaved edits change without the Library knowing; leaving the tab copies them, at most this often. */
const LEAVE_MS = 60_000;
/** How long Bring Back waits for a window that does not let go of the folder. */
const OTHER_WINDOW_MS = 8_000;

/** `silent`: the folder's drive does not answer. `browser`: this browser's own storage takes nothing more. */
export type SafetyCopiesProblem = 'permission' | 'unreachable' | 'silent' | 'full' | 'browser' | 'failed';

interface SafetyCopiesState {
  /** Undefined until the device's memory was read. */
  readonly folder: RememberedFolder | null | undefined;
  readonly copying: { readonly name: string; readonly done: number; readonly total: number } | null;
  /** The person asked for a round, and it has nothing to show yet. */
  readonly looking: boolean;
  readonly problem: SafetyCopiesProblem | null;
  /** The folder had lost its mark in this visit, and got it again. */
  readonly mended: boolean;
  /** What the device stored of the chosen folder is damaged. Nothing is copied until the person chooses it again. */
  readonly folderLost: boolean;
  /** Projects copied anew in this visit, because what the device remembered of their copies was damaged. */
  readonly renewed: readonly string[];
  /** Photos whose present state has no copy, over all projects. */
  readonly uncopied: readonly UncopiedHere[];
  /** What lies in the folder beside the projects, in words; null until a round of this visit has looked. */
  readonly own: { readonly lines: readonly string[]; readonly leftOut: readonly string[] } | null;
}

export type UncopiedHere = UncopiedPhoto & { readonly project: string };

export const useSafetyCopies = create<SafetyCopiesState>(() => ({ folder: undefined, copying: null, looking: false, problem: null, mended: false, folderLost: false, renewed: [], uncopied: [], own: null }));
const set = useSafetyCopies.setState;
const get = useSafetyCopies.getState;

let timer: ReturnType<typeof setTimeout> | undefined;
/** When the first change came that no round has taken up yet. */
let changedAt: number | null = null;
let roundAt = 0;
let running: Promise<void> | null = null;
let runAgain = false;
let stop = new AbortController();
let following = false;
/** The stamp of a project's state, so that a quiet round does not hash it again. Looks and the grid's view lie outside its record. */
const stamps = new Map<string, { readonly project: LibraryProject; readonly details: string; readonly stamp: string }>();
let windows: BroadcastChannel | null = null;

class NotRememberedError extends Error {}
const remembered = <T>(work: Promise<T>): Promise<T> =>
  work.catch((cause: unknown) => { throw new NotRememberedError('This browser could not remember what was copied.', { cause }); });

async function readFolder(): Promise<RememberedFolder | null> {
  const found = await loadRememberedFolder();
  set({ folderLost: found === 'damaged' });
  return found === 'damaged' ? null : found;
}

export function problemOf(error: unknown): SafetyCopiesProblem {
  const name = (error as { name?: unknown } | null)?.name;
  if (error instanceof NotRememberedError) return 'browser';
  if (name === 'FolderSilentError') return 'silent';
  if (name === 'QuotaExceededError') return 'full';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'permission';
  return name === 'NotFoundError' ? 'unreachable' : 'failed';
}

const canWrite = async (handle: FileSystemDirectoryHandle): Promise<boolean> =>
  handle.queryPermission === undefined || await handle.queryPermission({ mode: 'readwrite' }) === 'granted';

function copyIn(wait: number): void {
  clearTimeout(timer);
  timer = setTimeout(() => { void copyNow(); }, wait);
}

function copyAfterChange(): void {
  changedAt ??= Date.now();
  copyIn(Math.max(0, Math.min(QUIET_MS, changedAt + LONGEST_MS - Date.now())));
}

function follow(): void {
  if (following) return;
  following = true;
  useLibraryStore.subscribe((state, before) => { if (state.projects !== before.projects && get().folder?.on) copyAfterChange(); });
  // The last chance before a tab is closed; what does not finish starts over next time.
  document.addEventListener('visibilitychange', () => {
    if (!get().folder?.on) return;
    if (document.visibilityState === 'hidden' ? changedAt !== null || Date.now() - roundAt > LEAVE_MS : get().problem !== null) copyIn(0);
  });
  try {
    windows = new BroadcastChannel(LOCK);
    windows.onmessage = ({ data }: MessageEvent) => { void (data === LET_GO ? letGo() : followOtherWindow()).catch(() => undefined); };
  } catch { /* A round reads the folder again by itself. */ }
}

const LET_GO = 'let go';
/** Another window brings projects back. A round here can take long, and goes on afterwards where it stopped. */
async function letGo(): Promise<void> {
  if (!running) return;
  await endRound();
  if (get().folder?.on) copyIn(QUIET_MS);
}

const tellWindows = (): void => { windows?.postMessage('changed'); };

/** Another window ended a round, chose another folder or turned the copies off: this one goes by the same. */
async function followOtherWindow(): Promise<void> {
  const [folder, known] = await Promise.all([readFolder(), loadCopiedProjects()]);
  const before = get().folder;
  const other = folder?.pick !== before?.pick || folder?.on !== before?.on;
  if (other) await endRound();
  set({ folder, uncopied: uncopiedOf(known) });
  if (other || (folder?.copiedAt ?? 0) > (before?.copiedAt ?? 0)) set({ problem: null });
  if (other && folder?.on) copyIn(0);
}

/** Reads what the device remembers and, where the person picked a folder, starts to copy. */
export async function loadSafetyCopies(): Promise<void> {
  if (get().folder !== undefined) return;
  const [folder, known] = await Promise.all([readFolder(), loadCopiedProjects()]);
  if (get().folder !== undefined) return;
  set({ folder, uncopied: uncopiedOf(known) });
  follow();
  if (folder?.on) copyIn(0);
}

function uncopiedOf(known: readonly CopiedProject[]): UncopiedHere[] {
  const names = new Map(useLibraryStore.getState().projects.filter(isCopied).map(project => [project.id, project.name]));
  return known.flatMap(({ projectId, uncopied }) => {
    const project = names.get(projectId);
    return project === undefined ? [] : uncopied.map(photo => ({ ...photo, project }));
  });
}

const isCopied = (project: LibraryProject): boolean => project.deletedAt === undefined;

/** Copies every changed project now, and looks whether the other copies are still whole. A call during a round adds one more after it. */
export function copyNow(): Promise<void> {
  clearTimeout(timer);
  timer = undefined;
  changedAt = null;
  if (running) { runAgain = true; return running; }
  const { signal } = stop;
  // Every wait for the folder ends with the signal or its own time limit, so the lock is never held for a drive that is away.
  running = navigator.locks.request(LOCK, { signal }, () => copyRound(signal)).catch((error: unknown) => {
    if (!signal.aborted) set({ problem: problemOf(error) });
    return AGAIN_MS;
  }).then(wait => {
    running = null;
    set({ copying: null });
    if (signal.aborted) return;
    if (runAgain) { runAgain = false; copyAfterChange(); }
    else if (wait !== null && timer === undefined) copyIn(wait);
  });
  return running;
}

/** The same from a button, which has to show that it was heard. */
export async function copyNowForPerson(): Promise<void> {
  set({ looking: true });
  const timeout = setTimeout(() => set({ looking: false }), LOOKING_MS);
  await copyNow().finally(() => { clearTimeout(timeout); set({ looking: false }); });
}

async function stampOf(project: LibraryProject, details: unknown, hash: (bytes: Uint8Array) => Promise<string>): Promise<string> {
  const text = JSON.stringify(details);
  const last = stamps.get(project.id);
  const stamp = last?.project === project && last.details === text ? last.stamp : await hash(new TextEncoder().encode(JSON.stringify([project, details])));
  stamps.set(project.id, { project, details: text, stamp });
  return stamp;
}

/** Answers when to look again, or null when only the person can go on. */
async function copyRound(signal: AbortSignal): Promise<number | null> {
  const folderNow = await readFolder();
  set({ folder: folderNow });
  if (!folderNow?.on) return null;
  // An empty list while the Library is still being read must not look like "nothing to copy".
  if (useLibraryStore.getState().hydrationStatus !== 'ready') return QUIET_MS;
  if (!await canWrite(folderNow.handle)) { set({ problem: 'permission' }); return null; }
  const { pick } = folderNow;
  const [{ copyIsWhole, openSafetyCopyFolder, sha256Hex }, { copyProject }, { readProjectBackupExtras },
    { loadProjectDocumentSnapshot }, { snapshotToSyncArchive }, { encodeExactPngInWorker }] = await Promise.all([
    loadFolder(), import('@/lib/library/safetyCopies/copyProject'), import('@/ui/projects/projectBackupDetails'),
    import('@/lib/library/projectDocuments'), import('@/lib/library/syncArchive'), import('@/lib/export/encoderWorker')]);
  const folder = await openSafetyCopyFolder(folderNow.handle, COPY.readMe, signal);
  if (folder.mended) set({ mended: true });
  const [{ known, damaged }, seen, deviceId] = await remembered(Promise.all([loadCopyRecords(), loadSeenFiles(), loadDeviceId()]));
  const byProject = new Map(known.map(row => [row.projectId, row]));
  let otherFolder = false;
  const remember = async (row: CopiedProject) => {
    signal.throwIfAborted();
    if (!await remembered(saveCopiedProject(row, pick))) { otherFolder = true; throw new Error('Another folder was chosen.'); }
    byProject.set(row.projectId, row);
  };
  let failure: SafetyCopiesProblem | null = null;
  try {
    for (const project of useLibraryStore.getState().projects.filter(isCopied)) {
      if (signal.aborted) return null;
      try {
        const row = byProject.get(project.id) ?? null;
        const whole = row !== null && row.copyId !== null && row.uncopied.length === 0
          && await copyIsWhole(folder, { copyId: row.copyId, writeId: row.writeId, photos: row.photos }, seen);
        const { details } = await readProjectBackupExtras(project.id);
        const stamp = await stampOf(project, details, sha256Hex);
        const isQuiet = whole && row.stamp === stamp;
        // Linked originals are looked at in every round: another app can change them without the project knowing.
        if (isQuiet && !project.documents.some(ref => isLinkedSource(ref.source))) continue;
        const next = await copyProject(folder, project, row, stamp, {
          details, signal, deviceId, seen, remember, opens: photoOpens, isEdited: hasOwnEdit,
          countedOn: () => new Set([...byProject.values()].flatMap(other => other.projectId === project.id ? [] : Object.values(other.photos).map(photo => photo.file))),
          readSnapshot: async id => {
            const snapshot = await loadProjectDocumentSnapshot(id, Infinity);
            // One picture of the photo after the other: side by side, each takes its full size in memory several times.
            return snapshot && snapshotToSyncArchive(snapshot, { maxObjectBytes: Infinity, sameBytesEachTime: true, encodePixels: encodeExactPngInWorker });
          },
          ...(isQuiet ? {} : { onPhoto: (done: number, total: number) => set({ copying: { name: project.name, done, total } }) }),
        });
        if (JSON.stringify(next) !== JSON.stringify(byProject.get(project.id))) await remember(next);
        if (damaged.has(project.id)) set({ renewed: [...get().renewed, project.name] });
      } catch (error) {
        if (signal.aborted) return null;
        if (otherFolder) return 0;
        failure = problemOf(error);
        // Only one project's own trouble lets the others go on.
        if (failure !== 'failed') break;
      }
    }
    if (failure === null || failure === 'failed') {
      try {
        const [{ copyOwnThings }, { ownThingsLines }] = await Promise.all([import('./ownThingsHere'), import('@/lib/library/safetyCopies/ownThings')]);
        const own = await copyOwnThings(folder, deviceId, [...byProject.values()]);
        set({ own: { lines: ownThingsLines(own), leftOut: own.leftOut } });
      } catch (error) {
        if (signal.aborted) return null;
        failure = problemOf(error);
      }
    }
  } finally {
    // Only spares reading the files again, so a browser that has no room for it loses nothing.
    await saveSeenFiles(seen, pick).catch(() => undefined);
  }
  if (signal.aborted) return null;
  roundAt = Date.now();
  set({ problem: failure, uncopied: uncopiedOf([...byProject.values()]) });
  if (failure === null) set({ folder: await remembered(saveCopiedAt(pick, Date.now())) });
  tellWindows();
  return failure === null ? LOOK_MS : failure === 'permission' ? null : AGAIN_MS;
}

/** The import's own reading of a photo, which knows every kind of file the app opens. */
async function photoOpens(file: File): Promise<boolean> {
  const { classifyFileName, readHandleMeta } = await import('@/lib/library/bulkIngestRead');
  const kind = classifyFileName(file.name);
  return kind !== null && await readHandleMeta(file, kind).then(() => true, () => false);
}

async function rememberFolder(folder: RememberedFolder, forgetProjects = false): Promise<void> {
  await saveRememberedFolder(folder, forgetProjects);
  rememberSafetyCopiesOn(folder.on);
  set({ folder, folderLost: false, ...(forgetProjects ? { uncopied: [], mended: false, renewed: [] } : {}) });
  tellWindows();
}

/** Ends a round, also one that waits for a drive. What it copied so far is remembered. */
async function endRound(): Promise<void> {
  stop.abort();
  runAgain = false;
  await running;
  clearTimeout(timer);
  timer = undefined;
  changedAt = null;
  stop = new AbortController();
}

/** The folder as every window sees it now. */
async function folderInUse(): Promise<RememberedFolder | null> {
  const folder = await readFolder();
  set({ folder });
  return folder;
}

/** From now on projects are copied into this folder. Called from the person's own choice of it. */
export async function keepCopiesIn(handle: FileSystemDirectoryHandle): Promise<void> {
  if (!await canWrite(handle) && await handle.requestPermission?.({ mode: 'readwrite' }) !== 'granted') { set({ problem: 'permission' }); return; }
  await endRound();
  const before = await folderInUse();
  const same = before ? await before.handle.isSameEntry(handle).catch(() => false) : false;
  await rememberFolder(same && before ? { ...before, handle, on: true } : { handle, on: true, copiedAt: null, pick: crypto.randomUUID() }, !same);
  set({ problem: null });
  await copyNowForPerson();
}

export async function allowFolderAgain(): Promise<void> {
  const handle = get().folder?.handle;
  if (!handle) return;
  if (await handle.requestPermission?.({ mode: 'readwrite' }) !== 'granted') return;
  set({ problem: null });
  await copyNowForPerson();
}

/** Stops the copying. The copies stay where they are. */
export async function turnOffSafetyCopies(): Promise<void> {
  const folder = await folderInUse();
  // Remembered first, so that a round of another window ends too.
  if (folder) await rememberFolder({ ...folder, on: false });
  await endRound();
  await folderInUse();
  set({ problem: null, copying: null, looking: false });
}

/**
 * `here`: this very state is on this device. `newer`: it went on from the state here, and may take its place. `older`: the
 * state here went on from it. `half`: an earlier try stopped, and goes on in the project it left. `here-other`: another state of a project that is here, and neither holds the other's changes.
 * `deleted`: it was here, and was deleted. `earlier`: another copy in the folder went on from this one.
 */
export type FoundCopy =
  | { readonly id: string; readonly copy: SafetyCopy; readonly photos: number; readonly missing: number; readonly state: 'away' | 'half' | 'here' | 'newer' | 'older' | 'here-other' | 'deleted' | 'earlier';
    /** What differs from the project here, in words. For `half`, the name of the project it goes on in. */
    readonly difference?: string;
    /** For `newer`: the project it brings up to date, as it was when the two were compared. */
    readonly updates?: UpdatedProject }
  | { readonly id: string; readonly copy: null; readonly state: 'damaged' | 'newer' | 'unread' };

export interface UpdatedProject { readonly projectId: string; readonly name: string; readonly stamp: string; /** The project's own copy. */ readonly here: SafetyCopy; readonly row: CopiedProject }

const contentOf = ({ manifest, photos }: SafetyCopy): string => JSON.stringify([manifest.project.name, Object.values(photos).map(photo => photo.file).sort()]);

function stateOf(copy: SafetyCopy, all: readonly SafetyCopy[], known: readonly CopiedProject[], projects: readonly LibraryProject[], hash: string): 'away' | 'here' | 'here-other' | 'deleted' | 'earlier' {
  const isHere = (id: string) => projects.some(project => project.id === id && isCopied(project));
  const here = known.filter(row => isHere(row.projectId));
  // Brought back and not changed since: its own copy, once there is one, holds the same.
  const stillHolds = (row: CopiedProject) => {
    const own = all.find(entry => entry.id === row.copyId);
    return !own || contentOf(own) === contentOf(copy);
  };
  if (here.some(row => (row.copyId === copy.id && row.writeId === copy.writeId) || (row.cameFrom?.writeId === copy.writeId && stillHolds(row)))) return 'here';
  const isCopyOf = (row: CopiedProject) => row.copyId === copy.id || row.cameFrom?.copyId === copy.id;
  if (here.some(row => isCopyOf(row) || (row.copyId !== null && row.copyId === copy.cameFrom?.copyId))) return 'here-other';
  const project = projects.find(entry => entry.id === copy.projectId);
  if (project && isCopied(project)) return copy.manifest.project.updatedAt === project.updatedAt ? 'here' : 'here-other';
  if (all.some(other => other.cameFrom?.writeId === copy.writeId || other.past?.includes(hash))) return 'earlier';
  return project || known.some(isCopyOf) ? 'deleted' : 'away';
}

/** A project here whose present state is known from its own copy in the folder. */
interface KnownHere { readonly updated: UpdatedProject; readonly hash: string; readonly past: readonly string[] }

async function presentStamp(project: LibraryProject): Promise<string> {
  const [{ sha256Hex }, { readProjectBackupExtras }] = await Promise.all([loadFolder(), import('@/ui/projects/projectBackupDetails')]);
  return stampOf(project, (await readProjectBackupExtras(project.id)).details, sha256Hex);
}

export async function findCopies(handle: FileSystemDirectoryHandle): Promise<{ folder: SafetyCopyFolder; copies: FoundCopy[]; own: OwnThings[]; ownUnread: number; found: FoundProjects; ownUpdates: readonly string[] } | null> {
  const [{ findSafetyCopyFolder, isWholeCopy, photoIsThere, readSafetyCopy, safetyCopyIds }, { contentHash, differenceText, relationOf }, { pairPhotos, photosToPair }, { bringBackOwnThings, findOwnThings }, { halfOf }] =
    await Promise.all([loadFolder(), import('@/lib/library/safetyCopies/copyContent'), import('@/lib/library/safetyCopies/pairPhotos'), import('./ownThingsHere'), import('./bringBackProject')]);
  const inUse = get().folder;
  // What is here is compared by its own copies, so they are brought up to date first.
  if (inUse?.on && await inUse.handle.isSameEntry(handle).catch(() => false)) await copyNow();
  const folder = await findSafetyCopyFolder(handle);
  if (!folder) return null;
  const { projects } = useLibraryStore.getState();
  const known = await loadCopiedProjects();
  const read = await Promise.all((await safetyCopyIds(folder)).map(async id => ({ id, copy: await readSafetyCopy(folder, id) })));
  const all = read.flatMap(({ copy }) => isWholeCopy(copy) ? [copy] : []);
  const hashes = new Map(await Promise.all(all.map(async copy => [copy.id, await contentHash(copy)] as const)));
  const factsOf = (copy: SafetyCopy) => ({ hash: hashes.get(copy.id)!, past: copy.past ?? [] });
  const here: KnownHere[] = [];
  for (const project of projects.filter(isCopied)) {
    const row = known.find(entry => entry.projectId === project.id);
    const own = row && all.find(copy => copy.id === row.copyId && copy.writeId === row.writeId);
    // A state that is not in the folder yet is not known, and nothing may take its place.
    if (!row || !own || row.uncopied.length > 0 || row.stamp === '' || await presentStamp(project) !== row.stamp) continue;
    here.push({ updated: { projectId: project.id, name: project.name, stamp: row.stamp, here: own, row }, ...factsOf(own) });
  }
  const found = new Map<string, FoundProject>();
  /** Which photo here each photo of the copy is, for what lies beside the projects and names them by the ids of the other computer. */
  const noteFound = (copy: SafetyCopy, projectId: string, ours: ReturnType<typeof photosToPair>) => {
    if (found.has(copy.projectId)) return;
    const pairs = pairPhotos(photosToPair(copy.manifest.documents, copy.photos), ours);
    found.set(copy.projectId, { projectId, photos: new Map([...pairs].map(([id, photo]) => [id, { id: photo.id, file: photo.file }])) });
  };
  const placeOf = (copy: SafetyCopy): Pick<Extract<FoundCopy, { copy: SafetyCopy }>, 'state' | 'difference' | 'updates'> => {
    const facts = factsOf(copy);
    const relations = here.map(entry => ({ entry, relation: relationOf(facts, entry) }));
    const closest = (['same', 'newer', 'older', 'both'] as const).map(kind => relations.find(({ relation }) => relation === kind)).find(Boolean);
    if (!closest) {
      const row = known.find(({ cameFrom }) => cameFrom?.copyId === copy.id);
      const project = projects.find(entry => entry.id === row?.projectId && isCopied(entry));
      if (row && project) noteFound(copy, project.id, photosToPair(project.documents, row.photos));
      return { state: stateOf(copy, all, known, projects, facts.hash) };
    }
    const { entry, relation } = closest;
    const { updated } = entry;
    noteFound(copy, updated.projectId, photosToPair(updated.here.manifest.documents, updated.here.photos));
    if (relation === 'same') return { state: 'here' };
    const isSuperseded = all.some(other => other.id !== copy.id && factsOf(other).past.includes(facts.hash));
    if (relation === 'older' || isSuperseded) return { state: relation === 'older' ? 'older' : 'earlier' };
    return { difference: differenceText(copy, updated.here), ...(relation === 'newer' ? { state: 'newer', updates: updated } : { state: 'here-other' }) };
  };
  const copies: FoundCopy[] = [];
  for (const { id, copy } of read) {
    if (copy === null) continue;
    if (!isWholeCopy(copy)) { copies.push({ id, copy: null, state: copy }); continue; }
    const stored = Object.values(copy.photos);
    let missing = copy.manifest.excluded.length;
    for (const photo of stored) if (!await photoIsThere(folder, photo)) missing += 1;
    const place = placeOf(copy);
    const half = place.state === 'here' ? null : await halfOf(copy).catch(() => null);
    copies.push({ id, copy, photos: stored.length + copy.manifest.excluded.length, missing, ...half ? { state: 'half', difference: projects.find(project => project.id === half.projectId)?.name ?? '' } : place });
  }
  copies.sort((a, b) => (b.copy?.manifest.project.updatedAt ?? 0) - (a.copy?.manifest.project.updatedAt ?? 0));
  const { things, unread } = await findOwnThings(folder, await loadDeviceId());
  const trial = await bringBackOwnThings(folder, things, await loadDeviceId(), found, true).catch(() => null);
  return { folder, copies, own: things, ownUnread: unread, found, ownUpdates: trial?.updated ?? [] };
}

export interface BringBackProgress { readonly name: string; readonly project: number; readonly projects: number; readonly done: number; readonly total: number }

/** Another window works in the folder and does not let go. */
export class FolderBusyError extends Error {}

/** Waits a short while for the folder, and not at all after `signal`. Undefined when `signal` came first. */
async function withFolder<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T | undefined> {
  const wait = new AbortController();
  const giveUp = () => wait.abort();
  const timeout = setTimeout(giveUp, OTHER_WINDOW_MS);
  signal.addEventListener('abort', giveUp, { once: true });
  if (signal.aborted) giveUp();
  let started = false;
  try {
    return await navigator.locks.request(LOCK, { signal: wait.signal }, () => { started = true; clearTimeout(timeout); return work(); });
  } catch (error) {
    if (started || !wait.signal.aborted) throw error;
    if (signal.aborted) return undefined;
    throw new FolderBusyError('Another window works in the folder.');
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', giveUp);
  }
}

/**
 * The project if it is still as it was compared, with none of its photos open. Unsaved edits that wait to be restored
 * do not count: they stay, and open on their own.
 */
async function projectAsCompared({ projectId, stamp }: UpdatedProject): Promise<LibraryProject | null> {
  const project = useLibraryStore.getState().projects.find(entry => entry.id === projectId && isCopied(entry));
  return project && await presentStamp(project) === stamp && !await isOpen(projectId) ? project : null;
}

/** Whether a photo of the project is open in this window or another one. */
async function isOpen(projectId: string): Promise<boolean> {
  const [{ readRecoveryInventory }, { useDocumentTabsStore }, { useEditorStore }] = await Promise.all([
    import('@/lib/platform/lazySessionRecovery'), import('@/state/documentTabsStore'), import('@/state/editorStore')]);
  const openHere = [...useDocumentTabsStore.getState().tabs.map(tab => tab.session?.document), useEditorStore.getState().document];
  if (openHere.some(document => document && getProjectDocumentLink(document.id)?.projectId === projectId)) return true;
  const [everywhere, waiting] = await Promise.all([readRecoveryInventory({ lockManager: null }), readRecoveryInventory()]);
  if (everywhere.status !== 'read' || waiting.status !== 'read') return true;
  // What is not waiting is open in another window.
  const free = new Set(waiting.sessions.map(session => session.tabId));
  return everywhere.sessions.some(session => session.projectLink?.projectId === projectId && !free.has(session.tabId));
}

export interface BroughtCopy {
  readonly name: string;
  /** Null when it could not be added at all. */
  readonly back: Pick<BroughtBack, 'result' | 'known' | 'found'> | null;
  /** The project here that took over the later state, with the photos that only it has. */
  readonly updated: { readonly name: string; readonly onlyHere: readonly string[] } | null;
  /** The name of the project that an earlier try had left half, and that is complete now. */
  readonly wentOn: string | null;
  /** Not every photo could be read, so the project here was not brought up to date. */
  readonly unchanged: boolean;
  /** It was to bring the project here up to date, and stands beside it. */
  readonly beside: boolean;
}

/** Brings the chosen copies back one after the other. Stops between projects, at a full browser and when the folder does not answer. */
export async function bringBackCopies(
  handle: FileSystemDirectoryHandle, folder: SafetyCopyFolder, chosen: readonly { readonly copy: SafetyCopy; readonly updates?: UpdatedProject | undefined }[],
  own: readonly OwnThings[], foundBefore: FoundProjects, signal: AbortSignal, onProgress: (progress: BringBackProgress) => void,
): Promise<{ readonly projects: BroughtCopy[]; readonly own: OwnThingsBack | null }> {
  const [{ bringBackProject }, { bringUpToDate }] = await Promise.all([import('./bringBackProject'), import('./bringUpToDate')]);
  windows?.postMessage(LET_GO);
  await endRound();
  const done: BroughtCopy[] = [];
  const found = new Map(foundBefore);
  let ownBack: OwnThingsBack | null = null;
  await withFolder(signal, async () => {
    const inUse = await folderInUse();
    const same = inUse ? await inUse.handle.isSameEntry(handle).catch(() => false) : false;
    // What comes back belongs to this folder. With copies going to another one, they go on there as new projects.
    const belongs = same || !inUse?.on;
    const pick = same && inUse ? inUse.pick : crypto.randomUUID();
    if (!same && belongs) await rememberFolder({ handle, on: false, copiedAt: null, pick }, true);
    for (const [index, { copy, updates }] of chosen.entries()) {
      if (signal.aborted) break;
      const { name } = copy.manifest.project;
      const onPhoto = (photo: number, total: number) => onProgress({ name, project: index, projects: chosen.length, done: photo, total });
      try {
        const project = updates ? await projectAsCompared(updates) : null;
        const updated: BroughtUpToDate | null = updates && project ? await bringUpToDate(folder, copy, updates.here, updates.row, project, onPhoto, signal) : null;
        const back = updated ?? await bringBackProject(folder, copy, onPhoto, signal);
        if (back.known && belongs) await saveCopiedProject(back.known, pick);
        if (!updated || updated.known) found.set(copy.projectId, back.found);
        done.push({ name, back, updated: updated?.known && project ? { name: project.name, onlyHere: updated.onlyHere } : null,
          wentOn: 'wentOn' in back && back.wentOn ? useLibraryStore.getState().projects.find(({ id }) => id === back.result.projectId)?.name ?? name : null, unchanged: updated?.known === null, beside: updates !== undefined && !updated });
        if (back.result.storageFull !== undefined) break;
      } catch { done.push({ name, back: null, updated: null, wentOn: null, unchanged: false, beside: false }); }
    }
    if (own.length > 0 && !signal.aborted) ownBack = await (await import('./ownThingsHere')).bringBackOwnThings(folder, own, await loadDeviceId(), found);
  });
  if (get().folder?.on) copyAfterChange();
  return { projects: done, own: ownBack };
}
