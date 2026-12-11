// A hot folder: a folder a person granted on desktop and switched on for one project and one saved
// Look (Method). While it is on, each new photo dropped into the folder is added to the project and
// run through the Look by the existing run entry; when a result is kept, it is written into the
// hot folder's output subfolder. Writes happen only inside that subfolder; originals are never moved,
// replaced or deleted. Only a person's click in the project page switches it on (docs/adr/0268-draft-a-watched-hot-folder-on-desktop.md):
// nothing in automation, Ask or MCP imports this module, and a test holds that.
//
// This module knows nothing about React, the library or the Method code: the caller passes them in
// as `HotFolderDeps`, so tests drive it with fakes.

import type { DESKTOP_MAX_FILES as CONTRACT_MAX_FILES, DESKTOP_MAX_PATH_LENGTH as CONTRACT_MAX_PATH, DesktopErrorCode } from '@/lib/platform/host/desktopBridgeContract';
import type { PlatformFoldersSection } from '@/lib/platform/host/platformHost';
import {
  emptyHotFolderLedger,
  HOT_FOLDER_LEDGER_FILE,
  HotFolderLedgerDamagedError,
  isHotFolderOwnOutput,
  isNewToHotFolderLedger,
  parseHotFolderLedger,
  serializeHotFolderLedger,
  withHotFolderLedgerEntry,
  type HotFolderLedger,
  type HotFolderLedgerEntry,
} from './hotFolderLedger';

export const HOT_FOLDER_DEFAULT_OUTPUT = 'GIMPshop output';
/** Quiet time after a change before the folder is listed again. A file is read only once two listings agree on it. */
export const HOT_FOLDER_DEBOUNCE_MS = 1500;
/** Most photos read and added in one pass; the rest wait for the next pass. */
export const HOT_FOLDER_BATCH = 12;
/** How deep the hot folder looks for photos. */
export const HOT_FOLDER_MAX_DEPTH = 3;
const MAX_NAME_ATTEMPTS = 50;
// Pinned to the contract's literals at compile time; feature code may not import the contract's runtime.
const DESKTOP_MAX_FILES: typeof CONTRACT_MAX_FILES = 5000;
const DESKTOP_MAX_PATH_LENGTH: typeof CONTRACT_MAX_PATH = 1024;
const UNSAFE_PATH_CHARACTER = /[:\\\u0000-\u001f\u007f]/u;
const UNSAFE_SEGMENT = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)|[. ]$/iu;

/** The contract's relative-path rule, so the hot folder never asks for a path the bridge would refuse. */
function isSafeRelativePath(value: string): boolean {
  if (value.length === 0 || value.length > DESKTOP_MAX_PATH_LENGTH || UNSAFE_PATH_CHARACTER.test(value) || value.startsWith('/')) return false;
  return value.split('/').every(segment => segment !== '' && !UNSAFE_SEGMENT.test(segment));
}

export interface HotFolderConfig {
  readonly grantId: string;
  /** The folder's display name, for the panel only. */
  readonly grantName: string;
  readonly projectId: string;
  readonly methodId: string;
  /** A single folder name inside the granted folder. */
  readonly outputSubfolder: string;
}

/** `ledger-damaged`: the saved ledger could not be understood; it is left untouched and nothing runs. */
export type HotFolderPauseReason = 'person' | 'gone' | 'too-many' | 'no-output-folder' | 'ledger-damaged' | 'failed';

export type HotFolderStatus =
  | { readonly kind: 'off' }
  | { readonly kind: 'watching' | 'paused'; readonly reason?: HotFolderPauseReason; readonly queued: number; readonly done: number; readonly failed: number };

/** What adding one photo to the project gave. */
export type HotFolderAddResult =
  | { readonly kind: 'added'; readonly documentId: string; readonly head: string }
  /**
   * The same photo is already in the project, untouched (for example added just before the app closed,
   * before the ledger was saved): it is queued for the Look like a new one. A caller that cannot say
   * which project photo it is returns `failed`.
   */
  | { readonly kind: 'already-in-project'; readonly documentId: string; readonly head: string }
  | { readonly kind: 'failed' };

