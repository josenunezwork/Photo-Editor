// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { useZoomRegionGesture } from '@/ui/canvas/hooks/useZoomRegionGesture';

import { ZOOM_REGION_DONE_VISIBLE_MS, ZoomRegionOverlay } from './ZoomRegionOverlay';

const camera = { zoom: 1, panX: 0, panY: 0 };

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('ZoomRegionOverlay', () => {
  it('labels a framing drag with the zoom it would apply', () => {
    render(<ZoomRegionOverlay instructionsVisible viewport={camera}
      preview={{ rect: { x: 10, y: 20, w: 100, h: 50 }, message: '', zoom: 2.4 }} />);
    expect(screen.getByText('240%')).toBeTruthy();
  });

  it('shows no label while the frame has no area', () => {
    const { container } = render(<ZoomRegionOverlay instructionsVisible viewport={camera}
      preview={{ rect: { x: 10, y: 20, w: 0, h: 0 }, message: '' }} />);
    expect(container.querySelector('[data-zoom-region-chip]')).toBeNull();
  });

  it('says the confirmed zoom in the status region and briefly on screen', () => {
    vi.useFakeTimers();
    const { container } = render(<ZoomRegionOverlay instructionsVisible viewport={camera}
      preview={{ rect: null, message: 'Zoomed to 240%.', zoom: 2.4 }} />);
    expect(screen.getByRole('status').textContent).toBe('Zoomed to 240%.');
    expect(container.querySelector('[data-zoom-region-done]')?.textContent).toBe('Zoomed to 240%.');
    act(() => { vi.advanceTimersByTime(ZOOM_REGION_DONE_VISIBLE_MS); });
    expect(container.querySelector('[data-zoom-region-done]')).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('Zoomed to 240%.');
  });

  it('shows nothing visible for a refused frame', () => {
    const { container } = render(<ZoomRegionOverlay instructionsVisible viewport={camera}
      preview={{ rect: null, message: 'The view could not be framed.' }} />);
    expect(container.querySelector('[data-zoom-region-done]')).toBeNull();
  });
});

function Harness() {
  const containerRef = useRef<HTMLElement | null>(null);
  const tabOperationBusyRef = useRef(false);
  const viewport = useEditorStore(state => state.viewport);
  const { gesture, preview } = useZoomRegionGesture({ enabled: true, containerRef, tabOperationBusyRef });
  const at = (event: { clientX: number; clientY: number }) => ({ x: event.clientX, y: event.clientY });
  return <section aria-label="Canvas" ref={containerRef}
    onPointerDown={(event) => { gesture.begin(event, at(event), useEditorStore.getState().viewport); }}
    onPointerMove={(event) => { gesture.move(event, at(event)); }}
    onPointerUp={(event) => { gesture.end(event, at(event), false); }}>
    <ZoomRegionOverlay instructionsVisible preview={preview} viewport={viewport} />
  </section>;
}

describe('useZoomRegionGesture zoom label', () => {
  it('previews the same zoom the drop applies and reports it once confirmed', () => {
    useEditorStore.getState().setDocument(createBlankDocument(400, 300));
    useEditorStore.setState({ activeTool: 'zoom', hubOpen: false, viewport: camera,
      canvasSize: { width: 800, height: 600, dpr: 1 }, pendingInitialFit: false, viewportFollowsCanvas: false });
    const { container } = render(<Harness />);
    const canvas = screen.getByRole('region', { name: 'Canvas' });
    let captured = false;
    canvas.setPointerCapture = vi.fn(() => { captured = true; });
    canvas.hasPointerCapture = () => captured;
    canvas.releasePointerCapture = vi.fn(() => { captured = false; });
    canvas.getClientRects = () => [{ width: 800, height: 600 }] as unknown as DOMRectList;
    const fire = (type: string, x: number, y: number) => act(() => {
      fireEvent(canvas, Object.assign(new MouseEvent(type, {
        bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y,
      }), { pointerId: 1, pointerType: 'mouse' }));
    });
    fire('pointerdown', 100, 100);
    fire('pointermove', 200, 175);
    const chip = container.querySelector('[data-zoom-region-chip]')?.textContent ?? '';
    expect(chip).toMatch(/^\d+%$/);
    fire('pointerup', 200, 175);
    const applied = Math.round(useEditorStore.getState().viewport.zoom * 100).toString() + '%';
    expect(useEditorStore.getState().viewport.zoom).not.toBe(1);
    expect(chip).toBe(applied);
    expect(screen.getByRole('status').textContent).toBe('Zoomed to ' + applied + '.');
  });
});
