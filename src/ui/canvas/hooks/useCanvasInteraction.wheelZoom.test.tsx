// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { activeLayerOf } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import {
  useCanvasInteraction,
  useCanvasInteractionState,
  type CanvasInteractionPorts,
} from './useCanvasInteraction';

const showZoomReadout = vi.fn();

function Canvas() {
  const state = useCanvasInteractionState();
  const editor = useEditorStore();
  const containerRef = useRef<HTMLElement | null>(null);
  const ports: CanvasInteractionPorts = {
    state, containerRef,
    compositorRef: useRef(null), dirtyRef: useRef(false), tabOperationBusyRef: useRef(false),
    document: editor.document, viewport: editor.viewport, activeTool: editor.activeTool,
    activeEditTarget: editor.activeEditTarget, toolOptions: editor.toolOptions,
    foregroundColor: editor.foregroundColor, backgroundColor: editor.backgroundColor,
    showRulers: false, showGuides: false, snapToGuides: false,
    openImageInDocumentTab: async () => undefined, showToast: vi.fn(), setCursor: editor.setCursor,
    beginInlineTextEdit: () => false, commitInlineTextEdit: () => ({ kind: 'settled', status: 'inactive' }),
    inlineTextEdit: null, showZoomReadout, setViewport: editor.setViewport,
    zoomAtPoint: editor.zoomAtPoint, addGuide: editor.addGuide, moveGuide: editor.moveGuide,
    deleteGuide: editor.deleteGuide, applySelection: editor.applySelection,
    previewDocument: editor.previewDocument, commitDocumentChange: editor.commitDocumentChange,
    executeManualDocumentGeometry: vi.fn(), commitCompletedResourceCommand: editor.commitCompletedResourceCommand,
    setForegroundColor: editor.setForegroundColor, setBackgroundColor: editor.setBackgroundColor,
    recordPickedColor: editor.recordPickedColor, activeRasterLayer: activeLayerOf,
  };
  const interaction = useCanvasInteraction(ports);
  return (
    <section aria-label="Canvas" onPointerDown={interaction.onPointerDown} onPointerMove={interaction.onPointerMove} onPointerUp={interaction.onPointerUp} ref={containerRef}>
      <div data-canvas-tool-surface="true" data-testid="photo" />
      <div aria-label="View controls" role="toolbar"><button type="button">Fit</button></div>
    </section>
  );
}

const START_ZOOM = 0.5;
const AT = { clientX: 300, clientY: 200 } as const;

function wheel(target: Element, init: WheelEventInit): WheelEvent {
  const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, ...AT, ...init });
  target.dispatchEvent(event);
  return event;
}

/** Lets the canvas draw: a burst of wheel events after the first shows on the next frame. */
const frame = () => act(async () => { await new Promise(resolve => { requestAnimationFrame(() => { requestAnimationFrame(resolve); }); }); });
/** Longer than a wheel run's gap, so the next event is judged afresh. */
const rest = () => act(async () => { await new Promise(resolve => { setTimeout(resolve, 300); }); });

const viewport = () => useEditorStore.getState().viewport;
const imagePointUnder = () => {
  const { zoom, panX, panY } = viewport();
  return { x: (AT.clientX - panX) / zoom, y: (AT.clientY - panY) / zoom };
};

