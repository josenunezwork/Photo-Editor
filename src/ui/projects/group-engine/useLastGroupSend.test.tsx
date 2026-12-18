// @vitest-environment jsdom
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { LibraryProject } from '@/lib/library/types';

// The hook reaches the record only through the page's one handle. Here the handle hands back rows as the record would
// once the two types are mounted; `mode` makes the handle or the read fail.
const state = vi.hoisted(() => ({
  mode: 'ok' as 'ok' | 'handle-fails' | 'read-fails',
  rows: { sent: [] as unknown[], spent: [] as unknown[] },
  reads: [] as string[],
}));
vi.mock('@/lib/automation/project/record/projectRecordHandle', () => ({
  projectRecord: () => {
    if (state.mode === 'handle-fails') throw new Error('record could not be opened');
    return {
      readEventsOfType: async (_project: unknown, type: 'sent' | 'spent') => {
        state.reads.push(type);
        if (state.mode === 'read-fails') throw new Error('store closed');
        return { rows: state.rows[type], unreadable: 0, truncated: false };
      },
    };
  },
}));

import { useLastGroupSend } from './useLastGroupSend';

const H = (c: string) => c.repeat(64);
const project = { id: 'project-1', createdAt: 1_700_000_000_000, documents: [] } as unknown as LibraryProject;
const base = { v: 1, projectId: 'project-1', projectCreatedAt: 1_700_000_000_000, installId: 'c'.repeat(32), actor: 'person', jobId: 'job-1' };
const sent = (seq: number, refId: string, at: number) =>
  ({ ...base, seq, at, refId, type: 'sent', approvalDigest: H('a'), sentTo: 'Image engine', whole: false, first: seq === 1 });
const spent = (seq: number) =>
  ({ ...base, seq, at: 900, refId: null, type: 'spent', approvalDigest: H('a'), settledMicros: 840_000, limitMicros: 2_000_000, photos: 2, ended: 'done' });

beforeEach(() => {
  state.mode = 'ok';
  state.rows = { sent: [sent(1, 'ref-1', 100), sent(2, 'ref-2', 300)], spent: [spent(3)] };
  state.reads = [];
});
afterEach(() => cleanup());

describe('useLastGroupSend', () => {
  it('is null first, then the newest approval of the run once read', async () => {
    const { result } = renderHook(() => useLastGroupSend(project, 'job-1'));
    expect(result.current).toBeNull();
    await waitFor(() => expect(result.current).toEqual({ count: 2, at: 300, spentMicros: 840_000 }));
  });

  it('reads nothing without a run', async () => {
    const { result } = renderHook(() => useLastGroupSend(project, null));
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(result.current).toBeNull();
    expect(state.reads).toEqual([]);
  });

  it('is null when the record cannot be opened', async () => {
    state.mode = 'handle-fails';
    const { result } = renderHook(() => useLastGroupSend(project, 'job-1'));
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(result.current).toBeNull();
    expect(state.reads).toEqual([]);
  });

  it('is null when the read fails', async () => {
    state.mode = 'read-fails';
    const { result } = renderHook(() => useLastGroupSend(project, 'job-1'));
    await waitFor(() => expect(state.reads.length).toBeGreaterThan(0));
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(result.current).toBeNull();
  });

  it('is null when no row of the run is readable, as before the two types are mounted', async () => {
    state.rows = { sent: [], spent: [] };
    const { result } = renderHook(() => useLastGroupSend(project, 'job-1'));
    await waitFor(() => expect(state.reads).toEqual(expect.arrayContaining(['sent', 'spent'])));
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(result.current).toBeNull();
  });

  it('never shows one run\'s value for another', async () => {
    const { result, rerender } = renderHook(({ jobId }) => useLastGroupSend(project, jobId), { initialProps: { jobId: 'job-1' as string | null } });
    await waitFor(() => expect(result.current).not.toBeNull());
    state.rows = { sent: [], spent: [] };
    rerender({ jobId: 'job-2' });
    expect(result.current).toBeNull();
  });
});
