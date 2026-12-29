import {
  allHistoryEntries,
  currentHistoryIndex,
  historyBaselineToken,
  type Command,
  type HistoryState,
} from '@/state/history';
import { isRecord } from '@/lib/guards';
import { listJsonKeepingUnreadable, storeText, withRowsOfOtherWindows } from '@/lib/platform/storedList';
import { HISTORY_BASELINE_LABEL } from './historyBaselineCopy';

export const MAX_HISTORY_BOOKMARKS = 24;
export const MAX_HISTORY_BOOKMARK_NAME_LENGTH = 80;

const MAX_STORED_DOCUMENTS = 24;
const MAX_STORAGE_BYTES = 256 * 1024;
const HISTORY_BOOKMARKS_STORAGE_KEY = 'gimpshop.historyBookmarks.v1';
const HISTORY_BOOKMARKS_STORAGE_VERSION = 1;

export interface HistoryBookmarkAnchor {
  /** Identifies the in-memory history session. Commands themselves cannot survive a reload. */
  sessionId: string;
  /** Stable identity for the retained command immediately before this state; null means the baseline. */
  commandToken: string | null;
  /** Guards a baseline bookmark against history clearing or front trimming. */
  baselineFirstCommandToken: string | null;
  /** A display/persistence hint only. Resolution always follows command identity. */
  indexHint: number;
}

export interface HistoryBookmark {
  id: string;
  name: string;
  createdAt: number;
  targetLabel: string;
  anchor: HistoryBookmarkAnchor;
}

export interface ResolvedHistoryBookmark extends HistoryBookmark {
  entryIndex: number;
}

export interface HistoryBookmarkReconcileResult {
  bookmarks: HistoryBookmark[];
  resolved: ResolvedHistoryBookmark[];
  prunedCount: number;
  changed: boolean;
}

export interface CreateHistoryBookmarkResult {
  bookmark: HistoryBookmark | null;
  bookmarks: HistoryBookmark[];
  reason: 'invalid-name' | 'limit-reached' | null;
}

export interface CreateHistoryBookmarkOptions {
  id?: string;
  now?: number;
  sessionId?: string;
}

/** Weak exact identities authorize creation without retaining command-owned resources. */
export interface HistoryBookmarkCreationTarget {
  readonly history: WeakRef<HistoryState>;
  readonly command: WeakRef<Command> | null;
  readonly baselineFirstCommand: WeakRef<Command> | null;
  readonly baselineToken?: string | null;
}

export interface CreateHistoryBookmarkAtTargetResult extends Omit<CreateHistoryBookmarkResult, 'reason'> {
  reason: CreateHistoryBookmarkResult['reason'] | 'target-unavailable';
}

/** Whether snapshots reached browser storage or are retained only by this runtime. */
export type HistoryBookmarkStorageState = 'persistent' | 'runtime-only';

export interface HistoryBookmarkLoadResult {
  bookmarks: HistoryBookmark[];
  storageState: HistoryBookmarkStorageState;
}

export interface PersistHistoryBookmarksResult {
  storageState: HistoryBookmarkStorageState;
}

interface StoredDocumentBookmarks {
  documentId: string;
  updatedAt: number;
  bookmarks: HistoryBookmark[];
}

interface HistoryBookmarkEnvelope {
  version: number;
  /** As stored; `normalizeStoredDocument` reads one. */
  documents: unknown[];
}

const commandTokens = new WeakMap<Command, string>();
let commandTokenSequence = 0;

const runtimeSessionId = createRuntimeId('history-session');

interface RuntimeBookmarkCache {
  bookmarks: HistoryBookmark[];
  storageState: HistoryBookmarkStorageState;
}

// A panel can unmount when its dock collapses. Keep at most the storage envelope's document
// limit of failed-write metadata by exact document id, so a blocked write cannot resurrect an
// older list on remount or turn ordinary successful reads into a process-lifetime cache.
const runtimeBookmarksWithoutStorage = new Map<string, RuntimeBookmarkCache>();
const runtimeBookmarksByStorage = new WeakMap<Storage, Map<string, RuntimeBookmarkCache>>();

