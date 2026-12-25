// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { bumpRevision, createBlankDocument } from '@/model/Document';
import { createSelectionFromMask, type Selection } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import type { SelectionRefinementView, SelectionRefinementWorkflow } from '@/ui/canvas/hooks/useSelectionRefinementWorkflow';

const gpu = vi.hoisted(() => ({
  made: [] as { canvas: HTMLCanvasElement; lost: boolean; disposed: boolean; drawn: { mask: unknown; mode: string; hidden: boolean }[] }[],
  failNextDraw: false,
}));
vi.mock('@/engine/gl/selectionRefinementPreview', () => ({
  createSelectionRefinementPreview(canvas: HTMLCanvasElement) {
    const entry = { canvas, lost: false, disposed: false, drawn: [] as { mask: unknown; mode: string; hidden: boolean }[] };
    gpu.made.push(entry);
    return {
      lost: () => entry.lost,
      draw(mask: unknown, mode: string) {
        if (gpu.failNextDraw) { gpu.failNextDraw = false; throw new Error('upload failed'); }
        entry.drawn.push({ mask, mode, hidden: canvas.style.visibility === 'hidden' });
      },
      dispose() { entry.disposed = true; },
    };
  },
}));
import { SelectionRefinementPreview } from './SelectionRefinementPreview';

const mask = (): Selection => createSelectionFromMask(4, 4, new Float32Array(16).fill(1));
const source = mask();
let frames: Map<number, FrameRequestCallback>;
let reduced = false;
const runFrames = () => act(() => { const due = [...frames.values()]; frames.clear(); due.forEach((frame) => frame(0)); });

beforeEach(() => {
  gpu.made.length = 0; gpu.failNextDraw = false; reduced = false;
  frames = new Map();
  let id = 0;
  vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => { frames.set(++id, frame); return id; });
  vi.stubGlobal('cancelAnimationFrame', (frame: number) => { frames.delete(frame); });
  vi.stubGlobal('matchMedia', () => ({ matches: reduced }));
  vi.stubGlobal('Worker', class { postMessage() {} terminate() {} });
  const host = document.createElement('section');
  host.id = 'canvas-workspace';
  document.body.append(host);
});
afterEach(() => { cleanup(); document.body.replaceChildren(); vi.unstubAllGlobals(); });

function setup() {
  const publish = vi.fn();
  const workflow = { preview: publish, refineEdge: vi.fn() } as unknown as SelectionRefinementWorkflow;
  let view = { token: {}, decision: {}, kind: 'feather', radii: { feather: 2 }, source, preview: null, previewBusy: true,
    applied: false, mode: 'overlay', ready: true } as unknown as SelectionRefinementView;
  const mounted = render(<SelectionRefinementPreview workflow={workflow} view={view} />);
  const set = (next: Partial<SelectionRefinementView>) => {
    view = { ...view, ...next };
    mounted.rerender(<SelectionRefinementPreview workflow={workflow} view={view} />);
  };
  return { set, publish, unmount: mounted.unmount, canvas: () => document.querySelector('canvas') };
}

it('keeps one canvas across radius steps, hidden without a current picture and redrawn before it shows again', () => {
  const { set, canvas } = setup();
  expect(gpu.made).toHaveLength(0);
  for (let step = 0; step < 4; step++) {
    set({ preview: null, decision: {} });
    expect(canvas()!.style.visibility).toBe('hidden');
    expect(canvas()!.hasAttribute('data-refinement-preview')).toBe(false);
    const preview = mask();
    set({ preview });
    // No animation frame has run: the new picture is already there when the canvas becomes visible.
    expect(gpu.made[0]!.drawn.at(-1)).toMatchObject({ mask: preview, mode: 'overlay' });
    expect(canvas()!.style.visibility).toBe('');
  }
  expect(gpu.made).toHaveLength(1);
  set({ preview: null }); set({ mode: 'mask' });
  const preview = mask();
  set({ preview });
  expect(gpu.made[0]!.drawn.at(-1)).toMatchObject({ mask: preview, mode: 'mask' });
});

