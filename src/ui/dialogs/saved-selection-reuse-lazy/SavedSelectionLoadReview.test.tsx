// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { SavedSelection } from '@/model/SavedSelection';
import type { SavedSelectionDialogRequest } from '@/state/slices/selectionSlices';
import { TooltipProvider } from '@/ui/primitives';
import { SAVED_SELECTION_DIALOG_COPY } from '@/ui/dialogs/savedSelectionDialogCopy';
import { SAVED_SELECTION_LOAD_REVIEW_COPY as COPY } from './savedSelectionLoadReviewCopy';
import type { LoadView } from './savedSelectionLoadReviewModel';

const workflow = vi.hoisted(() => ({
  view: null as LoadView | null,
  change: vi.fn(),
  review: vi.fn(),
  apply: vi.fn(),
}));

vi.mock('./useSavedSelectionLoadWorkflow', () => ({
  useSavedSelectionLoadWorkflow: () => ({
    view: workflow.view,
    change: workflow.change,
    review: workflow.review,
    apply: workflow.apply,
  }),
}));

const { SavedSelectionLoadReview } = await import('./SavedSelectionLoadReview');

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const silhouette: SavedSelection = {
  id: 'sel-1',
  name: 'Product Silhouette',
  width: 960,
  height: 720,
  bounds: { x: 220, y: 90, w: 518, h: 540 },
  feather: 2,
  encoding: 'rle8',
  data: new Uint8Array([255, 255]),
};

const fullFrame: SavedSelection = {
  id: 'sel-2',
  name: 'Full Frame',
  width: 960,
  height: 720,
  bounds: { x: 0, y: 0, w: 960, h: 720 },
  feather: 0,
  encoding: 'rle8',
  data: new Uint8Array([255, 255]),
};

function makeRequest(entries: SavedSelection[] = [silhouette, fullFrame]): SavedSelectionDialogRequest {
  return {
    token: {},
    mode: 'load',
    documentId: 'doc-1',
    documentReplacementEpoch: 0,
    document: new WeakRef({} as never),
    entries: new WeakRef(entries),
  };
}

function makeView(patch: Partial<LoadView> = {}): LoadView {
  return {
    decision: { token: 1 },
    rows: [
      { id: 'sel-1', name: 'Product Silhouette', slot: 1, label: 'Slot 1 · Product Silhouette — 518 × 540 · RLE · 2 KB' },
      { id: 'sel-2', name: 'Full Frame', slot: 2, label: 'Slot 2 · Full Frame — 960 × 720 · RLE · 5 KB' },
    ],
    sourceId: 'sel-1',
    mode: 'replace',
    invert: false,
    ready: true,
    message: null,
    applyOutcome: null,
    documentName: 'studio-vase-blue',
    hasSelection: true,
    bounds: { x: 0, y: 0, w: 960, h: 720 },
    ...patch,
  };
}

function renderReview(nextView: LoadView, entries: SavedSelection[] = [silhouette, fullFrame]) {
  workflow.view = nextView;
  const actions = document.createElement('div');
  document.body.append(actions);
  const rendered = render(
    <TooltipProvider>
      <SavedSelectionLoadReview
        actions={actions}
        admit={() => true}
        renewed={vi.fn()}
        request={makeRequest(entries)}
        surfaceRef={createRef<HTMLElement>()}
      />
    </TooltipProvider>,
  );
  return { ...rendered, actions };
}

describe('SavedSelectionLoadReview', () => {
  it('shows a preview card with clean single-line source labels and moves RLE/slot/Undo prose into Details for support', () => {
    const { actions } = renderReview(makeView());
    try {
      const card = document.querySelector('[data-saved-selection-preview-card="true"]')!;
      expect(card).toBeTruthy();
      expect(card.className).toContain('bg-control-fill');
      expect(card.className).not.toContain('bg-input');
      expect(within(card as HTMLElement).getByRole('img', { name: COPY.previewAlt('Product Silhouette', false) })).toBeTruthy();
      expect(card.textContent).toContain('Product Silhouette');
      expect(card.textContent).toContain('518 × 540 px · Feather 2 px');
      expect(card.textContent).toContain('Current selection · 960 × 720 px');

      const trigger = screen.getByRole('combobox', { name: COPY.sourceLabel });
      expect(trigger.textContent).toBe('Product Silhouette · 518 × 540');
      expect(trigger.textContent).not.toMatch(/Slot |RLE|KB/u);

      const details = screen.getByText(COPY.detailsSummary).closest('details')!;
      expect(details.open).toBe(false);
      expect(within(details).getByText('Slot 1')).toBeTruthy();
      expect(within(details).getByText(/518 × 540 · RLE · 1 KB/u)).toBeTruthy();
      expect(within(details).getByText('960 × 720 px at (0, 0)')).toBeTruthy();
      expect(within(details).getByText(/address this as slot 1\./u)).toBeTruthy();
      expect(within(details).getByText(SAVED_SELECTION_DIALOG_COPY.continuingLoadDescription)).toBeTruthy();

      const applyButton = within(actions).getByRole('button', { name: COPY.apply });
      fireEvent.click(applyButton);
      expect(workflow.apply).toHaveBeenCalledWith(workflow.view!.decision);
    } finally {
      actions.remove();
    }
  });

  it('reflects inverted preview state visually and fires change on checkbox toggle', () => {
    const { actions } = renderReview(makeView({ invert: true }));
    try {
      const card = document.querySelector('[data-saved-selection-preview-card="true"]') as HTMLElement;
      expect(within(card).getByText(COPY.invertedBadge)).toBeTruthy();
      expect(within(card).getByRole('img', { name: COPY.previewAlt('Product Silhouette', true) })).toBeTruthy();
      expect(card.querySelector('path[fill-rule="evenodd"]')).toBeTruthy();

      const checkbox = screen.getByRole('checkbox', { name: COPY.invert });
      fireEvent.click(checkbox);
      expect(workflow.change).toHaveBeenCalledWith({ invert: false });
    } finally {
      actions.remove();
    }
  });

  it('renders DialogEmptyState with no Apply button when nothing is stored', () => {
    const { actions } = renderReview(makeView({ rows: [], sourceId: '' }), []);
    try {
      expect(screen.getByText(SAVED_SELECTION_DIALOG_COPY.empty)).toBeTruthy();
      expect(screen.queryByRole('combobox', { name: COPY.sourceLabel })).toBeNull();
      expect(screen.queryByText(COPY.detailsSummary)).toBeNull();
      expect(within(actions).queryByRole('button', { name: COPY.apply })).toBeNull();
    } finally {
      actions.remove();
    }
  });

  it('renders Review Current Source in the footer actions and warn status when retired', () => {
    const { actions } = renderReview(makeView({ ready: false, message: COPY.retired }));
    try {
      const status = screen.getByRole('status');
      expect(status.className).toContain('bg-warn-surface');
      expect(status.textContent).toContain(COPY.retired);

      const reviewButton = within(actions).getByRole('button', { name: COPY.review });
      fireEvent.click(reviewButton);
      expect(workflow.review).toHaveBeenCalledTimes(1);
    } finally {
      actions.remove();
    }
  });
});
