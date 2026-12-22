// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useProjectPhotoQuery } from './useProjectPhotoQuery';
import { readProjectGridView, writeProjectGridView } from './projectGridViewState';
import { EMPTY_PROJECT_PHOTO_QUERY } from './projectPhotoQueryModel';
beforeEach(() => localStorage.clear());
afterEach(cleanup);
describe('saved photo discovery', () => {
  it('opens a Cull link with its own filter even when another query was saved', () => {
    writeProjectGridView('a', { query: { ...EMPTY_PROJECT_PHOTO_QUERY, title: 'Another photo', flag: 'pick' } });
    const cue = { ...EMPTY_PROJECT_PHOTO_QUERY, flag: 'reject' as const };
    const shown = renderHook(() => useProjectPhotoQuery('a', [], 'added', cue));
    expect(shown.result.current.query).toEqual(cue);
    expect(shown.result.current.expanded).toBe(true);
  });
  it('restores query and expanded filters after unmount, without resetting the next project', () => {
    const first = renderHook(() => useProjectPhotoQuery('a', [], 'added'));
    act(() => { first.result.current.change({ title: 'Spring', flag: 'pick', rating: 4 }); first.result.current.setExpanded(true); });
    first.unmount();
    const second = renderHook(() => useProjectPhotoQuery('a', [], 'rating'));
    expect(second.result.current.query).toMatchObject({ title: 'Spring', flag: 'pick', rating: 4 });
    expect(second.result.current.expanded).toBe(true);
    expect(readProjectGridView('b').query).toEqual(EMPTY_PROJECT_PHOTO_QUERY);
  });
  it('restores each project on a mounted view switch and clears only when requested', () => {
    writeProjectGridView('b', { query: { ...EMPTY_PROJECT_PHOTO_QUERY, title: 'B' }, sort: 'title' });
    const hook = renderHook(({ id }) => useProjectPhotoQuery(id, [], 'title'), { initialProps: { id: 'a' } });
    act(() => hook.result.current.change({ title: 'A' }));
    hook.rerender({ id: 'b' });
    expect(hook.result.current.query.title).toBe('B');
    act(() => hook.result.current.clear());
    expect(hook.result.current.query).toEqual(EMPTY_PROJECT_PHOTO_QUERY);
    hook.rerender({ id: 'a' });
    expect(hook.result.current.query.title).toBe('A');
  });
});

