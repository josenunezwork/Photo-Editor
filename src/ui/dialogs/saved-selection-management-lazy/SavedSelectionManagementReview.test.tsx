// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import type { SavedSelectionDialogRequest } from '@/state/slices/selectionSlices';
import { TooltipProvider } from '@/ui/primitives';
import { BUTTON_DANGER_GHOST } from '@/ui/primitives/buttonStyles';
import { DIALOG_ACTION_HEIGHT_CLASS } from '@/ui/primitives/dialogLayout';
import type { ManagementView } from './savedSelectionManagementModel';
import { SAVED_SELECTION_MANAGEMENT_COPY as COPY, managementDeletePreview, managementRowLabel, managementRowSummary } from './savedSelectionManagementCopy';

const workflow = vi.hoisted(() => ({ view: null as ManagementView | null, change: vi.fn(), review: vi.fn(), apply: vi.fn() }));
vi.mock('./useSavedSelectionManagementWorkflow', () => ({
  useSavedSelectionManagementWorkflow: () => ({ view: workflow.view, change: workflow.change, review: workflow.review, apply: workflow.apply }),
}));
const { SavedSelectionManagementReview } = await import('./SavedSelectionManagementReview');

afterEach(() => { cleanup(); vi.clearAllMocks(); });

const row = (slot: number, name: string) => ({ id: 'id-' + slot.toString(), name, slot, label: managementRowLabel(slot, name, '1600 × 1067 · RLE · 13 KB') });
function view(patch: Partial<ManagementView> = {}): ManagementView {
  return { decision: {}, rows: [row(1, 'Sky'), row(2, 'Product')], selectedId: 'id-1', name: 'Sky', composing: false, deleting: false,
    ready: true, message: null, outcome: null, documentName: 'scene', ...patch };
}
function show(next: ManagementView) {
  workflow.view = next;
  return render(<TooltipProvider><SavedSelectionManagementReview admit={() => true} renewed={vi.fn()}
    request={{} as SavedSelectionDialogRequest} surfaceRef={createRef<HTMLElement>()} /></TooltipProvider>);
}

it('shows each stored selection as a card and keeps its full label for screen readers', () => {
  show(view());
  expect(managementRowSummary(row(1, 'Sky'))).toBe('1600 × 1067 · RLE · 13 KB');
  expect(screen.getByText('Sky', { selector: 'span' })).toBeTruthy();
  expect(screen.getByText(row(2, 'Product').label).className).toContain('sr-only');
  expect(document.querySelectorAll('[data-management-row-current]')).toHaveLength(1);
  expect(screen.getByRole('combobox', { name: COPY.source })).toBeTruthy();
  expect(screen.queryByRole('combobox', { name: COPY.source })?.tagName).not.toBe('SELECT');
});

it('keeps the rename and delete consequences reachable behind How it works and on the controls', () => {
  show(view());
  const details = screen.getByText(COPY.howItWorks).closest('details')!;
  expect(details.open).toBe(false);
  expect(details.textContent).toContain(COPY.renamePreservation);
  expect(details.textContent).toContain(COPY.deletePreservation);
  const review = document.getElementById('saved-selection-management-name-review')!;
  expect(review.textContent).toContain(COPY.renamePreservation);
  expect(screen.getByRole('textbox', { name: COPY.name }).getAttribute('aria-describedby')).toBe('saved-selection-management-name-review');
  cleanup();
  show(view({ deleting: true }));
  const confirm = screen.getByRole('button', { name: COPY.delete });
  expect(document.getElementById(confirm.getAttribute('aria-describedby')!)!.textContent).toBe(COPY.deletePreservation);
  expect(screen.getByRole('heading', { name: managementDeletePreview(1, 'Sky') })).toBeTruthy();
  expect(screen.getByRole('list', { name: COPY.deleteFactsLabel }).querySelectorAll('li')).toHaveLength(COPY.deleteFacts.length);
  fireEvent.click(confirm);
  expect(workflow.apply).toHaveBeenCalledWith('delete', expect.anything());
});

it('draws Review Delete… as the footer danger ghost at the left, red at rest', () => {
  show(view());
  expect(screen.getByRole('button', { name: COPY.deleteReview }).className).toBe(`${BUTTON_DANGER_GHOST} ${DIALOG_ACTION_HEIGHT_CLASS} mr-auto`);
});

it('shows an empty state instead of a sentence in a well', () => {
  show(view({ rows: [], selectedId: '' }));
  expect(screen.getByText(COPY.empty)).toBeTruthy();
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.queryByText(COPY.howItWorks)).toBeNull();
});
