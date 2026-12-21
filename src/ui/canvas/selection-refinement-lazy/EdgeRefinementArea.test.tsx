// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { SelectionRefinementView, SelectionRefinementWorkflow } from '@/ui/canvas/hooks/useSelectionRefinementWorkflow';
import { SELECTION_REFINEMENT_COPY as COPY } from '@/ui/canvas/selectionRefinementCopy';
import { EdgeRefinementArea } from './EdgeRefinementArea';

const BASE = {
  id: 1,
  token: {},
  decision: {},
  kind: 'edge',
  radii: { edge: 8, feather: 8, grow: 4, shrink: 2, border: 2, smooth: 2 },
  source: null,
  preview: {},
  previewBusy: false,
  applied: false,
  mode: 'overlay',
  name: 'Photo',
  width: 300,
  height: 200,
  bounds: { x: 30, y: 20, w: 180, h: 120 },
  area: null,
  feather: 0,
  hasSelection: true,
  ready: true,
  message: null,
} as unknown as SelectionRefinementView;

let host: HTMLDivElement;

beforeEach(() => {
  host = document.createElement('div');
  host.id = 'canvas-workspace';
  document.body.append(host);
});

afterEach(() => {
  cleanup();
  host.remove();
});

function renderArea(overrides: Partial<SelectionRefinementView> = {}) {
  const workflow = {
    change: vi.fn(),
    apply: vi.fn(),
    review: vi.fn(),
    save: vi.fn(),
    mode: vi.fn(),
    setArea: vi.fn(),
  };
  const view = { ...BASE, ...overrides } as SelectionRefinementView;
  render(<EdgeRefinementArea workflow={workflow as unknown as SelectionRefinementWorkflow} view={view} />);
  return { workflow, view };
}

describe('EdgeRefinementArea', () => {
  it('uses borderless kit controls and quiet secondary instead of legacy bordered bg-input buttons', () => {
    renderArea({ area: { x: 40, y: 30, w: 120, h: 90 } });
    const mark = screen.getByRole('button', { name: COPY.markArea });
    const clear = screen.getByRole('button', { name: COPY.clearArea });

    expect(mark.className).toContain('bg-control-fill');
    expect(mark.className).toContain('aria-pressed:bg-accent-surface');
    expect(mark.className).not.toContain('bg-input');
    expect(mark.className).not.toContain('border-border');
    expect(mark.className).not.toContain('hover:bg-hover');
    expect(mark.className).not.toContain('bg-action');

    expect(clear.className).not.toContain('bg-input');
    expect(clear.className).not.toContain('border-border');
    expect(clear.className).not.toContain('hover:bg-hover');
    expect(clear.className).not.toContain('bg-action');
    expect(screen.getByText('120 × 90 px')).toBeTruthy();
  });

  it('arms drawing, moves/resizes with keyboard, commits on Enter, and returns focus to Mark Area', () => {
    const { workflow, view } = renderArea();
    expect(screen.getByText('Entire edge')).toBeTruthy();
    expect(screen.queryByRole('button', { name: COPY.clearArea })).toBeNull();

    const mark = screen.getByRole('button', { name: COPY.markArea });
    fireEvent.click(mark);

    expect(mark.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText(COPY.areaInstructions)).toBeTruthy();
    const overlay = host.querySelector('[data-refine-edge-area]') as HTMLDivElement;
    expect(overlay).not.toBeNull();
    expect(document.activeElement).toBe(overlay);
    // The overlay takes Tab focus, so keyboard focus draws the canvas ring on it.
    expect(overlay.className).toContain('focus-visible:shadow-[inset_0_0_0_2px_var(--accent-hover)]');

    fireEvent.keyDown(overlay, { key: 'ArrowRight' });
    fireEvent.keyDown(overlay, { key: 'ArrowDown', shiftKey: true });
    fireEvent.keyDown(overlay, { key: 'Enter' });

    expect(workflow.setArea).toHaveBeenCalledTimes(1);
    expect(workflow.setArea).toHaveBeenCalledWith(view.token, { x: 98, y: 60, w: 60, h: 48 });
    expect(mark.getAttribute('aria-pressed')).toBe('false');
    expect(document.activeElement).toBe(mark);
    expect(host.querySelector('[data-refine-edge-area]')).toBeNull();
  });

  it('cancels drawing on Escape without committing and clears an existing area', () => {
    const { workflow, view } = renderArea({ area: { x: 40, y: 30, w: 120, h: 90 } });
    const mark = screen.getByRole('button', { name: COPY.markArea });
    fireEvent.click(mark);
    const overlay = host.querySelector('[data-refine-edge-area]') as HTMLDivElement;
    fireEvent.keyDown(overlay, { key: 'Escape' });

    expect(workflow.setArea).not.toHaveBeenCalled();
    expect(mark.getAttribute('aria-pressed')).toBe('false');
    expect(document.activeElement).toBe(mark);

    const clear = screen.getByRole('button', { name: COPY.clearArea });
    fireEvent.click(clear);
    expect(workflow.setArea).toHaveBeenCalledWith(view.token, null);
  });

  it('disables area controls while the selection review is not ready', () => {
    renderArea({ ready: false, area: { x: 40, y: 30, w: 120, h: 90 } });
    expect((screen.getByRole('button', { name: COPY.markArea }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: COPY.clearArea }) as HTMLButtonElement).disabled).toBe(true);
  });
});