describe('the left-alone filter', () => {
  const photo = (id: string) => ({ id, title: id, width: 8, height: 6, layerCount: 1, thumbnail: null, addedAt: 1,
    source: { kind: 'snapshot' as const, tileDocumentId: `tile-${id}` } });
  it('shows only the photos in the set the page passes, and follows the set as it changes', () => {
    const documents = [photo('a'), photo('b'), photo('c')];
    const hook = renderHook(({ set }) => useProjectPhotoQuery('a', documents, 'added', undefined, undefined, set),
      { initialProps: { set: new Set(['b', 'c']) as ReadonlySet<string> } });
    expect(hook.result.current.visibleDocuments).toHaveLength(3);
    act(() => hook.result.current.change({ lookState: 'left-alone' }));
    expect(hook.result.current.visibleDocuments.map(item => item.id).sort()).toEqual(['b', 'c']);
    expect(hook.result.current.active).toBe(true);
    hook.rerender({ set: new Set(['c']) });
    expect(hook.result.current.visibleDocuments.map(item => item.id)).toEqual(['c']);
    act(() => hook.result.current.clear());
    expect(hook.result.current.visibleDocuments).toHaveLength(3);
  });

  it('keeps one list of 500 photos while the sets no chosen filter reads change', () => {
    const documents = Array.from({ length: 500 }, (_, index) => photo(`p${index}`));
    const ready = (id: string) => new Map([[id, 'ready' as const]]);
    const hook = renderHook(({ states, left, changed }) => useProjectPhotoQuery('a', documents, 'added', undefined, states, left, changed),
      { initialProps: { states: ready('p1'), left: new Set(['p2']), changed: new Set(['p3']) } });
    const first = hook.result.current.visibleDocuments;
    hook.rerender({ states: ready('p4'), left: new Set(['p5']), changed: new Set(['p6']) });
    expect(hook.result.current.visibleDocuments).toBe(first);
    const shown = () => hook.result.current.visibleDocuments.map(item => item.id);
    act(() => hook.result.current.change({ lookState: 'ready' }));
    expect(shown()).toEqual(['p4']);
    hook.rerender({ states: ready('p7'), left: new Set(['p5']), changed: new Set(['p6']) });
    expect(shown()).toEqual(['p7']);
    act(() => hook.result.current.change({ lookState: 'changed-since-export' }));
    expect(shown()).toEqual(['p6']);
    act(() => hook.result.current.change({ lookState: 'usual-choice' }));
    expect(shown()).toEqual(['p5']);
  });

  it('debounces localStorage persistence during rapid typing and flushes after 150 ms', () => {
    vi.useFakeTimers();
    const setItem = vi.spyOn(localStorage, 'setItem');
    try {
      const hook = renderHook(() => useProjectPhotoQuery('debounce-proj', [], 'added'));
      setItem.mockClear();
      act(() => { hook.result.current.change({ title: 'b' }); });
      act(() => { hook.result.current.change({ title: 'bo' }); });
      act(() => { hook.result.current.change({ title: 'bot' }); });
      act(() => { hook.result.current.change({ title: 'bottle' }); });
      expect(setItem).not.toHaveBeenCalled();
      act(() => { vi.advanceTimersByTime(150); });
      expect(setItem).toHaveBeenCalledTimes(1);
      expect(readProjectGridView('debounce-proj').query.title).toBe('bottle');
    } finally {
      setItem.mockRestore();
      vi.useRealTimers();
    }
  });

  it('filters to changedIds on changed-since-export without persisting the ephemeral filter', () => {
    const documents = [photo('a'), photo('b'), photo('c')];
    const hook = renderHook(({ changed }) => useProjectPhotoQuery('changed-proj', documents, 'added', undefined, undefined, undefined, changed),
      { initialProps: { changed: new Set(['b']) as ReadonlySet<string> } });
    act(() => hook.result.current.change({ lookState: 'changed-since-export' }));
    expect(hook.result.current.visibleDocuments.map(item => item.id)).toEqual(['b']);
    hook.rerender({ changed: new Set(['a', 'c']) });
    expect(hook.result.current.visibleDocuments.map(item => item.id).sort()).toEqual(['a', 'c']);
    hook.rerender({ changed: new Set() });
    expect(hook.result.current.visibleDocuments).toEqual([]);
    hook.unmount();
    expect(readProjectGridView('changed-proj').query.lookState).toBe('any');
  });

  it('keeps the same list while a keystroke changes nothing shown, so the grid is not ordered again', () => {
    const documents = [photo('red-a'), photo('red-b'), photo('blue')];
    const hook = renderHook(() => useProjectPhotoQuery('steady-proj', documents, 'title'));
    act(() => hook.result.current.change({ title: 're' }));
    const shown = hook.result.current.visibleDocuments;
    expect(shown.map(item => item.id)).toEqual(['red-a', 'red-b']);
    act(() => hook.result.current.change({ title: 'red' }));
    expect(hook.result.current.visibleDocuments).toBe(shown);
  });

  it('answers a keystroke over 2,000 photos without sorting them again', () => {
    const documents = Array.from({ length: 2_000 }, (_, index) => photo(`SKU ${index}`));
    const hook = renderHook(() => useProjectPhotoQuery('large-proj', documents, 'title'));
    const sort = vi.spyOn(Array.prototype, 'sort');
    try {
      for (const title of ['s', 'sk', 'sku', 'sku 1', 'sku 19', 'sku 199']) act(() => hook.result.current.change({ title }));
      expect(sort.mock.contexts.filter(list => (list as unknown[]).length > 50)).toEqual([]);
    } finally {
      sort.mockRestore();
    }
    expect(hook.result.current.visibleDocuments.map(item => item.id)).toEqual(['SKU 199', 'SKU 1199', ...Array.from({ length: 10 }, (_, i) => `SKU ${1990 + i}`)]);
  });
});
