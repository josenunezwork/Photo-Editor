/**
 * Safety copies while the app is open: every changed project is copied into the folder the person picked, a little after
 * the last change, and what lies in the folder is looked at again when the app starts and in quiet times. One window works
 * in the folder at a time (a lock); which folder it is, is read inside the lock, because another window may have changed it.
 */
import { create } from 'zustand';

import type { CopiedProject, UncopiedPhoto } from '@/lib/library/safetyCopies/copyProject';
import type { SafetyCopy, SafetyCopyFolder } from '@/lib/library/safetyCopies/safetyCopyFolder';
import type { LibraryProject } from '@/lib/library/types';
import { rememberSafetyCopiesOn } from '@/lib/platform/safetyCopiesStart';
import { useLibraryStore } from '@/state/libraryStore';
import type { BroughtBack } from './bringBackProject';
import { SAFETY_COPIES_COPY as COPY } from './safetyCopiesCopy';
import {
  loadCopiedProjects, loadDeviceId, loadRememberedFolder, loadSeenFiles, saveCopiedAt, saveCopiedProject, saveRememberedFolder, saveSeenFiles,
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

export type SafetyCopiesProblem = 'permission' | 'unreachable' | 'full' | 'failed';

interface SafetyCopiesState {
  /** Undefined until the device's memory was read. */
  readonly folder: RememberedFolder | null | undefined;
  readonly copying: { readonly name: string; readonly done: number; readonly total: number } | null;
  readonly problem: SafetyCopiesProblem | null;
  /** Photos whose present state has no copy, over all projects. */
  readonly uncopied: readonly UncopiedHere[];
}

export type UncopiedHere = UncopiedPhoto & { readonly project: string };

export const useSafetyCopies = create<SafetyCopiesState>(() => ({ folder: undefined, copying: null, problem: null, uncopied: [] }));
const set = useSafetyCopies.setState;
const get = useSafetyCopies.getState;

let timer: ReturnType<typeof setTimeout> | undefined;
/** When the first change came that no round has taken up yet. */
let changedAt: number | null = null;
let running: Promise<void> | null = null;
let runAgain = false;
let stop = new AbortController();
let following = false;
/** Looks and the grid's view lie outside the project's record, so the first round of a visit asks for them everywhere. */
let firstRound = true;
const settled = new Map<string, { readonly project: LibraryProject; readonly stamp: string }>();
let windows: BroadcastChannel | null = null;

function problemOf(error: unknown): SafetyCopiesProblem {
  const name = (error as { name?: unknown } | null)?.name;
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
    if (document.visibilityState === 'hidden' ? changedAt !== null : get().problem !== null) copyIn(0);
  });
  try {
    windows = new BroadcastChannel(LOCK);
    windows.onmessage = () => { void followOtherWindow().catch(() => undefined); };
  } catch { /* A round reads the folder again by itself. */ }
}

const tellWindows = (): void => { windows?.postMessage('changed'); };

