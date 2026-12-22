// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { loadFixes, subscribeFixes } from '@/ui/projects/projectMethodFixes';
import { recordFix } from '@/ui/projects/projectMethodFixRecords';
import { resetPendingProjectMethodFixes, useProjectMethodFixes } from './ProjectMethodFixMenu';
import type { ProjectMethodResultRow } from './projectMethodFlow';

const COUNT = 37;
const photo = (ordinal: number) => ({ id: `p${ordinal}`, title: `P${ordinal}`, width: 10, height: 10, addedAt: 1, revisionAtAdd: 1,
  source: { kind: 'snapshot', tileDocumentId: `t-${ordinal}` }, versions: [] });
const project = { id: 'proj', createdAt: 1, documents: Array.from({ length: COUNT }, (_, ordinal) => photo(ordinal)) } as unknown as LibraryProject;
const row = (ordinal: number, recorded = true) => ({ ordinal, documentRefId: `p${ordinal}`,
  recordedHead: recorded ? { headTileDocumentId: `t-${ordinal}`, revisionAtAdd: 1, versionCount: 0 } : null }) as unknown as ProjectMethodResultRow;
const rows = Array.from({ length: COUNT }, (_, ordinal) => row(ordinal));
const fixes = () => { const read = loadFixes(project); return read.ok ? read.fixes : null; };

beforeEach(() => { localStorage.clear(); resetPendingProjectMethodFixes(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('useProjectMethodFixes: recordMany and clearMany', () => {
  it('records 37 photos with one ledger write and one listener round', () => {
    const { result } = renderHook(() => useProjectMethodFixes(project, 'job'));
    const setItem = vi.spyOn(window.localStorage, 'setItem');
    const listener = vi.fn();
    const stop = subscribeFixes(listener);
    let written = null as ReturnType<typeof result.current.recordMany>;
    act(() => { written = result.current.recordMany(rows, 'left-out'); });
    stop();
    expect(setItem.mock.calls.filter(([key]) => key.startsWith('gimpshop.projectMethodFixes.v1:'))).toHaveLength(1);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(written?.records).toHaveLength(COUNT);
    expect(fixes()?.map(fix => fix.ordinal)).toEqual(rows.map(item => item.ordinal));
    expect(result.current.recorded(rows[3]!)).toBe('left-out');
  });

  it('records nothing, and marks the row, when one photo cannot be recorded', () => {
    const { result } = renderHook(() => useProjectMethodFixes(project, 'job'));
    const setItem = vi.spyOn(window.localStorage, 'setItem');
    let written = null as ReturnType<typeof result.current.recordMany>;
    act(() => { written = result.current.recordMany([row(0), row(1, false), row(2)], 'original'); });
    expect(written).toBeNull();
    expect(setItem).not.toHaveBeenCalled();
    expect(fixes()).toEqual([]);
    expect(result.current.failed(row(1))).toBe(true);
  });

  it('clearMany with what was written leaves a fix made since under the same photo; without it clears what is there', () => {
    const { result } = renderHook(() => useProjectMethodFixes(project, 'job'));
    let written = null as ReturnType<typeof result.current.recordMany>;
    act(() => { written = result.current.recordMany(rows.slice(0, 3), 'original'); });
    act(() => { recordFix(project, { jobId: 'job', ordinal: 1, kind: 'by-hand', recordedHead: written!.records[1]!.recordedHead }, project.documents[1]!); });
    const setItem = vi.spyOn(window.localStorage, 'setItem');
    act(() => { expect(result.current.clearMany(rows.slice(0, 3), written!)).toBe(true); });
    expect(setItem).toHaveBeenCalledTimes(1);
    expect(fixes()?.map(fix => [fix.ordinal, fix.kind])).toEqual([[1, 'by-hand']]);
    act(() => { expect(result.current.clearMany([row(1)])).toBe(true); });
    expect(fixes()).toEqual([]);
  });
});
