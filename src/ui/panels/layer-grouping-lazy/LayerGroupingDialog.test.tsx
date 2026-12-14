// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import { LayerGroupingDialog, type LayerGroupingDialogProps } from './LayerGroupingDialog';
import { LAYER_GROUPING_REVIEW_COPY as COPY } from './layerGroupingReviewCopy';
import { LAYER_GROUPING_WORKFLOW_COPY } from '@/ui/panels/layerGroupingWorkflowCopy';
import { buildGroupingReview } from './layerGroupingReviewModel';
import { createDocument } from '@/model/Document';
import { createAdjustmentLayer, createGroupLayer, createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { useLayerGroupingWorkflow } from '@/ui/panels/useLayerGroupingWorkflow';

function props(): LayerGroupingDialogProps {
  const layer = createRasterLayer({ id: 'technical-layer-id', name: 'Retouch', width: 10, height: 10 });
  const document = createDocument({ name: 'Photo', width: 10, height: 10, layers: [layer], activeLayerId: layer.id });
  return { review: buildGroupingReview(document, [layer.id]), reviewToken: {}, documentName: document.name, phase: 'ready',
    message: '', bindContent: vi.fn(), onPresent: () => true, onApply: vi.fn(), onRefresh: vi.fn(), onClose: vi.fn() };
}
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
it('leads with names and keeps identifiers and unchanged relationships behind closed Details', () => {
  const fixture = props();
  render(<LayerGroupingDialog {...fixture} />);
  expect((screen.getByRole('textbox', { name: COPY.name }) as HTMLInputElement).value).toBe(fixture.review.suggestedName);
  expect(screen.getAllByText('Retouch', { exact: true })[0]!.closest('details')).toBeNull();
  const details = screen.getByText(COPY.details).closest('details')!;
  expect(details.open).toBe(false);
  // Details adds facts; it does not list the selected layer a second time.
  expect(screen.getAllByText('Retouch', { exact: true })).toHaveLength(1);
  expect(screen.queryByText(/technical-layer-id/)).toBeNull();
  expect(screen.getByText(COPY.image('Photo')).closest('details')).toBe(details);
  expect(screen.getByText(COPY.unchanged).closest('details')).toBe(details);
  expect(screen.queryByText(COPY.consequences)).toBeNull();
  expect(fixture.onApply).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: COPY.apply }));
  expect(fixture.onApply).toHaveBeenCalledWith(fixture.review.suggestedName);
});
it('shows meaningful consequences before Details and keeps creation refused when review is invalid', () => {
  const fixture = props();
  render(<LayerGroupingDialog {...fixture} review={{ ...fixture.review, consequences: [{ id: 'adjustment', path: 'Tone', before: 'Backdrop', after: 'Parent group' }] }} />);
  expect(screen.getByText(COPY.consequences).closest('details')).toBeNull();
  expect(screen.getAllByText('Tone')[0]!.closest('details')).toBeNull();
  cleanup();
  render(<LayerGroupingDialog {...fixture} review={{ ...fixture.review, reason: COPY.invalid }} />);
  expect((screen.getByRole('button', { name: COPY.apply }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: COPY.apply }));
  expect(fixture.onApply).not.toHaveBeenCalled();
});
it('replaces only confirmed success with a compact visible result; uncertainty retains review', () => {
  const fixture = props(), message = LAYER_GROUPING_WORKFLOW_COPY.applied('Retouch group');
  const view = render(<LayerGroupingDialog {...fixture} />);
  screen.getByRole('button', { name: COPY.apply }).focus();
  view.rerender(<LayerGroupingDialog {...fixture} phase="applied" message={message} />);
  expect(screen.getByRole('status').textContent).toBe(message);
  expect(document.activeElement).toBe(screen.getAllByRole('button', { name: COPY.done })[1]);
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.queryByRole('button', { name: COPY.apply })).toBeNull();
  fireEvent.click(screen.getAllByRole('button', { name: COPY.done })[0]!);
  expect(fixture.onClose).toHaveBeenCalledOnce();
  view.rerender(<LayerGroupingDialog {...fixture} phase="uncertain" message={LAYER_GROUPING_WORKFLOW_COPY.uncertain} />);
  expect((screen.getByRole('textbox', { name: COPY.name }) as HTMLInputElement).disabled).toBe(true);
  expect(screen.getByRole('status').textContent).toBe(LAYER_GROUPING_WORKFLOW_COPY.uncertain);
  expect((screen.getByRole('button', { name: COPY.apply }) as HTMLButtonElement).disabled).toBe(true);
});
it('shows each layer of a product shot once across the whole dialog', () => {
  const size = { width: 40, height: 30 };
  const layers = [
    createRasterLayer({ id: 'bg', name: 'Backdrop photo', ...size }),
    createGroupLayer({ id: 'product', name: 'Product', ...size }),
    createRasterLayer({ id: 'shadow', name: 'Shadow', parentId: 'product', ...size }),
    createRasterLayer({ id: 'bottle', name: 'Bottle', parentId: 'product', ...size }),
    createAdjustmentLayer({ id: 'tone', name: 'Tone', parentId: 'product', clipToBelow: true, effects: [], ...size }),
    createRasterLayer({ id: 'label', name: 'Label', parentId: 'product', ...size }),
  ];
  const shot = createDocument({ name: 'Bottle shot', ...size, layers, activeLayerId: 'bottle' });
  const review = buildGroupingReview(shot, ['bottle']);
  render(<LayerGroupingDialog {...props()} documentName={shot.name} review={review} />);
  const dialog = document.querySelector('[data-layer-grouping-dialog]')!;
  const lines = [...dialog.querySelectorAll('p, h4')].map((node) => node.textContent ?? '');
  expect(lines.filter((line) => line === 'Product → Bottle')).toHaveLength(1);
  expect(lines.filter((line) => line === 'Product → Tone')).toHaveLength(1);
  const text = dialog.textContent ?? '';
  expect(text.split('Bottle').length - 1).toBe(3); // the layer row, Tone's before line, and the image name
  expect(text).toContain(COPY.above('Tone'));
  expect(text).toContain(COPY.below('Shadow'));
});
it('moves focus from a field or Apply that a non-ready phase disables to Refresh, and leaves enabled focus alone', () => {
  const fixture = props();
  const view = render(<LayerGroupingDialog {...fixture} />);
  const field = screen.getByRole('textbox', { name: COPY.name });
  field.focus();
  view.rerender(<LayerGroupingDialog {...fixture} phase="retired" message={LAYER_GROUPING_WORKFLOW_COPY.lostFocus} />);
  const active = document.activeElement as HTMLButtonElement;
  expect(active.disabled).toBe(false);
  expect(active.closest('[data-layer-grouping-dialog]')).not.toBeNull();
  expect(active).toBe(screen.getByRole('button', { name: COPY.refresh }));
  cleanup();
  const again = render(<LayerGroupingDialog {...fixture} />);
  screen.getByRole('button', { name: COPY.apply }).focus();
  again.rerender(<LayerGroupingDialog {...fixture} phase="uncertain" message={LAYER_GROUPING_WORKFLOW_COPY.uncertain} />);
  expect(document.activeElement).toBe(screen.getByRole('button', { name: COPY.refresh }));
  cleanup();
  // Focus on a control that stays enabled is the person's choice; the phase change does not move it.
  const third = render(<LayerGroupingDialog {...fixture} />);
  const close = screen.getAllByRole('button', { name: COPY.close })[0]!;
  close.focus();
  third.rerender(<LayerGroupingDialog {...fixture} phase="retired" message={LAYER_GROUPING_WORKFLOW_COPY.retired} />);
  expect(document.activeElement).toBe(screen.getAllByRole('button', { name: COPY.done })[0]);
});

