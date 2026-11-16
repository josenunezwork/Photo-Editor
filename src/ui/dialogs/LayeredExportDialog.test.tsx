// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { photoshopSupportCopy } from '@/lib/project/photoshopCopy';
import type { LayeredExportAction } from '@/lib/project/layeredExportWorkflow';
import { LayeredExportDialog } from './LayeredExportDialog';
import { LAYERED_EXPORT_DIALOG_COPY as COPY } from './layeredExportCopy';

const mocks = vi.hoisted(() => ({ exportPhotoshop: vi.fn<LayeredExportAction>() }));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useCanvasActions: () => ({ exportPhotoshop: mocks.exportPhotoshop }) }));
afterEach(() => { cleanup(); vi.resetAllMocks(); });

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
