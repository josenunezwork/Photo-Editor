// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { nextZoomPercent } from '@/lib/shell/viewportZoom';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';

import { CanvasViewBar } from './CanvasViewBar';

/**
 * ArrowUp and ArrowDown in the focused zoom field step the zoom, as in GIMP's
 * and Photoshop's zoom combos, and drop any typed draft first.
 */
const DOCUMENT = createDocument({
  height: 1000,
  layers: [createRasterLayer({ height: 1000, name: 'Background', width: 1600 })],
  name: 'Zoom arrows',
  width: 1600,
});

function resetStore(document: ReturnType<typeof createDocument> | null): void {
  useEditorStore.setState({
    canvasSize: { dpr: 1, height: 800, width: 1200 },
    compareEffectsEnabled: false,
    compareEffectsPeek: false,
    document,
    viewport: { panX: 0, panY: 0, zoom: 1 },
  });
}

function renderBar(readouts: number[] = []): HTMLInputElement {
  render(
    <TooltipProvider>
      <CanvasViewBar guideEditIsActive={() => false} onZoomReadout={(zoom) => readouts.push(zoom)} />
    </TooltipProvider>,
  );
  return screen.getByRole('textbox', { name: 'Canvas zoom percentage' }) as HTMLInputElement;
}

const STEP_UP = nextZoomPercent(1, 'in') / 100;

beforeEach(() => resetStore(DOCUMENT));

afterEach(() => {
  cleanup();
  resetStore(null);
});

describe('canvas view bar zoom field arrow keys', () => {
  it('ArrowUp steps in and ArrowDown steps back out, keeping focus in the field', () => {
    const readouts: number[] = [];
    const input = renderBar(readouts);
    input.focus();

    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(STEP_UP).toBeGreaterThan(1);
    expect(useEditorStore.getState().viewport.zoom).toBe(STEP_UP);
    expect(input.value).toBe(String(Math.round(STEP_UP * 100)));
    expect(document.activeElement).toBe(input);
    expect(readouts).toEqual([STEP_UP]);

    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(useEditorStore.getState().viewport.zoom).toBe(1);
    expect(input.value).toBe('100');
    expect(document.activeElement).toBe(input);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('drops a typed draft and steps from the live zoom', () => {
    const input = renderBar();
    input.focus();
    fireEvent.change(input, { target: { value: '250' } });
    expect(input.value).toBe('250');

    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(useEditorStore.getState().viewport.zoom).toBe(STEP_UP);
    expect(input.value).toBe(String(Math.round(STEP_UP * 100)));
    expect(screen.queryByRole('status')).toBeNull();

    // Blurring afterwards does not settle the dropped 250.
    fireEvent.blur(input);
    expect(useEditorStore.getState().viewport.zoom).toBe(STEP_UP);
  });

  it('leaves modified arrows alone and names the shortcut', () => {
    const input = renderBar();
    input.focus();
    fireEvent.keyDown(input, { key: 'ArrowUp', shiftKey: true });
    expect(useEditorStore.getState().viewport.zoom).toBe(1);
    expect(input.getAttribute('aria-keyshortcuts')).toBe('ArrowUp ArrowDown');
  });
});
