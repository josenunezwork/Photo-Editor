import { describe, expect, it, vi } from 'vitest';

import {
  MAX_HISTORY_BOOKMARK_NAME_LENGTH,
  createHistoryBookmark,
  deleteHistoryBookmark,
  historyBookmarkDefaultName,
  loadHistoryBookmarks,
  loadHistoryBookmarksWithStatus,
  normalizeHistoryBookmarkName,
  persistHistoryBookmarks,
  reconcileHistoryBookmarks,
  renameHistoryBookmark,
  resolveHistoryBookmark,
  type HistoryBookmark,
} from './historyBookmarks';
import { HISTORY_BASELINE_LABEL } from './historyBaselineCopy';
import {
  clearHistory,
  createHistoryState,
  pushCommand,
  redoCommand,
  undoCommand,
  type Command,
  type HistoryState,
} from '@/state/history';

function command(label: string, coalesceKey?: string): Command {
  return { label, coalesceKey, do: () => undefined, undo: () => undefined };
}

function historyWith(...commands: Command[]): HistoryState {
  return commands.reduce((history, entry) => pushCommand(history, entry), createHistoryState());
}

function memoryStorage(initial: Record<string, string> = {}): Storage {
  const values = new Map(Object.entries(initial));

  return {
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    get length() {
      return values.size;
    },
    removeItem: (key) => values.delete(key),
    setItem: (key, value) => values.set(key, value),
  };
}

function createdBookmark(history: HistoryState, name = 'Review pass'): HistoryBookmark {
  const result = createHistoryBookmark([], history, name, {
    id: 'bookmark-1',
    now: 123,
    sessionId: 'test-session',
  });

  if (!result.bookmark) {
    throw new Error('Expected a bookmark');
  }

  return result.bookmark;
}

describe('history bookmarks', () => {
  it('anchors to command identity across undo, redo, and index shifts', () => {
    const add = command('Add layer');
    const paint = command('Paint stroke');
    const adjust = command('Curves');
    let history = historyWith(add, paint, adjust);
    history = undoCommand(history).history;
    const bookmark = createdBookmark(history);

    expect(resolveHistoryBookmark(bookmark, history, 'test-session')).toMatchObject({
      entryIndex: 1,
      targetLabel: 'Paint stroke',
    });

    history = redoCommand(history).history;
    expect(resolveHistoryBookmark(bookmark, history, 'test-session')?.entryIndex).toBe(1);

    const shiftedHistory = { ...history, undoStack: [paint, adjust] };
    const reconciliation = reconcileHistoryBookmarks([bookmark], shiftedHistory, 'test-session');
    expect(reconciliation.resolved[0]).toMatchObject({ entryIndex: 0, targetLabel: 'Paint stroke' });
    expect(reconciliation.bookmarks[0]?.anchor.indexHint).toBe(0);
    expect(reconciliation.changed).toBe(true);
  });

  it('does not confuse duplicate command labels', () => {
    const firstPaint = command('Paint stroke');
    const secondPaint = command('Paint stroke');
    let history = historyWith(firstPaint, secondPaint);
    const secondBookmark = createdBookmark(history);

    history = undoCommand(history).history;
    const divergent = pushCommand(history, command('Paint stroke'));

    expect(resolveHistoryBookmark(secondBookmark, divergent, 'test-session')).toBeNull();
  });

  it('prunes anchors on discarded redo branches but keeps anchors in the shared prefix', () => {
    const add = command('Add layer');
    const paint = command('Paint stroke');
    const adjust = command('Curves');
    let history = historyWith(add, paint, adjust);
    history = undoCommand(history).history;
    const paintBookmark = createdBookmark(history, 'Paint ready');
    history = undoCommand(history).history;
    const addBookmark = createdBookmark(history, 'Layer ready');
    const divergent = pushCommand(history, command('Gradient fill'));

    const result = reconcileHistoryBookmarks([paintBookmark, addBookmark], divergent, 'test-session');
    expect(result.prunedCount).toBe(1);
    expect(result.resolved).toHaveLength(1);
    expect(result.resolved[0]).toMatchObject({ name: 'Layer ready', entryIndex: 0 });
  });

  it('prunes a coalesced command anchor when the retained command object is replaced', () => {
    const firstMove = command('Move layer', 'move-layer');
    const bookmark = createdBookmark(historyWith(firstMove));
    const coalesced = pushCommand(historyWith(firstMove), command('Move layer', 'move-layer'));

    expect(reconcileHistoryBookmarks([bookmark], coalesced, 'test-session')).toMatchObject({
      bookmarks: [],
      prunedCount: 1,
      resolved: [],
    });
  });

  it('binds an empty baseline to its HistoryState baseline token and detects later clearing', () => {
    const initial = createHistoryState();
    const baselineBookmark = createdBookmark(initial, 'Original');
    const edited = pushCommand(initial, command('Add layer'));
    const bound = reconcileHistoryBookmarks([baselineBookmark], edited, 'test-session');

    expect(bound.resolved[0]).toMatchObject({ entryIndex: -1, targetLabel: HISTORY_BASELINE_LABEL });
    expect(bound.bookmarks[0]?.anchor.baselineFirstCommandToken).toBeTruthy();
    expect(reconcileHistoryBookmarks(bound.bookmarks, clearHistory(edited), 'test-session').prunedCount).toBe(1);
    expect(reconcileHistoryBookmarks(bound.bookmarks, createHistoryState(), 'test-session').prunedCount).toBe(1);
  });

  it('invalidates persisted anchors from another runtime session', () => {
    const bookmark = createdBookmark(historyWith(command('Add layer')));
    const result = reconcileHistoryBookmarks([bookmark], historyWith(command('Add layer')), 'new-session');

    expect(result.bookmarks).toEqual([]);
    expect(result.prunedCount).toBe(1);
  });

  it('normalizes names and supports rename, delete, and collision-free defaults', () => {
    expect(normalizeHistoryBookmarkName('  Client\n\tReview  ')).toBe('Client Review');
    expect(normalizeHistoryBookmarkName('x'.repeat(200))).toHaveLength(MAX_HISTORY_BOOKMARK_NAME_LENGTH);

    const bookmark = createdBookmark(historyWith(command('Add layer')), 'Bookmark 1');
    const renamed = renameHistoryBookmark([bookmark], bookmark.id, '  Final\n pass ');
    expect(renamed[0]?.name).toBe('Final pass');
    expect(historyBookmarkDefaultName([bookmark, { ...bookmark, id: 'bookmark-2', name: 'Bookmark 2' }])).toBe('Bookmark 3');
    expect(deleteHistoryBookmark(renamed, bookmark.id)).toEqual([]);
  });

  it('rejects blank creation names without changing the timeline metadata', () => {
    const result = createHistoryBookmark([], historyWith(command('Add layer')), ' \n ', { sessionId: 'test-session' });
    expect(result).toEqual({ bookmark: null, bookmarks: [], reason: 'invalid-name' });
  });
});

