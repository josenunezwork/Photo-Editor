import {
  allHistoryEntries,
  currentHistoryIndex,
  type Command,
  type HistoryState,
} from '@/state/history';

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

interface StoredDocumentBookmarks {
  documentId: string;
  updatedAt: number;
  bookmarks: HistoryBookmark[];
}

interface HistoryBookmarkEnvelope {
  version: number;
  documents: StoredDocumentBookmarks[];
}

const commandTokens = new WeakMap<Command, string>();
let commandTokenSequence = 0;

const runtimeSessionId = createRuntimeId('history-session');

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

function emptyEnvelope(): HistoryBookmarkEnvelope {
  return { version: HISTORY_BOOKMARKS_STORAGE_VERSION, documents: [] };
}

function parseEnvelope(raw: string | null): HistoryBookmarkEnvelope {
  if (!raw || raw.length > MAX_STORAGE_BYTES) {
    return emptyEnvelope();
  }

  try {
    const value: unknown = JSON.parse(raw);

    if (!value || typeof value !== 'object') {
      return emptyEnvelope();
    }

    const candidate = value as { documents?: unknown; version?: unknown };

    if (candidate.version !== HISTORY_BOOKMARKS_STORAGE_VERSION || !Array.isArray(candidate.documents)) {
      return emptyEnvelope();
    }

    const seenDocumentIds = new Set<string>();
    const documents: StoredDocumentBookmarks[] = [];

    for (const entry of candidate.documents) {
      if (!entry || typeof entry !== 'object') {
        continue;
      }

      const documentEntry = entry as { bookmarks?: unknown; documentId?: unknown; updatedAt?: unknown };

      if (
        !validIdentifier(documentEntry.documentId)
        || seenDocumentIds.has(documentEntry.documentId)
        || !finiteTimestamp(documentEntry.updatedAt)
      ) {
        continue;
      }

      const bookmarks = normalizeBookmarkList(documentEntry.bookmarks);

      if (bookmarks.length === 0) {
        continue;
      }

      seenDocumentIds.add(documentEntry.documentId);
      documents.push({
        documentId: documentEntry.documentId,
        updatedAt: documentEntry.updatedAt,
        bookmarks,
      });

      if (documents.length >= MAX_STORED_DOCUMENTS) {
        break;
      }
    }

    return { version: HISTORY_BOOKMARKS_STORAGE_VERSION, documents };
  } catch {
    return emptyEnvelope();
  }
}

function browserStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function loadHistoryBookmarks(documentId: string, storage: Storage | null = browserStorage()): HistoryBookmark[] {
  if (!validIdentifier(documentId) || !storage) {
    return [];
  }

  try {
    const envelope = parseEnvelope(storage.getItem(HISTORY_BOOKMARKS_STORAGE_KEY));
    return envelope.documents.find((entry) => entry.documentId === documentId)?.bookmarks ?? [];
  } catch {
    return [];
  }
}

export function persistHistoryBookmarks(
  documentId: string,
  bookmarks: readonly HistoryBookmark[],
  storage: Storage | null = browserStorage(),
  now = Date.now(),
): void {
  if (!validIdentifier(documentId) || !storage) {
    return;
  }

  try {
    const envelope = parseEnvelope(storage.getItem(HISTORY_BOOKMARKS_STORAGE_KEY));
    const retainedDocuments = envelope.documents.filter((entry) => entry.documentId !== documentId);
    const normalizedBookmarks = normalizeBookmarkList(bookmarks);

    if (normalizedBookmarks.length > 0) {
      retainedDocuments.unshift({
        documentId,
        updatedAt: finiteTimestamp(now) ? now : Date.now(),
        bookmarks: normalizedBookmarks,
      });
    }

    storage.setItem(HISTORY_BOOKMARKS_STORAGE_KEY, JSON.stringify({
      version: HISTORY_BOOKMARKS_STORAGE_VERSION,
      documents: retainedDocuments
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, MAX_STORED_DOCUMENTS),
    } satisfies HistoryBookmarkEnvelope));
  } catch {
    // Storage may be unavailable, full, or blocked. Bookmarks remain usable for this mounted panel.
  }
}

export function historyBookmarkDefaultName(bookmarks: readonly HistoryBookmark[]): string {
  const usedNames = new Set(bookmarks.map((bookmark) => bookmark.name.toLowerCase()));
  let index = bookmarks.length + 1;

  while (usedNames.has(('Snapshot ' + index.toString()).toLowerCase())) {
    index += 1;
  }

  return 'Snapshot ' + index.toString();
}

export function createHistoryBookmark(
  bookmarks: readonly HistoryBookmark[],
  history: HistoryState,
  name: string,
  options: CreateHistoryBookmarkOptions = {},
): CreateHistoryBookmarkResult {
  const normalizedName = normalizeHistoryBookmarkName(name);

  if (!normalizedName) {
    return { bookmark: null, bookmarks: [...bookmarks], reason: 'invalid-name' };
  }

  if (bookmarks.length >= MAX_HISTORY_BOOKMARKS) {
    return { bookmark: null, bookmarks: [...bookmarks], reason: 'limit-reached' };
  }

  const commands = allHistoryEntries(history);
  const entryIndex = currentHistoryIndex(history);
  const command = entryIndex >= 0 ? commands[entryIndex] ?? null : null;
  const bookmark: HistoryBookmark = {
    id: options.id ?? createRuntimeId('history-bookmark'),
    name: normalizedName,
    createdAt: finiteTimestamp(options.now) ? options.now : Date.now(),
    targetLabel: command?.label ?? 'Opened document',
    anchor: {
      sessionId: options.sessionId ?? runtimeSessionId,
      commandToken: command ? tokenForCommand(command) : null,
      baselineFirstCommandToken: command ? null : commands[0] ? tokenForCommand(commands[0]) : null,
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
      const firstToken = tokens[0] ?? null;
      const baselineGuard = bookmark.anchor.baselineFirstCommandToken;

      if (baselineGuard && baselineGuard !== firstToken) {
        prunedCount += 1;
        changed = true;
        continue;
      }

      if (!baselineGuard && firstToken) {
        nextBookmark = {
          ...bookmark,
          anchor: { ...bookmark.anchor, baselineFirstCommandToken: firstToken },
        };
        changed = true;
      }
    }

    const targetLabel = entryIndex >= 0 ? commands[entryIndex]?.label ?? bookmark.targetLabel : 'Opened document';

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
