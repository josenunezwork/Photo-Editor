// @vitest-environment jsdom
// Holding Space (or wheeling) over the marking surface lets the canvas beneath have the gesture.
import { useRef } from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { ASK_AREA_WHEEL_PASS_MS, useAskAreaPanPassThrough } from './useAskAreaPanPassThrough';

vi.mock('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient', () => ({
  runPointObjectWorker: vi.fn(), preparePointObjectWorker: vi.fn(() => true), warmPointObjectWorker: vi.fn(async () => undefined),
}));
vi.mock('@/ui/canvas/segmentation-lazy/askObjectSelector', () => ({
  selectAskObject: vi.fn(), warmAskObjectSelector: vi.fn(async () => false), declineAskObjectSelector: vi.fn(), askObjectSelectorDeclined: () => false,
}));
vi.mock('@/ui/canvas/segmentation-lazy/promptSegmentationClient', () => ({
  promptSegmentationClient: () => ({ prepare: vi.fn(async () => ({ ok: false, reason: 'cpu-only' })) }),
}));
const { AskAreaCanvasOverlay } = await import('./AskAreaCanvasOverlay');
const { getAskAreaRawState, resetAskAreaState, resetMarkedAskAreaMemory, setAskAreaToolMode } = await import('./askAreaState');

function Probe({ enabled = true }: { readonly enabled?: boolean }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const passing = useAskAreaPanPassThrough(enabled, ref);
  return (
    <div>
      <div ref={ref} data-testid="surface" data-passing={String(passing)} />
      <textarea data-testid="text" />
      <button type="button" data-testid="button" />
    </div>
  );
}

const passing = (node: HTMLElement) => node.getAttribute('data-passing') === 'true';

afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('useAskAreaPanPassThrough', () => {
  it('passes while Space is held and ignores key repeat', () => {
    const { getByTestId } = render(<Probe />);
    const surface = getByTestId('surface');
    fireEvent.keyDown(window, { code: 'Space', key: ' ' });
    expect(passing(surface)).toBe(true);
    fireEvent.keyDown(window, { code: 'Space', key: ' ', repeat: true });
    expect(passing(surface)).toBe(true);
    fireEvent.keyUp(window, { code: 'Space', key: ' ' });
    expect(passing(surface)).toBe(false);
    fireEvent.keyDown(window, { code: 'Space', key: ' ', repeat: true });
    expect(passing(surface)).toBe(false);
  });

  it('does not call preventDefault on Space', () => {
    render(<Probe />);
    const event = new KeyboardEvent('keydown', { code: 'Space', key: ' ', cancelable: true, bubbles: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });

  it('ignores Space in text fields, on controls, with modifiers and during composition', () => {
    const { getByTestId } = render(<Probe />);
    const surface = getByTestId('surface');
    fireEvent.keyDown(getByTestId('text'), { code: 'Space', key: ' ' });
    fireEvent.keyDown(getByTestId('button'), { code: 'Space', key: ' ' });
    fireEvent.keyDown(window, { code: 'Space', key: ' ', metaKey: true });
    fireEvent.keyDown(window, { code: 'Space', key: ' ', isComposing: true });
    expect(passing(surface)).toBe(false);
  });

  it('clears on window blur and when turned off', () => {
    const { getByTestId, rerender } = render(<Probe />);
    const surface = getByTestId('surface');
    fireEvent.keyDown(window, { code: 'Space', key: ' ' });
    fireEvent.blur(window);
    expect(passing(surface)).toBe(false);
    fireEvent.keyDown(window, { code: 'Space', key: ' ' });
    rerender(<Probe enabled={false} />);
    expect(passing(surface)).toBe(false);
    fireEvent.keyDown(window, { code: 'Space', key: ' ' });
    expect(passing(surface)).toBe(false);
  });

  it('steps aside after a wheel tick over the surface, then returns', () => {
    vi.useFakeTimers();
    const { getByTestId } = render(<Probe />);
    const surface = getByTestId('surface');
    fireEvent.wheel(getByTestId('text'), { deltaY: 10 });
    expect(passing(surface)).toBe(false);
    fireEvent.wheel(surface, { deltaY: 10 });
    expect(passing(surface)).toBe(true);
    act(() => { vi.advanceTimersByTime(ASK_AREA_WHEEL_PASS_MS - 10); });
    fireEvent.wheel(window, { deltaY: 10 });
    act(() => { vi.advanceTimersByTime(ASK_AREA_WHEEL_PASS_MS - 10); });
    expect(passing(surface)).toBe(true);
    act(() => { vi.advanceTimersByTime(20); });
    expect(passing(surface)).toBe(false);
  });
});

describe('AskAreaCanvasOverlay: Space passes the press to the canvas', () => {
  const W = 100, H = 50;
  let workspace: HTMLElement;
  beforeEach(() => {
    resetAskAreaState();
    resetMarkedAskAreaMemory();
    workspace = document.createElement('div');
    workspace.id = 'canvas-workspace';
    document.body.append(workspace);
    vi.stubGlobal('Worker', class {});
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    act(() => useEditorStore.getState().setDocument(createBlankDocument(W, H, 'Photo')));
  });
  afterEach(() => {
    cleanup();
    workspace.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    resetAskAreaState();
    act(() => useEditorStore.getState().setDocument(null));
  });
  const surfaceOf = () => document.querySelector<HTMLElement>('[data-ask-area-surface="brush"]')!;
  const sample = () => ({ width: W, height: H, data: new Uint8Array(W * H * 4) });

  it('carries pointer-events-none while Space is held and takes presses again after', () => {
    render(<AskAreaCanvasOverlay active sampleMergedPixels={sample} />);
    act(() => setAskAreaToolMode('brush'));
    expect(surfaceOf().className).toContain('pointer-events-auto');
    act(() => { fireEvent.keyDown(window, { code: 'Space', key: ' ' }); });
    expect(surfaceOf().className).toContain('pointer-events-none');
    expect(surfaceOf().className).not.toContain('cursor-crosshair');
    fireEvent(surfaceOf(), new MouseEvent('pointerdown', { button: 0, clientX: 20, clientY: 15, bubbles: true }));
    fireEvent(surfaceOf(), new MouseEvent('pointerup', { button: 0, clientX: 20, clientY: 15, bubbles: true }));
    expect(getAskAreaRawState().entry).toBeNull();
    act(() => { fireEvent.keyUp(window, { code: 'Space', key: ' ' }); });
    expect(surfaceOf().className).toContain('pointer-events-auto');
  });

  it('never interrupts a stroke already begun when Space goes down', () => {
    render(<AskAreaCanvasOverlay active sampleMergedPixels={sample} />);
    act(() => setAskAreaToolMode('brush'));
    fireEvent(surfaceOf(), new MouseEvent('pointerdown', { button: 0, clientX: 20, clientY: 15, bubbles: true }));
    act(() => { fireEvent.keyDown(window, { code: 'Space', key: ' ' }); });
    expect(surfaceOf().className).toContain('pointer-events-auto');
    fireEvent(surfaceOf(), new MouseEvent('pointermove', { button: 0, clientX: 40, clientY: 20, bubbles: true }));
    fireEvent(surfaceOf(), new MouseEvent('pointerup', { button: 0, clientX: 40, clientY: 20, bubbles: true }));
    expect(getAskAreaRawState().entry).not.toBeNull();
  });
});
