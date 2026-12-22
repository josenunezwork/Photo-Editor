// @vitest-environment jsdom

import { createRef } from 'react';

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { RectShape } from '@/model/Selection';
import { TooltipProvider } from '@/ui/primitives';

import { cropActionStripCopy } from './cropActionStripCopy';
import { CropActionStrip, type CropPreviewCompletion } from './CropActionStrip';

afterEach(cleanup);

function renderStrip(rect: RectShape, documentSize = { width: 200, height: 160 }) {
  const canvasFocusRef = createRef<HTMLDivElement>();
  const completionRef = createRef<CropPreviewCompletion>();
  const onApply = vi.fn(() => true);
  const onRectChange = vi.fn();
  const tree = (next: RectShape) => (
    <TooltipProvider>
      <div ref={canvasFocusRef} tabIndex={-1}>
        <CropActionStrip
          completionRef={completionRef}
          canvasFocusRef={canvasFocusRef}
          documentSize={documentSize}
          onApply={onApply}
          onCancel={vi.fn()}
          onRectChange={onRectChange}
          rect={next}
        />
      </div>
    </TooltipProvider>
  );
  const view = render(tree(rect));
  return { onApply, onRectChange, rerender: (next: RectShape) => view.rerender(tree(next)) };
}

const width = () => screen.getByRole('spinbutton', { name: cropActionStripCopy.width }) as HTMLInputElement;
const status = () => screen.getByRole('status').textContent;

describe('CropActionStrip number fields', () => {
  it('shows the new width after a box drag replaces a cleared field, and Enter applies', () => {
    const { onApply, rerender } = renderStrip({ x: 12, y: 18, w: 80, h: 60 });
    fireEvent.change(width(), { target: { value: '' } });
    expect(width().value).toBe('');

    const dragged = { x: 12, y: 18, w: 120, h: 60 };
    rerender(dragged);
    expect(width().value).toBe('120');

    fireEvent.keyDown(width(), { key: 'Enter' });
    expect(onApply).toHaveBeenCalledExactlyOnceWith(dragged);
    expect(status()).not.toBe(cropActionStripCopy.finishFields);
  });

  it('steps by ten with Shift, inside the photo', () => {
    const { onRectChange } = renderStrip({ x: 12, y: 18, w: 195, h: 60 });
    fireEvent.keyDown(width(), { key: 'ArrowDown', shiftKey: true });
    expect(onRectChange).toHaveBeenLastCalledWith({ x: 12, y: 18, w: 185, h: 60 }, 'width');
    fireEvent.keyDown(width(), { key: 'ArrowUp', shiftKey: true });
    fireEvent.keyDown(width(), { key: 'ArrowUp', shiftKey: true });
    expect(onRectChange.mock.calls.every(([rect]) => (rect as RectShape).w <= 200)).toBe(true);
  });

  it('shows the committed width again when a cleared field loses focus', () => {
    renderStrip({ x: 12, y: 18, w: 80, h: 60 });
    width().focus();
    fireEvent.change(width(), { target: { value: '' } });
    expect(width().value).toBe('');
    fireEvent.blur(width());
    expect(width().value).toBe('80');
  });

  it('says why a typed width was clamped, and drops the reason on the next in-range value', () => {
    const { onRectChange } = renderStrip({ x: 0, y: 0, w: 800, h: 600 }, { width: 2000, height: 1500 });
    fireEvent.change(width(), { target: { value: '3000' } });
    // Live preview still receives the typed number; the canvas clamps it.
    expect(onRectChange).toHaveBeenLastCalledWith({ x: 0, y: 0, w: 3000, h: 600 }, 'width');
    expect(status()).toBe('Width set to the 2,000 px maximum.');

    fireEvent.change(width(), { target: { value: '1500' } });
    expect(status()).toBe(cropActionStripCopy.liveHint);
  });

  it.each(['-10', '0'])('refuses a typed width of %s with one sentence and leaves the crop alone', (typed) => {
    const rect = { x: 12, y: 18, w: 80, h: 60 };
    const { onApply, onRectChange } = renderStrip(rect);
    width().focus();
    fireEvent.change(width(), { target: { value: typed } });

    // The box never hears the number, the field keeps what was typed, and one line says why.
    expect(onRectChange).not.toHaveBeenCalled();
    expect(width().value).toBe(typed);
    expect(status()).toBe('Width must be 1 px or more.');

    // Only the refused field is marked, and it points at the line with the reason.
    expect(width().getAttribute('aria-invalid')).toBe('true');
    expect(width().getAttribute('aria-describedby')).toBe(screen.getByRole('status').id);
    expect(document.querySelectorAll('[aria-invalid="true"]')).toHaveLength(1);

    // Enter must not crop to the old box while the refused number is still in the field.
    fireEvent.keyDown(width(), { key: 'Enter' });
    expect(onApply).not.toHaveBeenCalled();
    expect(status()).toBe('Width must be 1 px or more.');

    fireEvent.change(width(), { target: { value: '50' } });
    expect(onRectChange).toHaveBeenCalledExactlyOnceWith({ ...rect, w: 50 }, 'width');
    expect(status()).toBe(cropActionStripCopy.liveHint);
  });

  it('shows the box width again when a refused width loses focus, and Apply then works', () => {
    const rect = { x: 12, y: 18, w: 80, h: 60 };
    const { onApply } = renderStrip(rect);
    width().focus();
    fireEvent.change(width(), { target: { value: '-10' } });
    fireEvent.blur(width());
    expect(width().value).toBe('80');
    expect(status()).toBe(cropActionStripCopy.liveHint);
    fireEvent.keyDown(width(), { key: 'Enter' });
    expect(onApply).toHaveBeenCalledExactlyOnceWith(rect);
  });

  it('refuses a negative height and a negative position the same way', () => {
    const { onRectChange } = renderStrip({ x: 12, y: 18, w: 80, h: 60 });
    fireEvent.change(screen.getByRole('spinbutton', { name: cropActionStripCopy.height }), { target: { value: '-1' } });
    expect(status()).toBe('Height must be 1 px or more.');
    fireEvent.change(screen.getByRole('spinbutton', { name: cropActionStripCopy.x }), { target: { value: '-5' } });
    expect(status()).toBe('X must be 0 px or more.');
    expect(onRectChange).not.toHaveBeenCalled();
  });

  it('drops the unfinished-field reason once the cleared field shows the box again', () => {
    renderStrip({ x: 12, y: 18, w: 80, h: 60 });
    width().focus();
    fireEvent.change(width(), { target: { value: '' } });
    fireEvent.keyDown(width(), { key: 'Enter' });
    expect(status()).toBe(cropActionStripCopy.finishFields);
    fireEvent.blur(width());
    expect(width().value).toBe('80');
    expect(status()).toBe(cropActionStripCopy.liveHint);
  });
});