function WorkflowHarness() {
  const panelRef = useRef<HTMLDivElement>(null);
  const workflow = useLayerGroupingWorkflow(panelRef, 'all', false);
  return <div ref={panelRef}>
    <button ref={workflow.launcherRef} type="button">launcher</button>
    <button onClick={() => { workflow.requestFromMenu(); workflow.onMenuCloseAutoFocus(new Event('close')); }} type="button">start</button>
    {workflow.presentation ? <div ref={workflow.bindContent}>
      <output data-phase={workflow.presentation.phase}>{workflow.presentation.message}</output>
    </div> : null}
  </div>;
}
async function startVisit() {
  vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
  const layer = createRasterLayer({ id: 'layer-a', name: 'Retouch', width: 10, height: 10 });
  const other = createRasterLayer({ id: 'layer-b', name: 'Backdrop', width: 10, height: 10 });
  useEditorStore.getState().setDocument(createDocument({ name: 'Photo', width: 10, height: 10, layers: [other, layer], activeLayerId: layer.id }));
  useEditorStore.setState({ hubOpen: false });
  render(<WorkflowHarness />);
  fireEvent.click(screen.getByRole('button', { name: 'start' }));
  const output = () => document.querySelector('output')!;
  await waitFor(() => expect(output().getAttribute('data-phase')).toBe('ready'));
  return output;
}
it('tells the person the editor lost focus when leaving the window retires the review, not that the selection changed', async () => {
  const output = await startVisit();
  act(() => { window.dispatchEvent(new Event('blur')); });
  expect(output().getAttribute('data-phase')).toBe('retired');
  expect(output().textContent).toBe(LAYER_GROUPING_WORKFLOW_COPY.lostFocus);
  expect(output().textContent).not.toBe(LAYER_GROUPING_WORKFLOW_COPY.retired);
});
it('keeps the selection-changed message for a real selection change', async () => {
  const output = await startVisit();
  act(() => { useEditorStore.setState({ selectedLayerIds: ['layer-b'] }); });
  expect(output().getAttribute('data-phase')).toBe('retired');
  expect(output().textContent).toBe(LAYER_GROUPING_WORKFLOW_COPY.retired);
});
it('uses the dialog header tile and subtitle, one filled primary, and keeps Details closed', () => {
  const fixture = props();
  render(<LayerGroupingDialog {...fixture} />);
  const dialog = screen.getByRole('dialog', { name: COPY.title });
  expect(dialog.getAttribute('aria-describedby')).toBeTruthy();
  expect(document.getElementById(dialog.getAttribute('aria-describedby')!)!.textContent).toBe(COPY.subtitle(1));
  expect(screen.queryByText('Name the group and check the layers to include.')).toBeNull();
  const filled = screen.getAllByRole('button').filter((button) => button.className.includes('bg-action'));
  expect(filled).toEqual([screen.getByRole('button', { name: COPY.apply })]);
  expect(screen.getByRole('button', { name: COPY.refresh }).className).not.toContain('border');
  expect((screen.getByText(COPY.details).closest('details') as HTMLDetailsElement).open).toBe(false);
});
