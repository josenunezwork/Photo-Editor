// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Annotation } from '@/model/Annotation';

import { AnnotationOverlay, annotationAccessibleLabel, annotationScreenPoint } from './AnnotationOverlay';

afterEach(cleanup);

const annotation: Annotation = {
  id: 'review-1',
  x: 20,
  y: 30,
  text: 'Soften this edge',
  createdAt: 1,
};

function pointerCapture(pin: HTMLButtonElement) {
  let captured: number | null = null;
  const release = vi.fn((pointerId: number) => {
    if (captured === pointerId) captured = null;
  });
  Object.defineProperties(pin, {
    hasPointerCapture: { configurable: true, value: (pointerId: number) => captured === pointerId },
    releasePointerCapture: { configurable: true, value: release },
    setPointerCapture: { configurable: true, value: (pointerId: number) => { captured = pointerId; } },
  });
  return { release };
}

function pointer(pin: HTMLButtonElement, type: 'pointercancel' | 'pointerdown' | 'pointermove' | 'pointerup', x: number, pointerId = 7) {
  const event = new MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: 30 });
  Object.defineProperties(event, {
    isPrimary: { value: true },
    pointerId: { value: pointerId },
  });
  fireEvent(pin, event);
}

describe('annotationScreenPoint', () => {
  it('anchors document coordinates under zoom and pan without scaling pin geometry', () => {
    expect(annotationScreenPoint(annotation, { zoom: 2, panX: 10, panY: -5 }, { width: 200, height: 120 })).toEqual({
      x: 50,
      y: 55,
    });
  });

  it('drops an offscreen anchor rather than leaving a floating pin', () => {
    expect(annotationScreenPoint(annotation, { zoom: 1, panX: -25, panY: 0 }, { width: 200, height: 120 })).toBeNull();
  });
});