function createRuntimeId(prefix: string): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return prefix + '-' + crypto.randomUUID();
  }

  return prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
}

function tokenForCommand(command: Command): string {
  const existing = commandTokens.get(command);

  if (existing) {
    return existing;
  }

  commandTokenSequence += 1;
  const token = 'history-command-' + commandTokenSequence.toString(36);
  commandTokens.set(command, token);
  return token;
}

function textWithoutControls(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
}

export function normalizeHistoryBookmarkName(value: string): string {
  return textWithoutControls(value).slice(0, MAX_HISTORY_BOOKMARK_NAME_LENGTH).trim();
}

function normalizeLabel(value: string): string {
  return textWithoutControls(value).slice(0, 160).trim() || 'Retained history state';
}

function validIdentifier(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 240;
}

function finiteTimestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function normalizeBookmark(value: unknown): HistoryBookmark | null {
  if (!value || typeof value !== 'object') {
    return null;
  }

  const candidate = value as {
    anchor?: unknown;
    createdAt?: unknown;
    id?: unknown;
    name?: unknown;
    targetLabel?: unknown;
  };

  if (
    !validIdentifier(candidate.id)
    || typeof candidate.name !== 'string'
    || !finiteTimestamp(candidate.createdAt)
    || typeof candidate.targetLabel !== 'string'
    || !candidate.anchor
    || typeof candidate.anchor !== 'object'
  ) {
    return null;
  }

  const name = normalizeHistoryBookmarkName(candidate.name);
  const anchor = candidate.anchor as {
    baselineFirstCommandToken?: unknown;
    commandToken?: unknown;
    indexHint?: unknown;
    sessionId?: unknown;
  };

  if (
    !name
    || !validIdentifier(anchor.sessionId)
    || !(anchor.commandToken === null || validIdentifier(anchor.commandToken))
    || !(anchor.baselineFirstCommandToken === null || validIdentifier(anchor.baselineFirstCommandToken))
    || typeof anchor.indexHint !== 'number'
    || !Number.isInteger(anchor.indexHint)
    || anchor.indexHint < -1
    || anchor.indexHint > 1_000_000
  ) {
    return null;
  }

  return {
    id: candidate.id,
    name,
    createdAt: candidate.createdAt,
    targetLabel: normalizeLabel(candidate.targetLabel),
    anchor: {
      sessionId: anchor.sessionId,
      commandToken: anchor.commandToken,
      baselineFirstCommandToken: anchor.commandToken === null ? anchor.baselineFirstCommandToken : null,
      indexHint: anchor.indexHint,
    },
  };
}

function normalizeBookmarkList(value: unknown): HistoryBookmark[] {
  if (!Array.isArray(value)) {
    return [];
  }

  const ids = new Set<string>();
  const bookmarks: HistoryBookmark[] = [];

  for (const entry of value) {
    const bookmark = normalizeBookmark(entry);

    if (!bookmark || ids.has(bookmark.id)) {
      continue;
    }

    ids.add(bookmark.id);
    bookmarks.push(bookmark);

    if (bookmarks.length >= MAX_HISTORY_BOOKMARKS) {
      break;
    }
  }

  return bookmarks;
}

/** Null for a stored document this version cannot read, or whose bookmarks it cannot read. */
function normalizeStoredDocument(entry: unknown): StoredDocumentBookmarks | null {
  if (!isRecord(entry) || !validIdentifier(entry.documentId) || !finiteTimestamp(entry.updatedAt)) return null;
  const bookmarks = normalizeBookmarkList(entry.bookmarks);
  return bookmarks.length > 0 ? { documentId: entry.documentId, updatedAt: entry.updatedAt, bookmarks } : null;
}

