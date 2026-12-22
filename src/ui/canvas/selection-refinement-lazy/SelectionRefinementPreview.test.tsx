// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { rasterizeRectangle } from '@/model/Selection';
import { screenRefinementSource } from '@/lib/selection/edgeRefinementMask';
import { ensureSelectionBlockSummary, getSelectionBlockSummary } from '@/model/selectionBlockSummary';
import type { SelectionRefinementView, SelectionRefinementWorkflow } from '@/ui/canvas/hooks/useSelectionRefinementWorkflow';
import type { RefinementViewMode } from '@/lib/selection/refinementMask';
import { useEditorStore } from '@/state/editorStore';
import { REFINEMENT_WORKER_IDLE_MS, SelectionRefinementPreview } from './SelectionRefinementPreview';
import type { RefinementWorkerResponse } from './refinement.worker';

const fakeRenderer = vi.hoisted(() => ({ draw: vi.fn(), dispose: vi.fn() }));
vi.mock('@/engine/gl/selectionRefinementPreview', () => ({ createSelectionRefinementPreview: () => fakeRenderer }));

afterEach(() => {
  cleanup();
  globalThis.document.getElementById('canvas-workspace')?.remove();
  fakeRenderer.draw.mockClear();
  vi.restoreAllMocks();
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
  emit({ type: 'edge-seed', requestId: first.requestId, seed, hard: seed });
  expect(refineEdge.mock.calls[0]![4]).toBe(seed);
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
  await act(async () => emit({ type: 'edge-seed', requestId: second.requestId, seed, hard: seed }));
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
  emit({ type: 'edge-seed', requestId: first.requestId, seed, hard: seed });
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

function renderStill(mode: RefinementViewMode, reduced = false) {
  const frames = new Map<number, FrameRequestCallback>();
  let nextFrame = 0;
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => { frames.set(++nextFrame, callback); return nextFrame; });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((handle) => { frames.delete(handle); });
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: reduced && query.includes('reduce'), media: query }));
  const host = globalThis.document.createElement('div');
  host.id = 'canvas-workspace';
  globalThis.document.body.append(host);
  const size = { width: 12, height: 10 };
  const mask = rasterizeRectangle({ x: 1, y: 1, w: 7, h: 6 }, size);
  // No source: the worker effect stays idle, so every frame here belongs to the display loop.
  const view = {
    id: 1, token: {}, decision: {}, kind: 'feather', radii: { edge: 8, feather: 4, grow: 2, shrink: 2, border: 2, smooth: 2 },
    source: null, preview: mask, previewBusy: false, applied: false, mode, name: 'Photo', width: 12, height: 10,
    bounds: mask.bounds, feather: 0, hasSelection: true, ready: true, message: null,
  } as SelectionRefinementView;
  const workflow = { refineEdge: vi.fn(), preview: vi.fn() } as unknown as SelectionRefinementWorkflow;
  const component = render(<SelectionRefinementPreview workflow={workflow} view={view} />);
  /** Runs the frames due now and returns how many there were. */
  const runFrames = () => {
    const due = [...frames.values()];
    frames.clear();
    act(() => due.forEach((callback) => callback(performance.now())));
    return due.length;
  };
  const rerender = (next: Partial<SelectionRefinementView>) => component.rerender(<SelectionRefinementPreview workflow={workflow} view={{ ...view, ...next }} />);
  return { runFrames, rerender, frames, size };
}

it.each(['overlay', 'black', 'white', 'mask'] as const)('a still %s preview paints once and schedules no idle frames', (mode) => {
  const { runFrames } = renderStill(mode);
  expect(fakeRenderer.draw).toHaveBeenCalledTimes(1);
  runFrames();
  expect(runFrames()).toBe(0);
  expect(fakeRenderer.draw).toHaveBeenCalledTimes(1);
});

it('a still preview redraws once per frame after a pan or zoom, and when its mask or view changes', () => {
  const { runFrames, rerender, size } = renderStill('overlay');
  const viewport = useEditorStore.getState().viewport;
  act(() => {
    useEditorStore.setState({ viewport: { ...viewport, panX: viewport.panX + 5 } });
    useEditorStore.setState({ viewport: { ...viewport, panX: viewport.panX + 9 } });
  });
  expect(runFrames()).toBe(1);
  expect(fakeRenderer.draw).toHaveBeenCalledTimes(2);
  expect(runFrames()).toBe(0);
  const grown = rasterizeRectangle({ x: 0, y: 0, w: 9, h: 8 }, size);
  rerender({ preview: grown });
  expect(runFrames()).toBe(1);
  expect(fakeRenderer.draw).toHaveBeenLastCalledWith(grown, 'overlay', expect.anything(), expect.anything(), grown);
  rerender({ preview: grown, mode: 'mask' });
  expect(runFrames()).toBe(1);
  expect(fakeRenderer.draw).toHaveBeenLastCalledWith(grown, 'mask', expect.anything(), expect.anything(), grown);
  expect(runFrames()).toBe(0);
  act(() => useEditorStore.setState({ viewport }));
});

