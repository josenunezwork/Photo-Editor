// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PROJECT_METHOD_EXPORTED_FIX_KINDS, validFixedPhotoIds } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { recordFix } from './projectMethodFixRecords';
import { useProjectFixKinds, useProjectFixedPhotoIds } from './useProjectPhotoLookStates';

const ref = (id: string, tileDocumentId: string): LibraryDocumentRef => ({
  id, title: id, width: 10, height: 10, layerCount: 1, thumbnail: null, addedAt: 1, revisionAtAdd: 1,
  source: { kind: 'snapshot', tileDocumentId },
});
vi.mock('@/lib/automation/project/jobs/projectMethodFixedPhotos', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/automation/project/jobs/projectMethodFixedPhotos')>();
  return { ...actual, validFixedPhotoIds: vi.fn(actual.validFixedPhotoIds) };
});
const project: LibraryProject = { id: 'p', name: 'Photos', createdAt: 1, updatedAt: 1, documents: [ref('a', 'fixed'), ref('b', 'b')] };
const runHead = { tileDocumentId: 'run', revisionAtAdd: 1, versionCount: 0 };

afterEach(() => window.localStorage.clear());

it('re-reads the ledger when a fix is recorded and keeps one empty set until then', () => {
  const { result, rerender } = renderHook(({ kinds }) => useProjectFixedPhotoIds(project, kinds),
    { initialProps: { kinds: undefined as typeof PROJECT_METHOD_EXPORTED_FIX_KINDS | undefined } });
  const empty = result.current;
  rerender({ kinds: undefined });
  expect(result.current).toBe(empty);
  expect(empty.size).toBe(0);
  act(() => { recordFix(project, { jobId: 'job', ordinal: 0, kind: 'original', recordedHead: runHead }, project.documents[0]!); });
  expect(result.current).toEqual(new Set(['a']));
  rerender({ kinds: PROJECT_METHOD_EXPORTED_FIX_KINDS });
  expect(result.current.size).toBe(0);
  act(() => { recordFix(project, { jobId: 'job', ordinal: 0, kind: 'by-hand', recordedHead: runHead }, project.documents[0]!); });
  expect(result.current).toEqual(new Set(['a']));
});

it('reads a malformed ledger as no fixed photos', () => {
  window.localStorage.setItem('gimpshop.projectMethodFixes.v1:p:1', '{"v":1,"fixes":[{"jobId":"job"}]}');
  const { result } = renderHook(() => useProjectFixedPhotoIds(project));
  expect(result.current.size).toBe(0);
});

it('reads each valid fix kind by photo, newest wins, and skips a stale fix', () => {
  const { result } = renderHook(() => useProjectFixKinds(project));
  expect(result.current.size).toBe(0);
  act(() => { recordFix(project, { jobId: 'job', ordinal: 0, kind: 'original', recordedHead: runHead }, project.documents[0]!, undefined, 1); });
  expect(result.current).toEqual(new Map([['a', 'original']]));
  act(() => { recordFix(project, { jobId: 'job', ordinal: 1, kind: 'ask', recordedHead: runHead }, project.documents[0]!, undefined, 2); });
  expect(result.current).toEqual(new Map([['a', 'ask']]));
});

it('checks each fix against its own photo in a 500-photo project, and keeps one map when a rating changes none', () => {
  const large: LibraryProject = { ...project, id: 'large', documents: Array.from({ length: 500 }, (_, index) => ref(`p${index}`, `tile-${index}`)) };
  for (let ordinal = 0; ordinal < 20; ordinal += 1) {
    recordFix(large, { jobId: 'job', ordinal, kind: 'ask', recordedHead: runHead }, large.documents[ordinal]!);
  }
  vi.mocked(validFixedPhotoIds).mockClear();
  const { result, rerender } = renderHook(({ current }) => ({ kinds: useProjectFixKinds(current), ids: useProjectFixedPhotoIds(current) }), { initialProps: { current: large } });
  expect(result.current.kinds.size).toBe(20);
  const forKinds = vi.mocked(validFixedPhotoIds).mock.calls.filter(([, fixes]) => fixes.length === 1);
  expect(forKinds.reduce((sum, [photos]) => sum + photos.length, 0)).toBe(20);
  const before = result.current;
  rerender({ current: { ...large, documents: large.documents.map((doc, index) => index === 0 ? { ...doc, rating: 5 } : doc) } });
  expect(result.current.kinds).toBe(before.kinds);
  expect(result.current.ids).toBe(before.ids);
});
