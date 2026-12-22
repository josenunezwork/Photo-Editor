// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

import { ResultSplitCompare, type ResultSplitCompareBefore } from './ResultSplitCompare';
import { RESULT_SPLIT_COMPARE_COPY as COPY } from './resultSplitCompareCopy';

const photo = () => createDocument({ width: 1200, height: 800, name: 'Photo', layers: [createRasterLayer({ width: 1200, height: 800, name: 'Background' })] });
const drawImage = vi.fn();
let workspace: HTMLDivElement;

function beforePicture(current = true): ResultSplitCompareBefore {
  return { image: {} as ImageBitmap, width: 600, height: 400, isCurrent: () => current };
}
/** jsdom's PointerEvent drops clientX, so a pointer step is a MouseEvent of that type carrying a pointer id. */
function pointer(type: 'pointerdown' | 'pointermove' | 'pointerup', clientX: number, pointerId = 1): void {
  fireEvent(slider(), Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX }), { pointerId }));
}
const slider = () => screen.getByRole('slider', { name: COPY.handle });
const picture = () => workspace.querySelector<HTMLCanvasElement>('[data-result-split-compare-before]');
const layer = () => workspace.querySelector<HTMLElement>('[data-result-split-compare]');

beforeEach(() => {
  drawImage.mockClear();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage, clearRect: vi.fn() } as unknown as CanvasRenderingContext2D);
  workspace = document.createElement('div');
  workspace.id = 'canvas-workspace';
  Object.defineProperty(workspace, 'clientWidth', { configurable: true, value: 1000 });
  Object.defineProperty(workspace, 'clientHeight', { configurable: true, value: 700 });
  workspace.getBoundingClientRect = () => ({ left: 20, top: 10, right: 1020, bottom: 710, width: 1000, height: 700, x: 20, y: 10, toJSON: () => ({}) });
  document.body.append(workspace);
  // The photo sits at 100,50 and is 600 x 400 on screen.
  useEditorStore.setState({ document: photo(), viewport: { zoom: 0.5, panX: 100, panY: 50 }, canvasSize: { width: 1000, height: 700, dpr: 1 }, showRulers: false });
});

afterEach(() => {
  cleanup();
  workspace.remove();
  vi.restoreAllMocks();
});

describe('before and after divider on the photo', () => {
  it('offers nothing until a current before picture is in hand', () => {
    const view = render(<ResultSplitCompare before={null} />);
    expect(layer()).toBeNull();
    view.rerender(<ResultSplitCompare before={beforePicture(false)} />);
    expect(layer()).toBeNull();
    expect(drawImage).not.toHaveBeenCalled();
  });

  it('rests at the photo’s left edge with the After pill at its corner and the Before pill faded out', () => {
    render(<ResultSplitCompare before={beforePicture()} />);
    expect(layer()!.dataset.resultSplitCompare).toBe('rest');
    expect(slider().getAttribute('aria-valuenow')).toBe('0');
    expect(slider().getAttribute('aria-valuetext')).toBe(COPY.valueRest);
    expect(slider().style.left).toBe('104px');
    expect(picture()!.style.clipPath).toBe('inset(0 600px 0 0)');
    expect(workspace.querySelector<HTMLElement>('[data-result-split-compare-label="after"]')!.style.opacity).toBe('1');
    expect(workspace.querySelector<HTMLElement>('[data-result-split-compare-label="before"]')!.style.opacity).toBe('0');
    // Only the handle takes the pointer; the photo under the layer stays the tool's.
    expect(layer()!.className).toContain('pointer-events-none');
    expect(picture()!.className).toContain('pointer-events-none');
  });

  it('follows a drag across the photo without drawing the before picture again', () => {
    render(<ResultSplitCompare before={beforePicture()} />);
    expect(drawImage).toHaveBeenCalledTimes(1);
    pointer('pointerdown', 130, 1);
    // Area x = clientX - 20; the photo spans 100..700 there.
    pointer('pointermove', 270, 1);
    expect(picture()!.style.clipPath).toBe('inset(0 450px 0 0)');
    pointer('pointermove', 5000, 1);
    expect(slider().getAttribute('aria-valuenow')).toBe('100');
    expect(slider().getAttribute('aria-valuetext')).toBe(COPY.valueAll);
    pointer('pointermove', 124, 1);
    pointer('pointerup', 124, 1);
    // Released at the left edge: closed, not left a sliver open.
    expect(layer()!.dataset.resultSplitCompare).toBe('rest');
    expect(drawImage).toHaveBeenCalledTimes(1);
  });

  it('is a keyboard slider whose keys never reach the editor', () => {
    const editorKeys = vi.fn();
    window.addEventListener('keydown', editorKeys);
    try {
      render(<ResultSplitCompare before={beforePicture()} />);
      fireEvent.keyDown(slider(), { key: 'Enter' });
      expect(slider().getAttribute('aria-valuenow')).toBe('50');
      fireEvent.keyDown(slider(), { key: 'ArrowRight' });
      expect(slider().getAttribute('aria-valuenow')).toBe('52');
      fireEvent.keyDown(slider(), { key: 'ArrowLeft', shiftKey: true });
      expect(slider().getAttribute('aria-valuenow')).toBe('42');
      fireEvent.keyDown(slider(), { key: 'End' });
      expect(slider().getAttribute('aria-valuenow')).toBe('100');
      fireEvent.keyDown(slider(), { key: 'Escape' });
      expect(layer()!.dataset.resultSplitCompare).toBe('rest');
      expect(editorKeys).not.toHaveBeenCalled();
      // Closed, Escape is not the divider's any more; a chord never was.
      fireEvent.keyDown(slider(), { key: 'Escape' });
      fireEvent.keyDown(slider(), { key: 'ArrowRight', metaKey: true });
      expect(editorKeys).toHaveBeenCalledTimes(2);
      expect(slider().getAttribute('aria-valuenow')).toBe('0');
    } finally { window.removeEventListener('keydown', editorKeys); }
  });

  it('follows zoom and pan with the picture it has, and drops it when the photo itself changes', () => {
    const before = beforePicture();
    render(<ResultSplitCompare before={before} />);
    fireEvent.keyDown(slider(), { key: 'Enter' });
    act(() => { useEditorStore.setState({ viewport: { zoom: 4, panX: -1500, panY: -900 } }); });
    // The whole area is photo now: the divider stays at half of what shows, the picture is re-placed, not re-read.
    expect(picture()!.style.left).toBe('-1500px');
    expect(picture()!.style.width).toBe('4800px');
    expect(picture()!.style.clipPath).toBe('inset(0 2800px 0 0)');
    expect(slider().style.left).toBe('488px');
    expect(drawImage).toHaveBeenCalledTimes(1);
    act(() => { useEditorStore.setState({ document: photo() }); });
    expect(layer()).toBeNull();
  });

  it('steps aside while Before is held and comes back where it was', () => {
    const before = beforePicture();
    const view = render(<ResultSplitCompare before={before} />);
    fireEvent.keyDown(slider(), { key: 'Enter' });
    fireEvent.keyDown(slider(), { key: 'ArrowRight', shiftKey: true });
    view.rerender(<ResultSplitCompare before={before} paused />);
    expect(layer()).toBeNull();
    view.rerender(<ResultSplitCompare before={before} />);
    expect(slider().getAttribute('aria-valuenow')).toBe('60');
    expect(drawImage).toHaveBeenCalledTimes(2);
  });

  it('offers nothing when too little of the photo shows', () => {
    useEditorStore.setState({ viewport: { zoom: 0.5, panX: 980, panY: 50 } });
    render(<ResultSplitCompare before={beforePicture()} />);
    expect(layer()).toBeNull();
  });
});

