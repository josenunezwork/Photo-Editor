// @vitest-environment jsdom

import { createRef } from 'react';

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useEditorStore } from '@/state/editorStore';
import { useCropSession } from '@/tools/cropSession';
import { TooltipProvider } from '@/ui/primitives';

import { cropActionStripCopy } from './cropActionStripCopy';
import { CropActionStrip, type CropPreviewCompletion } from './CropActionStrip';

afterEach(cleanup);

const rect = { x: 12, y: 18, w: 80, h: 60 };

function renderStrip(completionRef = createRef<CropPreviewCompletion>(), onAuto?: () => Promise<boolean | null>) {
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
          onAuto={onAuto}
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
    // Every button is flat (`.btn` drops the fill of a refused one), and no fade greys the words below AA.
    expect([...strip.querySelectorAll('button')].filter(button => button.getAttribute('aria-disabled') !== 'true')).toEqual([]);
    expect(strip.querySelector('[class*="opacity-50"]')).toBeNull();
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
    fireEvent.change(screen.getByRole('spinbutton', { name: cropActionStripCopy.width }), { target: { value: '' } });
    expect(completionRef.current?.apply()).toBe(false);
    expect(onApply).not.toHaveBeenCalled();
  });

  it('applies a valid crop on Enter and cancels on Escape without reaching canvas keys', () => {
    const { onApply, onCancel, onCanvasKeyDown } = renderStrip();
    const x = screen.getByRole('spinbutton', { name: cropActionStripCopy.x });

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
    const width = screen.getByRole('spinbutton', { name: cropActionStripCopy.width }) as HTMLInputElement;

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
    const height = screen.getByRole('spinbutton', { name: cropActionStripCopy.height });

    fireEvent.keyDown(height, { key: 'Enter', isComposing: true });
    fireEvent.keyDown(height, { key: 'Enter', ctrlKey: true });
    height.addEventListener('keydown', (event) => event.preventDefault(), { capture: true, once: true });
    fireEvent.keyDown(height, { key: 'Escape' });

    expect(onApply).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
    expect(onCanvasKeyDown).toHaveBeenCalledTimes(3);
  });
});

