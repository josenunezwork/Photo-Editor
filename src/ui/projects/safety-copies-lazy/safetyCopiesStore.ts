/**
 * Safety copies while the app is open: every changed project is copied into the folder the person picked, a little after
 * the last change, and what lies in the folder is looked at again when the app starts and in quiet times. One window works
 * in the folder at a time (a lock); which folder it is, is read inside the lock, because another window may have changed it.
 */
import { create } from 'zustand';

import type { CopiedProject, UncopiedPhoto } from '@/lib/library/safetyCopies/copyProject';
import {
  copyContentSignature, describeSafetyCopyDiff, diffSafetyCopyAgainstProject, hasSafetyCopyChanges, localProjectContentSignature, type SafetyCopyDiff,
} from '@/lib/library/safetyCopies/safetyCopyDiff';
import type { SafetyCopy, SafetyCopyFolder } from '@/lib/library/safetyCopies/safetyCopyFolder';
import type { MergedWorkspaceItems } from '@/lib/library/safetyCopies/workspaceCopy';
import type { LibraryProject } from '@/lib/library/types';
import { isLinkedSource } from '@/lib/library/linkedSource';
import { getPlatformHost } from '@/lib/platform/host/platformHost';
import { rememberSafetyCopiesOn } from '@/lib/platform/safetyCopiesStart';
import { useLibraryStore } from '@/state/libraryStore';
import type { AppliedSafetyCopyChanges } from './applySafetyCopyChanges';
import type { BroughtBack } from './bringBackProject';
import { SAFETY_COPIES_COPY as COPY } from './safetyCopiesCopy';
import {
  loadCopiedProjects, loadCopyRecords, loadDeviceId, loadRememberedFolder, loadSeenFiles, saveCopiedAt, saveCopiedProject, saveRememberedFolder, saveSeenFiles,
  type RememberedFolder,
} from './safetyCopiesDb';
import type { WorkspaceItemCounts, WorkspaceRestoreResult } from './workspaceCopyIo';

// The page that shows the line loads this file for everyone; what copies and brings back loads when a folder is in use.
const loadFolder = () => import('@/lib/library/safetyCopies/safetyCopyFolder');

function currentDeviceName(): string {
  if (getPlatformHost().folders !== null) return 'Mac app';
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const platform = /Macintosh|Mac OS/iu.test(ua) ? 'Mac' : /Windows/iu.test(ua) ? 'Windows' : /Linux/iu.test(ua) ? 'Linux' : '';
  const browser = /Edg\//u.test(ua) ? 'Edge' : /Chrome\//u.test(ua) ? 'Chrome' : /Safari\//u.test(ua) ? 'Safari' : /Firefox\//u.test(ua) ? 'Firefox' : '';
  if (browser && platform) return `${browser} on ${platform}`;
  return browser || platform || 'This computer';
}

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
}

export type UncopiedHere = UncopiedPhoto & { readonly project: string };

export const useSafetyCopies = create<SafetyCopiesState>(() => ({ folder: undefined, copying: null, looking: false, problem: null, mended: false, folderLost: false, renewed: [], uncopied: [] }));
const set = useSafetyCopies.setState;
const get = useSafetyCopies.getState;