describe('the divider at rest and its one-time peek', () => {

  it('sweeps to 40 % and back in 600 ms, showing Before and After, once', () => {
    vi.useFakeTimers();
    try {
      const onPeek = vi.fn();
      const view = render(<ResultSplitCompare before={beforePicture()} peek onPeek={onPeek} />);
      expect(onPeek).toHaveBeenCalledOnce();
      act(() => { vi.advanceTimersByTime(300); });
      expect(slider().getAttribute('aria-valuenow')).toBe('40');
      expect(workspace.querySelector('[data-result-split-compare-label="before"]')).not.toBeNull();
      expect(workspace.querySelector('[data-result-split-compare-label="after"]')).not.toBeNull();
      // 300 ms out, no hold, 300 ms back: the sweep is 600 ms.
      act(() => { vi.advanceTimersByTime(299); });
      expect(slider().getAttribute('aria-valuenow')).toBe('40');
      act(() => { vi.advanceTimersByTime(1 + 300); });
      expect(slider().getAttribute('aria-valuenow')).toBe('0');
      act(() => { vi.advanceTimersByTime(2000); });
      view.rerender(<ResultSplitCompare before={beforePicture()} peek onPeek={onPeek} paused />);
      view.rerender(<ResultSplitCompare before={beforePicture()} peek onPeek={onPeek} />);
      act(() => { vi.advanceTimersByTime(2000); });
      expect(onPeek).toHaveBeenCalledOnce();
      expect(slider().getAttribute('aria-valuenow')).toBe('0');
    } finally { vi.useRealTimers(); }
  });

  it('stops the peek where it began when the person takes the handle', () => {
    vi.useFakeTimers();
    try {
      render(<ResultSplitCompare before={beforePicture()} peek />);
      act(() => { vi.advanceTimersByTime(300); });
      expect(slider().getAttribute('aria-valuenow')).toBe('40');
      fireEvent.keyDown(slider(), { key: 'Home' });
      act(() => { vi.advanceTimersByTime(3000); });
      expect(slider().getAttribute('aria-valuenow')).toBe('0');
    } finally { vi.useRealTimers(); }
  });
});

describe('the grip and the side pills', () => {
  const grip = () => workspace.querySelector<HTMLElement>('[data-result-split-compare-grip]')!;

  it('draws a round grip with a three-stroke glyph on the 16-unit grid', () => {
    render(<ResultSplitCompare before={beforePicture()} />);
    const glyph = grip().querySelector('svg')!;
    expect(glyph.getAttribute('viewBox')).toBe('0 0 16 16');
    expect(glyph.getAttribute('stroke-width')).toBe('1.5');
    expect(glyph.querySelectorAll('path')).toHaveLength(3);
    expect(glyph.getAttribute('aria-hidden')).toBe('true');
    expect(grip().className).toContain('rounded-full');
  });
});