export type HotFolderRunResult = 'started' | 'busy' | 'failed';

export interface HotFolderDeps {
  readonly folders: Pick<PlatformFoldersSection, 'entries' | 'read' | 'write' | 'watch' | 'unwatch' | 'onChanged'>;
  isIngestable(name: string): boolean;
  /** Adds the photo to the project through the existing import path. */
  addPhoto(file: File): Promise<HotFolderAddResult>;
  /** Starts the Look on these project photos through the existing run entry. `busy`: try again later. */
  runLook(documentIds: readonly string[]): Promise<HotFolderRunResult>;
  /** The photo's current head; `null` when it is no longer in the project. */
  photoHead(documentId: string): string | null;
  /** The kept result as a file to write, or null when it cannot be read. */
  exportPhoto(documentId: string): Promise<File | null>;
  onStatus?(status: HotFolderStatus): void;
  now?(): number;
  /** Runs `run` after `ms`; returns a cancel. Defaults to setTimeout. */
  schedule?(run: () => void, ms: number): () => void;
}

export interface HotFolder {
  readonly config: HotFolderConfig;
  start(): Promise<void>;
  /** Stops watching; the ledger stays on disk and in memory. */
  pause(): Promise<void>;
  /** Writes any newly kept results; call when the project changes. */
  collectKept(): Promise<void>;
  status(): HotFolderStatus;
  /** Resolves once no pass is running or scheduled to run immediately (tests). */
  idle(): Promise<void>;
}

/** A single safe folder name for the output subfolder, or null. */
export function hotFolderOutputName(name: string): string | null {
  const trimmed = name.trim();
  return trimmed && !trimmed.includes('/') && isSafeRelativePath(trimmed) && !trimmed.startsWith('.') ? trimmed : null;
}

const baseName = (path: string) => path.slice(path.lastIndexOf('/') + 1);

/**
 * True for a photo the hot folder should consider: an ingestable file outside the output subfolder,
 * not hidden, and not the ledger. The output subfolder exclusion is what stops the hot folder's own
 * writes from feeding back into it.
 */
export function isHotFolderCandidate(path: string, outputSubfolder: string, isIngestable: (name: string) => boolean): boolean {
  if (path === outputSubfolder || path.startsWith(`${outputSubfolder}/`)) return false;
  const name = baseName(path);
  if (!name || name.startsWith('.') || name === HOT_FOLDER_LEDGER_FILE) return false;
  return isIngestable(name);
}

function outputStem(sourcePath: string): string {
  const name = baseName(sourcePath);
  const dot = name.lastIndexOf('.');
  const stem = (dot > 0 ? name.slice(0, dot) : name).replace(/[. ]+$/u, '');
  return stem || 'photo';
}

function outputExtension(file: File): string {
  const dot = file.name.lastIndexOf('.');
  const ext = dot > 0 ? file.name.slice(dot + 1).toLowerCase() : '';
  return /^[a-z0-9]{1,8}$/u.test(ext) ? ext : 'png';
}

type Pending = { readonly size: number; readonly modified: number };

