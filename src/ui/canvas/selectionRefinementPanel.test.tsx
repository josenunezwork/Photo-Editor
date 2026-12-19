// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SelectionRefinementView, SelectionRefinementWorkflow } from '@/ui/canvas/hooks/useSelectionRefinementWorkflow';
import type { RefinementKind } from '@/lib/selection/refinementMask';
import { SELECTION_REFINEMENT_COPY as COPY } from './selectionRefinementCopy';
import { SelectionRefinementPanel } from './selection-refinement-lazy/SelectionRefinementPanel';

vi.mock('./selection-refinement-lazy/SelectionRefinementPreview', () => ({ SelectionRefinementPreview: () => null }));
afterEach(cleanup);

function renderPanel(kind: RefinementKind, radius: number, extra: Partial<SelectionRefinementView> = {}) {
  const workflow = { change: vi.fn(), apply: vi.fn(), review: vi.fn(), save: vi.fn(), mode: vi.fn() } as unknown as SelectionRefinementWorkflow;
  const view = {
    id: 1, token: {}, decision: {}, kind, radii: { edge: 8, feather: 8, grow: 2, shrink: 2, border: 2, smooth: 2, [kind]: radius },
    source: null, preview: {}, previewBusy: false, applied: false, mode: 'overlay', name: 'Photo', width: 12, height: 10,
    bounds: { x: 1, y: 1, w: 7, h: 6 }, feather: 0, hasSelection: true, ready: true, message: null, ...extra,
  } as unknown as SelectionRefinementView;
  render(<SelectionRefinementPanel workflow={workflow} view={view} />);
  return workflow;
}

describe('Refine Selection panel', () => {
  it('a radius above the glyph span steps from its real value, never from the span', () => {
    const workflow = renderPanel('grow', 200);
    const slider = screen.getByRole('slider', { name: COPY.radius });
    expect(slider.getAttribute('aria-valuenow')).toBe('200');
    fireEvent.keyDown(slider, { key: 'ArrowUp' });
    expect(workflow.change).toHaveBeenLastCalledWith(expect.anything(), 'grow', 201);
    fireEvent.keyUp(slider, { key: 'ArrowUp' });
    fireEvent.keyDown(slider, { key: 'ArrowDown' });
    expect(workflow.change).toHaveBeenLastCalledWith(expect.anything(), 'grow', 199);
  });
  it('draws the radius as a blur glyph that keeps its slider name, range and keyboard step', () => {
    const workflow = renderPanel('grow', 8);
    const slider = screen.getByRole('slider', { name: COPY.radius });
    expect(slider.closest('[data-radius-glyph="blur"]')).not.toBeNull();
    expect([slider.getAttribute('aria-valuemin'), slider.getAttribute('aria-valuemax'), slider.getAttribute('aria-valuenow')]).toEqual(['0', '50', '8']);
    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    expect(workflow.change).toHaveBeenLastCalledWith(expect.anything(), 'grow', 9);
    fireEvent.keyDown(slider, { key: 'Escape' });
    expect(workflow.change).toHaveBeenLastCalledWith(expect.anything(), 'grow', 8);
  });
  for (const kind of ['grow', 'shrink', 'feather', 'border', 'smooth'] as const) {
    it(`${kind} at 0 px turns Apply off with a visible reason and never applies`, () => {
      const workflow = renderPanel(kind, 0);
      const apply = screen.getByRole('button', { name: COPY.apply }) as HTMLButtonElement;
      expect(apply.getAttribute('aria-disabled')).toBe('true');
      const reason = screen.getByText(COPY.zeroRadius);
      expect(apply.getAttribute('aria-describedby')).toBe(reason.id);
      fireEvent.click(apply);
      expect(workflow.apply).not.toHaveBeenCalled();
    });
  }
  it('keeps Apply on above 0 px and for Refine Edge at 0 px', () => {
    renderPanel('grow', 1);
    expect(screen.getByRole('button', { name: COPY.apply }).getAttribute('aria-disabled')).toBeNull();
    expect(screen.queryByText(COPY.zeroRadius)).toBeNull();
    cleanup();
    renderPanel('edge', 0);
    expect(screen.getByRole('button', { name: COPY.apply }).getAttribute('aria-disabled')).toBeNull();
  });
  it('keeps Preview Again on after an apply at 0 px', () => {
    renderPanel('grow', 0, { applied: true });
    expect(screen.getByRole('button', { name: COPY.previewAgain }).getAttribute('aria-disabled')).toBeNull();
  });
  it('marks only the chosen adjustment, with the pressed style the theme honours', () => {
    renderPanel('shrink', 2);
    const group = screen.getByRole('group', { name: COPY.operation });
    const pressed = Array.from(group.querySelectorAll('button[aria-pressed="true"]'));
    expect(pressed.map((node) => node.textContent)).toEqual([COPY.operations.shrink]);
    for (const node of group.querySelectorAll('button')) {
      expect(node.className).toContain('aria-pressed:bg-elevated');
      expect(node.className).toContain('aria-pressed:shadow-[0_1px_2px_rgba(0,0,0,0.2),0_0_0_0.5px_rgba(0,0,0,0.1)]');
    }
  });
});
