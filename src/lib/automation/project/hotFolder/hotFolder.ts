// A hot folder: a folder a person granted on desktop and switched on for one project and one saved
// Look (Method). While it is on, each new photo dropped into the folder is added to the project and
// run through the Look by the existing run entry; when a result is kept, it is written into the
// hot folder's output subfolder. Writes happen only inside that subfolder; originals are never moved,
// replaced or deleted. Only a person's click in the project page switches it on (docs/adr/0268-draft-a-watched-hot-folder-on-desktop.md):
// nothing in automation, Ask or MCP imports this module, and a test holds that. The only importers are
// the project page panel and the watch runtime, which writes kept results while the panel is closed.
//
// This module knows nothing about React, the library or the Method code: the caller passes them in
// as `HotFolderDeps`, so tests drive it with fakes.

import type { DESKTOP_MAX_FILES as CONTRACT_MAX_FILES, DESKTOP_MAX_PATH_LENGTH as CONTRACT_MAX_PATH, DesktopErrorCode } from '@/lib/platform/host/desktopBridgeContract';
import type { PlatformFoldersSection } from '@/lib/platform/host/platformHost';
import {
  emptyHotFolderLedger,
  HOT_FOLDER_LEDGER_FILE,
  HotFolderLedgerDamagedError,
  hotFolderEarlierKey,
  hotFolderSourcePath,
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
/**
 * How often a folder being watched is looked at again even when nothing reported a change: the system's watcher can end
 * without a word (an unplugged drive, a deleted folder), and "Watching" must not outlive it.
 */
export const HOT_FOLDER_CHECK_MS = 30_000;
/** Most photos read and added in one pass; the rest wait for the next pass. */
export const HOT_FOLDER_BATCH = 12;
/** How deep the hot folder looks for photos. */
export const HOT_FOLDER_MAX_DEPTH = 3;
/**
 * Longest a collect pass holds written files before reporting them, well under the kept-files line's quiet wait,
 * so a long Keep and Save is never called short while it is still writing.
 */
export const HOT_FOLDER_WRITTEN_FLUSH_MS = 5000;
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

/**
 * `ledger-damaged`: the saved ledger could not be understood; it is left untouched and nothing runs.
 * `project-deleted`: the project went to Recently deleted (or for good). Restoring it resumes nothing: only `start()` does.
 */
export type HotFolderPauseReason = 'person' | 'project-deleted' | 'gone' | 'too-many' | 'no-output-folder' | 'ledger-damaged' | 'failed';

export type HotFolderStatus =
  | { readonly kind: 'off' }
  | {
    readonly kind: 'watching' | 'paused';
    readonly reason?: HotFolderPauseReason;
    readonly queued: number;
    readonly done: number;
    /** Could not be read or added: not in the project. */
    readonly failed: number;
    /** In the project, but the Look failed to start on it. */
    readonly notStarted: number;
    /** Photos no other number counts: they left the project before their result was saved. One brought back is counted again. */
    readonly removed: number;
    /** Added to the project, Look not started yet (for example a look not allowed to start by itself). */
    readonly waiting: number;
    /** Changed files waiting for the person's answer before they are read. */
    readonly asking: number;
    /** Records in the saved ledger that could not be read: their files are left alone. Absent when there are none. */
    readonly unreadable?: number;
  };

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

/**
 * `busy`: tried again a debounce later. `not-turned-on`: the Look may not start by itself; the photos
 * wait, queued and not submitted, until the folder changes, its next regular check, `recheck()` or a Resume.
 */
export type HotFolderRunResult = 'started' | 'busy' | 'not-turned-on' | 'failed';

/** A file already in the project that came back under the same name with a new size or modified time. */
export interface HotFolderReshotFile {
  readonly path: string;
  readonly size: number;
  readonly modified: number;
  /** The project photo the earlier file became. */
  readonly documentId: string;
}

/**
 * `ask`: not read and not recorded; counted in `asking` and asked again on the next pass.
 * `replace`: the bytes replace the earlier photo, which keeps its output file name.
 * `add`: a new photo, whose result never writes over the earlier photo's output file.
 */
export type HotFolderReshotAnswer = 'ask' | 'replace' | 'add';

/** One kept result written into the output subfolder. */
export interface HotFolderWritten {
  /** The original's relative path in the watched folder. */
  readonly path: string;
  readonly documentId: string;
  /** The written file's relative path. */
  readonly output: string;
  /** The photo's head when its kept result was exported, so a batch listener can tell a photo kept again since. */
  readonly head?: string;
}

export interface HotFolderDeps {
  readonly folders: Pick<PlatformFoldersSection, 'entries' | 'read' | 'write' | 'watch' | 'unwatch' | 'onChanged'>;
  isIngestable(name: string): boolean;
  /**
   * True while the project is in Recently deleted or gone. Nothing is then read, added, run or written, the ledger
   * included. Asked at every step, so it must be cheap.
   */
  projectDeleted(): boolean;
  /** Adds the photo to the project through the existing import path. */
  addPhoto(file: File): Promise<HotFolderAddResult>;
  /**
   * Starts the Look on these project photos through the existing run entry. `busy`: try again later. Getting many photos
   * ready takes a while: `watching` turns false on a pause, and nothing may be submitted after that.
   */
  runLook(documentIds: readonly string[], watching: () => boolean): Promise<HotFolderRunResult>;
  /** The photo's current head; `null` when it is no longer in the project. Asked for every photo at each status, so it must be cheap. */
  photoHead(documentId: string): string | null;
  /** The kept result as a file to write, or null when it cannot be read. */
  exportPhoto(documentId: string): Promise<File | null>;
  /** Asked before a re-shot file is read. Without it a re-shot file is added as a new photo that takes the earlier output name. */
  reshot?(file: HotFolderReshotFile): HotFolderReshotAnswer | Promise<HotFolderReshotAnswer>;
  /** Puts a re-shot file's bytes into the earlier photo. Without it a `replace` answer is treated as `ask`. */
  replacePhoto?(documentId: string, file: File): Promise<HotFolderAddResult>;
  /** Called after each kept result is written when `onWrittenBatch` is not provided. A listener that throws is ignored. */
  onWritten?(written: HotFolderWritten): void;
  /**
   * Called with the kept results written in a collect pass: at its end, and every {@link HOT_FOLDER_WRITTEN_FLUSH_MS}
   * during a long one. A listener that throws is ignored.
   */
  onWrittenBatch?(written: readonly HotFolderWritten[]): void;
  onStatus?(status: HotFolderStatus): void;
  now?(): number;
  /** Runs `run` after `ms`; returns a cancel. Defaults to setTimeout. */
  schedule?(run: () => void, ms: number): () => void;
  /** The same for the regular check of a quiet folder. Defaults to setTimeout. */
  scheduleCheck?(run: () => void, ms: number): () => void;
}

export interface HotFolder {
  readonly config: HotFolderConfig;
  start(): Promise<void>;
  /** Stops watching; the ledger stays on disk and in memory. */
  pause(): Promise<void>;
  /** Writes any newly kept results; call when the project changes. */
  collectKept(): Promise<void>;
  /** Looks at the folder again on the next tick; during a pass it runs after that pass. */
  recheck(): void;
  /** Project photos whose Look was started and whose kept result is not written yet. */
  pendingKeptIds(): ReadonlySet<string>;
  /**
   * Runs `run` (a move that changes these photos without a Keep, such as undoing a Replace) with their writes held,
   * then re-bases each one still waiting for its Keep on its head now, so only a later Keep is written.
   */
  holdWhile<T>(documentIds: readonly string[], run: () => Promise<T>): Promise<T>;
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
  const timeout = (run: () => void, ms: number) => {
    const timer = setTimeout(run, ms);
    return () => clearTimeout(timer);
  };
  const schedule = deps.schedule ?? timeout;
  const scheduleCheck = deps.scheduleCheck ?? timeout;

  let ledger: HotFolderLedger = emptyHotFolderLedger();
  let ledgerLoaded = false;
  let dirty = false;
  let running = false;
  let startEpoch = 0;
  let pauseReason: HotFolderPauseReason | null = null;
  let started = false;
  let cancelTimer = null as (() => void) | null;
  let cancelCheck = null as (() => void) | null;
  let offChanged = null as (() => void) | null;
  let pass = null as Promise<void> | null;
  let again = false;
  let collectAgain = false;
  let againSoon = false;
  let seen = new Map<string, Pending>();
  /** Re-shot files whose last answer was `ask`, by path; kept between passes until the file goes or is answered. */
  let asking = new Set<string>();
  // Files whose Replace was refused, not tried again until the person answers (`recheck`).
  let refusedReplace = new Set<string>();
  // Photos whose writes are held while a move that is not a Keep changes them (`holdWhile`).
  const holding = new Map<string, number>();

  const isWaiting = (entry: HotFolderLedgerEntry) => entry.state === 'queued' && !entry.submitted && !!entry.documentId;
  const counts = () => {
    let queued = 0; let done = 0; let failed = 0; let notStarted = 0; let removed = 0; let waiting = 0;
    for (const entry of Object.values(ledger.entries)) {
      if (entry.state === 'done') done += 1;
      // `failed` in the ledger covers three ends: never added (no photo), the Look never started, and removed by the person.
      else if (!entry.documentId) { if (entry.state === 'failed') failed += 1; else queued += 1; }
      else if (deps.photoHead(entry.documentId) === null) removed += 1;
      else if (entry.state === 'failed' && !entry.submitted) notStarted += 1;
      else {
        queued += 1;
        if (isWaiting(entry)) waiting += 1;
      }
    }
    const unreadable = Object.keys(ledger.unreadable ?? {}).length;
    return { queued, done, failed, notStarted, removed, waiting, asking: asking.size, ...(unreadable ? { unreadable } : {}) };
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
    cancelCheck?.();
    cancelCheck = null;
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
  /**
   * `running`, after pausing for good if the project was deleted meanwhile. Every step that adds, runs or writes asks
   * this instead of `running`; a restore later does not turn it back on.
   */
  const stillWatching = (): boolean => {
    if (running && deps.projectDeleted()) void pauseFor('project-deleted');
    return running;
  };
  const deletedMeanwhile = () => !stillWatching() && (deps.projectDeleted() || pauseReason === 'project-deleted');
  const reasonFor = (code: DesktopErrorCode): HotFolderPauseReason => (code === 'gone' ? 'gone' : 'failed');

  const later = (ms: number) => {
    if (!running) return;
    cancelTimer?.();
    cancelTimer = schedule(() => { cancelTimer = null; void runPass(); }, ms);
  };

  /** Writes the ledger when it changed. False when it could not be written (the hot folder pauses). */
  const saveLedger = async (): Promise<boolean> => {
    if (!dirty) return true;
    // Kept in memory instead: a Resume after the project is restored saves it.
    if (deps.projectDeleted()) { stillWatching(); return false; }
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

  /** True when another entry for the same watched file (an earlier or newer photo of it) wrote `output`. */
  const ownedBySibling = (key: string, sourcePath: string, output: string) => Object.entries(ledger.entries)
    .some(([other, entry]) => other !== key && entry.output === output && hotFolderSourcePath(other, entry) === sourcePath);

  /**
   * Exclusive by default; replaces only a file this hot folder wrote itself, and never the file of another
   * photo made from the same watched file.
   */
  const writeOutput = async (key: string, sourcePath: string, previous: string | undefined, file: File): Promise<string | null> => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const stem = outputStem(sourcePath);
    const ext = outputExtension(file);
    for (let attempt = 1; attempt <= MAX_NAME_ATTEMPTS; attempt += 1) {
      const path = `${sub}/${attempt === 1 ? stem : `${stem} (${attempt})`}.${ext}`;
      if (!isSafeRelativePath(path)) return null;
      if (!stillWatching()) return null;
      const ours = path === previous || (isHotFolderOwnOutput(ledger, path) && !ownedBySibling(key, sourcePath, path));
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
    let written: HotFolderWritten[] = [];
    let flushedAt = now();
    const flush = () => {
      if (written.length === 0) return;
      const items = written;
      written = [];
      flushedAt = now();
      if (deps.onWrittenBatch) {
        try { deps.onWrittenBatch(items); } catch { /* A listener never stops the hot folder. */ }
      } else if (deps.onWritten) {
        for (const item of items) {
          try { deps.onWritten(item); } catch { /* A listener never stops the hot folder. */ }
        }
      }
    };
    try {
      for (const [key, entry] of Object.entries(ledger.entries)) {
        if (!stillWatching()) return;
        // A `failed` entry whose Look started is a photo that left the project; one that came back waits for its Keep again.
        if (entry.state === 'done' || !entry.submitted || !entry.documentId || holding.has(entry.documentId)) continue;
        const path = hotFolderSourcePath(key, entry);
        const head = deps.photoHead(entry.documentId);
        if (head === null) { if (entry.state === 'queued') record(key, { ...entry, state: 'failed' }); continue; }
        if (head === entry.head) { if (entry.state === 'failed') record(key, { ...entry, state: 'queued' }); continue; }
        let file = null as File | null;
        try { file = await deps.exportPhoto(entry.documentId); } catch { file = null; }
        if (!stillWatching()) return;
        if (!file) continue;
        const output = await writeOutput(key, path, entry.output, file);
        if (!running) return;
        if (!output) continue;
        record(key, { ...entry, state: 'done', output });
        written.push({ path, documentId: entry.documentId, output, head });
        if (now() - flushedAt >= HOT_FOLDER_WRITTEN_FLUSH_MS) flush();
      }
    } finally {
      flush();
    }
  };

  const passBody = async () => {
    if (!stillWatching()) return;
    // The output subfolder is listed as itself but never walked, so its files neither count against the cap nor cost reads.
    const listed = await folders.entries({ grantId, maxDepth: HOT_FOLDER_MAX_DEPTH, maxFiles: DESKTOP_MAX_FILES, exclude: sub });
    if (!stillWatching()) return;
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
    // An `ask` is forgotten only when its file is gone or matches the ledger again.
    const stillNew = new Set(candidates.map(entry => entry.path));
    asking = new Set([...asking].filter(path => stillNew.has(path)));

    // A re-shot file is asked about before anything reads it; files left to ask wait outside the batch.
    const batch: { readonly entry: (typeof ready)[number]; readonly answer: HotFolderReshotAnswer | null }[] = [];
    for (const entry of ready) {
      if (batch.length >= HOT_FOLDER_BATCH) { more = true; break; }
      const earlier = ledger.entries[entry.path];
      let answer = null as HotFolderReshotAnswer | null;
      if (deps.reshot && earlier?.documentId) {
        try { answer = await deps.reshot({ path: entry.path, size: entry.size, modified: entry.modified, documentId: earlier.documentId }); } catch { answer = 'ask'; }
        if (!running) return;
        if (answer === 'replace' && (!deps.replacePhoto || refusedReplace.has(entry.path))) answer = 'ask';
        if (answer !== 'replace' && answer !== 'add') answer = 'ask';
      }
      if (answer === 'ask') { asking.add(entry.path); continue; }
      asking.delete(entry.path);
      batch.push({ entry, answer });
    }
    if (batch.length > 0 && !hasOutputFolder) { await pauseFor('no-output-folder'); return; }
    for (const { entry, answer } of batch) {
      if (!stillWatching()) break;
      const read = await folders.read({ grantId, path: entry.path });
      if (!stillWatching()) break;
      if (!read.ok) {
        if (read.code === 'gone') { await pauseFor('gone'); return; }
        // Moved away or still locked: tried again on a later change.
        if (read.code === 'not-found') { seen.delete(entry.path); continue; }
        record(entry.path, { size: entry.size, modified: entry.modified, state: 'failed' });
        continue;
      }
      const bytesFile = new File([read.value as BlobPart], baseName(entry.path));
      const earlier = ledger.entries[entry.path];
      if (answer === 'replace' && earlier?.documentId && deps.replacePhoto) {
        let replaced: HotFolderAddResult;
        try { replaced = await deps.replacePhoto(earlier.documentId, bytesFile); } catch { replaced = { kind: 'failed' }; }
        seen.delete(entry.path);
        if (replaced.kind === 'failed' && deletedMeanwhile()) break;
        // Refused: the earlier photo and its entry stay as they were, so a Keep it waits for is still written, and the
        // file stays new to the ledger, so the person's next answer tries again. Asked again until then.
        if (replaced.kind === 'failed') { refusedReplace.add(entry.path); asking.add(entry.path); continue; }
        // The same product: the photo keeps its id and output name, and its Look runs again.
        const base = { size: entry.size, modified: entry.modified, documentId: earlier.documentId, ...(earlier.output ? { output: earlier.output } : {}) };
        record(entry.path, { ...base, state: 'queued', head: replaced.head });
        if (!running) break;
        continue;
      }
      let added: HotFolderAddResult;
      try { added = await deps.addPhoto(bytesFile); } catch { added = { kind: 'failed' }; }
      seen.delete(entry.path);
      // Refused only because the project was deleted: not the photo's failure, so it is new again after a Resume.
      if (added.kind === 'failed' && deletedMeanwhile()) break;
      // An `add` leaves the earlier photo as it was: one still waiting for its Look or its Keep moves to a second key,
      // so its result is still written. Its stored entry is copied, never rewritten.
      if (answer === 'add' && earlier?.documentId && earlier.state === 'queued'
        && (added.kind === 'failed' || added.documentId !== earlier.documentId)) {
        const earlierKey = hotFolderEarlierKey(entry.path, earlier.documentId);
        if (earlierKey && !ledger.entries[earlierKey]) record(earlierKey, earlier);
      }
      // Without a re-shot answer (today's behaviour) a changed original keeps the name of its earlier result,
      // so the new result replaces that file. An `add` answer is a different product: its result gets its own name.
      const previous = answer === 'add' ? undefined : earlier?.output;
      const base = { size: entry.size, modified: entry.modified, ...(previous ? { output: previous } : {}) };
      // Recorded even if a pause arrived meanwhile: the photo is in the project now.
      record(entry.path, added.kind === 'failed' ? { ...base, state: 'failed' }
        : { ...base, state: 'queued', documentId: added.documentId, head: added.head });
      if (!running) break;
    }
    if (!await saveLedger() || !running) return;

    const waiting = Object.entries(ledger.entries).filter(([, entry]) => isWaiting(entry));
    // Wait until the drop has drained before submitting, so a multi-batch drop becomes one Look job.
    if (waiting.length > 0 && !more && stillWatching()) {
      let result: HotFolderRunResult;
      try { result = await deps.runLook(waiting.map(([, entry]) => entry.documentId!), stillWatching); } catch { result = 'failed'; }
      if (result === 'started') {
        // Recorded even if a pause arrived meanwhile: the Look is already running on these photos.
        for (const [path, entry] of waiting) record(path, { ...entry, submitted: true });
        if (!stillWatching()) { await saveLedger(); return; }
      } else {
        if (!stillWatching()) return;
        if (result === 'busy') more = true;
        // Not allowed to start by itself: the photos wait as they are, with no retry loop.
        else if (result === 'not-turned-on') { /* Tried again on the next change, check, recheck() or Resume. */ }
        else for (const [path, entry] of waiting) record(path, { ...entry, state: 'failed' });
      }
    }
    await collectKeptNow();
    if (!await saveLedger() || !running) return;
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
      afterPass();
    }
  };

  /** A pass or a collect asked for while another held the slot runs once that one ends, never dropped. */
  const afterPass = () => {
    const passWanted = again;
    const collectWanted = collectAgain;
    const soon = againSoon;
    again = false;
    collectAgain = false;
    againSoon = false;
    if (!running) return;
    if (passWanted) later(soon ? 0 : HOT_FOLDER_DEBOUNCE_MS);
    // A pass ends by collecting kept results itself, so a collect is only run on its own when no pass is queued.
    else if (collectWanted) void collectKept();
  };

  /**
   * Asking to watch again does nothing while the watcher lives, starts it anew if it ended, and answers `gone` for a
   * folder that is no longer there. The pass after it finds whatever arrived while nothing was watching.
   */
  const checkLater = (epoch: number) => {
    cancelCheck?.();
    cancelCheck = scheduleCheck(() => {
      cancelCheck = null;
      void (async () => {
        if (epoch !== startEpoch || !stillWatching()) return;
        const watched = await folders.watch({ grantId });
        // A Resume since then has its own checks.
        if (epoch !== startEpoch) return;
        if (!running) {
          if (watched.ok) await folders.unwatch({ grantId }).catch(() => undefined);
          return;
        }
        if (!watched.ok) { await pauseFor(reasonFor(watched.code)); return; }
        checkLater(epoch);
        // A pass that is running or due already looks; one sooner would break the wait between two listings.
        if (!pass && !cancelTimer) await runPass();
      })();
    }, HOT_FOLDER_CHECK_MS);
  };

  const collectKept = async (): Promise<void> => {
    // Called on every library change, so this is also what stops the folder the moment its project is deleted.
    if (!stillWatching()) return;
    if (pass) { collectAgain = true; return; }
    pass = (async () => {
      try { await collectKeptNow(); if (running) await saveLedger(); } catch { /* Tried again on the next change. */ }
    })();
    try { await pass; } finally {
      pass = null;
      afterPass();
    }
    report();
  };

  return {
    config,
    async start() {
      if (running) return;
      const epoch = ++startEpoch;
      started = true;
      running = true;
      pauseReason = null;
      if (deps.projectDeleted()) { await pauseFor('project-deleted'); return; }
      if (!await loadLedger()) return;
      if (!running || epoch !== startEpoch) return;
      const watched = await folders.watch({ grantId });
      if (!stillWatching()) {
        if (watched.ok) await folders.unwatch({ grantId }).catch(() => undefined);
        return;
      }
      if (epoch !== startEpoch) return;
      if (!watched.ok) { await pauseFor(reasonFor(watched.code)); return; }
      offChanged = folders.onChanged((change) => {
        if (change.grantId !== grantId || !running) return;
        // Changes inside the output subfolder (our own writes) never start a pass.
        if (change.paths.some(path => isHotFolderCandidate(path, sub, deps.isIngestable))) later(HOT_FOLDER_DEBOUNCE_MS);
      });
      checkLater(epoch);
      report();
      // The first pass only records what is there; the second, a debounce later, reads what stayed put.
      await runPass();
      later(HOT_FOLDER_DEBOUNCE_MS);
    },
    async pause() {
      if (!running) return;
      running = false;
      pauseReason = 'person';
      // Said at once: a pass still ending can take seconds, and the switch must not look dead meanwhile.
      report();
      await stopWatching();
      await pass?.catch(() => undefined);
      report();
    },
    collectKept,
    recheck() {
      // The person answered again (or something they did may let a file through): a refused Replace may be tried again.
      refusedReplace = new Set();
      if (!running) return;
      if (pass) { again = true; againSoon = true; return; }
      later(0);
    },
    pendingKeptIds() {
      const ids = new Set<string>();
      for (const entry of Object.values(ledger.entries)) {
        if (entry.state === 'queued' && entry.submitted && entry.documentId) ids.add(entry.documentId);
      }
      return ids;
    },
    async holdWhile<T>(documentIds: readonly string[], run: () => Promise<T>): Promise<T> {
      const ids = [...new Set(documentIds)];
      for (const id of ids) holding.set(id, (holding.get(id) ?? 0) + 1);
      try {
        return await run();
      } finally {
        let changed = false;
        for (const [key, entry] of Object.entries(ledger.entries)) {
          if (entry.state !== 'queued' || !entry.documentId || !ids.includes(entry.documentId)) continue;
          const head = deps.photoHead(entry.documentId);
          if (head !== null && head !== entry.head) { record(key, { ...entry, head }); changed = true; }
        }
        for (const id of ids) {
          const left = (holding.get(id) ?? 1) - 1;
          if (left > 0) holding.set(id, left); else holding.delete(id);
        }
        if (changed && ledgerLoaded) await saveLedger();
      }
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
const generations = new Map<string, number>();
const listeners = new Set<() => void>();
const notify = () => { for (const listener of listeners) listener(); };
const bumpGeneration = (projectId: string): number => {
  const next = (generations.get(projectId) ?? 0) + 1;
  generations.set(projectId, next);
  return next;
};

export function runningHotFolder(projectId: string): HotFolder | null {
  return active.get(projectId) ?? null;
}

/** Every hot folder switched on this session, watching or paused. */
export function runningHotFolders(): readonly HotFolder[] {
  return [...active.values()];
}

export function subscribeHotFolders(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Switches a hot folder on. Call only from a person's click in the project page. */
export async function switchOnHotFolder(config: HotFolderConfig, deps: HotFolderDeps): Promise<HotFolder> {
  const generation = bumpGeneration(config.projectId);
  await active.get(config.projectId)?.pause();
  const folder = createHotFolder(config, { ...deps, onStatus: (next) => { deps.onStatus?.(next); notify(); } });
  if (generations.get(config.projectId) !== generation) return folder;
  active.set(config.projectId, folder);
  notify();
  await folder.start();
  if (generations.get(config.projectId) !== generation) {
    if (active.get(config.projectId) === folder) active.delete(config.projectId);
    await folder.pause();
    notify();
  }
  return folder;
}

export async function switchOffHotFolder(projectId: string): Promise<void> {
  bumpGeneration(projectId);
  const folder = active.get(projectId);
  active.delete(projectId);
  await folder?.pause();
  notify();
}