it('marching ants keep animating, but stop after one paint under reduced motion', () => {
  const moving = renderStill('ants');
  for (let index = 0; index < 3; index += 1) expect(moving.runFrames()).toBe(1);
  expect(fakeRenderer.draw).toHaveBeenCalledTimes(4);
  cleanup();
  globalThis.document.getElementById('canvas-workspace')?.remove();
  vi.restoreAllMocks();
  fakeRenderer.draw.mockClear();
  const still = renderStill('ants', true);
  expect(still.runFrames()).toBe(0);
  expect(fakeRenderer.draw).toHaveBeenCalledTimes(1);
});

it('switching a still preview to marching ants starts the animation, and back stops it', () => {
  const { runFrames, rerender } = renderStill('overlay');
  rerender({ mode: 'ants' });
  expect(runFrames()).toBe(1);
  expect(runFrames()).toBe(1);
  rerender({ mode: 'overlay' });
  runFrames();
  expect(runFrames()).toBe(0);
});

it('looks up shader uniforms once when the renderer is made, not on every draw', async () => {
  const { createSelectionRefinementPreview } = await vi.importActual<typeof import('@/engine/gl/selectionRefinementPreview')>('@/engine/gl/selectionRefinementPreview');
  const calls: string[] = [];
  const gl = new Proxy({ NO_ERROR: 0 } as Record<string, unknown>, {
    get(target, key: string) {
      if (key in target) return target[key];
      if (/^[A-Z_0-9]+$/.test(key)) return 1;
      return (...args: unknown[]) => {
        calls.push(key);
        if (key === 'getError') return 0;
        if (key === 'getUniformLocation') return { name: args[1] };
        return key.startsWith('get') ? true : {};
      };
    },
  });
  const canvas = { width: 40, height: 30, getContext: () => gl } as unknown as HTMLCanvasElement;
  const renderer = createSelectionRefinementPreview(canvas);
  const made = calls.filter((name) => name === 'getUniformLocation').length;
  const mask = rasterizeRectangle({ x: 1, y: 1, w: 7, h: 6 }, { width: 12, height: 10 });
  renderer.draw(mask, 'ants', { panX: 0, panY: 0, zoom: 1 }, 0);
  renderer.draw(mask, 'overlay', { panX: 3, panY: 0, zoom: 2 }, 1);
  expect(calls.filter((name) => name === 'getUniformLocation')).toHaveLength(made);
  expect(calls.filter((name) => name === 'uniform2f')).toHaveLength(8);
});

it('Refine Edge drafts the selection itself, so a flat photo never flashes a soft edge first', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('Worker', class { postMessage = vi.fn(); onmessage = null; });
  const preview = vi.fn();
  const workflow = { refineEdge: vi.fn(), preview } as unknown as SelectionRefinementWorkflow;
  const size = { width: 1600, height: 1200 };
  const source = rasterizeRectangle({ x: 400, y: 300, w: 720, h: 480 }, size);
  const view: SelectionRefinementView = {
    id: 1, token: {}, decision: {}, kind: 'edge', radii: { edge: 20, feather: 8, grow: 2, shrink: 2, border: 2, smooth: 2 },
    source, preview: null, previewBusy: true, applied: false, mode: 'overlay', name: 'Photo', width: 1600, height: 1200,
    bounds: source.bounds, feather: 0, hasSelection: true, ready: true, message: null,
  };
  render(<SelectionRefinementPreview workflow={workflow} view={view} />);
  const draft = preview.mock.calls[0]![2];
  expect(preview.mock.calls[0]![3]).toBe(true);
  expect(draft.width).toBeLessThan(1600);
  expect(draft.data).toEqual(screenRefinementSource(source, Math.max(draft.width, draft.height)).data);
  expect(Array.from(new Set(draft.data)).sort()).toEqual([0, 1]);
});
