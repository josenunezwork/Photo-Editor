import { storeText } from '@/lib/platform/storedList';
import { type HotFolderConfig, type HotFolderDeps, type HotFolder, active, listeners, type StorageLike, type Pending, type HotFolderWritten, type HotFolderStatus, type HotFolderRunResult, type HotFolderReshotAnswer, type HotFolderPauseReason, type HotFolderAddResult } from '@/lib/automation/project/hotFolder/hotFolder';
import type { DESKTOP_MAX_PATH_LENGTH as CONTRACT_MAX_PATH, DESKTOP_MAX_FILES as CONTRACT_MAX_FILES, DesktopErrorCode, DesktopFolderEntriesReport } from '@/lib/platform/host/desktopBridgeContract';
import { type HotFolderLedger, type HotFolderLedgerProject, emptyHotFolderLedger, hotFolderOwnLedgerFile, isHotFolderLedgerFile, isHotFolderLedgerOf, type HotFolderLedgerEntry, withHotFolderLedgerEntry, serializeHotFolderLedger, parseHotFolderLedger, HotFolderLedgerDamagedError, hotFolderSourcePath, hotFolderOutputMarks, isNewToHotFolderLedger, hotFolderEarlierKey } from '@/lib/automation/project/hotFolder/hotFolderLedger';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { APP_SHORT_NAME } from '@/lib/brand';
import { HOT_FOLDER_LEDGER_FILE } from './hotFolderLedgerFile';

export const HOT_FOLDER_DEFAULT_OUTPUT = `${APP_SHORT_NAME} output`;
/** Quiet time after a change before the folder is listed again. A file is read only once two listings agree on it. */
export const HOT_FOLDER_DEBOUNCE_MS = 1500;
/**
 * How often a folder being watched is looked at again even when nothing reported a change: the system's watcher can end
 * without a word (an unplugged drive, a deleted folder), and "Watching" must not outlive it.
 */
export const HOT_FOLDER_CHECK_MS = 30000;
/** Most photos read and added in one pass; the rest wait for the next pass. */
export const HOT_FOLDER_BATCH = 12;
/** How deep the hot folder looks for photos. */
export const HOT_FOLDER_MAX_DEPTH = 3;
/**
 * Longest a collect pass holds written files before reporting them, well under the kept-files line's quiet wait,
 * so a long Keep and Save is never called short while it is still writing.
 */
export const HOT_FOLDER_WRITTEN_FLUSH_MS = 5000;
export const MAX_NAME_ATTEMPTS = 50;
// Pinned to the contract's literals at compile time; feature code may not import the contract's runtime.
export const DESKTOP_MAX_FILES: typeof CONTRACT_MAX_FILES = 5000;
const DESKTOP_MAX_PATH_LENGTH: typeof CONTRACT_MAX_PATH = 1024;
const UNSAFE_PATH_CHARACTER = /[:\\\u0000-\u001f\u007f]/u;
const UNSAFE_SEGMENT = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)|[. ]$/iu;

/** The contract's relative-path rule, so the hot folder never asks for a path the bridge would refuse. */
export function isSafeRelativePath(value: string): boolean {
  if (value.length === 0 || value.length > DESKTOP_MAX_PATH_LENGTH || UNSAFE_PATH_CHARACTER.test(value) || value.startsWith('/')) return false;
  return value.split('/').every(segment => segment !== '' && !UNSAFE_SEGMENT.test(segment));
}

/** A single safe folder name for the output subfolder, or null. */
export function hotFolderOutputName(name: string): string | null {
  const trimmed = name.trim();
  return trimmed && !trimmed.includes('/') && isSafeRelativePath(trimmed) && !trimmed.startsWith('.') ? trimmed : null;
}

export const baseName = (path: string) => path.slice(path.lastIndexOf('/') + 1);

/**
 * True for a photo the hot folder should consider: an ingestable file outside the output subfolder,
 * not hidden, and not the ledger. The output subfolder exclusion is what stops the hot folder's own
 * writes from feeding back into it. `earlierOutputs`: folders that hold a ledger were written to under another name.
 */
