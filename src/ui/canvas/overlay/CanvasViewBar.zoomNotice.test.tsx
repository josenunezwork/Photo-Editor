// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';

import { CanvasViewBar } from './CanvasViewBar';

/**
 * The zoom field's notice describes only the last typed attempt: a later zoom
 * from any other control clears it, and an out-of-range value says it was
 * clamped instead of changing silently.
 */
const DOCUMENT = createDocument({
  height: 1000,
  layers: [createRasterLayer({ height: 1000, name: 'Background', width: 1600 })],
  name: 'Zoom notice',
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

function typeAndEnter(input: HTMLInputElement, value: string): void {
  fireEvent.change(input, { target: { value } });
  fireEvent.keyDown(input, { key: 'Enter' });
}

beforeEach(() => resetStore(DOCUMENT));

afterEach(() => {
  cleanup();
  resetStore(null);
});

describe('canvas view bar zoom notice', () => {
  it('floats the notice beside the bar, not inside it, so the bar keeps its width', () => {
    const input = renderBar();
    const bar = document.querySelector('[data-canvas-bottom-controls="true"]') as HTMLElement;
    typeAndEnter(input, 'abc');

    const notice = screen.getByRole('status');
    expect(bar.contains(notice)).toBe(false);
    expect(notice.parentElement).toBe(bar.parentElement);
    expect(notice.className).toContain('absolute');
    // It wraps rather than cutting off the end of its sentence.
    expect(notice.className).toContain('max-w-[240px]');
    expect(notice.className).not.toContain('truncate');
    expect(notice.style.bottom.replaceAll(' ', '')).toContain('+40px');
    expect(input.getAttribute('aria-describedby')).toBe(notice.id);
  });

  it('clears an invalid-entry notice when Zoom in changes the view', () => {
    const input = renderBar();
    typeAndEnter(input, 'abc');
    expect(screen.getByRole('status').textContent).toBe('Enter a complete zoom percentage.');

    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(useEditorStore.getState().viewport.zoom).toBe(1.5);
    expect(input.value).toBe('150');
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('clears a notice when Fit on screen or another document changes the view', () => {
    const input = renderBar();
    typeAndEnter(input, 'abc');
    fireEvent.click(screen.getByRole('button', { name: 'Fit on screen' }));
    expect(useEditorStore.getState().viewport.zoom).not.toBe(1);
    expect(screen.queryByRole('status')).toBeNull();

    typeAndEnter(input, 'abc');
    expect(screen.getByRole('status')).not.toBeNull();
    act(() => {
      useEditorStore.setState({ document: { ...DOCUMENT, id: 'other-document' } });
    });
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('keeps a notice through store changes that leave zoom and document alone', () => {
    const input = renderBar();
    typeAndEnter(input, 'abc');
    act(() => {
      useEditorStore.setState({ viewport: { ...useEditorStore.getState().viewport, panX: 40 } });
    });
    expect(screen.getByRole('status').textContent).toBe('Enter a complete zoom percentage.');
  });

  it('says when a typed zoom is clamped, and drops it on the next in-range entry', () => {
    const input = renderBar();
    typeAndEnter(input, '10000');
    expect(useEditorStore.getState().viewport.zoom).toBe(64);
    expect(input.value).toBe('6400');
    expect(screen.getByRole('status').textContent).toBe('Zoom is 2–6400%; set to 6400%.');

    typeAndEnter(input, '150');
    expect(useEditorStore.getState().viewport.zoom).toBe(1.5);
    expect(screen.queryByRole('status')).toBeNull();

    typeAndEnter(input, '0');
    expect(useEditorStore.getState().viewport.zoom).toBe(0.02);
    expect(screen.getByRole('status').textContent).toBe('Zoom is 2–6400%; set to 2%.');
  });

  it('shows no notice for an in-range entry', () => {
    const input = renderBar();
    typeAndEnter(input, '250%');
    expect(useEditorStore.getState().viewport.zoom).toBe(2.5);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('treats typing the zoom you already have as a quiet no-op, not a refusal', () => {
    const input = renderBar();
    typeAndEnter(input, '100%');
    expect(useEditorStore.getState().viewport.zoom).toBe(1);
    expect(screen.queryByRole('status')).toBeNull();

    typeAndEnter(input, '10000');
    typeAndEnter(input, '10000');
    expect(useEditorStore.getState().viewport.zoom).toBe(64);
    expect(screen.getByRole('status').textContent).toBe('Zoom is 2–6400%; set to 6400%.');
  });

  it('still reports a refusal when the workspace refuses the zoom', () => {
    const input = renderBar();
    const zoomAtPoint = useEditorStore.getState().zoomAtPoint;
    useEditorStore.setState({ zoomAtPoint: () => { throw new Error('workspace locked'); } });
    try {
      typeAndEnter(input, '100%');
      expect(screen.getByRole('status').textContent).toBe('Could not confirm zoom. Enter a new value.');
    } finally {
      useEditorStore.setState({ zoomAtPoint });
    }
  });
});
