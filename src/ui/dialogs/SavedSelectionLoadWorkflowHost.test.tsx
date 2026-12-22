// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createSelectionFromMask } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';
import { SAVED_SELECTION_DIALOG_COPY } from './savedSelectionDialogCopy';
import { SAVED_SELECTION_LOAD_WORKFLOW_COPY as HOST_COPY } from './savedSelectionLoadWorkflowCopy';
import { SAVED_SELECTION_LOAD_REVIEW_COPY as REVIEW_COPY } from './saved-selection-reuse-lazy/savedSelectionLoadReviewCopy';
import { SavedSelectionLoadWorkflowHost } from './SavedSelectionLoadWorkflowHost';

const DOCUMENT_ID = 'load-host-doc';

function saveSyntheticSelection(name: string, x0: number, y0: number) {
  const store = useEditorStore.getState();
  const data = new Float32Array(12 * 8);
  for (let y = y0; y < y0 + 3; y += 1) {
    for (let x = x0; x < x0 + 4; x += 1) {
      data[y * 12 + x] = 1;
    }
  }
  store.setSelectionDirect(createSelectionFromMask(12, 8, data));
  expect(useEditorStore.getState().saveActiveSelection(name)).toBe('saved');
}

beforeEach(() => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (this: HTMLElement) {
    return (this.isConnected && !this.closest('[hidden], [inert]') ? [new DOMRect(0, 0, 800, 600)] : []) as unknown as DOMRectList;
  });
  const canvas = document.createElement('div');
  canvas.id = 'canvas-workspace';
  document.body.append(canvas);
  useEditorStore.setState({ hubOpen: false, savedSelections: {} });
  useEditorStore.getState().setDocument(createDocument({ height: 8, id: DOCUMENT_ID, name: 'studio-vase-blue', width: 12 }));
});

afterEach(() => {
  cleanup();
  document.getElementById('canvas-workspace')?.remove();
  vi.restoreAllMocks();
  useEditorStore.getState().openSavedSelectionDialog(null);
  useEditorStore.setState({ savedSelections: {} });
  useEditorStore.getState().setDocument(null);
});

describe('SavedSelectionLoadWorkflowHost', () => {
  it('renders dialogParts header tile, subtitle, and pinned footer while preserving focus and native Apply', async () => {
    saveSyntheticSelection('Product Silhouette', 2, 2);
    useEditorStore.getState().setSelectionDirect(null);
    useEditorStore.getState().openSavedSelectionDialog('load');

    render(
      <TooltipProvider>
        <SavedSelectionLoadWorkflowHost compact={<div>compact</div>} />
      </TooltipProvider>,
    );

    const dialog = screen.getByRole('dialog');
    expect(dialog.querySelector('[data-dialog-icon-tile="tool"]')).toBeTruthy();
    expect(screen.getByText('studio-vase-blue · 12 × 8')).toBeTruthy();

    const applyButton = await screen.findByRole('button', { name: REVIEW_COPY.apply });
    const doneButton = screen.getByRole('button', { name: HOST_COPY.done });
    const footerBand = doneButton.closest('.bg-dialog-footer');

    expect(footerBand).toBeTruthy();
    expect(applyButton.closest('.bg-dialog-footer')).toBe(footerBand);
    expect(doneButton.closest('[data-saved-selection-load-review]')).toBeTruthy();
    expect(doneButton.className).not.toContain('bg-action');
    expect(applyButton.className).toContain('bg-action');
    expect(applyButton.className).toContain('text-on-action');

    // Enter loads: the loading dialog's focus on Done moves to Apply when it arrives.
    await waitFor(() => expect(document.activeElement).toBe(applyButton));

    // Focusing and clicking Apply in the pinned footer must not retire the visit.
    applyButton.focus();
    fireEvent.click(applyButton);

    await waitFor(() => {
      expect(screen.getByText(/Apply 1: “Product Silhouette” changed the selection\./u)).toBeTruthy();
    });
    expect(useEditorStore.getState().document?.selection?.bounds).toEqual({ x: 2, y: 2, w: 4, h: 3 });
    expect(screen.getByRole('button', { name: REVIEW_COPY.apply })).toBeTruthy();
  });

  it('promotes Done to the sole filled primary button when nothing is stored', async () => {
    useEditorStore.getState().openSavedSelectionDialog('load');

    render(
      <TooltipProvider>
        <SavedSelectionLoadWorkflowHost compact={<div>compact</div>} />
      </TooltipProvider>,
    );

    expect(await screen.findByText(SAVED_SELECTION_DIALOG_COPY.empty)).toBeTruthy();
    const doneButton = screen.getByRole('button', { name: HOST_COPY.done });
    expect(doneButton.className).toContain('bg-action');
    expect(doneButton.className).toContain('text-on-action');
    expect(screen.queryByRole('button', { name: REVIEW_COPY.apply })).toBeNull();
  });
});