describe('AnnotationOverlay', () => {
  it('keeps a measured editor at the canvas inset when its pin is at the lower-right edge', () => {
    const bounds = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      bottom: 104, height: 104, left: 0, right: 184, top: 0, width: 184, x: 0, y: 0, toJSON: () => ({}),
    });
    render(
      <AnnotationOverlay
        annotations={[{ ...annotation, x: 195, y: 115 }]}
        canvasSize={{ width: 200, height: 120 }}
        onClose={vi.fn()}
        onDelete={vi.fn()}
        onMove={vi.fn()}
        onOpen={vi.fn()}
        onTextChange={vi.fn()}
        openAnnotationId={annotation.id}
        viewport={{ zoom: 1, panX: 0, panY: 0 }}
      />,
    );
    const editor = screen.getByRole('textbox', { name: 'Annotation text' }).parentElement as HTMLElement;
    const pinHost = editor.parentElement as HTMLElement;
    const left = Number.parseFloat(pinHost.style.left) + Number.parseFloat(editor.style.left);
    const top = Number.parseFloat(pinHost.style.top) + Number.parseFloat(editor.style.top);

    expect({ left, top }).toEqual({ left: 8, top: 8 });
    expect(left + Number.parseFloat(editor.style.width)).toBeLessThanOrEqual(192);
    expect(top + Number.parseFloat(editor.style.maxHeight)).toBeLessThanOrEqual(112);
    bounds.mockRestore();
  });

  it('opens on a tap but keeps a moved pin gesture from opening its editor', () => {
    const onMove = vi.fn();
    const onOpen = vi.fn();
    render(
      <AnnotationOverlay
        annotations={[annotation]}
        canvasSize={{ width: 200, height: 120 }}
        onClose={vi.fn()}
        onDelete={vi.fn()}
        onMove={onMove}
        onOpen={onOpen}
        onTextChange={vi.fn()}
        openAnnotationId={null}
        viewport={{ zoom: 2, panX: 0, panY: 0 }}
      />,
    );
    const pin = screen.getByRole<HTMLButtonElement>('button', { name: annotationAccessibleLabel(annotation) });
    pointerCapture(pin);

    pointer(pin, 'pointerdown', 20);
    expect(document.activeElement).toBe(pin);
    pointer(pin, 'pointermove', 23);
    pointer(pin, 'pointerup', 23);
    fireEvent.click(pin, { detail: 1 });
    expect(onOpen).toHaveBeenCalledOnce();

    pointer(pin, 'pointerdown', 20);
    pointer(pin, 'pointermove', 26);
    pointer(pin, 'pointerup', 26);
    fireEvent.click(pin, { detail: 1 });
    expect(onMove).toHaveBeenLastCalledWith(annotation.id, annotation.x + 3, annotation.y);
    expect(onOpen).toHaveBeenCalledOnce();

    fireEvent.click(pin, { detail: 0 });
    expect(onOpen).toHaveBeenCalledTimes(2);
  });

  it('releases an offscreen drag and accepts the next press when the pin returns', () => {
    const onMove = vi.fn();
    const onOpen = vi.fn();
    const props = {
      canvasSize: { width: 200, height: 120 },
      onClose: vi.fn(),
      onDelete: vi.fn(),
      onMove,
      onOpen,
      onTextChange: vi.fn(),
      openAnnotationId: null,
      viewport: { zoom: 1, panX: 0, panY: 0 },
    };
    const view = render(<AnnotationOverlay {...props} annotations={[annotation]} />);
    const pin = screen.getByRole<HTMLButtonElement>('button', { name: annotationAccessibleLabel(annotation) });
    const capture = pointerCapture(pin);

    pointer(pin, 'pointerdown', 20);
    view.rerender(<AnnotationOverlay {...props} annotations={[{ ...annotation, x: 240 }]} />);
    expect(capture.release).toHaveBeenCalledWith(7);
    expect(screen.queryByRole('button', { name: annotationAccessibleLabel(annotation) })).toBeNull();

    view.rerender(<AnnotationOverlay {...props} annotations={[annotation]} />);
    const returnedPin = screen.getByRole<HTMLButtonElement>('button', { name: annotationAccessibleLabel(annotation) });
    pointerCapture(returnedPin);
    pointer(returnedPin, 'pointerdown', 20, 8);
    pointer(returnedPin, 'pointermove', 25, 8);
    pointer(returnedPin, 'pointerup', 25, 8);
    fireEvent.click(returnedPin, { detail: 1 });
    expect(onMove).toHaveBeenLastCalledWith(annotation.id, annotation.x + 5, annotation.y);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('does not carry a canceled drag suppression into the next tap', () => {
    const onOpen = vi.fn();
    render(
      <AnnotationOverlay
        annotations={[annotation]}
        canvasSize={{ width: 200, height: 120 }}
        onClose={vi.fn()}
        onDelete={vi.fn()}
        onMove={vi.fn()}
        onOpen={onOpen}
        onTextChange={vi.fn()}
        openAnnotationId={null}
        viewport={{ zoom: 1, panX: 0, panY: 0 }}
      />,
    );
    const pin = screen.getByRole<HTMLButtonElement>('button', { name: annotationAccessibleLabel(annotation) });
    pointerCapture(pin);
    pointer(pin, 'pointerdown', 20);
    pointer(pin, 'pointermove', 26);
    pointer(pin, 'pointercancel', 26);
    pointer(pin, 'pointerdown', 20, 8);
    pointer(pin, 'pointerup', 20, 8);
    fireEvent.click(pin, { detail: 1 });
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(annotation.id);
  });

  it('keeps empty canvas area transparent to tools while pins are keyboard-operable', () => {
    const onMove = vi.fn();
    const onOpen = vi.fn();
    const onDelete = vi.fn();
    const { container } = render(
      <AnnotationOverlay
        annotations={[annotation]}
        canvasSize={{ width: 200, height: 120 }}
        onClose={vi.fn()}
        onDelete={onDelete}
        onMove={onMove}
        onOpen={onOpen}
        onTextChange={vi.fn()}
        openAnnotationId={null}
        viewport={{ zoom: 1, panX: 0, panY: 0 }}
      />,
    );
    const pin = screen.getByRole('button', { name: annotationAccessibleLabel(annotation) });

    expect(container.querySelector('[data-canvas-annotations="true"]')?.classList.contains('pointer-events-none')).toBe(true);
    expect(pin.parentElement?.classList.contains('pointer-events-auto')).toBe(true);
    expect(pin.classList.contains('min-h-11')).toBe(true);
    fireEvent.keyDown(pin, { key: 'ArrowRight' });
    fireEvent.keyDown(pin, { key: 'Delete' });
    fireEvent.click(pin);

    expect(onMove).toHaveBeenCalledWith(annotation.id, annotation.x + 1, annotation.y);
    expect(onDelete).toHaveBeenCalledWith(annotation.id);
    expect(onOpen).toHaveBeenCalledWith(annotation.id);
  });

  it('opens the editable note body and routes text edits through the supplied document mutation', () => {
    const onTextChange = vi.fn();
    const onClose = vi.fn();
    render(
      <AnnotationOverlay
        annotations={[annotation]}
        canvasSize={{ width: 200, height: 120 }}
        onClose={onClose}
        onDelete={vi.fn()}
        onMove={vi.fn()}
        onOpen={vi.fn()}
        onTextChange={onTextChange}
        openAnnotationId={annotation.id}
        viewport={{ zoom: 1, panX: 0, panY: 0 }}
      />,
    );

    const editor = screen.getByRole('textbox', { name: 'Annotation text' });
    fireEvent.change(editor, { target: { value: 'Mark for client' } });
    fireEvent.keyDown(editor, { key: 'Escape' });

    expect(onTextChange).toHaveBeenCalledWith(annotation.id, 'Mark for client');
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('scrolls the annotation editor without sending the wheel to canvas zoom', () => {
    const onCanvasWheel = vi.fn();
    render(
      <div onWheel={onCanvasWheel}>
        <AnnotationOverlay
          annotations={[annotation]}
          canvasSize={{ width: 200, height: 120 }}
          onClose={vi.fn()}
          onDelete={vi.fn()}
          onMove={vi.fn()}
          onOpen={vi.fn()}
          onTextChange={vi.fn()}
          openAnnotationId={annotation.id}
          viewport={{ zoom: 1, panX: 0, panY: 0 }}
        />
      </div>,
    );

    fireEvent.wheel(screen.getByRole('textbox', { name: 'Annotation text' }), { deltaY: 40 });
    expect(onCanvasWheel).not.toHaveBeenCalled();
  });
});
