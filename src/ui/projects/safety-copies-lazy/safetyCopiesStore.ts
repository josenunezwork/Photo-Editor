/**
 * Safety copies while the app is open: every changed project is copied into the folder the person picked, a little after
 * the last change. One tab copies at a time (a lock), and bringing back takes the same lock.
 */
import { create } from 'zustand';

import type { CopiedProject } from '@/lib/library/safetyCopies/copyProject';
import type { SafetyCopy, SafetyCopyFolder } from '@/lib/library/safetyCopies/safetyCopyFolder';
import type { LibraryProject } from '@/lib/library/types';
import { rememberSafetyCopiesOn } from '@/lib/platform/safetyCopiesStart';
import { useLibraryStore } from '@/state/libraryStore';
import type { BroughtBack } from './bringBackProject';
import { SAFETY_COPIES_COPY as COPY } from './safetyCopiesCopy';
import { loadCopiedProjects, loadRememberedFolder, saveCopiedProject, saveRememberedFolder, type RememberedFolder } from './safetyCopiesDb';

// The page that shows the line loads this file for everyone; what copies and brings back loads when a folder is in use.
const loadFolder = () => import('@/lib/library/safetyCopies/safetyCopyFolder');

const LOCK = 'gimpshop-safety-copies';
/** Copies start this long after the last change, so a photo being worked on is copied once. */
const QUIET_MS = 15_000;
/** A folder that could not be reached, and a tab that waits for another one, look again this often. */
const AGAIN_MS = 5 * 60_000;

export type SafetyCopiesProblem = 'permission' | 'unreachable' | 'full' | 'failed';

interface SafetyCopiesState {
  /** Undefined until the device's memory was read. */
  readonly folder: RememberedFolder | null | undefined;
  readonly copying: { readonly name: string; readonly done: number; readonly total: number } | null;
  readonly problem: SafetyCopiesProblem | null;
  /** Photos that could not be read, over all projects. */
  readonly unreadPhotos: number;
}

export const useSafetyCopies = create<SafetyCopiesState>(() => ({ folder: undefined, copying: null, problem: null, unreadPhotos: 0 }));
const set = useSafetyCopies.setState;
const get = useSafetyCopies.getState;

let timer: ReturnType<typeof setTimeout> | undefined;
let running: Promise<void> | null = null;
let runAgain = false;
let stop = new AbortController();
let following = false;
/** Looks and the grid's view lie outside the project's record, so the first round of a visit asks for them everywhere. */
let firstRound = true;
const seen = new Map<string, LibraryProject>();

function problemOf(error: unknown): SafetyCopiesProblem {
  const name = (error as { name?: unknown } | null)?.name;
  if (name === 'QuotaExceededError') return 'full';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'permission';
  return name === 'NotFoundError' ? 'unreachable' : 'failed';
}

const canWrite = async (handle: FileSystemDirectoryHandle): Promise<boolean> =>
  handle.queryPermission === undefined || await handle.queryPermission({ mode: 'readwrite' }) === 'granted';

function copyLater(wait = QUIET_MS): void {
  clearTimeout(timer);
  timer = setTimeout(() => { void copyNow(); }, wait);
}

function follow(): void {
  if (following) return;
  following = true;
  useLibraryStore.subscribe((state, before) => { if (state.projects !== before.projects && get().folder?.on) copyLater(); });
  // The last chance before a tab is closed; what does not finish starts over next time.
  document.addEventListener('visibilitychange', () => {
    if (!get().folder?.on) return;
    if (document.visibilityState === 'hidden' ? timer !== undefined : get().problem !== null) copyLater(0);
  });
}

/** Reads what the device remembers and, where the person picked a folder, starts to copy. */
export async function loadSafetyCopies(): Promise<void> {
  if (get().folder !== undefined) return;
  const [folder, known] = await Promise.all([loadRememberedFolder(), loadCopiedProjects()]);
  if (get().folder !== undefined) return;
  set({ folder, unreadPhotos: countUnread(known) });
  follow();
  if (folder?.on) copyLater(0);
}

