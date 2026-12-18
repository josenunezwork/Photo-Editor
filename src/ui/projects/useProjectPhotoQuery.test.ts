// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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
