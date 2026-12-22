// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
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

function renderBar(): HTMLInputElement {
  render(
    <TooltipProvider>
      <CanvasViewBar guideEditIsActive={() => false} />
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

describe('canvas view bar zoom limits', () => {
  it.each([
    ['Zoom in', 'Zoom out', 64, 'Largest zoom (6400%)'],
    ['Zoom out', 'Zoom in', 0.02, 'Smallest zoom (2%)'],
  ] as const)('%s goes unavailable at its limit, keeps focus and says why', async (name, other, zoom, reason) => {
    renderBar();
    const button = screen.getByRole('button', { name });
    button.focus();
    act(() => useEditorStore.setState({ viewport: { panX: 0, panY: 0, zoom } }));
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(button);
    expect((await screen.findByRole('tooltip')).textContent).toContain(reason);
    fireEvent.click(button);
    expect(useEditorStore.getState().viewport.zoom).toBe(zoom);
    expect(screen.getByRole('button', { name: other }).getAttribute('aria-disabled')).toBeNull();
  });
});

describe('canvas view bar zoom field arrow keys', () => {
  it('ArrowUp steps in and ArrowDown steps back out, keeping focus in the field', () => {
    const input = renderBar();
    input.focus();

    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(STEP_UP).toBeGreaterThan(1);
    expect(useEditorStore.getState().viewport.zoom).toBe(STEP_UP);
    expect(input.value).toBe(String(Math.round(STEP_UP * 100)));
    expect(document.activeElement).toBe(input);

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