let timer: ReturnType<typeof setTimeout> | undefined;
/** When the first change came that no round has taken up yet. */
let changedAt: number | null = null;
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
    if (document.visibilityState === 'hidden' ? changedAt !== null : get().problem !== null) copyIn(0);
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
        const detailsText = JSON.stringify(details);
        const last = stamps.get(project.id);
        const stamp = last?.project === project && last.details === detailsText ? last.stamp
          : await sha256Hex(new TextEncoder().encode(JSON.stringify([project, details])));
        stamps.set(project.id, { project, details: detailsText, stamp });
        const isQuiet = whole && row.stamp === stamp;
        // Linked originals are looked at in every round: another app can change them without the project knowing.
        if (isQuiet && !project.documents.some(ref => isLinkedSource(ref.source))) continue;
        const next = await copyProject(folder, project, row, stamp, {
          details, signal, deviceId, deviceName: currentDeviceName(), seen, remember, opens: photoOpens,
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
    if (failure === null && !signal.aborted && folder.root) {
      try {
        const [{ writeSafetyWorkspace }, { readLocalWorkspaceSnapshot }] = await Promise.all([
          import('@/lib/library/safetyCopies/workspaceCopy'),
          import('./workspaceCopyIo'),
        ]);
        const snapshot = await readLocalWorkspaceSnapshot(deviceId, currentDeviceName());
        await writeSafetyWorkspace(folder, snapshot);
      } catch (error) {
        if (signal.aborted) return null;
        const workspaceProblem = problemOf(error);
        if (workspaceProblem === 'silent' || workspaceProblem === 'full' || workspaceProblem === 'permission' || workspaceProblem === 'unreachable') {
          failure = workspaceProblem;
        }
      }
    }
  } finally {
    // Only spares reading the files again, so a browser that has no room for it loses nothing.
    await saveSeenFiles(seen, pick).catch(() => undefined);
  }
  if (signal.aborted) return null;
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

export type FoundWorkspace =
  | { readonly status: 'ok'; readonly items: MergedWorkspaceItems; readonly all: WorkspaceItemCounts; readonly missing: WorkspaceItemCounts; readonly summaryLines: readonly string[] }
  | { readonly status: 'damaged' | 'newer' | 'unread' };

/**
 * `here`: this very state is on this device. `here-other`: another state of a project that is here. `deleted`: it was here,
 * and was deleted. `earlier`: another copy in the folder went on from this one.
 */
export type FoundCopy =
  | {
    readonly id: string;
    readonly copy: SafetyCopy;
    readonly photos: number;
    readonly missing: number;
    readonly state: 'away' | 'here' | 'here-other' | 'deleted' | 'earlier';
    readonly fromComputer?: string;
    readonly localProjectId?: string;
    readonly localProjectName?: string;
    readonly diff?: SafetyCopyDiff;
    readonly diffSummary?: string;
  }
  | { readonly id: string; readonly copy: null; readonly state: 'damaged' | 'newer' | 'unread' };

function sameCopyAsLocal(
  copy: SafetyCopy,
  row: CopiedProject,
  all: readonly SafetyCopy[],
  projects: readonly LibraryProject[],
): boolean {
  const own = row.copyId ? all.find(entry => entry.id === row.copyId) : undefined;
  const project = projects.find(entry => entry.id === row.projectId && isCopied(entry));
  const copySig = copyContentSignature(copy);
  if (project) {
    const liveSig = localProjectContentSignature(project, row.photos, own);
    if (liveSig !== null) return liveSig === copySig;
  }
  return own ? copyContentSignature(own) === copySig : false;
}

interface CopyMatch {
  readonly state: Exclude<FoundCopy['state'], 'damaged' | 'newer' | 'unread'>;
  readonly localProject?: LibraryProject;
  readonly localRow?: CopiedProject;
  readonly ownCopy?: SafetyCopy;
}

function classifyCopy(copy: SafetyCopy, all: readonly SafetyCopy[], known: readonly CopiedProject[], projects: readonly LibraryProject[]): CopyMatch {
  const isHere = (id: string) => projects.some(project => project.id === id && isCopied(project));
  const here = known.filter(row => isHere(row.projectId));
  // Brought back and not changed since: its own copy, once there is one, holds the same.
  const stillHolds = (row: CopiedProject) => {
    const own = all.find(entry => entry.id === row.copyId);
    const project = projects.find(entry => entry.id === row.projectId && isCopied(entry));
    if (project) {
      const liveSig = localProjectContentSignature(project, row.photos, own);
      if (liveSig !== null) return liveSig === copyContentSignature(copy);
    }
    return !own || copyContentSignature(own) === copyContentSignature(copy);
  };
  if (here.some(row => (row.copyId === copy.id && row.writeId === copy.writeId) || (row.cameFrom?.writeId === copy.writeId && stillHolds(row)))) {
    return { state: 'here' };
  }
  const isCopyOf = (row: CopiedProject) => row.copyId === copy.id || row.cameFrom?.copyId === copy.id;
  const relatedRow = here.find(row => isCopyOf(row) || (row.copyId !== null && row.copyId === copy.cameFrom?.copyId));
  if (relatedRow) {
    if (sameCopyAsLocal(copy, relatedRow, all, projects)) return { state: 'here' };
    const localProject = projects.find(entry => entry.id === relatedRow.projectId && isCopied(entry));
    const ownCopy = relatedRow.copyId ? all.find(entry => entry.id === relatedRow.copyId) : undefined;
    return { state: 'here-other', ...(localProject ? { localProject } : {}), localRow: relatedRow, ...(ownCopy ? { ownCopy } : {}) };
  }
  const project = projects.find(entry => entry.id === copy.projectId);
  if (project && isCopied(project)) {
    const localRow = known.find(row => row.projectId === project.id);
    if (copy.manifest.project.updatedAt === project.updatedAt || (localRow && sameCopyAsLocal(copy, localRow, all, projects))) {
      return { state: 'here' };
    }
    const ownCopy = localRow?.copyId ? all.find(entry => entry.id === localRow.copyId) : undefined;
    return { state: 'here-other', localProject: project, ...(localRow ? { localRow } : {}), ...(ownCopy ? { ownCopy } : {}) };
  }
  if (all.some(other => other.cameFrom?.writeId === copy.writeId)) return { state: 'earlier' };
  return { state: project || known.some(isCopyOf) ? 'deleted' : 'away' };
}

function computerLabelsOf(all: readonly SafetyCopy[], localDeviceId: string, localDeviceName: string): Map<string, string> {
  const labels = new Map<string, string>();
  const otherDevices = [...new Set(all.map(copy => copy.deviceId).filter(id => id !== localDeviceId))].sort();
  const otherNames = new Map<string, string>();
  for (const copy of all) {
    if (copy.deviceId !== localDeviceId && copy.deviceName && !otherNames.has(copy.deviceId)) {
      otherNames.set(copy.deviceId, copy.deviceName);
    }
  }
  const nameCounts = new Map<string, number>();
  for (const name of otherNames.values()) nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);
  let otherIndex = 2;
  for (const id of otherDevices) {
    const named = otherNames.get(id);
    if (named && named !== localDeviceName && nameCounts.get(named) === 1) {
      labels.set(id, named);
    } else if (otherDevices.length === 1) {
      labels.set(id, 'Another computer');
    } else {
      labels.set(id, `Computer ${otherIndex.toString()}`);
      otherIndex += 1;
    }
  }
  if (localDeviceId) labels.set(localDeviceId, 'This computer');
  return labels;
}

