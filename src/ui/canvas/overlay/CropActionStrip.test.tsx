// @vitest-environment jsdom

import { createRef } from 'react';

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TooltipProvider } from '@/ui/primitives';

import { cropActionStripCopy } from './cropActionStripCopy';
import { CropActionStrip, type CropPreviewCompletion } from './CropActionStrip';

afterEach(cleanup);

const rect = { x: 12, y: 18, w: 80, h: 60 };

function renderStrip(completionRef = createRef<CropPreviewCompletion>()) {
  const canvasFocusRef = createRef<HTMLDivElement>();
  const onApply = vi.fn();
  const onCancel = vi.fn();
  const onCanvasKeyDown = vi.fn();
  render(
    <TooltipProvider>
      <div ref={canvasFocusRef} id="canvas-workspace" tabIndex={-1} onKeyDown={onCanvasKeyDown}>
        <CropActionStrip
          completionRef={completionRef}
          canvasFocusRef={canvasFocusRef}
          documentSize={{ width: 200, height: 160 }}
          onApply={onApply}
          onCancel={onCancel}
          onRectChange={vi.fn()}
          onAngleChange={vi.fn()}
          rect={rect}
        />
      </div>
    </TooltipProvider>,
  );
  return { onApply, onCancel, onCanvasKeyDown };
}

describe('CropActionStrip seated before a box exists', () => {
  it('keeps the full row but is inert, says what to do, and is not a live preview', () => {
    const completionRef = createRef<CropPreviewCompletion>();
    const canvasFocusRef = createRef<HTMLDivElement>();
    const onApply = vi.fn(() => true);
    render(
      <TooltipProvider>
        <div ref={canvasFocusRef} tabIndex={-1}>
          <CropActionStrip
            completionRef={completionRef}
            canvasFocusRef={canvasFocusRef}
            documentSize={{ width: 200, height: 160 }}
            idle
            onApply={onApply}
            onCancel={vi.fn()}
            onRectChange={vi.fn()}
            onAngleChange={vi.fn()}
            rect={{ x: 0, y: 0, w: 200, h: 160 }}
          />
        </div>
      </TooltipProvider>,
    );
    const strip = screen.getByRole('group', { name: cropActionStripCopy.idleLabel });
    // Other surfaces read this marker as "a crop is live"; an empty strip is not.
    expect(strip.hasAttribute('data-crop-preview')).toBe(false);
    expect(document.querySelector('[data-crop-preview="true"]')).toBeNull();
    expect(strip.getAttribute('data-crop-strip-idle')).toBe('true');
    // Same controls as the live strip, so the row cannot change height later.
    expect(strip.querySelectorAll('input[type="number"]')).toHaveLength(4);
    expect(strip.querySelectorAll('[inert]')).toHaveLength(2);
    expect(strip.querySelector('[role="status"]')?.textContent).toBe(cropActionStripCopy.idle);
    expect(completionRef.current?.apply()).toBe(false);
    expect(onApply).not.toHaveBeenCalled();
  });
});

describe('CropActionStrip geometry shortcuts', () => {
  it('shows both exit labels and returns focus to the canvas after a completed exit', () => {
    const { onApply, onCancel } = renderStrip();
    onApply.mockReturnValue(true);
    onCancel.mockReturnValue(true);
    const apply = screen.getByRole('button', { name: cropActionStripCopy.apply });
    const cancel = screen.getByRole('button', { name: cropActionStripCopy.cancel });
    expect(apply.textContent).toBe(cropActionStripCopy.applyText);
    expect(cancel.textContent).toBe(cropActionStripCopy.cancelText);
    for (const button of [apply, cancel]) {
      button.focus();
      fireEvent.click(button);
      expect(document.activeElement?.id).toBe('canvas-workspace');
    }
    expect(onApply).toHaveBeenCalledExactlyOnceWith(rect);
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it('exposes draft completion through the normal prop used by the lazy surface', () => {
    const completionRef = createRef<CropPreviewCompletion>();
    const { onApply } = renderStrip(completionRef);
    expect(completionRef.current).not.toBeNull();
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Crop width' }), { target: { value: '' } });
    expect(completionRef.current?.apply()).toBe(false);
    expect(onApply).not.toHaveBeenCalled();
  });

  it('applies a valid crop on Enter and cancels on Escape without reaching canvas keys', () => {
    const { onApply, onCancel, onCanvasKeyDown } = renderStrip();
    const x = screen.getByRole('spinbutton', { name: 'Crop X position' });

    fireEvent.keyDown(x, { key: 'Enter' });
    expect(onApply).toHaveBeenCalledExactlyOnceWith(rect);
    expect(onCanvasKeyDown).not.toHaveBeenCalled();

    fireEvent.keyDown(x, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledOnce();
    expect(onCanvasKeyDown).not.toHaveBeenCalled();
  });

  it('applies from the straighten slider without leaking its keys', () => {
    const { onApply, onCanvasKeyDown } = renderStrip();
    fireEvent.keyDown(screen.getByRole('slider', { name: cropActionStripCopy.straighten }), { key: 'Enter' });
    expect(onApply).toHaveBeenCalledExactlyOnceWith(rect);
    expect(onCanvasKeyDown).not.toHaveBeenCalled();
  });

  it('keeps an empty or bad numeric draft from applying the previous rectangle', () => {
    const { onApply, onCancel, onCanvasKeyDown } = renderStrip();
    const width = screen.getByRole('spinbutton', { name: 'Crop width' }) as HTMLInputElement;

    width.value = '';
    fireEvent.keyDown(width, { key: 'Enter' });
    expect(onApply).not.toHaveBeenCalled();
    expect(onCanvasKeyDown).not.toHaveBeenCalled();

    width.value = '80';
    Object.defineProperty(width, 'valueAsNumber', { configurable: true, value: Number.NaN });
    fireEvent.keyDown(width, { key: 'Enter' });
    expect(onApply).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('leaves composition, modified keys and already-handled Escape to their current owners', () => {
    const { onApply, onCancel, onCanvasKeyDown } = renderStrip();
    const height = screen.getByRole('spinbutton', { name: 'Crop height' });

    fireEvent.keyDown(height, { key: 'Enter', isComposing: true });
    fireEvent.keyDown(height, { key: 'Enter', ctrlKey: true });
    height.addEventListener('keydown', (event) => event.preventDefault(), { capture: true, once: true });
    fireEvent.keyDown(height, { key: 'Escape' });

    expect(onApply).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
    expect(onCanvasKeyDown).toHaveBeenCalledTimes(3);
  });
});