export function isHotFolderCandidate(path: string, outputSubfolder: string, isIngestable: (name: string) => boolean, earlierOutputs: readonly string[] = []): boolean {
  if ([outputSubfolder, ...earlierOutputs].some(folder => path === folder || path.startsWith(`${folder}/`))) return false;
  const name = baseName(path);
  if (!name || name.startsWith('.') || name === HOT_FOLDER_LEDGER_FILE) return false;
  return isIngestable(name);
}

export function outputStem(sourcePath: string): string {
  const name = baseName(sourcePath);
  const dot = name.lastIndexOf('.');
  const stem = (dot > 0 ? name.slice(0, dot) : name).replace(/[. ]+$/u, '');
  return stem || 'photo';
}

export function outputExtension(file: File): string {
  const dot = file.name.lastIndexOf('.');
  const ext = dot > 0 ? file.name.slice(dot + 1).toLowerCase() : '';
  return /^[a-z0-9]{1,8}$/u.test(ext) ? ext : 'png';
}

/** What an entry wrote and where, carried to the entry that takes its place. */
const outputOf = (entry: HotFolderLedgerEntry | undefined): Pick<HotFolderLedgerEntry, 'output' | 'outputSha256'> => (entry?.output
  ? { output: entry.output, ...(entry.outputSha256 ? { outputSha256: entry.outputSha256 } : {}) } : {});

/** By output folder: one project at a time writes a result and records it, so no other takes that file for its own in between. */
const saving = new Map<string, Promise<unknown>>();
const oneAtATime = <T>(folder: string, run: () => Promise<T>): Promise<T> => {
  const turn = (saving.get(folder) ?? Promise.resolve()).then(run, run);
  saving.set(folder, turn);
  return turn;
};
/** Results whose record could not be saved (the disk took the one and not the other), with the project that wrote them. */
const unrecorded = new Map<string, string>();