/** Throws for a value of another shape or version. Saving then stays in this runtime: writing over it would lose it. */
function parseEnvelope(raw: string | null): HistoryBookmarkEnvelope {
  const value: unknown = raw ? JSON.parse(raw) : { version: HISTORY_BOOKMARKS_STORAGE_VERSION, documents: [] };
  if (!isRecord(value) || value.version !== HISTORY_BOOKMARKS_STORAGE_VERSION || !Array.isArray(value.documents)) {
    throw new Error('The stored bookmarks could not be read.');
  }
  return { ...value, version: value.version, documents: value.documents };
}

function readableDocuments({ documents }: HistoryBookmarkEnvelope): StoredDocumentBookmarks[] {
  const readable = new Map<string, StoredDocumentBookmarks>();
  for (const entry of documents) {
    const stored = normalizeStoredDocument(entry);
    if (stored && !readable.has(stored.documentId)) readable.set(stored.documentId, stored);
  }
  return [...readable.values()].slice(0, MAX_STORED_DOCUMENTS);
}

function browserStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** Per photo, the bookmarks this window last read or stored: they tell its own removals from another window's new ones. */
const seenByStorage = new WeakMap<Storage, Map<string, readonly string[]>>();
function seenFor(storage: Storage): Map<string, readonly string[]> {
  const seen = seenByStorage.get(storage) ?? new Map<string, readonly string[]>();
  seenByStorage.set(storage, seen);
  return seen;
}

function runtimeBookmarksFor(storage: Storage | null): Map<string, RuntimeBookmarkCache> {
  if (!storage) return runtimeBookmarksWithoutStorage;
  const existing = runtimeBookmarksByStorage.get(storage);
  if (existing) return existing;
  const created = new Map<string, RuntimeBookmarkCache>();
  runtimeBookmarksByStorage.set(storage, created);
  return created;
}

function cacheRuntimeOnlyBookmarks(
  documentId: string,
  bookmarks: readonly HistoryBookmark[],
  storage: Storage | null,
): HistoryBookmarkLoadResult {
  const retained = normalizeBookmarkList(bookmarks);
  const runtimeBookmarks = runtimeBookmarksFor(storage);
  // Map insertion order is the runtime fallback's LRU order. Refreshing a remounted document
  // keeps its failed-write state while the least-recently-used document is the eviction target.
  runtimeBookmarks.delete(documentId);
  runtimeBookmarks.set(documentId, { bookmarks: retained, storageState: 'runtime-only' });
  while (runtimeBookmarks.size > MAX_STORED_DOCUMENTS) {
    const oldestDocumentId = runtimeBookmarks.keys().next().value;
    if (oldestDocumentId === undefined) break;
    runtimeBookmarks.delete(oldestDocumentId);
  }
  return { bookmarks: retained, storageState: 'runtime-only' };
}

export function loadHistoryBookmarksWithStatus(
  documentId: string,
  storage: Storage | null = browserStorage(),
): HistoryBookmarkLoadResult {
  if (!validIdentifier(documentId)) {
    return { bookmarks: [], storageState: 'runtime-only' };
  }

  const runtimeBookmarks = runtimeBookmarksFor(storage);
  const cached = runtimeBookmarks.get(documentId);
  if (cached) {
    runtimeBookmarks.delete(documentId);
    runtimeBookmarks.set(documentId, cached);
    return { bookmarks: [...cached.bookmarks], storageState: cached.storageState };
  }
  if (!storage) return cacheRuntimeOnlyBookmarks(documentId, [], storage);

  let raw: string | null;
  try {
    raw = storage.getItem(HISTORY_BOOKMARKS_STORAGE_KEY);
  } catch {
    return cacheRuntimeOnlyBookmarks(documentId, [], storage);
  }

  let bookmarks: HistoryBookmark[] = [];
  try {
    bookmarks = readableDocuments(parseEnvelope(raw)).find((entry) => entry.documentId === documentId)?.bookmarks ?? [];
  } catch { /* Nothing readable to show; `persistHistoryBookmarks` leaves the value alone. */ }
  seenFor(storage).set(documentId, bookmarks.map((bookmark) => bookmark.id));
  return { bookmarks, storageState: 'persistent' };
}