describe('canvas wheel zoom', () => {
  beforeEach(() => {
    showZoomReadout.mockClear();
    useEditorStore.getState().setDocument(createBlankDocument(1000, 1000, 'Pinch'));
    useEditorStore.setState({
      activeTool: 'move', experienceMode: 'pro', hubOpen: false,
      viewport: { zoom: START_ZOOM, panX: 20, panY: 10 },
    });
    render(<Canvas />);
  });

  afterEach(() => {
    cleanup();
    useEditorStore.getState().setDocument(null);
  });

  it.each([2, 0.5])('cancels and compounds a %s× pinch around the pointer before React re-renders', async (scale) => {
    const anchor = imagePointUnder();
    const photo = screen.getByTestId('photo');
    const events: WheelEvent[] = [];
    act(() => {
      for (let i = 0; i < 4; i += 1) {
        events.push(wheel(photo, { ctrlKey: true, deltaY: -100 * Math.log(scale) / 4 }));
      }
    });

    expect(events.map(event => event.defaultPrevented)).toEqual([true, true, true, true]);
    // The first step shows at once and the other three share the next frame.
    expect(showZoomReadout).toHaveBeenCalledTimes(1);
    await frame();
    expect(showZoomReadout).toHaveBeenCalledTimes(2);
    expect(viewport().zoom).toBeCloseTo(START_ZOOM * scale, 9);
    expect(imagePointUnder().x).toBeCloseTo(anchor.x, 9);
    expect(imagePointUnder().y).toBeCloseTo(anchor.y, 9);
  });

  it.each([
    ['a pixel-mode notch', { deltaY: 100 }, 100],
    ['a line-mode notch', { deltaMode: WheelEvent.DOM_DELTA_LINE, deltaY: 3 }, 96],
  ] as const)('zooms a Ctrl+mouse-wheel %s by the plain wheel step, not a 2.7x pinch', (_name, init, px) => {
    act(() => { wheel(screen.getByTestId('photo'), { ctrlKey: true, ...init }); });
    expect(viewport().zoom).toBeCloseTo(START_ZOOM * Math.exp(-px * 0.0015), 9);
  });

  it('preserves the plain mouse wheel rate over the photo', () => {
    act(() => {
      expect(wheel(screen.getByTestId('photo'), { deltaY: 100 }).defaultPrevented).toBe(true);
    });
    expect(viewport().zoom).toBeCloseTo(START_ZOOM * Math.exp(-0.15), 9);
    expect(showZoomReadout).toHaveBeenCalledOnce();
  });

  it('pans sideways on Shift+wheel and on a sideways wheel, without zooming', async () => {
    const photo = screen.getByTestId('photo');
    act(() => {
      // Shift turns an up/down wheel sideways (some platforms swap the axes themselves).
      expect(wheel(photo, { shiftKey: true, deltaY: 40 }).defaultPrevented).toBe(true);
      expect(wheel(photo, { shiftKey: true, deltaX: 25 }).defaultPrevented).toBe(true);
      // A tilt wheel.
      expect(wheel(photo, { deltaX: -100, deltaY: 0 }).defaultPrevented).toBe(true);
    });
    await frame();
    expect(viewport()).toEqual({ zoom: START_ZOOM, panX: 20 - 40 - 25 + 100, panY: 10 });
    expect(showZoomReadout).not.toHaveBeenCalled();
  });

  it('keeps zooming for a mostly vertical swipe and for Ctrl or Cmd with any delta', async () => {
    const photo = screen.getByTestId('photo');
    act(() => { wheel(photo, { deltaX: 10, deltaY: 100 }); });
    expect(viewport().zoom).toBeCloseTo(START_ZOOM * Math.exp(-0.15), 9);
    const afterPlain = viewport().zoom;
    await frame();
    act(() => { wheel(photo, { ctrlKey: true, shiftKey: true, deltaX: 50, deltaY: -10 }); });
    expect(viewport().zoom).toBeGreaterThan(afterPlain);
    const afterPinch = viewport().zoom;
    await frame();
    act(() => { wheel(photo, { metaKey: true, deltaX: 80, deltaY: -100 }); });
    expect(viewport().zoom).toBeCloseTo(afterPinch * Math.exp(0.15), 9);
  });

  it('zooms a line-mode wheel notch (Firefox) by the same step as a pixel-mode notch', () => {
    act(() => { wheel(screen.getByTestId('photo'), { deltaMode: WheelEvent.DOM_DELTA_LINE, deltaY: -3 }); });
    // 3 lines = 96 px, so about the exp(0.15) a 100 px notch gives, not exp(0.0045).
    expect(viewport().zoom).toBeCloseTo(START_ZOOM * Math.exp(96 * 0.0015), 9);
    expect(viewport().zoom / START_ZOOM).toBeGreaterThan(1.1);
  });

  it('pans a line-mode Shift+wheel notch by about 96 px, not 3', () => {
    act(() => { wheel(screen.getByTestId('photo'), { deltaMode: WheelEvent.DOM_DELTA_LINE, shiftKey: true, deltaY: 3 }); });
    expect(viewport()).toEqual({ zoom: START_ZOOM, panX: 20 - 96, panY: 10 });
  });

  it('zooms a page-mode wheel notch by one page of movement', () => {
    // jsdom lays nothing out, so the workspace has no size and a page is 800 px.
    act(() => { wheel(screen.getByTestId('photo'), { deltaMode: WheelEvent.DOM_DELTA_PAGE, deltaY: 1 }); });
    expect(viewport().zoom).toBeCloseTo(START_ZOOM * Math.exp(-800 * 0.0015), 9);
  });

  it('reports the applied scale when a pinch reaches the zoom limit', () => {
    act(() => { useEditorStore.getState().zoomAtPoint(0, 0, 64); });
    act(() => {
      wheel(screen.getByTestId('photo'), { ctrlKey: true, deltaY: -10 });
    });
    expect(viewport().zoom).toBe(64);
    expect(showZoomReadout).toHaveBeenCalledExactlyOnceWith(64);
  });

  it('blocks page pinch without zooming when the pinch lands on canvas controls or an empty workspace', () => {
    const button = screen.getByRole('button', { name: 'Fit' });
    expect(wheel(button, { deltaY: 40 }).defaultPrevented).toBe(false);
    expect(wheel(button, { ctrlKey: true, deltaY: -20 }).defaultPrevented).toBe(true);
    expect(viewport().zoom).toBe(START_ZOOM);

    act(() => { useEditorStore.getState().setDocument(null); });
    const workspace = screen.getByRole('region', { name: 'Canvas' });
    expect(wheel(workspace, { ctrlKey: true, deltaY: -20 }).defaultPrevented).toBe(true);
    expect(wheel(workspace, { deltaY: 40 }).defaultPrevented).toBe(false);
    expect(showZoomReadout).not.toHaveBeenCalled();
  });

  it('slides the photo with two fingers on a trackpad, in both directions, and keeps sliding through a fast flick', async () => {
    const photo = screen.getByTestId('photo');
    act(() => { wheel(photo, { deltaY: 3 }); });
    await frame();
    act(() => { wheel(photo, { deltaX: -8, deltaY: 40 }); });
    await frame();
    // Notch-sized deltas in the middle of a swipe are still the same fingers.
    act(() => { wheel(photo, { deltaY: 180 }); });
    await frame();
    expect(viewport()).toEqual({ zoom: START_ZOOM, panX: 20 + 8, panY: 10 - 3 - 40 - 180 });
    expect(showZoomReadout).not.toHaveBeenCalled();

    await rest();
    act(() => { wheel(photo, { deltaY: 100 }); });
    expect(viewport().zoom).toBeLessThan(START_ZOOM);
  });

  it('draws a burst of wheel events once per frame, losing none of them', async () => {
    const photo = screen.getByTestId('photo');
    let writes = 0;
    const stop = useEditorStore.subscribe((next, previous) => { if (next.viewport !== previous.viewport) writes += 1; });
    act(() => { for (let i = 0; i < 20; i += 1) wheel(photo, { deltaX: 1, deltaY: 2 }); });
    await frame();
    stop();
    expect(viewport()).toEqual({ zoom: START_ZOOM, panX: 0, panY: -30 });
    expect(writes).toBe(2);
  });

  it('drops wheel movement still waiting when the photo is fitted', async () => {
    const photo = screen.getByTestId('photo');
    act(() => { useEditorStore.getState().setCanvasSize({ width: 900, height: 700, dpr: 1 }); });
    act(() => {
      wheel(photo, { deltaY: -100 });
      wheel(photo, { deltaY: -100 });
      useEditorStore.getState().fitToWindow();
    });
    const fitted = viewport();
    await frame();
    expect(viewport()).toBe(fitted);
  });

  it('stops on Fit and on 100% on the way through, with the same photo point under the pointer', async () => {
    const photo = screen.getByTestId('photo');
    act(() => {
      useEditorStore.getState().setCanvasSize({ width: 900, height: 700, dpr: 1 });
      useEditorStore.getState().fitToWindow();
    });
    const fit = viewport().zoom;
    const anchor = imagePointUnder();
    const seen: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      act(() => { wheel(photo, { deltaY: -100 }); });
      await frame();
      seen.push(viewport().zoom);
    }
    for (let i = 0; i < 6; i += 1) {
      act(() => { wheel(photo, { deltaY: 100 }); });
      await frame();
      seen.push(viewport().zoom);
    }
    expect(seen.filter(zoom => zoom === 1)).toHaveLength(2);
    expect(seen).toContain(fit);
    expect(imagePointUnder().x).toBeCloseTo(anchor.x, 6);
    expect(imagePointUnder().y).toBeCloseTo(anchor.y, 6);
  });

  it('keeps the grabbed point under the pointer when the wheel zooms in the middle of a hand drag', () => {
    const workspace = screen.getByRole('region', { name: 'Canvas' });
    workspace.setPointerCapture = vi.fn();
    act(() => { useEditorStore.setState({ activeTool: 'hand' }); });
    // jsdom has no PointerEvent, so the pointer fields ride on a mouse event.
    const pointer = (type: 'pointerdown' | 'pointermove', clientX: number, clientY: number) => {
      fireEvent(workspace, Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX, clientY }),
        { pointerId: 1, pointerType: 'mouse' }));
    };
    pointer('pointerdown', 200, 100);
    pointer('pointermove', AT.clientX, AT.clientY);
    expect(viewport()).toEqual({ zoom: START_ZOOM, panX: 120, panY: 110 });
    act(() => { wheel(screen.getByTestId('photo'), { deltaY: -100 }); });
    const held = imagePointUnder();
    const zoomed = viewport();
    pointer('pointermove', AT.clientX + 5, AT.clientY);
    expect(viewport().panX).toBeCloseTo(zoomed.panX + 5, 9);
    expect(viewport().panY).toBeCloseTo(zoomed.panY, 9);
    expect((AT.clientX + 5 - viewport().panX) / viewport().zoom).toBeCloseTo(held.x, 9);
  });

  it('cannot flick the photo out of the canvas', async () => {
    const photo = screen.getByTestId('photo');
    act(() => { useEditorStore.getState().setCanvasSize({ width: 900, height: 700, dpr: 1 }); });
    for (let i = 0; i < 4; i += 1) {
      act(() => { wheel(photo, { deltaX: 20, deltaY: 40 }); wheel(photo, { deltaX: 900, deltaY: 900 }); });
      await frame();
    }
    const { zoom, panX, panY } = viewport();
    expect(panX + 1000 * zoom).toBe(64);
    expect(panY + 1000 * zoom).toBe(64);
  });

  it('unbinds wheel zoom when the workspace unmounts', () => {
    const workspace = screen.getByRole('region', { name: 'Canvas' });
    cleanup();
    expect(wheel(workspace, { ctrlKey: true, deltaY: -20 }).defaultPrevented).toBe(false);
    expect(showZoomReadout).not.toHaveBeenCalled();
  });
});
