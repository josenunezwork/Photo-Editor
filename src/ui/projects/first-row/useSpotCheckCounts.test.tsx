// @vitest-environment jsdom
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EVENT_EXAMPLES, H, testEvidence } from '@/lib/automation/project/record/recordTestFixtures';
import type { RecordEventV1 } from '@/lib/automation/project/record/recordEvents';
import { setResultAside } from './setAside';
import { useSpotCheckCounts } from './useSpotCheckCounts';

const reads = vi.hoisted(() => ({
  looked: { rows: [] as unknown[], unreadable: 0, truncated: false },
  later: { rows: [] as unknown[], unreadable: 0, truncated: false },
  aside: { rows: [] as unknown[], unreadable: 0, truncated: false },
  binding: { row: null as unknown, unreadable: false },
  calls: 0,
}));

vi.mock('@/lib/automation/project/record/projectRecordHandle', () => ({
  projectRecord: () => ({
    readEventsOfType: async (_key: unknown, type: string) => {
      if (type === 'result-looked') reads.calls++;
      if (type === 'result-set-aside') return reads.aside;
      if (type === 'result-put-back') return { rows: [], unreadable: 0, truncated: false };
      return type === 'result-looked' ? reads.looked : reads.later;
    },
    readRunBinding: async () => reads.binding,
  }),
}));

const project = { id: 'project-1', createdAt: 1_700_000_000_000 };
const evidence = [testEvidence()];
const looked = (n: number): RecordEventV1 => ({
  ...EVENT_EXAMPLES['result-looked'], seq: n + 1, resultId: `method:job-1:${n}`, counter: { lookContentDigest: H('3'), codeDigest: H('9'), fixSetDigest: H('5') },
});

afterEach(cleanup);

beforeEach(() => {
  reads.looked = { rows: [looked(0), looked(1)], unreadable: 0, truncated: false };
  reads.later = { rows: [], unreadable: 0, truncated: false };
  reads.aside = { rows: [], unreadable: 0, truncated: false };
  reads.binding = { row: { fixSetDigest: H('5') }, unreadable: false };
  reads.calls = 0;
});

describe('useSpotCheckCounts', () => {
  it('reads the record and counts this run', async () => {
    const { result } = renderHook(() => useSpotCheckCounts({ project, jobId: 'job-1', evidence, version: 0 }));
    await waitFor(() => { expect(result.current.view).not.toBeNull(); });
    expect(result.current.view?.spot).toEqual({ opened: 2, changed: 0 });
    expect(result.current.unreadable).toBe(false);
  });

  it('counts a taught step\'s own spot checks with the rest, and then bounds nothing', async () => {
    const own = { ...looked(60), sampled: false, shownReasons: ['taught-step'] } as RecordEventV1;
    const unplanned = { ...looked(61), sampled: false, shownReasons: [] } as RecordEventV1;
    reads.looked = { rows: Array.from({ length: 60 }, (_, n) => looked(n)), unreadable: 0, truncated: false };
    const { result, rerender } = renderHook(({ version }) => useSpotCheckCounts({ project, jobId: 'job-1', evidence, version }), { initialProps: { version: 0 } });
    await waitFor(() => { expect(result.current.view).toMatchObject({ spot: { opened: 60, changed: 0 }, mayBound: true }); });
    reads.looked = { ...reads.looked, rows: [...reads.looked.rows, own, unplanned] };
    rerender({ version: 1 });
    await waitFor(() => { expect(result.current.view).toMatchObject({ spot: { opened: 61, changed: 0 }, others: { opened: 1, changed: 0 }, mayBound: false }); });
    expect(result.current.view?.checkedResultIds.has('method:job-1:60')).toBe(true);
    expect(result.current.view?.checkedResultIds.has('method:job-1:61')).toBe(false);
  });

  it.each([
    ['an unreadable look row', () => { reads.looked = { rows: [looked(0)], unreadable: 1, truncated: false }; }],
    ['a truncated read', () => { reads.looked = { rows: [looked(0)], unreadable: 0, truncated: true }; }],
    ['an unreadable found-later row', () => { reads.later = { rows: [], unreadable: 2, truncated: false }; }],
    ['an unreadable set-aside row', () => { reads.aside = { rows: [], unreadable: 1, truncated: false }; }],
    ['an unreadable binding', () => { reads.binding = { row: null, unreadable: true }; }],
  ])('gives no view and unreadable for %s', async (_name, arrange) => {
    arrange();
    const { result } = renderHook(() => useSpotCheckCounts({ project, jobId: 'job-1', evidence, version: 0 }));
    await waitFor(() => { expect(result.current.unreadable).toBe(true); });
    expect(result.current.view).toBeNull();
  });

  it('is unreadable when evidence has no basis to name a counter', async () => {
    const { result } = renderHook(() => useSpotCheckCounts({ project, jobId: 'job-1', evidence: [testEvidence({ basis: null, basisDigest: null })], version: 0 }));
    await waitFor(() => { expect(result.current.unreadable).toBe(true); });
    expect(result.current.view).toBeNull();
  });

  it('reads again when the version is bumped, and not otherwise', async () => {
    const { result, rerender } = renderHook(({ version }) => useSpotCheckCounts({ project, jobId: 'job-1', evidence, version }), { initialProps: { version: 0 } });
    await waitFor(() => { expect(result.current.view?.spot.opened).toBe(2); });
    expect(reads.calls).toBe(1);
    rerender({ version: 0 });
    reads.looked = { rows: [looked(0), looked(1), looked(2)], unreadable: 0, truncated: false };
    rerender({ version: 1 });
    await waitFor(() => { expect(result.current.view?.spot.opened).toBe(3); });
    expect(reads.calls).toBe(2);
  });

  it('counts a spot check set aside from the grid as changed, reading again once its row is written', async () => {
    const { result } = renderHook(() => useSpotCheckCounts({ project, jobId: 'job-1', evidence, version: 0 }));
    await waitFor(() => { expect(result.current.view?.spot).toEqual({ opened: 2, changed: 0 }); });
    const row = { ...EVENT_EXAMPLES['result-set-aside'], seq: 50, resultId: 'method:job-1:1' };
    // The grid's own path: the hold, then the record row in the background; the page bumps no version for it.
    const record = vi.fn(async () => { reads.aside = { rows: [row], unreadable: 0, truncated: false }; return true; });
    expect(setResultAside({ setHold: () => true, record }, { project, jobId: 'job-1', ordinal: 1, documentRefId: 'p1', outputDigest: null })).toBe(true);
    await waitFor(() => { expect(result.current.view?.spot).toEqual({ opened: 2, changed: 1 }); });
    expect(result.current.view?.changedResultIds).toEqual(['method:job-1:1']);
  });

  it('shows nothing and reads nothing without a run', async () => {
    const { result } = renderHook(() => useSpotCheckCounts({ project, jobId: null, evidence, version: 0 }));
    expect(result.current).toEqual({ view: null, unreadable: false });
    expect(reads.calls).toBe(0);
  });
});
