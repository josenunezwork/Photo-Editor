// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { PROJECT_METHOD_EXPORTED_FIX_KINDS } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { recordFix } from './projectMethodFixes';
import { useProjectFixKinds, useProjectFixedPhotoIds } from './useProjectPhotoLookStates';

const ref = (id: string, tileDocumentId: string): LibraryDocumentRef => ({
  id, title: id, width: 10, height: 10, layerCount: 1, thumbnail: null, addedAt: 1, revisionAtAdd: 1,
  source: { kind: 'snapshot', tileDocumentId },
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
