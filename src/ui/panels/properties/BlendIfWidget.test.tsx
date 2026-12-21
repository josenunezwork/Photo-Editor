// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';

import { BlendIfWidget } from './BlendIfWidget';

class PointerEventPolyfill extends MouseEvent {
  readonly isPrimary: boolean;
  readonly pointerId: number;
  readonly pointerType: string;

  constructor(type: string, init: MouseEventInit & { isPrimary?: boolean; pointerId?: number; pointerType?: string } = {}) {
    super(type, init);
    this.isPrimary = init.isPrimary ?? true;
    this.pointerId = init.pointerId ?? 1;
    this.pointerType = init.pointerType ?? 'mouse';
  }
}

vi.stubGlobal('PointerEvent', PointerEventPolyfill);

function ActiveLayerBlendIf(): JSX.Element | null {
  const layer = useEditorStore((state) => state.document?.layers.find(
    (candidate) => candidate.id === state.document?.activeLayerId,
  ));

  return layer ? <BlendIfWidget layer={layer as Layer} /> : null;
}

function activeBlendStops(): readonly number[] {
  const document = useEditorStore.getState().document;
  const layer = document?.layers.find((candidate) => candidate.id === document.activeLayerId);

  if (!layer?.blendIf) {
    throw new Error('Expected Blend If values');
  }

  const { blackFull, blackFade, whiteFade, whiteFull } = layer.blendIf.thisLayer;
  return [blackFull, blackFade, whiteFade, whiteFull];
}

function renderWidget(): void {
  useEditorStore.getState().newDocument(160, 90, 'transparent');
  const document = useEditorStore.getState().document;
  const layerId = document?.activeLayerId;

  if (!layerId) {
    throw new Error('Expected an active layer');
  }

  useEditorStore.getState().setLayerBlendIf(layerId, {
    channel: 'gray',
    thisLayer: { blackFull: 10, blackFade: 20, whiteFade: 200, whiteFull: 240 },
    underlying: { blackFull: 0, blackFade: 0, whiteFade: 255, whiteFull: 255 },
  });

  render(
    <TooltipProvider>
      <ActiveLayerBlendIf />
    </TooltipProvider>,
  );
}

beforeEach(() => {
  useEditorStore.getState().setDocument(null);
});

afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
});

