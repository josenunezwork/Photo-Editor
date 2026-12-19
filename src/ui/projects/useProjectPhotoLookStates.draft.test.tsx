// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi, type MockInstance } from 'vitest';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import type { ProjectMethodCandidateRecord } from '@/lib/automation/project/jobs/projectMethodTypes';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { fakeRunJob } from './catalogue-flow/runJobFixture';
import {
  PROJECT_READY_DRAFT_HIDDEN_TRIM_MS,
  projectReadyDraftUrlCount,
  resetProjectReadyDraftUrlsForTests,
  trimProjectReadyDraftUrls,
  useProjectReadyDraft,
} from './useProjectPhotoLookStates';

// jsdom draws nothing: the canvas, its WebP/PNG blob and the object URL are stood in for, so the test sees what was read.
let toBlobSpy: MockInstance<HTMLCanvasElement['toBlob']>;
let createdCanvases: HTMLCanvasElement[];
beforeEach(() => {
  createdCanvases = [];
  const originalCreateElement = document.createElement.bind(document);
  vi.spyOn(document, 'createElement').mockImplementation(((tagName: string, options?: ElementCreationOptions) => {
    const element = originalCreateElement(tagName, options);
    if (tagName.toLowerCase() === 'canvas') createdCanvases.push(element as HTMLCanvasElement);
    return element;
  }) as typeof document.createElement);
  vi.stubGlobal('ImageData', class { constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {} });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ putImageData: () => undefined } as unknown as CanvasRenderingContext2D);
  toBlobSpy = vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback, type) => callback(new Blob(['img'], { type: type ?? 'image/png' })));
  let next = 0;
  URL.createObjectURL = vi.fn(() => `blob:draft-${++next}`);
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  cleanup();
  resetProjectReadyDraftUrlsForTests();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useAutomationJobsStore.setState({ jobs: [] });
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
});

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
  expect(toBlobSpy).toHaveBeenCalledWith(expect.any(Function), 'image/webp', 0.85);
  expect(createdCanvases[0]?.width).toBe(0);
  expect(createdCanvases[0]?.height).toBe(0);
  rerender({ ready: false });
  expect(result.current).toBeNull();
});

