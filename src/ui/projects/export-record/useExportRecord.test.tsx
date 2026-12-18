// @vitest-environment jsdom
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const handle = vi.hoisted(() => ({ projectRecord: vi.fn() }));
vi.mock('@/lib/automation/project/record/projectRecordHandle', () => handle);

import { writeExportRecord } from '@/lib/library/exportRecord/exportRecordWriter';
import { NO_EXPORT_RECORD, useExportRecord } from './useExportRecord';

const H = (c: string) => c.repeat(64);
const project = { id: 'project-1', createdAt: 7 };
const exportedRow = { type: 'exported', seq: 1, at: 1, refId: 'a', receiptId: 'r', fileName: 'a.png', fileDigest: H('f'), fileByteLength: 1, contentKey: H('1') };
const finishedRow = { type: 'export-finished', seq: 2, at: 2, refId: null, receiptId: 'r', destination: 'folder', outcome: 'completed',
  inProject: 1, asked: 1, written: 1, failed: 0, notReached: 0, leftOut: 0, unhashed: 0 };

function db(over: { unreadable?: number; latest?: string | null } = {}) {
  return {
    readEventsOfType: vi.fn(async (_project: unknown, type: string) => ({
      rows: type === 'exported' ? [exportedRow] : [finishedRow], unreadable: type === 'exported' ? over.unreadable ?? 0 : 0, truncated: false,
    })),
    readPhotoLatest: vi.fn(async () => ({ rows: [{ refId: 'a', kept: { outputDigest: over.latest === undefined ? H('1') : over.latest } }], unreadable: 0, truncated: false })),
  };
}

beforeEach(() => { handle.projectRecord.mockReset(); localStorage.clear(); });
afterEach(cleanup);

it('reads the photos that would come out the same and the last export', async () => {
  handle.projectRecord.mockReturnValue(db());
  const { result } = renderHook(() => useExportRecord(project));
  expect(result.current).toBe(NO_EXPORT_RECORD);
  await waitFor(() => expect([...result.current.sameContent]).toEqual(['a']));
  expect(result.current.last?.files).toEqual([{ photoId: 'a', fileName: 'a.png' }]);
});

it('stays empty when the record cannot be loaded', async () => {
  handle.projectRecord.mockImplementation(() => { throw new Error('no database'); });
  const { result } = renderHook(() => useExportRecord(project));
  await waitFor(() => expect(handle.projectRecord).toHaveBeenCalled());
  await new Promise(resolve => setTimeout(resolve, 10));
  expect(result.current).toBe(NO_EXPORT_RECORD);
});

it('says nothing is the same when an export row is unreadable', async () => {
  const made = db({ unreadable: 1 });
  handle.projectRecord.mockReturnValue(made);
  const { result } = renderHook(() => useExportRecord(project));
  await waitFor(() => expect(made.readEventsOfType).toHaveBeenCalledTimes(2));
  await new Promise(resolve => setTimeout(resolve, 10));
  expect(result.current).toBe(NO_EXPORT_RECORD);
});

it('reads again once an export has written its record', async () => {
  const before = db({ latest: H('2') });
  handle.projectRecord.mockReturnValue(before);
  const { result } = renderHook(() => useExportRecord(project));
  await waitFor(() => expect(result.current.last).not.toBeNull());
  expect(result.current.sameContent.size).toBe(0);
  handle.projectRecord.mockReturnValue(db());
  await writeExportRecord({ port: () => Promise.reject(new Error('none')), project: { projectId: 'x', projectCreatedAt: 1 }, receiptId: 'r2',
    destination: 'downloads', outcome: 'completed', projectPhotoIds: [], askedIds: [], result: null,
    tee: { deps: { resolveFile: async () => null, download: () => {} }, settle: async () => ({ files: [], unhashed: 0, handedOff: [] }) },
    contentKeys: Promise.resolve(new Map()) });
  await waitFor(() => expect([...result.current.sameContent]).toEqual(['a']));
});
