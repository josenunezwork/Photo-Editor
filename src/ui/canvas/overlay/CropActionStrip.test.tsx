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
          bottomControlsInsetPx={0}
          canvasSize={{ width: 320, height: 240, dpr: 1 }}
          documentSize={{ width: 200, height: 160 }}
          onApply={onApply}
          onCancel={onCancel}
          onRectChange={vi.fn()}
          onAngleChange={vi.fn()}
          rect={rect}
          viewport={{ panX: 0, panY: 0, zoom: 1 }}
        />
      </div>
    </TooltipProvider>,
  );
  return { onApply, onCancel, onCanvasKeyDown };
}

describe('CropActionStrip geometry shortcuts', () => {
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