export function loadHistoryBookmarks(documentId: string, storage: Storage | null = browserStorage()): HistoryBookmark[] {
  return loadHistoryBookmarksWithStatus(documentId, storage).bookmarks;
}

/** Reports the latest known persistence outcome without reading storage a second time. */
export function historyBookmarkStorageState(
  documentId: string,
  storage: Storage | null = browserStorage(),
): HistoryBookmarkStorageState {
  if (!validIdentifier(documentId)) return 'runtime-only';
  return runtimeBookmarksFor(storage).get(documentId)?.storageState ?? 'persistent';
}

export function persistHistoryBookmarks(
  documentId: string,
  bookmarks: readonly HistoryBookmark[],
  storage: Storage | null = browserStorage(),
  now = Date.now(),
): PersistHistoryBookmarksResult {
  if (!validIdentifier(documentId) || !storage) {
    return validIdentifier(documentId)
      ? { storageState: cacheRuntimeOnlyBookmarks(documentId, bookmarks, storage).storageState }
      : { storageState: 'runtime-only' };
  }

  const normalizedBookmarks = normalizeBookmarkList(bookmarks);

  try {
    const envelope = parseEnvelope(storage.getItem(HISTORY_BOOKMARKS_STORAGE_KEY));
    const own = envelope.documents.find((entry) => normalizeStoredDocument(entry)?.documentId === documentId);
    // The document's own bookmarks are written beside those of it that this version cannot read.
    // Another window may have this photo open too: its new bookmarks stay.
    const storedBookmarks = isRecord(own) && Array.isArray(own.bookmarks) ? own.bookmarks : [];
    const kept = normalizeBookmarkList(withRowsOfOtherWindows(normalizedBookmarks, normalizeBookmarkList(storedBookmarks), seenFor(storage).get(documentId) ?? [], (bookmark) => bookmark.id));
    const ownBookmarks = JSON.parse(listJsonKeepingUnreadable(kept, JSON.stringify(storedBookmarks), normalizeBookmark)) as unknown[];
    const documents: { documentId: string; updatedAt: number; bookmarks: unknown[] }[] = readableDocuments(envelope)
      .filter((entry) => entry.documentId !== documentId);

    if (ownBookmarks.length > 0) {
      documents.unshift({ documentId, updatedAt: finiteTimestamp(now) ? now : Date.now(), bookmarks: ownBookmarks });
    }

    documents.sort((a, b) => b.updatedAt - a.updatedAt).splice(MAX_STORED_DOCUMENTS);
    const storedDocuments = JSON.stringify(envelope.documents);
    const envelopeStart = JSON.stringify({ ...envelope, documents: undefined }).slice(0, -1);
    const serialize = () => `${envelopeStart},"documents":${listJsonKeepingUnreadable(documents, storedDocuments, normalizeStoredDocument)}}`;
    let serialized = serialize();
    // The byte ceiling evicts like the document-count ceiling: least recently saved first, so other
    // documents' older lists can never leave the newest list runtime-only. Only the written
    // document's own list, alone over the ceiling beside unreadable documents, falls back.
    while (serialized.length > MAX_STORAGE_BYTES && documents.length > 1 && documents[documents.length - 1]?.documentId !== documentId) {
      documents.pop();
      serialized = serialize();
    }

    if (serialized.length > MAX_STORAGE_BYTES) {
      return { storageState: cacheRuntimeOnlyBookmarks(documentId, normalizedBookmarks, storage).storageState };
    }

    if (!storeText(HISTORY_BOOKMARKS_STORAGE_KEY, serialized, true, storage)) throw new Error('The bookmarks could not be stored.');
    runtimeBookmarksFor(storage).delete(documentId);
    seenFor(storage).set(documentId, normalizedBookmarks.map((bookmark) => bookmark.id));
    return { storageState: 'persistent' };
  } catch {
    return { storageState: cacheRuntimeOnlyBookmarks(documentId, normalizedBookmarks, storage).storageState };
  }
}