function countUnread(known: readonly CopiedProject[]): number {
  const here = new Set(useLibraryStore.getState().projects.filter(isCopied).map(project => project.id));
  return known.reduce((sum, row) => sum + (here.has(row.projectId) ? row.unreadPhotos : 0), 0);
}

const isCopied = (project: LibraryProject): boolean => project.deletedAt === undefined;

/** Copies every changed project now. A call during a round adds one more after it. */
export function copyNow(): Promise<void> {
  clearTimeout(timer);
  timer = undefined;
  if (running) { runAgain = true; return running; }
  running = navigator.locks.request(LOCK, { ifAvailable: true }, async lock => {
    if (lock) await copyRound();
    else copyLater(AGAIN_MS);
  }).then(() => undefined, (error: unknown) => { set({ problem: problemOf(error) }); }).finally(() => {
    running = null;
    set({ copying: null });
    if (runAgain) { runAgain = false; copyLater(); }
    else if (get().problem !== null && get().problem !== 'permission' && get().folder?.on) copyLater(AGAIN_MS);
  });
  return running;
}

async function copyRound(): Promise<void> {
  const remembered = get().folder;
  // An empty list while the Library is still being read must not look like "nothing to copy".
  if (!remembered?.on || useLibraryStore.getState().hydrationStatus !== 'ready') { if (remembered?.on) copyLater(); return; }
  const signal = stop.signal;
  try {
    if (!await canWrite(remembered.handle)) { set({ problem: 'permission' }); return; }
    const [{ fileNamesIn, openSafetyCopyFolder, safetyCopyFileName, sha256Hex }, { copyProject }, { readProjectBackupExtras },
      { loadProjectDocumentSnapshot }, { snapshotToSyncArchive }] = await Promise.all([
      loadFolder(), import('@/lib/library/safetyCopies/copyProject'), import('@/ui/projects/projectBackupDetails'),
      import('@/lib/library/projectDocuments'), import('@/lib/library/syncArchive')]);
    const folder = await openSafetyCopyFolder(remembered.handle, COPY.readMe);
    const [copies, known] = await Promise.all([fileNamesIn(folder.projects), loadCopiedProjects()]);
    const byProject = new Map(known.map(row => [row.projectId, row]));
    let failure: SafetyCopiesProblem | null = null;
    for (const project of useLibraryStore.getState().projects.filter(isCopied)) {
      if (signal.aborted) return;
      const row = byProject.get(project.id) ?? null;
      const there = row !== null && copies.has(safetyCopyFileName(row.copyId));
      if (there && row.stamp !== '' && row.unreadPhotos === 0 && !firstRound && seen.get(project.id) === project) continue;
      const { details } = await readProjectBackupExtras(project.id);
      const stamp = await sha256Hex(new TextEncoder().encode(JSON.stringify([project, details])));
      if (there && row.stamp === stamp && row.unreadPhotos === 0) { seen.set(project.id, project); continue; }
      try {
        const next = await copyProject(folder, project, row, stamp, {
          details, signal,
          readSnapshot: async id => {
            const snapshot = await loadProjectDocumentSnapshot(id, Infinity);
            return snapshot && snapshotToSyncArchive(snapshot, { maxObjectBytes: Infinity });
          },
          onPhoto: (done, total) => set({ copying: { name: project.name, done, total } }),
        });
        await saveCopiedProject(next);
        byProject.set(project.id, next);
        seen.set(project.id, project);
      } catch (error) {
        if (signal.aborted) return;
        failure = problemOf(error);
        // Only one project's own trouble lets the others go on.
        if (failure !== 'failed') break;
      }
    }
    firstRound = false;
    set({ problem: failure, unreadPhotos: countUnread([...byProject.values()]) });
    if (failure === null) await rememberFolder({ ...remembered, copiedAt: Date.now() });
  } catch (error) {
    if (!signal.aborted) set({ problem: problemOf(error) });
  }
}