/** Another window ended a round, chose another folder or turned the copies off: this one goes by the same. */
async function followOtherWindow(): Promise<void> {
  const [folder, known] = await Promise.all([loadRememberedFolder(), loadCopiedProjects()]);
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
  const [folder, known] = await Promise.all([loadRememberedFolder(), loadCopiedProjects()]);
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

/** Answers when to look again, or null when only the person can go on. */
async function copyRound(signal: AbortSignal): Promise<number | null> {
  const folderNow = await loadRememberedFolder();
  set({ folder: folderNow });
  if (!folderNow?.on) return null;
  // An empty list while the Library is still being read must not look like "nothing to copy".
  if (useLibraryStore.getState().hydrationStatus !== 'ready') return QUIET_MS;
  if (!await canWrite(folderNow.handle)) { set({ problem: 'permission' }); return null; }
  const { pick } = folderNow;
  const [{ copyIsWhole, openSafetyCopyFolder, sha256Hex }, { copyProject }, { readProjectBackupExtras },
    { loadProjectDocumentSnapshot }, { snapshotToSyncArchive }] = await Promise.all([
    loadFolder(), import('@/lib/library/safetyCopies/copyProject'), import('@/ui/projects/projectBackupDetails'),
    import('@/lib/library/projectDocuments'), import('@/lib/library/syncArchive')]);
  const folder = await openSafetyCopyFolder(folderNow.handle, COPY.readMe);
  const [known, seen, deviceId] = await Promise.all([loadCopiedProjects(), loadSeenFiles(), loadDeviceId()]);
  const byProject = new Map(known.map(row => [row.projectId, row]));
  let failure: SafetyCopiesProblem | null = null;
  try {
    for (const project of useLibraryStore.getState().projects.filter(isCopied)) {
      if (signal.aborted) return null;
      try {
        const row = byProject.get(project.id) ?? null;
        const whole = row !== null && row.copyId !== null && row.uncopied.length === 0
          && await copyIsWhole(folder, { copyId: row.copyId, writeId: row.writeId, photos: row.photos }, seen);
        const last = settled.get(project.id);
        if (whole && !firstRound && last?.project === project && last.stamp === row.stamp) continue;
        const { details } = await readProjectBackupExtras(project.id);
        const stamp = await sha256Hex(new TextEncoder().encode(JSON.stringify([project, details])));
        if (!whole || row.stamp !== stamp) {
          const next = await copyProject(folder, project, row, stamp, {
            details, signal, deviceId, seen, opens: photoOpens,
            readSnapshot: async id => {
              const snapshot = await loadProjectDocumentSnapshot(id, Infinity);
              return snapshot && snapshotToSyncArchive(snapshot, { maxObjectBytes: Infinity });
            },
            onPhoto: (done, total) => set({ copying: { name: project.name, done, total } }),
          });
          if (!await saveCopiedProject(next, pick)) return 0;
          byProject.set(project.id, next);
        }
        settled.set(project.id, { project, stamp });
      } catch (error) {
        if (signal.aborted) return null;
        failure = problemOf(error);
        // Only one project's own trouble lets the others go on.
        if (failure !== 'failed') break;
      }
    }
  } finally {
    await saveSeenFiles(seen, pick);
  }
  if (signal.aborted) return null;
  firstRound = false;
  set({ problem: failure, uncopied: uncopiedOf([...byProject.values()]) });
  if (failure === null) set({ folder: await saveCopiedAt(pick, Date.now()) });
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
  set({ folder, ...(forgetProjects ? { uncopied: [] } : {}) });
  tellWindows();
}

/** Ends a round between two photos and waits for it. */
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
  const folder = await loadRememberedFolder();
  set({ folder });
  return folder;
}

/** From now on projects are copied into this folder. Called from the person's own choice of it. */
export async function keepCopiesIn(handle: FileSystemDirectoryHandle): Promise<void> {
  if (!await canWrite(handle) && await handle.requestPermission?.({ mode: 'readwrite' }) !== 'granted') { set({ problem: 'permission' }); return; }
  await endRound();
  const before = await folderInUse();
  const same = before ? await before.handle.isSameEntry(handle).catch(() => false) : false;
  if (!same) { settled.clear(); firstRound = true; }
  await rememberFolder(same && before ? { ...before, handle, on: true } : { handle, on: true, copiedAt: null, pick: crypto.randomUUID() }, !same);
  set({ problem: null });
  await copyNow();
}

export async function allowFolderAgain(): Promise<void> {
  const handle = get().folder?.handle;
  if (!handle) return;
  if (await handle.requestPermission?.({ mode: 'readwrite' }) !== 'granted') return;
  set({ problem: null });
  await copyNow();
}

/** Stops the copying. The copies stay where they are. */
export async function turnOffSafetyCopies(): Promise<void> {
  const folder = await folderInUse();
  // Remembered first, so that a round of another window ends too.
  if (folder) await rememberFolder({ ...folder, on: false });
  await endRound();
  await folderInUse();
  set({ problem: null, copying: null });
}

/**
 * `here`: this very state is on this device. `here-other`: another state of a project that is here. `deleted`: it was here,
 * and was deleted. `earlier`: another copy in the folder went on from this one.
 */