export async function findCopies(handle: FileSystemDirectoryHandle): Promise<{ folder: SafetyCopyFolder; copies: FoundCopy[]; workspace: FoundWorkspace | null } | null> {
  const { findSafetyCopyFolder, isWholeCopy, photoIsThere, readSafetyCopy, safetyCopyIds } = await loadFolder();
  const folder = await findSafetyCopyFolder(handle);
  if (!folder) return null;
  const { projects } = useLibraryStore.getState();
  const [known, localDeviceId] = await Promise.all([loadCopiedProjects(), loadDeviceId().catch(() => '')]);
  const read = await Promise.all((await safetyCopyIds(folder)).map(async id => ({ id, copy: await readSafetyCopy(folder, id) })));
  const all = read.flatMap(({ copy }) => isWholeCopy(copy) ? [copy] : []);
  const computerLabels = computerLabelsOf(all, localDeviceId, currentDeviceName());
  const copies: FoundCopy[] = [];
  for (const { id, copy } of read) {
    if (copy === null) continue;
    if (!isWholeCopy(copy)) { copies.push({ id, copy: null, state: copy }); continue; }
    const stored = Object.values(copy.photos);
    let missing = copy.manifest.excluded.length;
    for (const photo of stored) if (!await photoIsThere(folder, photo)) missing += 1;
    const match = classifyCopy(copy, all, known, projects);
    let state = match.state;
    let diff: SafetyCopyDiff | undefined;
    let diffSummary: string | undefined;
    if (state === 'here-other' && match.localProject) {
      const candidateDiff = diffSafetyCopyAgainstProject(copy, match.localProject, match.localRow?.photos ?? {}, match.ownCopy);
      if (!hasSafetyCopyChanges(candidateDiff) && match.localRow && match.localProject.documents.every(ref => match.localRow!.photos[ref.id] !== undefined)) {
        state = 'here';
      } else {
        diff = candidateDiff;
        diffSummary = describeSafetyCopyDiff(candidateDiff);
      }
    }
    const fromComputer = computerLabels.get(copy.deviceId) ?? 'Another computer';
    copies.push({
      id,
      copy,
      photos: stored.length + copy.manifest.excluded.length,
      missing,
      state,
      fromComputer,
      ...(state === 'here-other' && match.localProject ? { localProjectId: match.localProject.id, localProjectName: match.localProject.name } : {}),
      ...(diff ? { diff } : {}),
      ...(diffSummary ? { diffSummary } : {}),
    });
  }
  copies.sort((a, b) => (b.copy?.manifest.project.updatedAt ?? 0) - (a.copy?.manifest.project.updatedAt ?? 0));

  let workspace: FoundWorkspace | null = null;
  if (folder.root) {
    try {
      const [{ mergeWorkspaceSnapshots, readSafetyWorkspace }, { inspectWorkspaceItems, workspaceCountLines }] = await Promise.all([
        import('@/lib/library/safetyCopies/workspaceCopy'),
        import('./workspaceCopyIo'),
      ]);
      const foundWorkspace = await readSafetyWorkspace(folder);
      if (typeof foundWorkspace === 'string') {
        workspace = { status: foundWorkspace };
      } else if (foundWorkspace !== null) {
        const items = mergeWorkspaceSnapshots(foundWorkspace);
        const { all: allCounts, missing } = inspectWorkspaceItems(items);
        if (allCounts.total > 0) {
          workspace = { status: 'ok', items, all: allCounts, missing, summaryLines: workspaceCountLines(allCounts) };
        }
      }
    } catch { /* Workspace file is optional; never blocks project copies. */ }
  }
  return { folder, copies, workspace };
}