export function createHotFolder(config: HotFolderConfig, deps: HotFolderDeps): HotFolder {
  const { folders } = deps;
  const grantId = config.grantId;
  const sub = config.outputSubfolder;
  const ledgerPath = `${sub}/${HOT_FOLDER_LEDGER_FILE}`;
  const now = deps.now ?? (() => Date.now());
  const schedule = deps.schedule ?? ((run: () => void, ms: number) => {
    const timer = setTimeout(run, ms);
    return () => clearTimeout(timer);
  });

  let ledger: HotFolderLedger = emptyHotFolderLedger();
  let ledgerLoaded = false;
  let dirty = false;
  let running = false;
  let pauseReason: HotFolderPauseReason | null = null;
  let started = false;
  let cancelTimer = null as (() => void) | null;
  let offChanged = null as (() => void) | null;
  let pass = null as Promise<void> | null;
  let again = false;
  let seen = new Map<string, Pending>();

  const counts = () => {
    let queued = 0; let done = 0; let failed = 0;
    for (const entry of Object.values(ledger.entries)) {
      if (entry.state === 'queued') queued += 1; else if (entry.state === 'done') done += 1; else failed += 1;
    }
    return { queued, done, failed };
  };
  const status = (): HotFolderStatus => {
    if (!started) return { kind: 'off' };
    return running ? { kind: 'watching', ...counts() } : { kind: 'paused', reason: pauseReason ?? 'person', ...counts() };
  };
  const report = () => deps.onStatus?.(status());

  const record = (path: string, entry: Omit<HotFolderLedgerEntry, 'updatedAt'>) => {
    ledger = withHotFolderLedgerEntry(ledger, path, { ...entry, updatedAt: now() });
    dirty = true;
  };

  const stopWatching = async () => {
    cancelTimer?.();
    cancelTimer = null;
    offChanged?.();
    offChanged = null;
    await folders.unwatch({ grantId }).catch(() => undefined);
  };

  const pauseFor = async (reason: HotFolderPauseReason) => {
    running = false;
    pauseReason = reason;
    await stopWatching();
    report();
  };
  const reasonFor = (code: DesktopErrorCode): HotFolderPauseReason => (code === 'gone' ? 'gone' : 'failed');

  const later = (ms: number) => {
    if (!running) return;
    cancelTimer?.();
    cancelTimer = schedule(() => { cancelTimer = null; void runPass(); }, ms);
  };

  /** Writes the ledger when it changed. False when it could not be written (the hot folder pauses). */
  const saveLedger = async (): Promise<boolean> => {
    if (!dirty) return true;
    const written = await folders.write({ grantId, path: ledgerPath, bytes: serializeHotFolderLedger(ledger), replace: true });
    if (written.ok) { dirty = false; return true; }
    await pauseFor(written.code === 'not-found' ? 'no-output-folder' : reasonFor(written.code));
    return false;
  };

  const loadLedger = async (): Promise<boolean> => {
    if (ledgerLoaded) return true;
    const read = await folders.read({ grantId, path: ledgerPath });
    if (read.ok) {
      try { ledger = parseHotFolderLedger(read.value); } catch (error) {
        // A damaged ledger is never replaced or read as empty: the person sees why it paused.
        if (!(error instanceof HotFolderLedgerDamagedError)) throw error;
        await pauseFor('ledger-damaged');
        return false;
      }
    } else if (read.code === 'not-found') ledger = emptyHotFolderLedger();
    else {
      // Never start from an empty ledger when the saved one could not be read: that would run finished photos again.
      await pauseFor(reasonFor(read.code));
      return false;
    }
    ledgerLoaded = true;
    return true;
  };

  /** Exclusive by default; replaces only a file this hot folder wrote itself. */
  const writeOutput = async (sourcePath: string, previous: string | undefined, file: File): Promise<string | null> => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const stem = outputStem(sourcePath);
    const ext = outputExtension(file);
    for (let attempt = 1; attempt <= MAX_NAME_ATTEMPTS; attempt += 1) {
      const path = `${sub}/${attempt === 1 ? stem : `${stem} (${attempt})`}.${ext}`;
      if (!isSafeRelativePath(path)) return null;
      const ours = path === previous || isHotFolderOwnOutput(ledger, path);
      const written = await folders.write(ours ? { grantId, path, bytes, replace: true } : { grantId, path, bytes });
      if (written.ok) return path;
      if (written.code !== 'exists') {
        if (written.code === 'gone' || written.code === 'not-found') await pauseFor(written.code === 'gone' ? 'gone' : 'no-output-folder');
        return null;
      }
    }
    return null;
  };

  const collectKeptNow = async () => {
    for (const [path, entry] of Object.entries(ledger.entries)) {
      if (!running) return;
      if (entry.state !== 'queued' || !entry.submitted || !entry.documentId) continue;
      const head = deps.photoHead(entry.documentId);
      if (head === null) { record(path, { ...entry, state: 'failed' }); continue; }
      if (head === entry.head) continue;
      let file = null as File | null;
      try { file = await deps.exportPhoto(entry.documentId); } catch { file = null; }
      if (!running) return;
      if (!file) continue;
      const output = await writeOutput(path, entry.output, file);
      if (!running) return;
      if (output) record(path, { ...entry, state: 'done', output });
    }
  };

  const passBody = async () => {
    const listed = await folders.entries({ grantId, maxDepth: HOT_FOLDER_MAX_DEPTH, maxFiles: DESKTOP_MAX_FILES });
    if (!running) return;
    if (!listed.ok) { await pauseFor(reasonFor(listed.code)); return; }
    // A full reply may be cut short; the hot folder never works from a partial listing.
    if (listed.value.length >= DESKTOP_MAX_FILES) { await pauseFor('too-many'); return; }
    const hasOutputFolder = listed.value.some(entry => entry.kind === 'folder' && entry.path === sub);

    const candidates = listed.value.filter(entry => entry.kind === 'file'
      && isHotFolderCandidate(entry.path, sub, deps.isIngestable)
      && isNewToHotFolderLedger(ledger, entry.path, entry.size, entry.modified));
    const ready: typeof candidates = [];
    const nextSeen = new Map<string, Pending>();
    for (const entry of candidates) {
      const before = seen.get(entry.path);
      nextSeen.set(entry.path, { size: entry.size, modified: entry.modified });
      // Two listings a debounce apart must agree, so a copy still in progress is not read half-written.
      if (before && before.size === entry.size && before.modified === entry.modified) ready.push(entry);
    }
    seen = nextSeen;
    let more = ready.length < candidates.length;

    const batch = ready.slice(0, HOT_FOLDER_BATCH);
    if (ready.length > batch.length) more = true;
    if (batch.length > 0 && !hasOutputFolder) { await pauseFor('no-output-folder'); return; }
    for (const entry of batch) {
      if (!running) break;
      const read = await folders.read({ grantId, path: entry.path });
      if (!running) break;
      if (!read.ok) {
        if (read.code === 'gone') { await pauseFor('gone'); return; }
        // Moved away or still locked: tried again on a later change.
        if (read.code === 'not-found') { seen.delete(entry.path); continue; }
        record(entry.path, { size: entry.size, modified: entry.modified, state: 'failed' });
        continue;
      }
      let added: HotFolderAddResult;
      try { added = await deps.addPhoto(new File([read.value as BlobPart], baseName(entry.path))); } catch { added = { kind: 'failed' }; }
      seen.delete(entry.path);
      // A changed original keeps the name of its earlier result, so the new result replaces only that file.
      const previous = ledger.entries[entry.path]?.output;
      const base = { size: entry.size, modified: entry.modified, ...(previous ? { output: previous } : {}) };
      // Recorded even if a pause arrived meanwhile: the photo is in the project now.
      record(entry.path, added.kind === 'failed' ? { ...base, state: 'failed' }
        : { ...base, state: 'queued', documentId: added.documentId, head: added.head });
      if (!running) break;
    }
    if (!await saveLedger() || !running) return;

    const waiting = Object.entries(ledger.entries).filter(([, entry]) => entry.state === 'queued' && !entry.submitted && entry.documentId);
    if (waiting.length > 0) {
      let result: HotFolderRunResult;
      try { result = await deps.runLook(waiting.map(([, entry]) => entry.documentId!)); } catch { result = 'failed'; }
      if (!running) return;
      if (result === 'busy') more = true;
      else for (const [path, entry] of waiting) record(path, result === 'started' ? { ...entry, submitted: true } : { ...entry, state: 'failed' });
    }
    await collectKeptNow();
    if (!running) return;
    if (!await saveLedger()) return;
    report();
    if (more) later(HOT_FOLDER_DEBOUNCE_MS);
  };

  const runPass = async (): Promise<void> => {
    if (!running) return;
    if (pass) { again = true; return pass; }
    pass = (async () => {
      try { await passBody(); } catch { if (running) await pauseFor('failed'); }
    })();
    try { await pass; } finally {
      pass = null;
      if (again && running) { again = false; later(HOT_FOLDER_DEBOUNCE_MS); }
      again = false;
    }
  };

  return {
    config,
    async start() {
      if (running) return;
      started = true;
      running = true;
      pauseReason = null;
      if (!await loadLedger()) return;
      const watched = await folders.watch({ grantId });
      if (!running) return;
      if (!watched.ok) { await pauseFor(reasonFor(watched.code)); return; }
      offChanged = folders.onChanged((change) => {
        if (change.grantId !== grantId || !running) return;
        // Changes inside the output subfolder (our own writes) never start a pass.
        if (change.paths.some(path => isHotFolderCandidate(path, sub, deps.isIngestable))) later(HOT_FOLDER_DEBOUNCE_MS);
      });
      report();
      // The first pass only records what is there; the second, a debounce later, reads what stayed put.
      await runPass();
      later(HOT_FOLDER_DEBOUNCE_MS);
    },
    async pause() {
      if (!running) return;
      running = false;
      pauseReason = 'person';
      await stopWatching();
      await pass?.catch(() => undefined);
      report();
    },
    async collectKept() {
      if (!running || pass) return;
      pass = (async () => {
        try { await collectKeptNow(); if (running) await saveLedger(); } catch { /* Tried again on the next change. */ }
      })();
      try { await pass; } finally { pass = null; }
      report();
    },
    status,
    async idle() { while (pass) await pass.catch(() => undefined); },
  };
}

