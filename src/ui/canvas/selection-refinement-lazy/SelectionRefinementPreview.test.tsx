// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { rasterizeRectangle } from '@/model/Selection';
import { ensureSelectionBlockSummary, getSelectionBlockSummary } from '@/model/selectionBlockSummary';
import type { SelectionRefinementView, SelectionRefinementWorkflow } from '@/ui/canvas/hooks/useSelectionRefinementWorkflow';
import { REFINEMENT_WORKER_IDLE_MS, SelectionRefinementPreview } from './SelectionRefinementPreview';
import type { RefinementWorkerResponse } from './refinement.worker';

afterEach(() => {
  cleanup();
  window.dispatchEvent(new Event('pagehide'));
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('cancels a superseded GPU preview and publishes only the current worker result', async () => {
  vi.useFakeTimers();
  const postMessage = vi.fn();
  const worker = { postMessage, onmessage: null as ((event: MessageEvent<RefinementWorkerResponse>) => void) | null };
  vi.stubGlobal('Worker', class { constructor() { return worker; } });
  let resolveAlpha!: (alpha: Uint8Array) => void;
  const pendingAlpha = new Promise<Uint8Array>((resolve) => { resolveAlpha = resolve; });
  const refineEdge = vi.fn<SelectionRefinementWorkflow['refineEdge']>()
    .mockReturnValueOnce(pendingAlpha)
    .mockResolvedValueOnce(new Uint8Array(120).fill(123));
  const preview = vi.fn();
  const workflow = { refineEdge, preview } as unknown as SelectionRefinementWorkflow;
  const size = { width: 12, height: 10 };
  const source = rasterizeRectangle({ x: 1, y: 1, w: 7, h: 6 }, size);
  const view: SelectionRefinementView = {
    id: 1, token: {}, decision: {}, kind: 'edge', radii: { edge: 8, feather: 8, grow: 2, shrink: 2, border: 2, smooth: 2 },
    source, preview: null, previewBusy: true, applied: false, mode: 'overlay', name: 'Photo', width: 12, height: 10,
    bounds: source.bounds, feather: 0, hasSelection: true, ready: true, message: null,
  };
  const emit = (data: RefinementWorkerResponse) => worker.onmessage?.(new MessageEvent('message', { data }));
  const component = render(<SelectionRefinementPreview workflow={workflow} view={view} />);
  await act(() => vi.advanceTimersByTimeAsync(40));
  const first = postMessage.mock.calls[0]![0];
  expect(first).toMatchObject({ kind: 'edge', radius: 8, source });
  const seed = new Uint8Array(120);
  emit({ type: 'edge-seed', requestId: first.requestId, seed });
  const firstSignal = refineEdge.mock.calls[0]![3];
  expect(firstSignal.aborted).toBe(false);

  const next = { ...view, decision: {}, radii: { ...view.radii, edge: 4 } };
  component.rerender(<SelectionRefinementPreview workflow={workflow} view={next} />);
  expect(firstSignal.aborted).toBe(true);
  await act(async () => resolveAlpha(new Uint8Array(120)));
  expect(postMessage).toHaveBeenCalledTimes(1);
  expect(preview).not.toHaveBeenCalled();

  await act(() => vi.advanceTimersByTimeAsync(40));
  const second = postMessage.mock.calls[1]![0];
  expect(second).toMatchObject({ kind: 'edge', radius: 4, sourceId: source.id });
  expect(second.source).toBeUndefined();
  await act(async () => emit({ type: 'edge-seed', requestId: second.requestId, seed }));
  expect(postMessage.mock.calls[2]?.[0]).toMatchObject({ type: 'finish-edge', requestId: second.requestId });
  expect(preview).not.toHaveBeenCalled();

  const result = rasterizeRectangle({ x: 2, y: 2, w: 6, h: 5 }, size);
  const summary = structuredClone(ensureSelectionBlockSummary(result));
  emit({ type: 'result', requestId: first.requestId, result, summary });
  expect(preview).not.toHaveBeenCalled();
  emit({ type: 'result', requestId: second.requestId, result, summary });
  expect(preview).toHaveBeenCalledExactlyOnceWith(view.token, next.decision, result);
  expect(getSelectionBlockSummary(result)).toBe(summary);

  component.unmount();
  expect(refineEdge.mock.calls[1]![3].aborted).toBe(true);
  render(<SelectionRefinementPreview workflow={workflow} view={{ ...view, token: {}, decision: {} }} />);
  await act(() => vi.advanceTimersByTimeAsync(40));
  const reopened = postMessage.mock.lastCall?.[0];
  expect(reopened).toMatchObject({ kind: 'edge', radius: 8, source });
  expect(reopened.requestId).not.toBe(first.requestId);
  emit({ type: 'edge-seed', requestId: first.requestId, seed });
  expect(refineEdge).toHaveBeenCalledTimes(2);
});

it('terminates the shared refinement worker 15 s after unmount (and on pagehide), and reuses it on quick reopen', async () => {
  vi.useFakeTimers();
  const workers: Array<{ postMessage: ReturnType<typeof vi.fn>; terminate: ReturnType<typeof vi.fn>; onmessage: null }> = [];
  vi.stubGlobal('Worker', class {
    postMessage = vi.fn();
    terminate = vi.fn();
    onmessage = null;
    constructor() { workers.push(this); }
  });
  const size = { width: 12, height: 10 };
  const source = rasterizeRectangle({ x: 1, y: 1, w: 7, h: 6 }, size);
  const workflow = { refineEdge: vi.fn(), preview: vi.fn() } as unknown as SelectionRefinementWorkflow;
  const view: SelectionRefinementView = {
    id: 1, token: {}, decision: {}, kind: 'feather', radii: { edge: 8, feather: 4, grow: 2, shrink: 2, border: 2, smooth: 2 },
    source, preview: null, previewBusy: true, applied: false, mode: 'overlay', name: 'Photo', width: 12, height: 10,
    bounds: source.bounds, feather: 0, hasSelection: true, ready: true, message: null,
  };

  const first = render(<SelectionRefinementPreview workflow={workflow} view={view} />);
  await act(() => vi.advanceTimersByTimeAsync(40));
  expect(workers).toHaveLength(1);

  // Unmount and reopen before 15 s -> cancels timer and reuses the same worker.
  first.unmount();
  vi.advanceTimersByTime(REFINEMENT_WORKER_IDLE_MS - 1000);
  expect(workers[0]!.terminate).not.toHaveBeenCalled();

  const quickReopen = render(<SelectionRefinementPreview workflow={workflow} view={{ ...view, token: {}, decision: {} }} />);
  await act(() => vi.advanceTimersByTimeAsync(40));
  expect(workers).toHaveLength(1);
  vi.advanceTimersByTime(REFINEMENT_WORKER_IDLE_MS);
  expect(workers[0]!.terminate).not.toHaveBeenCalled();

  // Unmount and wait the full 15 s -> worker terminates and next mount spawns a fresh one.
  quickReopen.unmount();
  vi.advanceTimersByTime(REFINEMENT_WORKER_IDLE_MS);
  expect(workers[0]!.terminate).toHaveBeenCalledOnce();

  const afterIdle = render(<SelectionRefinementPreview workflow={workflow} view={{ ...view, token: {}, decision: {} }} />);
  await act(() => vi.advanceTimersByTimeAsync(40));
  expect(workers).toHaveLength(2);

  // Unmount + pagehide terminates immediately.
  afterIdle.unmount();
  window.dispatchEvent(new Event('pagehide'));
  expect(workers[1]!.terminate).toHaveBeenCalledOnce();
});