it('runs one marching-ants loop after repeated steps, and none under reduced motion', () => {
  for (const still of [false, true]) {
    reduced = still;
    const { set, unmount } = setup();
    set({ mode: 'ants' });
    for (let step = 0; step < 3; step++) { set({ preview: null }); set({ preview: mask() }); }
    // Settle the worker's own first-dispatch frame, then only the preview's loop is left.
    runFrames(); runFrames();
    const drawn = gpu.made.at(-1)!.drawn.length;
    runFrames();
    expect(gpu.made.at(-1)!.drawn.length - drawn).toBe(still ? 0 : 1);
    unmount();
  }
});

it('replaces a lost canvas and redraws the current picture', () => {
  const { set, canvas, publish } = setup();
  const preview = mask();
  set({ preview });
  const first = canvas()!;
  gpu.made[0]!.lost = true;
  act(() => { first.dispatchEvent(new Event('webglcontextlost')); });
  expect(canvas()).not.toBe(first);
  expect(gpu.made).toHaveLength(2);
  expect(gpu.made[0]!.disposed).toBe(true);
  expect(gpu.made[1]!.drawn.at(-1)!.mask).toBe(preview);
  // Loss noticed by a draw before its event arrives.
  gpu.made[1]!.lost = true;
  const next = mask();
  set({ preview: null }); set({ preview: next });
  expect(gpu.made).toHaveLength(3);
  expect(gpu.made[2]!.drawn.at(-1)!.mask).toBe(next);
  expect(publish).not.toHaveBeenCalledWith(expect.anything(), expect.anything(), null);
});

it('reports a failed draw once and starts clean at the next step', () => {
  const { set, publish } = setup();
  gpu.failNextDraw = true;
  set({ preview: mask() });
  expect(publish).toHaveBeenCalledWith(expect.anything(), expect.anything(), null);
  set({ preview: null }); set({ preview: mask() });
  expect(gpu.made).toHaveLength(2);
  expect(gpu.made[0]!.disposed).toBe(true);
  expect(gpu.made[1]!.drawn).toHaveLength(1);
});

it('sends the photo once for all hair strokes, and again when it changed', async () => {
  // A worker left by a case before would take the messages.
  window.dispatchEvent(new Event('pagehide'));
  const sent: boolean[] = [];
  vi.stubGlobal('Worker', class { postMessage(message: object) { sent.push('photo' in message); } terminate() {} });
  const before = useEditorStore.getState();
  const captureCompositeSampleAsync = async () => ({ width: 4, height: 4, data: new Uint8Array(64) });
  useEditorStore.setState({ document: createBlankDocument(4, 4, 'Hair'), resourceBridge: { captureCompositeSampleAsync } as never });
  const { set, unmount } = setup();
  const stroke = (x: number) => ({ points: [x, 1], size: 2, take: false });
  set({ kind: 'edge', hair: [stroke(1)], decision: {} });
  runFrames();
  await vi.waitFor(() => { expect(sent).toEqual([true]); });
  set({ hair: [stroke(1), stroke(2)], decision: {} });
  await vi.waitFor(() => { expect(sent).toEqual([true, false]); });
  useEditorStore.setState(({ document }) => ({ document: bumpRevision(document!) }));
  set({ decision: {} });
  await vi.waitFor(() => { expect(sent).toEqual([true, false, true]); });
  unmount();
  useEditorStore.setState(before, true);
});

it('frees the canvas when the visit retires or the panel closes', () => {
  const { set, unmount, canvas } = setup();
  set({ preview: mask() });
  set({ ready: false, preview: null });
  expect(canvas()).toBeNull();
  expect(gpu.made[0]!.disposed).toBe(true);
  set({ ready: true }); set({ preview: mask() });
  expect(gpu.made).toHaveLength(2);
  unmount();
  expect(gpu.made[1]!.disposed).toBe(true);
  expect(canvas()).toBeNull();
});
