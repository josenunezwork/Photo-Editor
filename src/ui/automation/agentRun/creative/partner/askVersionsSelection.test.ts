import { describe, expect, it } from 'vitest';
import {
  ASK_VERSION_ORIGINAL_ID, ASK_VERSIONS_EMPTY, askVersionsNeighbour, askVersionsReducer, askVersionsVisibleIds, type AskVersionsSelection,
} from './askVersionsSelection';

const sync = (state: AskVersionsSelection, ...ids: string[]) => askVersionsReducer(state, { type: 'sync', ids });

describe('versions selection', () => {
  it('starts on the newest version with nothing marked new', () => {
    expect(sync(ASK_VERSIONS_EMPTY, 'a', 'b', 'c')).toEqual({ ids: ['a', 'b', 'c'], selectedId: 'c', newIds: [] });
  });

  it('moves the selection to a version that arrives while the newest is selected', () => {
    const next = sync(sync(ASK_VERSIONS_EMPTY, 'a', 'b', 'c'), 'a', 'b', 'c', 'd');
    expect(next.selectedId).toBe('d');
    expect(next.newIds).toEqual([]);
  });

  it('leaves the selection alone and marks the arrival new while an older tile is selected', () => {
    const onSecond = askVersionsReducer(sync(ASK_VERSIONS_EMPTY, 'a', 'b', 'c'), { type: 'select', id: 'b' });
    const next = sync(onSecond, 'a', 'b', 'c', 'd');
    expect(next.selectedId).toBe('b');
    expect(next.newIds).toEqual(['d']);
    expect(sync(next, 'a', 'b', 'c', 'd', 'e')).toMatchObject({ selectedId: 'b', newIds: ['d', 'e'] });
  });

  it('leaves Original selected when a version arrives', () => {
    const onOriginal = askVersionsReducer(sync(ASK_VERSIONS_EMPTY, 'a', 'b'), { type: 'select', id: ASK_VERSION_ORIGINAL_ID });
    expect(sync(onOriginal, 'a', 'b', 'c')).toMatchObject({ selectedId: ASK_VERSION_ORIGINAL_ID, newIds: ['c'] });
  });

  it('clears a mark when the tile is selected or looked at, and refuses an id that does not exist', () => {
    const marked = sync(askVersionsReducer(sync(ASK_VERSIONS_EMPTY, 'a', 'b'), { type: 'select', id: 'a' }), 'a', 'b', 'c', 'd');
    expect(marked.newIds).toEqual(['c', 'd']);
    expect(askVersionsReducer(marked, { type: 'seen', id: 'c' })).toMatchObject({ selectedId: 'a', newIds: ['d'] });
    expect(askVersionsReducer(marked, { type: 'select', id: 'd' })).toMatchObject({ selectedId: 'd', newIds: ['c'] });
    expect(askVersionsReducer(marked, { type: 'select', id: 'gone' })).toBe(marked);
  });

  it('falls to the newest when the selected version is withdrawn, and returns the same state for the same list', () => {
    const onFirst = askVersionsReducer(sync(ASK_VERSIONS_EMPTY, 'a', 'b', 'c'), { type: 'select', id: 'a' });
    expect(sync(onFirst, 'b', 'c').selectedId).toBe('c');
    expect(sync(onFirst, 'a', 'b', 'c')).toBe(onFirst);
  });

  it('folds the oldest versions first and never folds the selected or previewed one', () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
    expect(askVersionsVisibleIds(ids.slice(0, 4), ['a'])).toEqual(['a', 'b', 'c', 'd']);
    expect(askVersionsVisibleIds(ids, ['g'])).toEqual(['d', 'e', 'f', 'g']);
    expect(askVersionsVisibleIds(ids, ['b'])).toEqual(['b', 'e', 'f', 'g']);
    expect(askVersionsVisibleIds(ids, ['b', 'a'])).toEqual(['a', 'b', 'f', 'g']);
    expect(askVersionsVisibleIds(ids, [ASK_VERSION_ORIGINAL_ID, null])).toEqual(['d', 'e', 'f', 'g']);
  });

  it('steps through Original and the versions, wrapping', () => {
    expect(askVersionsNeighbour(['a', 'b'], 'a', -1)).toBe(ASK_VERSION_ORIGINAL_ID);
    expect(askVersionsNeighbour(['a', 'b'], 'b', 1)).toBe(ASK_VERSION_ORIGINAL_ID);
    expect(askVersionsNeighbour(['a', 'b'], ASK_VERSION_ORIGINAL_ID, -1)).toBe('b');
    expect(askVersionsNeighbour(['a', 'b'], null, 1)).toBe('a');
  });
});
