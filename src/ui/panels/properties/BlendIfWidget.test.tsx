// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';

import { BlendIfWidget } from './BlendIfWidget';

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
  it('keeps the measured thumb at 8 by 16 while assigning vertical coarse halves to coincident stops', () => {
    renderWidget();

    const stops = [0, 1, 2, 3].map((index) => globalThis.document.querySelector(
      `[data-blend-if-stop="${index.toString()}"]`,
    ));

    for (const stop of stops) {
      expect(stop).toBeInstanceOf(HTMLElement);
      const classes = (stop as HTMLElement).classList;
      expect(classes.contains('h-4')).toBe(true);
      expect(classes.contains('w-2')).toBe(true);
      expect(classes.contains('[@media(pointer:coarse)]:before:h-10')).toBe(true);
      expect(classes.contains('[@media(pointer:coarse)]:before:w-2')).toBe(true);
    }

    expect((stops[0] as HTMLElement).classList.contains('[@media(pointer:coarse)]:before:bottom-1/2')).toBe(true);
    expect((stops[1] as HTMLElement).classList.contains('[@media(pointer:coarse)]:before:top-1/2')).toBe(true);
    expect((stops[2] as HTMLElement).classList.contains('[@media(pointer:coarse)]:before:bottom-1/2')).toBe(true);
    expect((stops[3] as HTMLElement).classList.contains('[@media(pointer:coarse)]:before:top-1/2')).toBe(true);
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
});
