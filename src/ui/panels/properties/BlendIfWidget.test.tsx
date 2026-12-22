// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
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