/** Restores brand kits with logos, looks from Adjust, text styles, layer styles and export presets from the folder. */
export async function bringBackWorkspace(items: MergedWorkspaceItems): Promise<WorkspaceRestoreResult> {
  const { restoreWorkspaceItems } = await import('./workspaceCopyIo');
  return restoreWorkspaceItems(items);
}

/** Applies only the changed photos and metadata from another computer's copy into the matching local project, with Undo. */
export async function takeOverCopyChanges(
  handle: FileSystemDirectoryHandle,
  folder: SafetyCopyFolder,
  copy: SafetyCopy,
  localProjectId: string,
  diff: SafetyCopyDiff,
  signal: AbortSignal,
  onPhoto: (done: number, total: number) => void,
): Promise<AppliedSafetyCopyChanges | null> {
  const { applySafetyCopyChanges } = await import('./applySafetyCopyChanges');
  windows?.postMessage(LET_GO);
  await endRound();
  let applied: AppliedSafetyCopyChanges | null = null;
  await withFolder(signal, async () => {
    const localProject = useLibraryStore.getState().projects.find(project => project.id === localProjectId && isCopied(project));
    if (!localProject) return;
    const inUse = await folderInUse();
    const same = inUse ? await inUse.handle.isSameEntry(handle).catch(() => false) : false;
    const belongs = same || !inUse?.on;
    const pick = same && inUse ? inUse.pick : crypto.randomUUID();
    const known = await loadCopiedProjects();
    const localKnown = known.find(row => row.projectId === localProjectId) ?? null;
    applied = await applySafetyCopyChanges(folder, copy, localProject, localKnown, diff, onPhoto, signal);
    if (applied.known && belongs && same) await saveCopiedProject(applied.known, pick);
  });
  if (get().folder?.on) copyAfterChange();
  return applied;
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

/** Brings the chosen copies back one after the other. Stops between projects, at a full browser and when the folder does not answer. */
export async function bringBackCopies(
  handle: FileSystemDirectoryHandle, folder: SafetyCopyFolder, chosen: readonly SafetyCopy[], signal: AbortSignal,
  onProgress: (progress: BringBackProgress) => void,
): Promise<{ readonly name: string; readonly back: BroughtBack | null }[]> {
  const { bringBackProject } = await import('./bringBackProject');
  windows?.postMessage(LET_GO);
  await endRound();
  const done: { name: string; back: BroughtBack | null }[] = [];
  await withFolder(signal, async () => {
    const inUse = await folderInUse();
    const same = inUse ? await inUse.handle.isSameEntry(handle).catch(() => false) : false;
    // What comes back belongs to this folder. With copies going to another one, they go on there as new projects.
    const belongs = same || !inUse?.on;
    const pick = same && inUse ? inUse.pick : crypto.randomUUID();
    if (!same && belongs) await rememberFolder({ handle, on: false, copiedAt: null, pick }, true);
    for (const [index, copy] of chosen.entries()) {
      if (signal.aborted) break;
      const { name } = copy.manifest.project;
      try {
        const back = await bringBackProject(folder, copy, (photo, total) =>
          onProgress({ name, project: index, projects: chosen.length, done: photo, total }), signal);
        if (back.known && belongs) await saveCopiedProject(back.known, pick);
        done.push({ name, back });
        if (back.result.storageFull !== undefined) break;
      } catch { done.push({ name, back: null }); }
    }
  });
  if (get().folder?.on) copyAfterChange();
  return done;
}