export type FoundCopy =
  | { readonly id: string; readonly copy: SafetyCopy; readonly photos: number; readonly missing: number; readonly state: 'away' | 'here' | 'here-other' | 'deleted' | 'earlier' }
  | { readonly id: string; readonly copy: null; readonly state: 'damaged' | 'newer' };

const contentOf = ({ manifest, photos }: SafetyCopy): string => JSON.stringify([manifest.project.name, Object.values(photos).map(photo => photo.file).sort()]);

function stateOf(copy: SafetyCopy, all: readonly SafetyCopy[], known: readonly CopiedProject[], projects: readonly LibraryProject[]): Exclude<FoundCopy['state'], 'damaged' | 'newer'> {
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
  if (all.some(other => other.cameFrom?.writeId === copy.writeId)) return 'earlier';
  return project || known.some(isCopyOf) ? 'deleted' : 'away';
}

export async function findCopies(handle: FileSystemDirectoryHandle): Promise<{ folder: SafetyCopyFolder; copies: FoundCopy[] } | null> {
  const { findSafetyCopyFolder, isWholeCopy, photoIsThere, readSafetyCopy, safetyCopyIds } = await loadFolder();
  const folder = await findSafetyCopyFolder(handle);
  if (!folder) return null;
  const { projects } = useLibraryStore.getState();
  const known = await loadCopiedProjects();
  const read = await Promise.all((await safetyCopyIds(folder)).map(async id => ({ id, copy: await readSafetyCopy(folder, id) })));
  const all = read.flatMap(({ copy }) => isWholeCopy(copy) ? [copy] : []);
  const copies: FoundCopy[] = [];
  for (const { id, copy } of read) {
    if (copy === null) continue;
    if (!isWholeCopy(copy)) { copies.push({ id, copy: null, state: copy }); continue; }
    const stored = Object.values(copy.photos);
    let missing = copy.manifest.excluded.length;
    for (const photo of stored) if (!await photoIsThere(folder, photo)) missing += 1;
    copies.push({ id, copy, photos: stored.length + copy.manifest.excluded.length, missing, state: stateOf(copy, all, known, projects) });
  }
  copies.sort((a, b) => (b.copy?.manifest.project.updatedAt ?? 0) - (a.copy?.manifest.project.updatedAt ?? 0));
  return { folder, copies };
}

export interface BringBackProgress { readonly name: string; readonly project: number; readonly projects: number; readonly done: number; readonly total: number }

/** Brings the chosen copies back one after the other. Stops between projects, and at a full browser. */
export async function bringBackCopies(
  handle: FileSystemDirectoryHandle, folder: SafetyCopyFolder, chosen: readonly SafetyCopy[], signal: AbortSignal,
  onProgress: (progress: BringBackProgress) => void,
): Promise<{ readonly name: string; readonly back: BroughtBack | null }[]> {
  const { bringBackProject } = await import('./bringBackProject');
  await endRound();
  const done: { name: string; back: BroughtBack | null }[] = [];
  await navigator.locks.request(LOCK, async () => {
    const remembered = await folderInUse();
    const same = remembered ? await remembered.handle.isSameEntry(handle).catch(() => false) : false;
    // What comes back belongs to this folder. With copies going to another one, they go on there as new projects.
    const belongs = same || !remembered?.on;
    const pick = same && remembered ? remembered.pick : crypto.randomUUID();
    if (!same && belongs) await rememberFolder({ handle, on: false, copiedAt: null, pick }, true);
    for (const [index, copy] of chosen.entries()) {
      if (signal.aborted) break;
      const { name } = copy.manifest.project;
      try {
        const back = await bringBackProject(folder, copy, (photo, total) =>
          onProgress({ name, project: index, projects: chosen.length, done: photo, total }));
        if (back.known && belongs) await saveCopiedProject(back.known, pick);
        done.push({ name, back });
        if (back.result.storageFull !== undefined) break;
      } catch { done.push({ name, back: null }); }
    }
  });
  if (get().folder?.on) copyAfterChange();
  return done;
}
