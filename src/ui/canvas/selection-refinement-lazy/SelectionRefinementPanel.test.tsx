// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createSelectionFromMask } from '@/model/Selection';
import { REFINEMENT_START_RADII } from '@/lib/selection/refinementStartRadii';
import type { SelectionRefinementView, SelectionRefinementWorkflow } from '@/ui/canvas/hooks/useSelectionRefinementWorkflow';
import { SELECTION_REFINEMENT_COPY as COPY } from '@/ui/canvas/selectionRefinementCopy';

vi.mock('./SelectionRefinementPreview', () => ({ SelectionRefinementPreview: () => null }));
import { SelectionRefinementPanel } from './SelectionRefinementPanel';

afterEach(cleanup);

const preview = createSelectionFromMask(4, 4, new Float32Array(16).fill(1));
const updating: SelectionRefinementView = {
  id: 1, token: {}, decision: {}, kind: 'feather', radii: { ...REFINEMENT_START_RADII, feather: 12 }, source: preview, preview: null,
  previewBusy: true, applied: false, mode: 'overlay', name: 'photo', width: 4, height: 4, bounds: null, feather: 0, hasSelection: true,
  ready: true, message: null,
};
const settled: SelectionRefinementView = { ...updating, preview, previewBusy: false };

function press() {
  const workflow = { apply: vi.fn(), change: vi.fn(), close: vi.fn(), mode: vi.fn(), save: vi.fn() };
  const show = (view: SelectionRefinementView) => <SelectionRefinementPanel workflow={workflow as unknown as SelectionRefinementWorkflow} view={view} />;
  const { rerender } = render(show(updating));
  fireEvent.keyDown(screen.getByRole('spinbutton', { name: COPY.radius }), { key: 'Enter' });
  expect(workflow.apply).not.toHaveBeenCalled();
  return { apply: workflow.apply, then: (view: SelectionRefinementView) => rerender(show(view)) };
}

it('applies once the preview is there when Enter was pressed before it', () => {
  const { apply, then } = press();
  then(settled);
  then({ ...settled });
  expect(apply).toHaveBeenCalledOnce();
});

it('forgets the press when the radius was changed in the meantime', () => {
  const { apply, then } = press();
  then({ ...updating, radii: { ...updating.radii, feather: 30 } });
  then({ ...settled, radii: { ...settled.radii, feather: 12 } });
  expect(apply).not.toHaveBeenCalled();
});