describe('Blend If thumb geometry and keyboard endpoints', () => {
  it('keeps the measured thumb at 10 by 20 for all four stops', () => {
    renderWidget();

    const stops = [0, 1, 2, 3].map((index) => globalThis.document.querySelector(
      `[data-blend-if-stop="${index.toString()}"]`,
    ));

    for (const stop of stops) {
      expect(stop).toBeInstanceOf(HTMLElement);
      const classes = (stop as HTMLElement).classList;
      expect(classes.contains('h-5')).toBe(true);
      expect(classes.contains('w-2.5')).toBe(true);
    }
  });

  it('preserves exact 0 and 255 when Home and End target their endpoint stops', () => {
    renderWidget();

    fireEvent.keyDown(screen.getByRole('slider', { name: 'This Layer black start' }), { key: 'Home' });
    expect(activeBlendStops()).toEqual([0, 20, 200, 240]);

    fireEvent.keyDown(screen.getByRole('slider', { name: 'This Layer white end' }), { key: 'End' });
    expect(activeBlendStops()).toEqual([0, 20, 200, 255]);
  });

  it('clamps a focused inner stop at its named neighbor without moving other stops', () => {
    renderWidget();

    fireEvent.keyDown(screen.getByRole('slider', { name: 'This Layer white start' }), { key: 'Home' });
    expect(activeBlendStops()).toEqual([10, 20, 20, 240]);
  });

  it('clamps an inner End at its upper named neighbor without reordering the other stops', () => {
    renderWidget();

    fireEvent.keyDown(screen.getByRole('slider', { name: 'This Layer black end' }), { key: 'End' });
    expect(activeBlendStops()).toEqual([10, 200, 200, 240]);
  });

  it('anchors coarse drags at the pressed value and maps a ten-pixel delta exactly', () => {
    renderWidget();

    const track = globalThis.document.querySelector('[data-blend-if-track="thisLayer"]') as HTMLDivElement;
    Object.defineProperties(track, {
      getBoundingClientRect: {
        configurable: true,
        value: () => ({ width: 255 }),
      },
      hasPointerCapture: { configurable: true, value: () => true },
      releasePointerCapture: { configurable: true, value: () => {} },
      setPointerCapture: { configurable: true, value: () => {} },
    });

    const blackStart = globalThis.document.querySelector('[data-blend-if-stop="0"]') as HTMLElement;
    Object.defineProperties(blackStart, {
      hasPointerCapture: { configurable: true, value: () => true },
      releasePointerCapture: { configurable: true, value: () => {} },
      setPointerCapture: { configurable: true, value: () => {} },
    });
    fireEvent.pointerDown(blackStart, { button: 0, clientX: 20, isPrimary: true, pointerId: 7, pointerType: 'touch' });
    fireEvent.pointerMove(track, { clientX: 20, isPrimary: true, pointerId: 7, pointerType: 'touch' });
    expect(activeBlendStops()).toEqual([10, 20, 200, 240]);

    fireEvent.pointerMove(track, { clientX: 30, isPrimary: true, pointerId: 7, pointerType: 'touch' });
    fireEvent.pointerUp(track, { clientX: 30, isPrimary: true, pointerId: 7, pointerType: 'touch' });

    expect(activeBlendStops()).toEqual([20, 20, 200, 240]);
  });

  it('suppresses a second pointer while a coarse thumb drag is active', () => {
    renderWidget();

    const track = globalThis.document.querySelector('[data-blend-if-track="thisLayer"]') as HTMLDivElement;
    Object.defineProperties(track, {
      getBoundingClientRect: { configurable: true, value: () => ({ width: 255 }) },
      hasPointerCapture: { configurable: true, value: () => true },
      releasePointerCapture: { configurable: true, value: () => {} },
      setPointerCapture: { configurable: true, value: () => {} },
    });
    const blackStart = globalThis.document.querySelector('[data-blend-if-stop="0"]') as HTMLElement;
    const whiteEnd = globalThis.document.querySelector('[data-blend-if-stop="3"]') as HTMLElement;

    fireEvent.pointerDown(blackStart, { clientX: 20, pointerId: 7, pointerType: 'touch' });
    fireEvent.pointerDown(whiteEnd, { clientX: 220, pointerId: 8, pointerType: 'touch' });
    fireEvent.pointerMove(track, { clientX: 230, pointerId: 8, pointerType: 'touch' });
    fireEvent.pointerUp(track, { clientX: 230, pointerId: 8, pointerType: 'touch' });
    expect(activeBlendStops()).toEqual([10, 20, 200, 240]);

    fireEvent.pointerMove(track, { clientX: 30, pointerId: 7, pointerType: 'touch' });
    fireEvent.pointerUp(track, { clientX: 30, pointerId: 7, pointerType: 'touch' });
    expect(activeBlendStops()).toEqual([20, 20, 200, 240]);
  });
});

function stubDragTrack(): { track: HTMLDivElement; blackStart: HTMLElement } {
  const track = globalThis.document.querySelector('[data-blend-if-track="thisLayer"]') as HTMLDivElement;
  Object.defineProperties(track, {
    getBoundingClientRect: { configurable: true, value: () => ({ width: 255 }) },
    hasPointerCapture: { configurable: true, value: () => true },
    releasePointerCapture: { configurable: true, value: () => {} },
    setPointerCapture: { configurable: true, value: () => {} },
  });
  const blackStart = globalThis.document.querySelector('[data-blend-if-stop="0"]') as HTMLElement;
  return { track, blackStart };
}

function activeLayerOpacity(): number {
  const document = useEditorStore.getState().document;
  const layer = document?.layers.find((candidate) => candidate.id === document.activeLayerId);
  if (!layer) {
    throw new Error('Expected an active layer');
  }
  return layer.opacity;
}

