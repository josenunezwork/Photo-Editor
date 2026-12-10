// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import type { ProjectMethodCandidateRecord } from '@/lib/automation/project/jobs/projectMethodTypes';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { fakeRunJob } from './catalogue-flow/runJobFixture';
import { useProjectReadyDraft } from './useProjectPhotoLookStates';

// jsdom draws nothing: the canvas, its PNG and the object URL are stood in for, so the test sees what was read.
beforeEach(() => {
  vi.stubGlobal('ImageData', class { constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {} });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ putImageData: () => undefined } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(callback => callback(new Blob(['png'])));
  let next = 0;
  URL.createObjectURL = vi.fn(() => `blob:draft-${++next}`);
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); useAutomationJobsStore.setState({ jobs: [] }); });

const preview = { width: 2, height: 1, rgba: new Uint8ClampedArray(8) };
const candidate = { candidate: { preview } } as unknown as ProjectMethodCandidateRecord;

it('reads the newest run\'s staged preview for a Ready photo, and nothing when it is not Ready', async () => {
  const read = vi.spyOn(automationJobsDatabase, 'readMethodCandidate').mockResolvedValue(candidate);
  const older = { ...fakeRunJob(['a', 'b'], { nextOrdinal: 2, activeOrdinal: null }, 'succeeded'), id: 'old', createdAt: 1 };
  const newer = { ...fakeRunJob(['x', 'b'], { nextOrdinal: 2, activeOrdinal: null }, 'succeeded'), id: 'new', createdAt: 2 };
  act(() => useAutomationJobsStore.setState({ jobs: [older, newer] }));
  const { result, rerender } = renderHook(({ ready }) => useProjectReadyDraft('project', 'b', ready), { initialProps: { ready: true } });
  await waitFor(() => expect(result.current).toMatch(/^blob:draft-/));
  expect(read).toHaveBeenCalledWith('new', 1);
  rerender({ ready: false });
  expect(result.current).toBeNull();
});

it('shows nothing for a photo with no staged preview, and asks again on the next mount', async () => {
  const read = vi.spyOn(automationJobsDatabase, 'readMethodCandidate').mockResolvedValue(null);
  act(() => useAutomationJobsStore.setState({ jobs: [{ ...fakeRunJob(['c'], { nextOrdinal: 1, activeOrdinal: null }, 'succeeded'), id: 'empty', createdAt: 3 }] }));
  const first = renderHook(() => useProjectReadyDraft('project', 'c', true));
  await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
  expect(first.result.current).toBeNull();
  first.unmount();
  renderHook(() => useProjectReadyDraft('project', 'c', true));
  await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
});

it('reads nothing for a photo in another project', () => {
  const read = vi.spyOn(automationJobsDatabase, 'readMethodCandidate').mockResolvedValue(candidate);
  act(() => useAutomationJobsStore.setState({ jobs: [fakeRunJob(['d'], { nextOrdinal: 1, activeOrdinal: null }, 'succeeded', 'other')] }));
  const { result } = renderHook(() => useProjectReadyDraft('project', 'd', true));
  expect(result.current).toBeNull();
  expect(read).not.toHaveBeenCalled();
});