describe('history bookmark persistence', () => {
  it('round-trips validated metadata independently per document', () => {
    const storage = memoryStorage();
    const first = createdBookmark(historyWith(command('Add layer')), 'First document');
    const second = { ...first, id: 'bookmark-2', name: 'Second document' };

    persistHistoryBookmarks('doc-1', [first], storage, 100);
    persistHistoryBookmarks('doc-2', [second], storage, 200);

    expect(loadHistoryBookmarks('doc-1', storage)).toEqual([first]);
    expect(loadHistoryBookmarks('doc-2', storage)).toEqual([second]);

    persistHistoryBookmarks('doc-1', [], storage, 300);
    expect(loadHistoryBookmarks('doc-1', storage)).toEqual([]);
    expect(loadHistoryBookmarks('doc-2', storage)).toEqual([second]);
  });

  it('drops corrupt or unsafe records instead of throwing', () => {
    const storage = memoryStorage({
      'gimpshop.historyBookmarks.v1': JSON.stringify({
        version: 1,
        documents: [
          {
            documentId: 'doc-1',
            updatedAt: 1,
            bookmarks: [
              { id: 'bad', name: '', createdAt: 1, targetLabel: 'State', anchor: null },
              { id: 'also-bad', name: 'Name', createdAt: -1, targetLabel: 'State', anchor: {} },
            ],
          },
        ],
      }),
    });

    expect(loadHistoryBookmarks('doc-1', storage)).toEqual([]);

    storage.setItem('gimpshop.historyBookmarks.v1', '{not-json');
    expect(loadHistoryBookmarks('doc-1', storage)).toEqual([]);
  });

  it('keeps documents, bookmarks and fields only a newer version can read, and leaves another envelope alone', () => {
    const key = 'gimpshop.historyBookmarks.v1';
    const bookmark = createdBookmark(historyWith(command('Add layer')));
    const newerBookmark = { id: 'newer', place: 'layer' };
    const newerDocument = { documentId: 7, places: [1] };
    const known = { documentId: 'known', updatedAt: 1, bookmarks: [{ ...bookmark, color: 'coral' }, newerBookmark] };
    const storage = memoryStorage({ [key]: JSON.stringify({ version: 1, sorted: true, documents: [newerDocument, known] }) });

    expect(persistHistoryBookmarks('doc-1', [bookmark], storage, 2)).toEqual({ storageState: 'persistent' });
    const own = { documentId: 'doc-1', updatedAt: 2, bookmarks: [bookmark] };
    expect(JSON.parse(storage.getItem(key)!)).toEqual({ version: 1, sorted: true, documents: [own, known, newerDocument] });
    persistHistoryBookmarks('known', [bookmark], storage, 3);
    expect(JSON.parse(storage.getItem(key)!)).toEqual({ version: 1, sorted: true, documents: [{ ...known, updatedAt: 3 }, own, newerDocument] });
    persistHistoryBookmarks('known', [], storage, 4);
    expect(JSON.parse(storage.getItem(key)!).documents).toContainEqual({ ...known, updatedAt: 4, bookmarks: [newerBookmark] });

    const envelope = JSON.stringify({ version: 2, documents: [known] });
    storage.setItem(key, envelope);
    expect(persistHistoryBookmarks('doc-1', [bookmark], storage)).toEqual({ storageState: 'runtime-only' });
    expect(storage.getItem(key)).toBe(envelope);
    expect(loadHistoryBookmarks('doc-1', storage)).toEqual([bookmark]);
  });

  it('tolerates blocked storage for both reads and writes', () => {
    const storage = memoryStorage();
    storage.getItem = vi.fn(() => {
      throw new Error('blocked');
    });
    storage.setItem = vi.fn(() => {
      throw new Error('blocked');
    });
    const bookmark = createdBookmark(historyWith(command('Add layer')));

    expect(loadHistoryBookmarks('doc-1', storage)).toEqual([]);
    expect(() => persistHistoryBookmarks('doc-1', [bookmark], storage)).not.toThrow();
  });

  it('keeps the latest list, including an empty deletion, in this runtime when storage is blocked', () => {
    const storage = memoryStorage();
    storage.getItem = vi.fn(() => {
      throw new Error('blocked');
    });
    storage.setItem = vi.fn(() => {
      throw new Error('blocked');
    });
    const bookmark = createdBookmark(historyWith(command('Add layer')));

    expect(persistHistoryBookmarks('runtime-only-doc', [bookmark], storage)).toEqual({ storageState: 'runtime-only' });
    expect(loadHistoryBookmarksWithStatus('runtime-only-doc', storage)).toEqual({
      bookmarks: [bookmark],
      storageState: 'runtime-only',
    });

    expect(persistHistoryBookmarks('runtime-only-doc', [], storage)).toEqual({ storageState: 'runtime-only' });
    expect(loadHistoryBookmarksWithStatus('runtime-only-doc', storage)).toEqual({
      bookmarks: [],
      storageState: 'runtime-only',
    });
  });

  it('evicts the least recently saved documents instead of refusing the newest list when storage is full', () => {
    const storage = memoryStorage();
    const base = createdBookmark(historyWith(command('Add layer')));
    const fullList = (documentIndex: number): HistoryBookmark[] => Array.from({ length: 24 }, (_, index) => ({
      ...base,
      id: 'd' + documentIndex.toString() + '-' + index.toString() + '-' + 'x'.repeat(200),
      name: 'n'.repeat(MAX_HISTORY_BOOKMARK_NAME_LENGTH),
      targetLabel: 't'.repeat(160),
      anchor: { ...base.anchor, commandToken: 'c'.repeat(200) },
    }));

    for (let index = 0; index < 20; index += 1) {
      expect(persistHistoryBookmarks('doc-' + index.toString(), fullList(index), storage, 1_000 + index))
        .toEqual({ storageState: 'persistent' });
    }

    expect(loadHistoryBookmarks('doc-19', storage)).toHaveLength(24);
    expect(loadHistoryBookmarks('doc-0', storage)).toEqual([]);
  });

  it('bounds failed-storage fallback records and lets an evicted document read persistent metadata', () => {
    const storage = memoryStorage();
    const getItem = storage.getItem.bind(storage);
    const setItem = storage.setItem.bind(storage);
    storage.getItem = vi.fn(() => {
      throw new Error('blocked');
    });
    storage.setItem = vi.fn(() => {
      throw new Error('blocked');
    });

    for (let index = 0; index <= 24; index += 1) {
      const id = 'runtime-' + index.toString();
      const bookmark = { ...createdBookmark(historyWith(command('Add layer'))), id, name: 'Fallback ' + index.toString() };
      persistHistoryBookmarks(id, [bookmark], storage);
    }

    const replacement = { ...createdBookmark(historyWith(command('Curves'))), id: 'persistent-0', name: 'Persistent replacement' };
    storage.getItem = getItem;
    storage.setItem = setItem;
    storage.setItem('gimpshop.historyBookmarks.v1', JSON.stringify({
      version: 1,
      documents: [{ documentId: 'runtime-0', updatedAt: 1, bookmarks: [replacement] }],
    }));

    expect(loadHistoryBookmarksWithStatus('runtime-0', storage)).toEqual({
      bookmarks: [replacement],
      storageState: 'persistent',
    });
  });
});