describe('Blend If drag history', () => {
  it('an uninterrupted drag stays one history entry', () => {
    renderWidget();
    const depth = useEditorStore.getState().history.undoStack.length;
    const { track, blackStart } = stubDragTrack();

    fireEvent.pointerDown(blackStart, { button: 0, clientX: 20, pointerId: 7 });
    fireEvent.pointerMove(track, { clientX: 30, pointerId: 7 });
    fireEvent.pointerMove(track, { clientX: 40, pointerId: 7 });
    fireEvent.pointerUp(track, { clientX: 40, pointerId: 7 });

    expect(activeBlendStops()).toEqual([20, 20, 200, 240]);
    expect(useEditorStore.getState().history.undoStack.length).toBe(depth + 1);
    useEditorStore.getState().undo();
    expect(activeBlendStops()).toEqual([10, 20, 200, 240]);
  });

  it('an unrelated edit made mid-drag survives one Undo', () => {
    renderWidget();
    const layerId = useEditorStore.getState().document?.activeLayerId as string;
    const startOpacity = activeLayerOpacity();
    const editedOpacity = startOpacity === 0.5 ? 0.25 : 0.5;
    const { track, blackStart } = stubDragTrack();

    fireEvent.pointerDown(blackStart, { button: 0, clientX: 20, pointerId: 7 });
    fireEvent.pointerMove(track, { clientX: 25, pointerId: 7 });
    expect(activeBlendStops()).toEqual([15, 20, 200, 240]);

    // Another edit lands while the thumb is still held (an Ask result, a shortcut).
    useEditorStore.getState().setLayerOpacity(layerId, editedOpacity);
    expect(activeLayerOpacity()).toBe(editedOpacity);

    fireEvent.pointerMove(track, { clientX: 30, pointerId: 7 });
    fireEvent.pointerUp(track, { clientX: 30, pointerId: 7 });
    expect(activeBlendStops()).toEqual([20, 20, 200, 240]);

    useEditorStore.getState().undo();
    // Only the post-edit part of the drag is undone; the interleaved edit is kept.
    expect(activeLayerOpacity()).toBe(editedOpacity);
    expect(activeBlendStops()).toEqual([15, 20, 200, 240]);
  });
});

describe('Blend If number fields', () => {
  const field = (name: string) => screen.getByRole('spinbutton', { name }) as HTMLInputElement;
  const depth = () => useEditorStore.getState().history.undoStack.length;

  it('writes nothing while a number is typed and commits once on Enter', () => {
    renderWidget();
    const before = depth();
    const whiteStart = field('This Layer white start');
    act(() => { whiteStart.focus(); });
    for (const value of ['1', '15', '150']) fireEvent.change(whiteStart, { target: { value } });
    expect(activeBlendStops()).toEqual([10, 20, 200, 240]);
    expect(depth()).toBe(before);

    fireEvent.keyDown(whiteStart, { key: 'Enter' });
    expect(activeBlendStops()).toEqual([10, 20, 150, 240]);
    expect(depth()).toBe(before + 1);
  });

  it('commits on blur, and Escape drops the typed number', () => {
    renderWidget();
    const before = depth();
    const blackEnd = field('This Layer black end');
    act(() => { blackEnd.focus(); });
    fireEvent.change(blackEnd, { target: { value: '9' } });
    fireEvent.keyDown(blackEnd, { key: 'Escape' });
    expect(activeBlendStops()).toEqual([10, 20, 200, 240]);
    expect(depth()).toBe(before);

    act(() => { blackEnd.focus(); });
    fireEvent.change(blackEnd, { target: { value: '30' } });
    fireEvent.blur(blackEnd);
    expect(activeBlendStops()).toEqual([10, 30, 200, 240]);
    expect(depth()).toBe(before + 1);
  });

  it('keeps a typed stop between its named neighbours instead of re-sorting the others', () => {
    renderWidget();
    const whiteStart = field('This Layer white start');
    act(() => { whiteStart.focus(); });
    fireEvent.change(whiteStart, { target: { value: '5' } });
    fireEvent.keyDown(whiteStart, { key: 'Enter' });
    expect(activeBlendStops()).toEqual([10, 20, 20, 240]);
    expect(screen.getByRole('status').textContent).toBe('This Layer white start set to the 20 minimum.');

    const whiteEnd = field('This Layer white end');
    act(() => { whiteEnd.focus(); });
    fireEvent.change(whiteEnd, { target: { value: '300' } });
    fireEvent.keyDown(whiteEnd, { key: 'Enter' });
    expect(activeBlendStops()).toEqual([10, 20, 20, 255]);
    expect(screen.getByRole('status').textContent).toBe('This Layer white end set to the 255 maximum.');
  });
});