// ── Saved switch ───────────────────────────────────────────────────────────────────────────────
// Which hot folder a project has, kept in local storage on this device only. A saved hot folder
// always comes back paused after a relaunch: only a person's Resume starts it again.

const STORAGE_PREFIX = 'gimpshop.hotFolder.v1:';
type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function readSavedHotFolder(storage: StorageLike | null, projectId: string): HotFolderConfig | null {
  try {
    const raw = storage?.getItem(STORAGE_PREFIX + projectId);
    if (!raw) return null;
    const value = JSON.parse(raw) as Record<string, unknown>;
    const { grantId, grantName, methodId, outputSubfolder } = value;
    if (typeof grantId !== 'string' || !/^[0-9a-f]{32}$/u.test(grantId)) return null;
    if (typeof grantName !== 'string' || typeof methodId !== 'string' || !methodId) return null;
    const output = typeof outputSubfolder === 'string' ? hotFolderOutputName(outputSubfolder) : null;
    if (!output) return null;
    return { grantId, grantName, projectId, methodId, outputSubfolder: output };
  } catch {
    return null;
  }
}

export function saveHotFolder(storage: StorageLike | null, config: HotFolderConfig): void {
  try {
    storage?.setItem(STORAGE_PREFIX + config.projectId, JSON.stringify({
      grantId: config.grantId, grantName: config.grantName, methodId: config.methodId, outputSubfolder: config.outputSubfolder,
    }));
  } catch { /* Storage full or blocked: the hot folder still runs this session. */ }
}

export function forgetSavedHotFolder(storage: StorageLike | null, projectId: string): void {
  try { storage?.removeItem(STORAGE_PREFIX + projectId); } catch { /* Nothing to forget. */ }
}

// ── Running hot folders ────────────────────────────────────────────────────────────────────────
// One per project, kept outside React so it keeps working when the project page is closed.

const active = new Map<string, HotFolder>();
const listeners = new Set<() => void>();
const notify = () => { for (const listener of listeners) listener(); };

export function runningHotFolder(projectId: string): HotFolder | null {
  return active.get(projectId) ?? null;
}

export function subscribeHotFolders(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Switches a hot folder on. Call only from a person's click in the project page. */
export async function switchOnHotFolder(config: HotFolderConfig, deps: HotFolderDeps): Promise<HotFolder> {
  await active.get(config.projectId)?.pause();
  const folder = createHotFolder(config, { ...deps, onStatus: (next) => { deps.onStatus?.(next); notify(); } });
  active.set(config.projectId, folder);
  notify();
  await folder.start();
  return folder;
}

export async function switchOffHotFolder(projectId: string): Promise<void> {
  const folder = active.get(projectId);
  active.delete(projectId);
  await folder?.pause();
  notify();
}
