// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { Annotation } from '@/model/Annotation';

import { AnnotationOverlay, annotationAccessibleLabel, annotationScreenPoint } from './AnnotationOverlay';

const annotation: Annotation = {
  id: 'review-1',
  x: 20,
  y: 30,
  text: 'Soften this edge',
  createdAt: 1,
};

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
});
