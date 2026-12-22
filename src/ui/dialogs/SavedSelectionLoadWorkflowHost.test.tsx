// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';
import { SAVED_SELECTION_DIALOG_COPY } from './savedSelectionDialogCopy';
import { SAVED_SELECTION_LOAD_WORKFLOW_COPY as HOST_COPY } from './savedSelectionLoadWorkflowCopy';
import { SAVED_SELECTION_LOAD_REVIEW_COPY as REVIEW_COPY } from './saved-selection-reuse-lazy/savedSelectionLoadReviewCopy';
import { SavedSelectionLoadWorkflowHost } from './SavedSelectionLoadWorkflowHost';

const DOCUMENT_ID = 'load-host-doc';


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
