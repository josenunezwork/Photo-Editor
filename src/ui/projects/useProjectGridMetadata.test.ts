// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useLibraryStore } from '@/state/libraryStore';
import type { LibraryProject } from '@/lib/library/types';
import { useProjectGridMetadata } from './useProjectGridMetadata';
import { PROJECT_GRID_COPY as COPY } from './projectGridCopy';
const initial = useLibraryStore.getState();
afterEach(() => { cleanup(); useLibraryStore.setState(initial); });
describe('direct grid review keys', () => {
  it('reserves one metadata write and confirms the returned value without creating a bulk report', async () => {
    const finish = vi.fn();
    const project: LibraryProject = { id: 'a', name: 'A', createdAt: 1, updatedAt: 1, documents: [{ id: 'photo', title: 'Photo', width: 8, height: 8, layerCount: 1,
      addedAt: 1, thumbnail: null, source: { kind: 'placeholder', reason: 'remote-pending' }, rating: 4 }] };
    const rate = vi.fn(async () => ({ status: 'changed' as const, project }));
    useLibraryStore.setState({ setDocumentRating: rate });
    const hook = renderHook(() => useProjectGridMetadata('a', () => ({ current: () => true, finish })));
    act(() => hook.result.current.rate('photo', 4));
    await waitFor(() => expect(hook.result.current.status).toEqual({ error: false, message: COPY.metadataSaved }));
    expect(rate).toHaveBeenCalledWith('a', 'photo', 4); expect(finish).toHaveBeenCalledOnce();
    act(() => hook.result.current.rate('missing-photo', 4));
    await waitFor(() => expect(hook.result.current.status).toEqual({ error: true, message: COPY.metadataFailed }));
  });
  it('sends a press made while the page is held, and keeps an earlier photo’s failure on screen', async () => {
    const photo = (id: string, rating?: number) => ({ id, title: id, width: 8, height: 8, layerCount: 1, addedAt: 1, thumbnail: null,
      source: { kind: 'placeholder' as const, reason: 'remote-pending' as const }, rating });
    const rate = vi.fn(async (_project: string, id: string, rating: number | null) => {
      if (id === 'a') throw new Error('storage unavailable');
      return { status: 'changed' as const, project: { id: 'p', name: 'P', createdAt: 1, updatedAt: 1, documents: [photo(id, rating ?? undefined)] } };
    });
    useLibraryStore.setState({ setDocumentRating: rate });
    const hook = renderHook(() => useProjectGridMetadata('p', () => null));
    await act(async () => { hook.result.current.rate('a', 3); hook.result.current.rate('b', 4); });
    expect(rate.mock.calls).toEqual([['p', 'a', 3], ['p', 'b', 4]]);
    expect(hook.result.current.status).toEqual({ error: true, message: COPY.metadataFailed });
    await act(async () => { hook.result.current.rate('b', 5); });
    expect(hook.result.current.status).toEqual({ error: false, message: COPY.metadataSaved });
  });
  it('shows write failures and releases the reservation', async () => {
    const finish = vi.fn();
    useLibraryStore.setState({ setDocumentFlag: vi.fn(async () => { throw new Error('storage unavailable'); }) });
    const hook = renderHook(() => useProjectGridMetadata('a', () => ({ current: () => true, finish })));
    act(() => hook.result.current.flag('photo', 'pick'));
    await waitFor(() => expect(hook.result.current.status?.error).toBe(true));
    expect(finish).toHaveBeenCalledOnce();
  });
  it('clears a failed rating once that photo is rated to the attempted value another way', async () => {
    const photo = (id: string, rating?: number) => ({ id, title: id, width: 8, height: 8, layerCount: 1, addedAt: 1, thumbnail: null,
      source: { kind: 'placeholder' as const, reason: 'remote-pending' as const }, rating });
    const project = (a?: number, b?: number): LibraryProject => ({ id: 'a', name: 'A', createdAt: 1, updatedAt: 1, documents: [photo('photo', a), photo('other', b)] });
    useLibraryStore.setState({ projects: [project()], setDocumentRating: vi.fn(async () => { throw new Error('storage unavailable'); }) });
    const hook = renderHook(() => useProjectGridMetadata('a', () => ({ current: () => true, finish: vi.fn() })));
    act(() => hook.result.current.rate('photo', 3));
    await waitFor(() => expect(hook.result.current.status).toEqual({ error: true, message: COPY.metadataFailed }));
    act(() => useLibraryStore.setState({ projects: [project(undefined, 5)] }));
    expect(hook.result.current.status?.error).toBe(true);
    act(() => useLibraryStore.setState({ projects: [project(2, 5)] }));
    expect(hook.result.current.status?.error).toBe(true);
    act(() => useLibraryStore.setState({ projects: [project(3, 5)] }));
    expect(hook.result.current.status).toBeNull();
  });
  it('clears a failed flag when the photo leaves the project', async () => {
    const doc = { id: 'photo', title: 'Photo', width: 8, height: 8, layerCount: 1, addedAt: 1, thumbnail: null,
      source: { kind: 'placeholder' as const, reason: 'remote-pending' as const } };
    useLibraryStore.setState({ projects: [{ id: 'a', name: 'A', createdAt: 1, updatedAt: 1, documents: [doc] }],
      setDocumentFlag: vi.fn(async () => { throw new Error('storage unavailable'); }) });
    const hook = renderHook(() => useProjectGridMetadata('a', () => ({ current: () => true, finish: vi.fn() })));
    act(() => hook.result.current.flag('photo', 'reject'));
    await waitFor(() => expect(hook.result.current.status?.error).toBe(true));
    act(() => useLibraryStore.setState({ projects: [{ id: 'a', name: 'A', createdAt: 1, updatedAt: 2, documents: [] }] }));
    expect(hook.result.current.status).toBeNull();
  });
  it('clears rating and flag with null and confirms undefined document fields as cleared', async () => {
    const finish = vi.fn();
    const doc = { id: 'photo', title: 'Photo', width: 8, height: 8, layerCount: 1,
      addedAt: 1, thumbnail: null, source: { kind: 'placeholder' as const, reason: 'remote-pending' as const } };
    const cleared: LibraryProject = { id: 'a', name: 'A', createdAt: 1, updatedAt: 2, documents: [doc] };
    const rate = vi.fn(async () => ({ status: 'changed' as const, project: cleared }));
    const flag = vi.fn(async () => ({ status: 'changed' as const, project: cleared }));
    useLibraryStore.setState({ projects: [cleared], setDocumentRating: rate, setDocumentFlag: flag });
    const hook = renderHook(() => useProjectGridMetadata('a', () => ({ current: () => true, finish })));
    act(() => hook.result.current.rate('photo', null));
    await waitFor(() => {
      expect(hook.result.current.status).toEqual({ error: false, message: COPY.metadataSaved });
      expect(finish).toHaveBeenCalledTimes(1);
    });
    expect(rate).toHaveBeenCalledWith('a', 'photo', null);
    act(() => hook.result.current.flag('photo', null));
    await waitFor(() => {
      expect(flag).toHaveBeenCalledWith('a', 'photo', null);
      expect(hook.result.current.status).toEqual({ error: false, message: COPY.metadataSaved });
      expect(finish).toHaveBeenCalledTimes(2);
    });
  });
});