async function rememberFolder(folder: RememberedFolder, forgetProjects = false): Promise<void> {
  await saveRememberedFolder(folder, forgetProjects);
  rememberSafetyCopiesOn(folder.on);
  set({ folder });
}

/** Ends a round between two photos and waits for it. */
async function endRound(): Promise<void> {
  stop.abort();
  runAgain = false;
  await running;
  clearTimeout(timer);
  timer = undefined;
  stop = new AbortController();
}

/** From now on projects are copied into this folder. Called from the person's own choice of it. */
export async function keepCopiesIn(handle: FileSystemDirectoryHandle): Promise<void> {
  if (!await canWrite(handle) && await handle.requestPermission?.({ mode: 'readwrite' }) !== 'granted') { set({ problem: 'permission' }); return; }
  await endRound();
  const before = get().folder;
  const same = before ? await before.handle.isSameEntry(handle).catch(() => false) : false;
  if (!same) { seen.clear(); firstRound = true; }
  await rememberFolder({ handle, on: true, copiedAt: same && before ? before.copiedAt : null }, !same);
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
  await endRound();
  const folder = get().folder;
  if (folder) await rememberFolder({ ...folder, on: false });
  set({ problem: null, copying: null });
}

/** `here`: the project is on this device. `deleted`: it was, and was deleted here. */
export type FoundCopy =
  | { readonly id: string; readonly copy: SafetyCopy; readonly photos: number; readonly missing: number; readonly state: 'away' | 'here' | 'here-older' | 'deleted' }
  | { readonly id: string; readonly copy: null; readonly state: 'damaged' | 'newer' };

export async function findCopies(handle: FileSystemDirectoryHandle): Promise<{ folder: SafetyCopyFolder; copies: FoundCopy[] } | null> {
  const { findSafetyCopyFolder, photoIsWhole, readSafetyCopy, safetyCopyIds } = await loadFolder();
  const folder = await findSafetyCopyFolder(handle);
  if (!folder) return null;
  const { projects } = useLibraryStore.getState();
  const known = await loadCopiedProjects();
  const copies: FoundCopy[] = [];
  for (const id of await safetyCopyIds(folder)) {
    const copy = await readSafetyCopy(folder, id);
    if (copy === null) continue;
    if (typeof copy === 'string') { copies.push({ id, copy: null, state: copy }); continue; }
    const stored = Object.values(copy.photos);
    let missing = copy.manifest.excluded.length;
    for (const photo of stored) if (!await photoIsWhole(folder, photo)) missing += 1;
    // A copy brought back after its project was deleted has two rows; the one whose project is here counts.
    const rows = known.filter(entry => entry.copyId === id);
    const row = rows.find(entry => projects.some(project => project.id === entry.projectId)) ?? rows[0];
    const project = projects.find(entry => entry.id === (row?.projectId ?? copy.projectId));
    const state = !project ? row ? 'deleted' : 'away' : project.deletedAt !== undefined ? 'deleted'
      : row?.writeId !== copy.writeId && copy.manifest.project.updatedAt > project.updatedAt ? 'here-older' : 'here';
    copies.push({ id, copy, photos: stored.length + copy.manifest.excluded.length, missing, state });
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
    const remembered = get().folder;
    const same = remembered ? await remembered.handle.isSameEntry(handle).catch(() => false) : false;
    // What comes back belongs to this folder. With copies going to another one, they go on there as new projects.
    const belongs = same || !remembered?.on;
    if (!same && belongs) await rememberFolder({ handle, on: false, copiedAt: null }, true);
    for (const [index, copy] of chosen.entries()) {
      if (signal.aborted) break;
      const { name } = copy.manifest.project;
      try {
        const back = await bringBackProject(folder, copy, (photo, total) =>
          onProgress({ name, project: index, projects: chosen.length, done: photo, total }));
        if (back.known && belongs) await saveCopiedProject(back.known);
        done.push({ name, back });
        if (back.result.storageFull !== undefined) break;
      } catch { done.push({ name, back: null }); }
    }
  });
  if (get().folder?.on) copyLater();
  return done;
}