describe('CropActionStrip live guidance', () => {
  const statusText = () => document.querySelector('[data-crop-preview="true"] [role="status"]')?.textContent ?? '';

  it('names the keys while a box is live', () => {
    renderStrip();
    expect(statusText()).toBe(cropActionStripCopy.liveHint);
    expect(statusText()).toMatch(/Enter/);
    expect(statusText()).toMatch(/Esc/);
    expect(statusText()).toMatch(/arrow/i);
  });

  it('says which ratio the box is locked to, the way round it is', () => {
    useEditorStore.getState().updateToolOptions({ cropAspectRatio: '4:5' });
    try {
      renderStrip();
      expect(statusText()).toBe(`${cropActionStripCopy.locked('4:5')} · ${cropActionStripCopy.liveHint}`);
      act(() => useCropSession.setState({ flipped: true }));
      expect(statusText()).toContain(cropActionStripCopy.locked('5:4'));
      act(() => useCropSession.setState({ custom: true, flipped: false, width: 7, height: 2.5 }));
      expect(statusText()).toContain(cropActionStripCopy.locked('7:2.5'));
    } finally {
      useCropSession.setState({ custom: false, width: 3, height: 2, flipped: false });
      useEditorStore.getState().updateToolOptions({ cropAspectRatio: 'free' });
    }
  });

  it('tells the canvas while the straighten slider is held, for the finer grid', () => {
    const onTurning = vi.fn();
    render(<TooltipProvider><CropActionStrip canvasFocusRef={createRef<HTMLDivElement>()} documentSize={{ width: 200, height: 160 }}
      onAngleChange={vi.fn()} onApply={vi.fn()} onCancel={vi.fn()} onRectChange={vi.fn()} onTurning={onTurning} rect={rect} /></TooltipProvider>);
    const holder = screen.getByRole('slider', { name: cropActionStripCopy.straighten }).closest('.min-w-12')!;
    fireEvent.pointerDown(holder);
    expect(onTurning).toHaveBeenLastCalledWith(true);
    fireEvent.pointerUp(holder);
    expect(onTurning).toHaveBeenLastCalledWith(false);
  });

  it('shows one pixel unit beside the size fields and names them in pixels', () => {
    renderStrip();
    const scroller = document.querySelector('[data-crop-geometry-scroll="true"]');
    const units = Array.from(scroller?.querySelectorAll('span') ?? []).filter((span) => span.textContent === 'px');
    expect(units).toHaveLength(1);
    for (const name of [cropActionStripCopy.x, cropActionStripCopy.y, cropActionStripCopy.width, cropActionStripCopy.height]) {
      expect(name).toMatch(/in pixels$/);
      expect(screen.getByRole('spinbutton', { name })).toBeTruthy();
    }
  });

  it('says it is looking while Auto runs, then reports the result', async () => {
    let resolve = (_value: boolean | null) => {};
    const onAuto = vi.fn(() => new Promise<boolean | null>((done) => { resolve = done; }));
    renderStrip(undefined, onAuto);
    const auto = screen.getByRole('button', { name: cropActionStripCopy.auto });
    fireEvent.click(auto);
    expect(onAuto).toHaveBeenCalledOnce();
    expect(statusText()).toBe(cropActionStripCopy.analysing);
    expect(auto.textContent).toBe(cropActionStripCopy.auto);
    expect(auto.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(auto);
    expect(onAuto).toHaveBeenCalledOnce();
    await act(async () => { resolve(true); });
    expect(statusText()).toBe(cropActionStripCopy.autoProposed);
    expect(auto.hasAttribute('aria-disabled')).toBe(false);
  });

  it('carries the Auto hint in the shared tooltip, not a native title', () => {
    renderStrip(undefined, vi.fn(async () => null));
    const auto = screen.getByRole('button', { name: cropActionStripCopy.auto });
    expect(auto.hasAttribute('title')).toBe(false);
    expect(auto.getAttribute('data-state')).toBe('closed');
  });

  it('keeps the key hint when Auto has nothing to run', () => {
    renderStrip();
    fireEvent.click(screen.getByRole('button', { name: cropActionStripCopy.auto }));
    expect(statusText()).toBe(cropActionStripCopy.liveHint);
  });
});

describe('CropActionStrip Auto result clears when it no longer describes the crop', () => {
  function seat(onAuto: () => Promise<boolean | null>) {
    const canvasFocusRef = createRef<HTMLDivElement>();
    const onAngleChange = vi.fn();
    const onDrawHorizon = vi.fn();
    const strip = (idle: boolean) => (
      <TooltipProvider>
        <div ref={canvasFocusRef} tabIndex={-1}>
          <CropActionStrip
            canvasFocusRef={canvasFocusRef}
            documentSize={{ width: 200, height: 160 }}
            idle={idle}
            onApply={vi.fn(() => true)}
            onAngleChange={onAngleChange}
            onAuto={onAuto}
            onCancel={vi.fn(() => true)}
            onDrawHorizon={onDrawHorizon}
            onRectChange={vi.fn()}
            rect={rect}
          />
        </div>
      </TooltipProvider>
    );
    const view = render(strip(false));
    return { onAngleChange, onDrawHorizon, setIdle: (idle: boolean) => view.rerender(strip(idle)) };
  }
  const statusText = () => document.querySelector('p[role="status"]')?.textContent ?? '';
  const pressAuto = async () => {
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: cropActionStripCopy.auto })); });
  };

  it('drops the proposal once the crop is applied or cancelled and a new box is drawn', async () => {
    const { setIdle } = seat(vi.fn(async () => true));
    await pressAuto();
    expect(statusText()).toBe(cropActionStripCopy.autoProposed);
    setIdle(true);
    expect(statusText()).toBe(cropActionStripCopy.idle);
    setIdle(false);
    expect(statusText()).toBe(cropActionStripCopy.liveHint);
  });

  it('does not let a result still in flight land on the next crop', async () => {
    let resolve = (_value: boolean | null) => {};
    const { setIdle } = seat(vi.fn(() => new Promise<boolean | null>((done) => { resolve = done; })));
    await pressAuto();
    expect(statusText()).toBe(cropActionStripCopy.analysing);
    setIdle(true);
    setIdle(false);
    await act(async () => { resolve(true); });
    expect(statusText()).toBe(cropActionStripCopy.liveHint);
  });

  it('drops a failure line once the angle is set by hand', async () => {
    const { onAngleChange } = seat(vi.fn(async () => { throw new Error('analysis failed'); }));
    await pressAuto();
    expect(statusText()).toBe(cropActionStripCopy.autoFailed);
    fireEvent.keyDown(screen.getByRole('slider', { name: cropActionStripCopy.straighten }), { key: 'ArrowRight' });
    expect(onAngleChange).toHaveBeenCalledOnce();
    expect(statusText()).toBe(cropActionStripCopy.liveHint);
  });

  it('drops the result when Draw a line is toggled', async () => {
    const { onDrawHorizon } = seat(vi.fn(async () => true));
    await pressAuto();
    expect(statusText()).toBe(cropActionStripCopy.autoProposed);
    fireEvent.click(screen.getByRole('button', { name: cropActionStripCopy.draw }));
    expect(onDrawHorizon).toHaveBeenCalledOnce();
    expect(statusText()).toBe(cropActionStripCopy.liveHint);
  });

  it('drops an earlier result when a later Auto is fenced out', async () => {
    const results: (boolean | null)[] = [false, null];
    seat(vi.fn(async () => results.shift() ?? null));
    await pressAuto();
    expect(statusText()).toBe(cropActionStripCopy.autoNone);
    await pressAuto();
    expect(statusText()).toBe(cropActionStripCopy.liveHint);
  });
});

describe('CropActionStrip straighten reset', () => {
  const seat = (angle: number) => {
    const onAngleChange = vi.fn();
    render(
      <TooltipProvider>
        <CropActionStrip
          angle={angle}
          canvasFocusRef={createRef<HTMLDivElement>()}
          documentSize={{ width: 200, height: 160 }}
          onAngleChange={onAngleChange}
          onApply={vi.fn(() => true)}
          onCancel={vi.fn(() => true)}
          onRectChange={vi.fn()}
          rect={rect}
        />
      </TooltipProvider>,
    );
    return onAngleChange;
  };

  it('returns a turned crop to 0° from the angle readout', () => {
    const onAngleChange = seat(2.5 * Math.PI / 180);
    const reset = screen.getByRole('button', { name: cropActionStripCopy.resetAngleLabel('2.5°') });
    expect(reset.textContent).toBe('2.5°');
    fireEvent.click(reset);
    expect(onAngleChange).toHaveBeenCalledExactlyOnceWith(0);
  });

  it('has nothing to reset at 0°', () => {
    const onAngleChange = seat(0);
    const reset = screen.getByRole('button', { name: cropActionStripCopy.resetAngleLabel('0.0°') });
    expect(reset.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(reset);
    expect(onAngleChange).not.toHaveBeenCalled();
  });
});