export function createHotFolder(config: HotFolderConfig, deps: HotFolderDeps): HotFolder {
  const { folders } = deps;
  const grantId = config.grantId;
  const sub = config.outputSubfolder;
  const project: HotFolderLedgerProject = { id: config.projectId, createdAt: deps.projectCreatedAt };
  const firstLedgerPath = `${sub}/${HOT_FOLDER_LEDGER_FILE}`;
  const ownLedgerPath = `${sub}/${hotFolderOwnLedgerFile(project)}`;
  const now = deps.now ?? (() => Date.now());
  const timeout = (run: () => void, ms: number) => {
    const timer = setTimeout(run, ms);
    return () => clearTimeout(timer);
  };
  const schedule = deps.schedule ?? timeout;
  const scheduleCheck = deps.scheduleCheck ?? timeout;

  let ledger: HotFolderLedger = emptyHotFolderLedger();
  let ledgerLoaded = false;
  let ledgerPath = firstLedgerPath;
  /** No record was there: the first save may only create it, since another project may have done so meanwhile. */
  let claiming = false;
  let damagedRecord = undefined as string | undefined;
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
  let unreadableFolders = 0;
  // Files whose Replace was refused, not tried again until the person answers (`recheck`).
  let refusedReplace = new Set<string>();
  /** Files that could not be added before the person last pressed Start or Resume: read once more. */
  let tryAgain = new Set<string>();
  /** Photos whose kept result could not be saved at the last try. */
  let unsaved = new Set<string>();
  /** By entry, the changed photo that was not kept yet when it was last looked at. */
  const unkeptHeads = new Map<string, string>();
  // Photos whose writes are held while a move that is not a Keep changes them (`holdWhile`).
  const holding = new Map<string, number>();

  const isWaiting = (entry: HotFolderLedgerEntry) => entry.state === 'queued' && !entry.submitted && !!entry.documentId;
  const counts = () => {
    let queued = 0; let done = 0; let failed = 0; let notStarted = 0; let removed = 0; let waiting = 0;
    const counted = new Set<string>();
    for (const entry of Object.values(ledger.entries)) {
      // Two watched copies of one file are one photo.
      if (entry.documentId) { if (counted.has(entry.documentId)) continue; counted.add(entry.documentId); }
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
    return {
      queued, done, failed, notStarted, removed, waiting, asking: asking.size,
      ...(unreadable ? { unreadable } : {}),
      ...(unreadableFolders > 0 ? { unreadableFolders } : {}),
      ...(unsaved.size ? { unsaved: unsaved.size } : {}),
    };
  };
  const status = (): HotFolderStatus => {
    if (!started) return { kind: 'off' };
    return running ? { kind: 'watching', ...counts() } : { kind: 'paused', reason: pauseReason ?? 'person', ...(pauseReason === 'ledger-damaged' && damagedRecord ? { record: damagedRecord } : {}), ...counts() };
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
  const reasonFor = (code: DesktopErrorCode): HotFolderPauseReason => (
    code === 'gone' ? 'gone' : code === 'denied' ? 'denied' : code === 'damaged' ? 'grants-damaged' : 'failed'
  );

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
    const bytes = serializeHotFolderLedger(ledger);
    let written = await folders.write(claiming ? { grantId, path: ledgerPath, bytes } : { grantId, path: ledgerPath, bytes, replace: true });
    if (!written.ok && claiming && written.code === 'exists') {
      ledgerPath = ownLedgerPath;
      claiming = false;
      written = await folders.write({ grantId, path: ledgerPath, bytes, replace: true });
    }
    if (written.ok) { dirty = false; claiming = false; return true; }
    await pauseFor(written.code === 'not-found' ? 'no-output-folder' : reasonFor(written.code));
    return false;
  };

  /** Null when there is no such file; `paused` when it is there and cannot be read or understood. */
  const readRecord = async (path: string): Promise<HotFolderLedger | null | 'paused'> => {
    const read = await folders.read({ grantId, path });
    if (!read.ok) {
      if (read.code === 'not-found') return null;
      // Never start from an empty ledger when the saved one could not be read: that would run finished photos again.
      await pauseFor(reasonFor(read.code));
      return 'paused';
    }
    try {
      const record = parseHotFolderLedger(read.value);
      if (path !== ownLedgerPath || isHotFolderLedgerOf(record, project, () => false)) return record;
    } catch (error) { if (!(error instanceof HotFolderLedgerDamagedError)) throw error; }
    // A damaged ledger is never replaced or read as empty: the person sees why it paused.
    damagedRecord = baseName(path);
    await pauseFor('ledger-damaged');
    return 'paused';
  };

  const loadLedger = async (): Promise<boolean> => {
    if (ledgerLoaded) return true;
    const own = await readRecord(ownLedgerPath);
    if (own === 'paused') return false;
    if (own) ledgerPath = ownLedgerPath;
    const first = own ? null : await readRecord(firstLedgerPath);
    if (first === 'paused') return false;
    if (first && !isHotFolderLedgerOf(first, project, id => deps.photoHead(id) !== null)) {
      // Another project's record stays as it is.
      ledgerPath = ownLedgerPath;
      ledger = { ...emptyHotFolderLedger(), project };
    } else {
      ledger = { ...(own ?? first ?? emptyHotFolderLedger()), project };
      claiming = !own && !first;
    }
    ledgerLoaded = true;
    return true;
  };

  /**
   * True when `output` is another photo's result, also when both watched files have the same name. Two watched copies of
   * one file are one photo with one result: taken for another's, each further Keep would leave one more file.
   */
  const isAnothersOutput = (key: string, output: string) => Object.entries(ledger.entries)
    .some(([other, entry]) => other !== key && entry.output === output && entry.documentId !== ledger.entries[key]?.documentId);

  const isOwnOutput = async (path: string): Promise<boolean> => {
    const marks = hotFolderOutputMarks(ledger, path);
    if (marks.size === 0) return false;
    const read = await folders.read({ grantId, path });
    if (!read.ok) return false;
    const existing = new File([read.value as Uint8Array<ArrayBuffer>], baseName(path));
    // The rule is stored with the export window, as the originals are. Without it the file stays.
    const rule = await import('@/lib/export/replaceRule').catch(() => null);
    return rule !== null && rule.mayReplaceFile({ existing, marks, isOriginal: () => deps.isOriginal(path, existing) });
  };

  /** False only when every other project's record in the output subfolder was read and none names `output` as its result. */
  const mayBeAnotherProjects = async (output: string): Promise<boolean> => {
    const listed = await folders.entries({ grantId, maxDepth: 1, maxFiles: DESKTOP_MAX_FILES });
    const entries = listed.ok ? (Array.isArray(listed.value) ? listed.value : (listed.value as DesktopFolderEntriesReport).entries) : null;
    if (!entries || entries.length >= DESKTOP_MAX_FILES) return true;
    for (const { path } of entries) {
      if (path === ledgerPath || !path.startsWith(`${sub}/`) || !isHotFolderLedgerFile(baseName(path))) continue;
      const read = await folders.read({ grantId, path });
      if (!read.ok) return true;
      try {
        if (Object.values(parseHotFolderLedger(read.value).entries).some(entry => entry.output === output)) return true;
      } catch { return true; }
    }
    return false;
  };

  /**
   * The app stopped after this very result was written and before its record was: it is there already, and no other
   * photo's. The same photo with the same look gives two projects the same bytes: shared, one's next Keep would replace
   * the other's result.
   */
  const isWrittenAlready = async (key: string, path: string, sha256: string): Promise<boolean> => {
    if (isAnothersOutput(key, path) || (unrecorded.get(`${grantId}/${path}`) ?? ownLedgerPath) !== ownLedgerPath) return false;
    const read = await folders.read({ grantId, path });
    return read.ok && await sha256Bytes(read.value as Uint8Array<ArrayBuffer>) === sha256 && !await mayBeAnotherProjects(path);
  };

  /**
   * Exclusive by default; replaces only the file this very photo wrote before and nobody changed since.
   */
  const writeOutput = async (key: string, sourcePath: string, previous: string | undefined, file: File): Promise<{ output: string; outputSha256: string } | null> => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const outputSha256 = await sha256Bytes(bytes);
    const stem = outputStem(sourcePath);
    const ext = outputExtension(file);
    for (let attempt = 1; attempt <= MAX_NAME_ATTEMPTS; attempt += 1) {
      const path = `${sub}/${attempt === 1 ? stem : `${stem} (${attempt})`}.${ext}`;
      if (!isSafeRelativePath(path)) return null;
      if (!stillWatching()) return null;
      const ours = path === previous && !isAnothersOutput(key, path) && await isOwnOutput(path);
      if (!stillWatching()) return null;
      const written = await folders.write(ours ? { grantId, path, bytes, replace: true } : { grantId, path, bytes });
      if (written.ok) return { output: path, outputSha256 };
      if (written.code !== 'exists') {
        if (written.code === 'gone' || written.code === 'not-found') await pauseFor(written.code === 'gone' ? 'gone' : 'no-output-folder');
        return null;
      }
      if (await isWrittenAlready(key, path, outputSha256)) return { output: path, outputSha256 };
    }
    return null;
  };

  const settledAt = (documentId: string, added: string | undefined, head: string): Pick<HotFolderLedgerEntry, 'keptHead' | 'earlierHeads'> => ({
    keptHead: head,
    earlierHeads: [...new Set([...(added ? [added] : []), ...deps.earlierHeads(documentId)])].filter(earlier => earlier !== head),
  });

  const collectKeptNow = async () => {
    let written: HotFolderWritten[] = [];
    let flushedAt = now();
    const refused = new Set<string>();
    const refuse = (documentId: string) => { refused.add(documentId); unsaved.add(documentId); };
    let lookAgain = false;
    /** Two watched copies of one file are one photo of the project: its result is written once. */
    const savedNow = new Map<string, { output: string; outputSha256: string }>();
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
      // A photo already written is asked about too: without it, its next Keep would never be written.
      const changed = Object.values(ledger.entries).flatMap(({ documentId, head, keptHead, state, submitted }) => {
        const current = documentId && submitted ? deps.photoHead(documentId) : null;
        return documentId && current !== null && current !== (state === 'done' ? keptHead : head) ? [documentId] : [];
      });
      // A photo also changes when the person crops it by hand while its result still waits: only a Keep lets it out.
      const kept = changed.length > 0 ? await deps.keptPhotos(changed).catch(() => null) : null;
      for (const [key, entry] of Object.entries(ledger.entries)) {
        if (!stillWatching()) return;
        // A `failed` entry whose Look started is a photo that left the project; one that came back waits for its Keep again.
        if (!entry.submitted || !entry.documentId || holding.has(entry.documentId)) continue;
        const path = hotFolderSourcePath(key, entry);
        const head = deps.photoHead(entry.documentId);
        if (head === null) { if (entry.state === 'queued') record(key, { ...entry, state: 'failed' }); continue; }
        const settled = settledAt(entry.documentId, entry.head, head);
        if (entry.state === 'done') {
          if (head === entry.keptHead || entry.earlierHeads?.includes(head)) continue;
          // Written before the head was recorded. Writing them all again would bring back files the person moved out: only
          // a photo that got a newer version since its file was written goes on, like any photo kept again.
          if (entry.keptHead === undefined && (head === entry.head || (deps.newVersionAt(entry.documentId) ?? 0) <= entry.updatedAt)) { record(key, { ...entry, ...settled }); continue; }
        } else if (head === entry.head) { if (entry.state === 'failed') record(key, { ...entry, state: 'queued' }); continue; }
        if (!kept?.has(entry.documentId)) {
          // The project changes a moment before a Keep is recorded: looked at once more soon, then with every check.
          if (unkeptHeads.get(key) !== head) { unkeptHeads.set(key, head); lookAgain = true; }
          continue;
        }
        const twin = savedNow.get(entry.documentId);
        if (twin) { record(key, { ...entry, state: 'done', ...twin, ...settled }); await saveLedger(); if (!running) return; continue; }
        let file = null as File | null;
        try { file = await deps.exportPhoto(entry.documentId); } catch { file = null; }
        if (!stillWatching()) return;
        if (!file) { refuse(entry.documentId); continue; }
        const result = file;
        const documentId = entry.documentId;
        const saved = await oneAtATime(`${grantId}/${sub}`, async () => {
          const output = await writeOutput(key, path, entry.output, result);
          if (!output) return null;
          unsaved.delete(documentId);
          // Saved with each file, also when a pause arrived meanwhile: a written result the saved ledger does not name is
          // somebody else's file to the next start, which would write it again under a second name.
          record(key, { ...entry, state: 'done', ...output, ...settled });
          savedNow.set(documentId, output);
          written.push({ path, documentId, output: output.output, head });
          if (!await saveLedger()) unrecorded.set(`${grantId}/${output.output}`, ownLedgerPath);
          return output;
        });
        if (!running) return;
        if (!saved) { refuse(entry.documentId); continue; }
        if (now() - flushedAt >= HOT_FOLDER_WRITTEN_FLUSH_MS) flush();
      }
      // Every entry was looked at: one no longer waiting for its save (undone, removed) is not counted any more.
      unsaved = refused;
    } finally {
      flush();
      if (lookAgain && !cancelTimer) later(HOT_FOLDER_DEBOUNCE_MS);
    }
  };

  const passBody = async () => {
    if (!stillWatching()) return;
    // The output subfolder is listed as itself but never walked, so its files neither count against the cap nor cost reads.
    let listed = await folders.entries({ grantId, maxDepth: HOT_FOLDER_MAX_DEPTH, maxFiles: DESKTOP_MAX_FILES, exclude: sub, report: true });
    if (!listed.ok && listed.code === 'bad-request') {
      listed = await folders.entries({ grantId, maxDepth: HOT_FOLDER_MAX_DEPTH, maxFiles: DESKTOP_MAX_FILES, exclude: sub });
    }
    if (!stillWatching()) return;
    if (!listed.ok) { await pauseFor(reasonFor(listed.code)); return; }
    const entries = Array.isArray(listed.value) ? listed.value : (listed.value as DesktopFolderEntriesReport).entries;
    const truncated = Array.isArray(listed.value) ? entries.length >= DESKTOP_MAX_FILES : (listed.value as DesktopFolderEntriesReport).truncated;
    unreadableFolders = Array.isArray(listed.value) ? 0 : (listed.value as DesktopFolderEntriesReport).unreadableFolders;
    // A cut listing leaves files unseen; the hot folder never works from a partial listing.
    if (truncated) { await pauseFor('too-many'); return; }
    const hasOutputFolder = entries.some(entry => entry.kind === 'folder' && entry.path === sub);

    const earlierOutputs = entries.flatMap(({ path }) => (path.includes('/') && isHotFolderLedgerFile(baseName(path)) ? [path.slice(0, path.lastIndexOf('/'))] : []));
    const candidates = entries.filter(entry => entry.kind === 'file'
      && isHotFolderCandidate(entry.path, sub, deps.isIngestable, earlierOutputs)
      && (isNewToHotFolderLedger(ledger, entry.path, entry.size, entry.modified) || tryAgain.has(entry.path)));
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
    const batch: { readonly entry: (typeof ready)[number]; readonly answer: HotFolderReshotAnswer | null; }[] = [];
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
      tryAgain.delete(entry.path);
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
        const base = { size: entry.size, modified: entry.modified, documentId: earlier.documentId, ...outputOf(earlier) };
        record(entry.path, { ...base, state: 'queued', head: replaced.head });
        if (!running) break;
        continue;
      }
      let added: HotFolderAddResult;
      try { added = await deps.addPhoto(bytesFile); } catch { added = { kind: 'failed' }; }
      seen.delete(entry.path);
      // Refused only because the project was deleted: not the photo's failure, so it is new again after a Resume.
      if (added.kind === 'failed' && deletedMeanwhile()) break;
      // An `add` leaves the earlier photo as it was: it moves to a second key, so its next Keep is still written.
      // Its stored entry is copied, never rewritten.
      if (answer === 'add' && earlier?.documentId && earlier.state !== 'failed'
        && (added.kind === 'failed' || added.documentId !== earlier.documentId)) {
        const earlierKey = hotFolderEarlierKey(entry.path, earlier.documentId);
        if (earlierKey && !ledger.entries[earlierKey]) record(earlierKey, earlier);
      }
      // Without a re-shot answer (today's behaviour) a changed original keeps the name of its earlier result,
      // so the new result replaces that file. An `add` answer is a different product: its result gets its own name.
      const previous = answer === 'add' ? undefined : earlier;
      const base = { size: entry.size, modified: entry.modified, ...outputOf(previous) };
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
      // Two watched copies of one file are one photo: a run that names a photo twice is refused as a whole.
      try { result = await deps.runLook([...new Set(waiting.map(([, entry]) => entry.documentId!))], stillWatching); } catch { result = 'failed'; }
      if (result === 'started') {
        // Recorded even if a pause arrived meanwhile: the Look is already running on these photos.
        for (const [path, entry] of waiting) record(path, { ...entry, submitted: true });
        if (!stillWatching()) { await saveLedger(); return; }
      } else {
        if (!stillWatching()) return;
        if (result === 'busy') more = true;

        // Not allowed to start by itself: the photos wait as they are, with no retry loop.
        else if (result === 'not-turned-on') { /* Tried again on the next change, check, recheck() or Resume. */ }
        else if (typeof result === 'object') {
          for (const [path, entry] of waiting) if (result.alreadyRun.includes(entry.documentId!)) record(path, { ...entry, submitted: true });
        }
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
      // The cause may be gone (a full device, a look that was missing), and only the person's press asks again.
      tryAgain = new Set();
      for (const [key, entry] of Object.entries(ledger.entries)) {
        if (entry.state !== 'failed' || entry.submitted) continue;
        if (!entry.documentId) tryAgain.add(key);
        else if (deps.photoHead(entry.documentId) !== null) record(key, { ...entry, state: 'queued' });
      }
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
        if (entry.state !== 'failed' && entry.submitted && entry.documentId) ids.add(entry.documentId);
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
          if (entry.state === 'failed' || !entry.documentId || !ids.includes(entry.documentId)) continue;
          const head = deps.photoHead(entry.documentId);
          if (head === null || head === (entry.state === 'done' ? entry.keptHead : entry.head)) continue;
          record(key, { ...entry, ...(entry.state === 'done' ? settledAt(entry.documentId, entry.head, head) : { head }) });
          changed = true;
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

export const STORAGE_PREFIX = 'gimpshop.hotFolder.v1:';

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
  // Refused: the hot folder still runs this session.
  if (storage) storeText(STORAGE_PREFIX + config.projectId, JSON.stringify({
      grantId: config.grantId, grantName: config.grantName, methodId: config.methodId, outputSubfolder: config.outputSubfolder,
  }), false, storage);
}

export function forgetSavedHotFolder(storage: StorageLike | null, projectId: string): void {
  try { storage?.removeItem(STORAGE_PREFIX + projectId); } catch { /* Nothing to forget. */ }
}
export const generations = new Map<string, number>();
export const notify = () => { for (const listener of listeners) listener(); };
export const bumpGeneration = (projectId: string): number => {
  const next = (generations.get(projectId) ?? 0) + 1;
  generations.set(projectId, next);
  return next;
};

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