export function historyBookmarkDefaultName(bookmarks: readonly HistoryBookmark[]): string {
  const usedNames = new Set(bookmarks.map((bookmark) => bookmark.name.toLowerCase()));
  let index = bookmarks.length + 1;

  while (usedNames.has(('Bookmark ' + index.toString()).toLowerCase())) {
    index += 1;
  }

  return 'Bookmark ' + index.toString();
}

export function createHistoryBookmark(
  bookmarks: readonly HistoryBookmark[],
  history: HistoryState,
  name: string,
  options: CreateHistoryBookmarkOptions = {},
): CreateHistoryBookmarkResult {
  return createHistoryBookmarkAtIndex(bookmarks, history, name, currentHistoryIndex(history), options);
}

function commandAtHistoryIndex(history: HistoryState, index: number): Command | null {
  return index < history.undoStack.length
    ? history.undoStack[index] ?? null
    : history.redoStack[history.redoStack.length - 1 - (index - history.undoStack.length)] ?? null;
}

export function captureHistoryBookmarkTarget(
  history: HistoryState,
  index: number,
): HistoryBookmarkCreationTarget | null {
  if (!Number.isInteger(index) || index < -1
    || index >= history.undoStack.length + history.redoStack.length) return null;
  const command = index >= 0 ? commandAtHistoryIndex(history, index) : null;
  const first = commandAtHistoryIndex(history, 0);
  return {
    history: new WeakRef(history),
    command: command ? new WeakRef(command) : null,
    baselineFirstCommand: !command && first ? new WeakRef(first) : null,
    baselineToken: command ? null : historyBaselineToken(history),
  };
}

/** Refresh follows identity across moves and trims; a replaced command never aliases its old index. */
export function resolveHistoryBookmarkTarget(
  target: HistoryBookmarkCreationTarget,
  history: HistoryState,
): number | null {
  if (!target.command) {
    if (target.baselineToken !== undefined) {
      return target.baselineToken !== null && target.baselineToken === historyBaselineToken(history) ? -1 : null;
    }
    const first = target.baselineFirstCommand;
    if (first && (!first.deref() || first.deref() !== commandAtHistoryIndex(history, 0))) return null;
    return -1;
  }
  const command = target.command.deref();
  if (!command) return null;
  const undoIndex = history.undoStack.indexOf(command);
  if (undoIndex >= 0) return undoIndex;
  const redoIndex = history.redoStack.indexOf(command);
  return redoIndex >= 0 ? history.undoStack.length + history.redoStack.length - 1 - redoIndex : null;
}

export function createHistoryBookmarkAtTarget(
  bookmarks: readonly HistoryBookmark[],
  history: HistoryState,
  name: string,
  target: HistoryBookmarkCreationTarget,
  options: CreateHistoryBookmarkOptions = {},
): CreateHistoryBookmarkAtTargetResult {
  const index = target.history.deref() === history ? resolveHistoryBookmarkTarget(target, history) : null;
  if (index === null) return { bookmark: null, bookmarks: [...bookmarks], reason: 'target-unavailable' };
  return createHistoryBookmarkAtIndex(bookmarks, history, name, index, options);
}

