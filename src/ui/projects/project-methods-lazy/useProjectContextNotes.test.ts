// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { contextNotesKey, recordContextNote } from '@/lib/automation/project/context/contextNotesStore';
import type { ContextNoteV1 } from '@/lib/automation/project/context/contextTypes';
import { useProjectContextNotes } from './useProjectContextNotes';

afterEach(() => { cleanup(); localStorage.clear(); });

const note = (jobId: string, ordinal: number): ContextNoteV1 => ({
  jobId, ordinal, holdReason: 'source-enlargement-required', wouldApply: 'keep-size',
  why: { sentence: 'Kept their size.', evidence: { outcome: 'keep-size', reason: 'source-enlargement-required', photos: 4, runs: 2 } },
});

describe('useProjectContextNotes', () => {
  it('maps one job\'s notes by ordinal and ignores other jobs', () => {
    recordContextNote('p1', note('job-a', 3), 1);
    recordContextNote('p1', note('job-b', 5), 2);
    const { result } = renderHook(() => useProjectContextNotes('p1', 'job-a'));
    expect([...result.current.keys()]).toEqual([3]);
  });

  it('is empty for a malformed store, another project and a throwing storage', () => {
    localStorage.setItem(contextNotesKey('p1', 'job-a'), '{not json');
    expect(renderHook(() => useProjectContextNotes('p1', 'job-a')).result.current.size).toBe(0);
    recordContextNote('p2', note('job-a', 1), 1);
    expect(renderHook(() => useProjectContextNotes('p1', 'job-z')).result.current.size).toBe(0);
    const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')!;
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('denied'); } });
    try { expect(renderHook(() => useProjectContextNotes('p2', 'job-a')).result.current.size).toBe(0); }
    finally { Object.defineProperty(globalThis, 'localStorage', original); }
  });

  it('reads again when another tab writes the job\'s key', () => {
    const { result } = renderHook(() => useProjectContextNotes('p1', 'job-a'));
    expect(result.current.size).toBe(0);
    recordContextNote('p1', note('job-a', 2), 1);
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key: contextNotesKey('p1', 'job-a') })); });
    expect([...result.current.keys()]).toEqual([2]);
  });
});