it('falls back to PNG when WebP encoding is unavailable and still zeroes the canvas', async () => {
  vi.spyOn(automationJobsDatabase, 'readMethodCandidate').mockResolvedValue(candidate);
  toBlobSpy.mockImplementation((callback: BlobCallback, type?: string) => {
    callback(type === 'image/webp' ? null : new Blob(['png'], { type: 'image/png' }));
  });
  act(() => useAutomationJobsStore.setState({ jobs: [{ ...fakeRunJob(['p'], { nextOrdinal: 1, activeOrdinal: null }, 'succeeded'), id: 'webp-fallback', createdAt: 1 }] }));
  const { result } = renderHook(() => useProjectReadyDraft('project', 'p', true));
  await waitFor(() => expect(result.current).toMatch(/^blob:draft-/));
  expect(toBlobSpy).toHaveBeenNthCalledWith(1, expect.any(Function), 'image/webp', 0.85);
  expect(toBlobSpy).toHaveBeenNthCalledWith(2, expect.any(Function), 'image/png');
  expect(createdCanvases[0]?.width).toBe(0);
  expect(createdCanvases[0]?.height).toBe(0);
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

it('keeps a mounted tile\'s draft URL alive past the 200-entry scroll cap while revoking unheld entries', async () => {
  vi.spyOn(automationJobsDatabase, 'readMethodCandidate').mockResolvedValue(candidate);
  const photoIds = Array.from({ length: 205 }, (_, index) => `p-${index}`);
  act(() => useAutomationJobsStore.setState({
    jobs: [{ ...fakeRunJob(photoIds, { nextOrdinal: photoIds.length, activeOrdinal: null }, 'succeeded', 'proj-scroll'), id: 'scroll-job', createdAt: 1 }],
  }));
  const mounted = renderHook(() => useProjectReadyDraft('proj-scroll', 'p-0', true));
  await waitFor(() => expect(mounted.result.current).toBe('blob:draft-1'));
  const scrolled = renderHook(({ photoId }) => useProjectReadyDraft('proj-scroll', photoId, true), { initialProps: { photoId: photoIds[1]! } });
  for (let index = 2; index < photoIds.length; index += 1) {
    await act(async () => {
      scrolled.rerender({ photoId: photoIds[index]! });
      await Promise.resolve();
    });
  }
  await waitFor(() => expect(scrolled.result.current).not.toBeNull());
  scrolled.unmount();
  await waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:draft-2'));
  expect(projectReadyDraftUrlCount()).toBe(200);
  expect(URL.revokeObjectURL).not.toHaveBeenCalledWith('blob:draft-1');
  mounted.unmount();
});

it('never returns a revoked draft URL when ready toggles off, gets trimmed, and toggles back on', async () => {
  vi.spyOn(automationJobsDatabase, 'readMethodCandidate').mockResolvedValue(candidate);
  act(() => useAutomationJobsStore.setState({
    jobs: [{ ...fakeRunJob(['p1'], { nextOrdinal: 1, activeOrdinal: null }, 'succeeded', 'proj-toggle'), id: 'toggle-job', createdAt: 1 }],
  }));
  const seenAfterTrim: Array<string | null> = [];
  let recording = false;
  const view = renderHook(({ ready }) => {
    const url = useProjectReadyDraft('proj-toggle', 'p1', ready);
    if (recording) seenAfterTrim.push(url);
    return url;
  }, { initialProps: { ready: true } });

  await waitFor(() => expect(view.result.current).toBe('blob:draft-1'));
  view.rerender({ ready: false });
  expect(view.result.current).toBeNull();

  trimProjectReadyDraftUrls();
  await waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:draft-1'));

  recording = true;
  view.rerender({ ready: true });
  await waitFor(() => expect(view.result.current).toBe('blob:draft-2'));
  expect(seenAfterTrim).not.toContain('blob:draft-1');
});

it('revokes unheld draft URLs on project switch and after 15 s hidden, preserving mounted holds', async () => {
  vi.spyOn(automationJobsDatabase, 'readMethodCandidate').mockResolvedValue(candidate);
  act(() => useAutomationJobsStore.setState({
    jobs: [
      { ...fakeRunJob(['a1', 'a2'], { nextOrdinal: 2, activeOrdinal: null }, 'succeeded', 'proj-a'), id: 'job-a', createdAt: 1 },
      { ...fakeRunJob(['b1'], { nextOrdinal: 1, activeOrdinal: null }, 'succeeded', 'proj-b'), id: 'job-b', createdAt: 2 },
    ],
  }));
  const heldA = renderHook(() => useProjectReadyDraft('proj-a', 'a1', true));
  const unheldA = renderHook(() => useProjectReadyDraft('proj-a', 'a2', true));
  await waitFor(() => expect(heldA.result.current).toBe('blob:draft-1'));
  await waitFor(() => expect(unheldA.result.current).toBe('blob:draft-2'));
  unheldA.unmount();

  // Explicit trim revokes unheld only.
  trimProjectReadyDraftUrls();
  await waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:draft-2'));
  expect(URL.revokeObjectURL).not.toHaveBeenCalledWith('blob:draft-1');

  // Project switch revokes held entry from the old project as soon as it unmounts.
  const tileB = renderHook(() => useProjectReadyDraft('proj-b', 'b1', true));
  await waitFor(() => expect(tileB.result.current).toBe('blob:draft-3'));
  expect(URL.revokeObjectURL).not.toHaveBeenCalledWith('blob:draft-1');
  heldA.unmount();
  await waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:draft-1'));

  // Hidden tab trims unheld entries only after 15 s, cancelled if visible before expiry.
  tileB.unmount();
  vi.useFakeTimers();
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
  document.dispatchEvent(new Event('visibilitychange'));
  vi.advanceTimersByTime(PROJECT_READY_DRAFT_HIDDEN_TRIM_MS - 1_000);
  expect(projectReadyDraftUrlCount()).toBe(1);
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
  document.dispatchEvent(new Event('visibilitychange'));
  vi.advanceTimersByTime(PROJECT_READY_DRAFT_HIDDEN_TRIM_MS);
  expect(projectReadyDraftUrlCount()).toBe(1);

  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
  document.dispatchEvent(new Event('visibilitychange'));
  vi.advanceTimersByTime(PROJECT_READY_DRAFT_HIDDEN_TRIM_MS);
  vi.useRealTimers();
  await waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:draft-3'));
  expect(projectReadyDraftUrlCount()).toBe(0);
});
