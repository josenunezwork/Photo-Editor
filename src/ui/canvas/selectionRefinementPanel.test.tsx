// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SelectionRefinementView, SelectionRefinementWorkflow } from '@/ui/canvas/hooks/useSelectionRefinementWorkflow';
import type { RefinementKind } from '@/lib/selection/refinementMask';
import { SELECTION_REFINEMENT_COPY as COPY } from './selectionRefinementCopy';
import { SelectionRefinementPanel } from './selection-refinement-lazy/SelectionRefinementPanel';
import { SelectionRefinementMount } from './SelectionRefinementMount';

vi.mock('./selection-refinement-lazy/SelectionRefinementPreview', () => ({ SelectionRefinementPreview: () => null }));
afterEach(cleanup);

function panelView(kind: RefinementKind, radius: number, extra: Partial<SelectionRefinementView> = {}) {
  return {
    id: 1, token: {}, decision: {}, kind, radii: { edge: 8, feather: 8, grow: 2, shrink: 2, border: 2, smooth: 2, [kind]: radius },
    source: null, preview: {}, previewBusy: false, applied: false, mode: 'overlay', name: 'Photo', width: 12, height: 10,
    bounds: { x: 1, y: 1, w: 7, h: 6 }, feather: 0, hasSelection: true, ready: true, message: null, ...extra,
  } as unknown as SelectionRefinementView;
}

function panelWorkflow(view?: SelectionRefinementView) {
  return { view, change: vi.fn(), apply: vi.fn(), review: vi.fn(), save: vi.fn(), mode: vi.fn(), focus: vi.fn(), close: vi.fn() } as unknown as SelectionRefinementWorkflow;
}

function renderPanel(kind: RefinementKind, radius: number, extra: Partial<SelectionRefinementView> = {}) {
  const view = panelView(kind, radius, extra);
  const workflow = panelWorkflow(view);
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
  it('keeps Apply on above 0 px, Refine Edge included', () => {
    for (const kind of ['grow', 'edge'] as const) {
      renderPanel(kind, 1);
      expect(screen.getByRole('button', { name: COPY.apply }).getAttribute('aria-disabled')).toBeNull();
      expect(screen.queryByText(COPY.zeroRadius)).toBeNull();
      expect(screen.queryByText(COPY.edgeZeroRadius)).toBeNull();
      cleanup();
    }
  });
  it('Refine Edge at 0 px turns Apply off with a plain reason; neither a click nor Enter applies', () => {
    const workflow = renderPanel('edge', 0);
    const apply = screen.getByRole('button', { name: COPY.apply });
    expect(apply.getAttribute('aria-disabled')).toBe('true');
    const reason = screen.getByText('Nothing to refine: raise Radius or change a setting.');
    expect(apply.getAttribute('aria-describedby')).toBe(reason.id);
    fireEvent.click(apply);
    fireEvent.keyDown(screen.getByRole('spinbutton', { name: COPY.radius }), { key: 'Enter' });
    fireEvent.keyDown(screen.getByRole('slider', { name: COPY.radius }), { key: 'Enter' });
    expect(workflow.apply).not.toHaveBeenCalled();
  });
  it('says nothing while the preview is ready, and one line that Apply points at while it is not', () => {
    renderPanel('grow', 8);
    expect(screen.queryByText('Live selection preview')).toBeNull();
    expect(screen.queryByText(COPY.current)).toBeNull();
    cleanup();
    for (const [extra, text] of [[{ previewBusy: true, preview: null }, COPY.previewBusy], [{ preview: null }, COPY.previewFailed]] as const) {
      renderPanel('grow', 8, extra);
      expect(screen.getByRole('button', { name: COPY.apply }).getAttribute('aria-describedby')).toBe(screen.getByText(text).id);
      cleanup();
    }
  });
  it('a retired visit shows its own message, not a preview failure', () => {
    renderPanel('grow', 8, { ready: false, preview: null, message: COPY.retired });
    expect(screen.getByRole('status').textContent).toBe(COPY.retired);
    expect(screen.queryByText(COPY.previewFailed)).toBeNull();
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
  it('Enter in the radius field applies the staged refinement once, like the Apply button', () => {
    const workflow = renderPanel('feather', 8);
    const radius = screen.getByRole('spinbutton', { name: COPY.radius });
    radius.focus();
    fireEvent.keyDown(radius, { key: 'Enter' });
    expect(workflow.apply).toHaveBeenCalledOnce();
  });
  it('Enter on the radius slider applies too', () => {
    const workflow = renderPanel('feather', 8);
    fireEvent.keyDown(screen.getByRole('slider', { name: COPY.radius }), { key: 'Enter' });
    expect(workflow.apply).toHaveBeenCalledOnce();
  });
  it('Enter does not apply while Apply is off, mid-preview, or after an apply', () => {
    for (const [kind, radius, extra] of [['grow', 0, {}], ['feather', 8, { previewBusy: true }], ['feather', 8, { applied: true }]] as const) {
      const workflow = renderPanel(kind, radius, extra);
      fireEvent.keyDown(screen.getByRole('spinbutton', { name: COPY.radius }), { key: 'Enter' });
      expect(workflow.apply).not.toHaveBeenCalled();
      expect(workflow.change).not.toHaveBeenCalled();
      cleanup();
    }
  });
});

describe('Refine Selection visit', () => {
  it('opens with the Radius field focused and Escape there closes the visit', async () => {
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    const view = panelView('feather', 8);
    const workflow = panelWorkflow(view);
    render(<div id="canvas-workspace"><SelectionRefinementMount workflow={workflow} /></div>);
    const radius = await screen.findByRole('spinbutton', { name: COPY.radius });
    await waitFor(() => expect(workflow.focus).toHaveBeenLastCalledWith(view.token, radius));
    fireEvent.keyDown(radius, { key: 'Escape' });
    expect(workflow.close).toHaveBeenCalledWith(view.token);
    vi.unstubAllGlobals();
  });
});
