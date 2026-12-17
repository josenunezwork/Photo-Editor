// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { photoshopSupportCopy } from '@/lib/project/photoshopCopy';
import type { LayeredExportAction } from '@/lib/project/layeredExportWorkflow';
import { LayeredExportDialog } from './LayeredExportDialog';
import { LAYERED_EXPORT_DIALOG_COPY as COPY } from './layeredExportCopy';

const mocks = vi.hoisted(() => ({
  exportOpenRaster: vi.fn<LayeredExportAction>(),
  exportFlattenedOpenRaster: vi.fn<LayeredExportAction>(),
  exportPhotoshop: vi.fn<LayeredExportAction>(),
}));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({
  useCanvasActions: () => ({
    exportOpenRaster: mocks.exportOpenRaster,
    exportFlattenedOpenRaster: mocks.exportFlattenedOpenRaster,
    exportPhotoshop: mocks.exportPhotoshop,
  }),
}));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  useEditorStore.setState({ document: null });
});

describe('Photoshop export support recovery', () => {
  it('keeps Retry inside the modal and starts a fresh reviewed attempt', async () => {
    mocks.exportPhotoshop.mockResolvedValueOnce({ status: 'not-requested', reason: photoshopSupportCopy.unavailable });
    mocks.exportPhotoshop.mockImplementationOnce(async (name, options) => {
      await options!.reviewPrepared!({ documentId: 'source', documentName: 'Portrait', documentRevision: 0,
        mode: 'photoshop', fileName: `${name}.psd`, width: 8, height: 8, bytes: 100, fidelity: 'full', warnings: [] });
      return { status: 'discarded' };
    });
    render(<TooltipProvider><LayeredExportDialog request={{ mode: 'photoshop', fileName: 'Portrait' }} onClose={vi.fn()} /></TooltipProvider>);
    const dialog = within(screen.getByRole('dialog', { name: COPY.title }));
    fireEvent.click(dialog.getByRole('button', { name: COPY.prepare }));
    await waitFor(() => expect(dialog.getByRole('alert').textContent).toBe(photoshopSupportCopy.unavailable));
    fireEvent.click(dialog.getByRole('button', { name: photoshopSupportCopy.retry }));
    await waitFor(() => expect(dialog.getByRole('status').textContent).toBe(COPY.ready));
    expect(mocks.exportPhotoshop).toHaveBeenCalledTimes(2);
    const first = mocks.exportPhotoshop.mock.calls[0]![1]!;
    const second = mocks.exportPhotoshop.mock.calls[1]![1]!;
    expect(first.reviewPrepared).not.toBe(second.reviewPrepared);
    expect(dialog.getByRole('button', { name: COPY.download })).toBeTruthy();
    fireEvent.click(dialog.getByRole('button', { name: COPY.discard }));
  });
});

