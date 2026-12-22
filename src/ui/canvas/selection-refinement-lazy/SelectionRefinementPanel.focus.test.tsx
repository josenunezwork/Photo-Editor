// @vitest-environment jsdom
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import type { SelectionRefinementView, SelectionRefinementWorkflow } from '@/ui/canvas/hooks/useSelectionRefinementWorkflow';
import { SELECTION_REFINEMENT_COPY as COPY } from '@/ui/canvas/selectionRefinementCopy';
import { SelectionRefinementPanel } from './SelectionRefinementPanel';

vi.mock('./SelectionRefinementPreview', () => ({ SelectionRefinementPreview: () => null }));
afterEach(cleanup);

const BASE = {
  id: 1, token: {}, decision: {}, kind: 'grow', radii: { edge: 8, feather: 8, grow: 4, shrink: 2, border: 2, smooth: 2 },
  source: null, preview: {}, previewBusy: false, applied: false, mode: 'overlay', name: 'Photo', width: 12, height: 10,
  bounds: { x: 1, y: 1, w: 7, h: 6 }, feather: 0, hasSelection: true, ready: true, message: null,
} as unknown as SelectionRefinementView;

/** Mirrors the workflow: `change` publishes `preview: null, previewBusy: true, applied: false`. */
function renderLive(initial: Partial<SelectionRefinementView>) {
  let setView = null as ((view: SelectionRefinementView) => void) | null;
  const workflow = { change: vi.fn(), apply: vi.fn(), review: vi.fn(), save: vi.fn(), mode: vi.fn(), close: vi.fn() };
  function Host() {
    const [view, set] = useState<SelectionRefinementView>({ ...BASE, ...initial });
    setView = set;
    return <SelectionRefinementPanel workflow={workflow as unknown as SelectionRefinementWorkflow} view={view} />;
  }
  render(<Host />);
  return { workflow, publish: (next: Partial<SelectionRefinementView>) => act(() => setView!({ ...BASE, ...initial, ...next })) };
}

it('Repeat keeps focus while the new preview is prepared, and says why it is off', () => {
  const { workflow, publish } = renderLive({ applied: true });
  workflow.change.mockImplementation(() => publish({ preview: null, previewBusy: true, applied: false }));
  const again = screen.getByRole('button', { name: COPY.repeat }) as HTMLButtonElement;
  again.focus();
  fireEvent.click(again);
  expect(workflow.change).toHaveBeenCalledTimes(1);
  const apply = screen.getByRole('button', { name: COPY.apply }) as HTMLButtonElement;
  expect(apply).toBe(again);
  expect(document.activeElement).toBe(apply);
  expect(apply.disabled).toBe(false);
  expect(apply.getAttribute('aria-disabled')).toBe('true');
  expect(document.getElementById(apply.getAttribute('aria-describedby') ?? '')?.textContent).toBe(COPY.previewBusy);
  fireEvent.click(apply);
  expect(workflow.apply).not.toHaveBeenCalled();
  publish({ preview: null, previewBusy: false, applied: false });
  expect(document.getElementById(apply.getAttribute('aria-describedby') ?? '')?.textContent).toBe(COPY.previewFailed);
  publish({ applied: false });
  expect(apply.getAttribute('aria-disabled')).toBeNull();
  expect(apply.getAttribute('aria-describedby')).toBeNull();
  fireEvent.click(apply);
  expect(workflow.apply).toHaveBeenCalledTimes(1);
});

it('Save keeps focus when the selection goes empty and names the reason', () => {
  const { workflow, publish } = renderLive({});
  const save = screen.getByRole('button', { name: COPY.save }) as HTMLButtonElement;
  save.focus();
  publish({ bounds: null });
  expect(document.activeElement).toBe(save);
  expect(save.disabled).toBe(false);
  expect(save.getAttribute('aria-disabled')).toBe('true');
  expect(document.getElementById(save.getAttribute('aria-describedby') ?? '')?.textContent).toBe(COPY.saveEmpty);
  fireEvent.click(save);
  expect(workflow.save).not.toHaveBeenCalled();
  publish({ ready: false });
  expect(document.getElementById(save.getAttribute('aria-describedby') ?? '')?.textContent).toBe(COPY.saveReview);
  publish({});
  expect(save.getAttribute('aria-disabled')).toBeNull();
  fireEvent.click(save);
  expect(workflow.save).toHaveBeenCalledTimes(1);
});

it('uses one filled primary action on the right, a quiet secondary Save, and borderless segmented modes', () => {
  renderLive({});
  const apply = screen.getByRole('button', { name: COPY.apply });
  const save = screen.getByRole('button', { name: COPY.save });
  expect(save.textContent).toBe('Save Selection\u2026');
  expect(save.textContent).not.toContain('...');
  expect(apply.className).toContain('bg-action');
  expect(save.className).not.toContain('bg-action');
  expect(save.className).not.toContain('border-border');
  const group = screen.getByRole('group', { name: COPY.operation });
  for (const btn of group.querySelectorAll('button')) {
    expect(btn.className).not.toContain('bg-input');
    expect(btn.className).not.toMatch(/(?<![\w-])border(?![\w-])/);
    expect(btn.classList).toContain('btn-segment');
  }
});

it('keeps strictly one primary button and no legacy bg-input buttons in Refine Edge mode', () => {
  renderLive({ kind: 'edge', area: { x: 1, y: 1, w: 4, h: 4 } });
  const buttons = screen.getAllByRole('button');
  const primaries = buttons.filter((btn) => btn.className.includes('bg-action'));
  expect(primaries).toHaveLength(1);
  expect(primaries[0]?.textContent).toBe(COPY.apply);
  for (const btn of buttons) {
    expect(btn.className).not.toContain('bg-input');
    expect(btn.className).not.toContain('border-border');
  }
});

it('says a failed preview once and stays quiet while the preview is current', () => {
  const { publish } = renderLive({});
  expect(screen.queryByText(COPY.previewBusy)).toBeNull();
  expect(screen.getByRole('status').textContent).toBe('');
  publish({ previewBusy: true });
  expect(screen.getByText(COPY.previewBusy)).toBeTruthy();
  publish({ preview: null, message: COPY.previewFailed });
  expect(screen.getAllByText(COPY.previewFailed)).toHaveLength(1);
});

it('after an apply, Done is the one primary action and closes the panel; Repeat is quiet', () => {
  const { workflow, publish } = renderLive({ applied: true });
  const primaries = screen.getAllByRole('button').filter((button) => button.className.split(' ').includes('bg-action'));
  expect(primaries.map((button) => button.textContent)).toEqual([COPY.done]);
  fireEvent.click(primaries[0]!);
  expect(workflow.close).toHaveBeenCalledExactlyOnceWith(BASE.token);
  publish({ applied: false });
  expect(screen.queryByRole('button', { name: COPY.done })).toBeNull();
});