describe('Blend If handle affordances', () => {
  it('grows on hover and press, and drops the transition under reduced motion', () => {
    renderWidget();
    const classes = (globalThis.document.querySelector('[data-blend-if-stop="1"]') as HTMLElement).classList;
    for (const name of ['hover:scale-110', 'active:scale-110', 'duration-150', 'motion-reduce:transition-none', 'ring-2']) {
      expect(classes.contains(name), name).toBe(true);
    }
  });

  it('shows the dragged stop value in a bubble only while the pointer is held', () => {
    renderWidget();
    const { track, blackStart } = stubDragTrack();
    expect(globalThis.document.querySelector('[data-blend-if-bubble]')).toBeNull();

    fireEvent.pointerDown(blackStart, { button: 0, clientX: 20, pointerId: 7 });
    fireEvent.pointerMove(track, { clientX: 30, pointerId: 7 });
    const bubble = globalThis.document.querySelector('[data-blend-if-bubble]') as HTMLElement;
    expect(bubble.textContent).toBe('20');
    expect(bubble.getAttribute('aria-hidden')).toBe('true');
    expect(bubble.getAttribute('data-blend-if-bubble')).toBe('0');

    fireEvent.pointerUp(track, { clientX: 30, pointerId: 7 });
    expect(globalThis.document.querySelector('[data-blend-if-bubble]')).toBeNull();
  });

  it('shows the bubble for a keyboard nudge and hides it on blur', () => {
    renderWidget();
    const thumb = screen.getByRole('slider', { name: 'This Layer black start' });
    act(() => { thumb.focus(); });
    fireEvent.keyDown(thumb, { key: 'ArrowRight' });
    expect((globalThis.document.querySelector('[data-blend-if-bubble]') as HTMLElement).textContent).toBe('11');
    act(() => { thumb.blur(); });
    expect(globalThis.document.querySelector('[data-blend-if-bubble]')).toBeNull();
  });
});

describe('Blend If section layout and words', () => {
  it('pads the section, labels the channel row "Channel", and says the feather hint once', () => {
    renderWidget();
    const container = globalThis.document.body;
    expect(globalThis.document.querySelector('[data-blend-if-stop]')?.closest('.space-y-3')?.className).toContain('p-3');
    expect(screen.getByText('Channel')).toBeTruthy();
    expect(screen.queryByText('Blend If')).toBeNull();
    expect(screen.getByText('Drag the halves of a stop apart to soften the edge.')).toBeTruthy();
    expect(container.textContent).not.toContain('Rec.709');
  });

  it('puts "Edit ranges…" and "Reset" in one two-column row', () => {
    renderWidget();
    const edit = screen.getByRole('button', { name: 'Edit ranges…' });
    const reset = screen.getByRole('button', { name: 'Reset' });
    expect(edit.parentElement).toBe(reset.parentElement);
    expect(edit.parentElement?.className).toContain('grid-cols-2');
    expect(edit.className).toContain('h-7');
    expect(reset.className).toContain('h-7');
    expect(screen.queryByRole('button', { name: 'Reset Blend If' })).toBeNull();
  });
});