function createHistoryBookmarkAtIndex(
  bookmarks: readonly HistoryBookmark[],
  history: HistoryState,
  name: string,
  entryIndex: number,
  options: CreateHistoryBookmarkOptions,
): CreateHistoryBookmarkResult {
  const normalizedName = normalizeHistoryBookmarkName(name);

  if (!normalizedName) {
    return { bookmark: null, bookmarks: [...bookmarks], reason: 'invalid-name' };
  }

  if (bookmarks.length >= MAX_HISTORY_BOOKMARKS) {
    return { bookmark: null, bookmarks: [...bookmarks], reason: 'limit-reached' };
  }

  const commands = allHistoryEntries(history);
  const command = entryIndex >= 0 ? commands[entryIndex] ?? null : null;
  const bookmark: HistoryBookmark = {
    id: options.id ?? createRuntimeId('history-bookmark'),
    name: normalizedName,
    createdAt: finiteTimestamp(options.now) ? options.now : Date.now(),
    targetLabel: command?.label ?? HISTORY_BASELINE_LABEL,
    anchor: {
      sessionId: options.sessionId ?? runtimeSessionId,
      commandToken: command ? tokenForCommand(command) : null,
      baselineFirstCommandToken: command ? null : historyBaselineToken(history),
      indexHint: entryIndex,
    },
  };

  return { bookmark, bookmarks: [...bookmarks, bookmark], reason: null };
}

export function renameHistoryBookmark(
  bookmarks: readonly HistoryBookmark[],
  bookmarkId: string,
  name: string,
): HistoryBookmark[] {
  const normalizedName = normalizeHistoryBookmarkName(name);

  if (!normalizedName) {
    return [...bookmarks];
  }

  return bookmarks.map((bookmark) => (
    bookmark.id === bookmarkId && bookmark.name !== normalizedName
      ? { ...bookmark, name: normalizedName }
      : bookmark
  ));
}

export function deleteHistoryBookmark(
  bookmarks: readonly HistoryBookmark[],
  bookmarkId: string,
): HistoryBookmark[] {
  return bookmarks.filter((bookmark) => bookmark.id !== bookmarkId);
}

export function reconcileHistoryBookmarks(
  bookmarks: readonly HistoryBookmark[],
  history: HistoryState,
  sessionId = runtimeSessionId,
): HistoryBookmarkReconcileResult {
  const commands = allHistoryEntries(history);
  const tokens = commands.map(tokenForCommand);
  const bookmarksNext: HistoryBookmark[] = [];
  const resolved: ResolvedHistoryBookmark[] = [];
  let prunedCount = 0;
  let changed = false;

  for (const bookmark of bookmarks) {
    if (bookmark.anchor.sessionId !== sessionId) {
      prunedCount += 1;
      changed = true;
      continue;
    }

    let entryIndex = -1;
    let nextBookmark = bookmark;

    if (bookmark.anchor.commandToken) {
      entryIndex = tokens.indexOf(bookmark.anchor.commandToken);

      if (entryIndex < 0) {
        prunedCount += 1;
        changed = true;
        continue;
      }
    } else {
      const currentBaselineToken = historyBaselineToken(history);
      const baselineGuard = bookmark.anchor.baselineFirstCommandToken;

      if (!baselineGuard || baselineGuard !== currentBaselineToken) {
        prunedCount += 1;
        changed = true;
        continue;
      }
    }

    const targetLabel = entryIndex >= 0 ? commands[entryIndex]?.label ?? bookmark.targetLabel : HISTORY_BASELINE_LABEL;

    if (nextBookmark.anchor.indexHint !== entryIndex || nextBookmark.targetLabel !== targetLabel) {
      nextBookmark = {
        ...nextBookmark,
        targetLabel,
        anchor: { ...nextBookmark.anchor, indexHint: entryIndex },
      };
      changed = true;
    }

    bookmarksNext.push(nextBookmark);
    resolved.push({ ...nextBookmark, entryIndex });
  }

  return { bookmarks: bookmarksNext, resolved, prunedCount, changed };
}

export function resolveHistoryBookmark(
  bookmark: HistoryBookmark,
  history: HistoryState,
  sessionId = runtimeSessionId,
): ResolvedHistoryBookmark | null {
  return reconcileHistoryBookmarks([bookmark], history, sessionId).resolved[0] ?? null;
}