describe('LayeredExportDialog dialogParts redesign', () => {
  it('renders header icon tile, document subtitle, format choice cards, and pinned footer with no legacy bg-input wells', () => {
    const doc = createBlankDocument(960, 720, 'studio-vase-blue');
    useEditorStore.setState({ document: doc });

    render(
      <TooltipProvider>
        <LayeredExportDialog request={{ mode: 'photoshop', fileName: 'studio-vase-blue' }} onClose={vi.fn()} />
      </TooltipProvider>,
    );

    const dialogEl = screen.getByRole('dialog', { name: COPY.title });
    const dialog = within(dialogEl);

    expect(dialogEl.querySelector('[data-dialog-icon-tile="tool"]')).toBeTruthy();
    expect(dialog.getByText('studio-vase-blue · 1 layer · 960 × 720')).toBeTruthy();
    expect(dialogEl.querySelector('.bg-input')).toBeNull();

    const formatGroup = dialog.getByRole('radiogroup', { name: COPY.format });
    const radios = within(formatGroup).getAllByRole('radio');
    expect(radios).toHaveLength(3);
    expect(within(formatGroup).getByRole('radio', { name: /Photoshop \(\.psd\)/ }).getAttribute('aria-checked')).toBe('true');

    const cancel = dialog.getByRole('button', { name: COPY.cancel });
    const prepare = dialog.getByRole('button', { name: COPY.prepare });
    expect(cancel.className).toContain(DIALOG_CANCEL_BUTTON_CLASS);
    expect(prepare.className).toContain(DIALOG_SUBMIT_BUTTON_CLASS);
    expect(prepare.closest('.bg-dialog-footer')).toBeTruthy();
  });

  it('switches format via choice cards, submits on Enter, locks non-selected cards during review, and keeps focus on Clear Reference', async () => {
    mocks.exportOpenRaster.mockImplementation(async (name, options) => {
      await options!.reviewPrepared!({
        documentId: 'source',
        documentName: 'studio-vase-blue',
        documentRevision: 3,
        mode: 'openraster',
        fileName: `${name}.ora`,
        width: 960,
        height: 720,
        bytes: 496_640,
        fidelity: 'full',
        warnings: [],
      });
      return { status: 'discarded' };
    });

    render(
      <TooltipProvider>
        <LayeredExportDialog request={{ mode: 'photoshop', fileName: 'studio-vase-blue' }} onClose={vi.fn()} />
      </TooltipProvider>,
    );

    const dialogEl = screen.getByRole('dialog', { name: COPY.title });
    const dialog = within(dialogEl);

    const formatGroup = dialog.getByRole('radiogroup', { name: COPY.format });
    fireEvent.click(within(formatGroup).getByRole('radio', { name: /OpenRaster \(\.ora\)/ }));
    expect(within(formatGroup).getByRole('radio', { name: /OpenRaster \(\.ora\)/ }).getAttribute('aria-checked')).toBe('true');

    const nameInput = dialog.getByRole('textbox', { name: COPY.fileName });
    fireEvent.submit(nameInput.closest('form')!);

    await waitFor(() => expect(dialog.getByRole('status').textContent).toBe(COPY.ready));
    expect(mocks.exportOpenRaster).toHaveBeenCalledTimes(1);

    // Selected card remains active while non-selected cards are locked.
    expect(within(formatGroup).getByRole('radio', { name: /OpenRaster \(\.ora\)/ }).getAttribute('aria-checked')).toBe('true');
    expect(within(formatGroup).getByRole('radio', { name: /OpenRaster \(\.ora\)/ }).getAttribute('aria-disabled')).toBeNull();
    expect(within(formatGroup).getByRole('radio', { name: /Photoshop \(\.psd\)/ }).getAttribute('aria-disabled')).toBe('true');
    expect(within(formatGroup).getByRole('radio', { name: /Flattened \(\.ora\)/ }).getAttribute('aria-disabled')).toBe('true');

    // Footer buttons use quiet secondary and filled primary styles.
    expect(dialog.getByRole('button', { name: COPY.changeSettings }).className).toContain(DIALOG_CANCEL_BUTTON_CLASS);
    expect(dialog.getByRole('button', { name: COPY.discard }).className).toContain(DIALOG_CANCEL_BUTTON_CLASS);
    expect(dialog.getByRole('button', { name: COPY.download }).className).toContain(DIALOG_SUBMIT_BUTTON_CLASS);

    // Internal revision stays folded in closed Details for support.
    const supportSummary = dialog.getByText('Details for support');
    const supportDetails = supportSummary.closest('details')!;
    expect(supportDetails.open).toBe(false);
    expect(supportDetails.textContent).toContain(COPY.capturedRevision(3));

    // Keeping and clearing reference preserves focus inside the dialog.
    fireEvent.click(supportSummary);
    fireEvent.click(dialog.getByRole('button', { name: COPY.keepReference }));
    const clearBtn = dialog.getByRole('button', { name: COPY.clearReference });
    clearBtn.focus();
    fireEvent.click(clearBtn);
    expect(dialogEl.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(document.body);

    fireEvent.click(dialog.getByRole('button', { name: COPY.discard }));
  });
});
