// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import type { LayeredExportAction, LayeredExportDetails } from '@/lib/project/layeredExportWorkflow';
import { LayeredExportDialog } from './LayeredExportDialog';
import { LAYERED_EXPORT_DIALOG_COPY as COPY } from './layeredExportCopy';

const mocks = vi.hoisted(() => ({ exportOpenRaster: vi.fn<LayeredExportAction>() }));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useCanvasActions: () => ({ exportOpenRaster: mocks.exportOpenRaster }) }));
afterEach(() => { cleanup(); vi.resetAllMocks(); });

const details: LayeredExportDetails = { documentId: 'source', documentName: 'Portrait', documentRevision: 0,
  mode: 'openraster', fileName: 'Portrait.ora', width: 8, height: 8, bytes: 100, fidelity: 'full', warnings: [] };

/** The stub export reaches review only when the test releases it. */
function stubExport() {
  let release = () => {};
  const reached = new Promise<void>((resolve) => { release = resolve; });
  mocks.exportOpenRaster.mockImplementation(async (_name, options) => {
    await reached;
    const decision = await options!.reviewPrepared!(details);
    return decision === 'download' ? { status: 'download-requested', details } : { status: 'discarded' };
  });
  return { release: () => act(async () => { release(); }) };
}

function open() {
  render(<TooltipProvider><LayeredExportDialog request={{ mode: 'openraster', fileName: 'Portrait' }} onClose={vi.fn()} /></TooltipProvider>);
  return within(screen.getByRole('dialog', { name: COPY.title }));
}

function press(button: HTMLElement) {
  button.focus();
  fireEvent.click(button);
}

describe('LayeredExportDialog step focus', () => {
  it('moves focus to each next step: Prepare, then Download, then Done', async () => {
    const gate = stubExport();
    const dialog = open();
    press(dialog.getByRole('button', { name: COPY.prepare }));
    await waitFor(() => expect(dialog.getByRole('status').textContent).toBe(COPY.preparing));
    await gate.release();
    await waitFor(() => expect(dialog.getByRole('status').textContent).toBe(COPY.ready));
    const download = dialog.getByRole('button', { name: COPY.download });
    expect(document.activeElement).toBe(download);
    fireEvent.click(download);
    await waitFor(() => expect(dialog.getByRole('status').textContent).toBe(COPY.requested));
    expect(document.activeElement).toBe(dialog.getByRole('button', { name: COPY.done }));
  });

  it('returns focus to Prepare after Change Export Settings', async () => {
    const gate = stubExport();
    const dialog = open();
    press(dialog.getByRole('button', { name: COPY.prepare }));
    await gate.release();
    await waitFor(() => expect(dialog.getByRole('status').textContent).toBe(COPY.ready));
    press(dialog.getByRole('button', { name: COPY.changeSettings }));
    await waitFor(() => expect(dialog.queryByRole('button', { name: COPY.prepare })).not.toBeNull());
    expect(document.activeElement).toBe(dialog.getByRole('button', { name: COPY.prepare }));
  });

  it('leaves focus on the name field the person moved to while preparing', async () => {
    const gate = stubExport();
    const dialog = open();
    press(dialog.getByRole('button', { name: COPY.prepare }));
    await waitFor(() => expect(dialog.getByRole('status').textContent).toBe(COPY.preparing));
    const name = dialog.getByRole('textbox', { name: COPY.fileName });
    name.focus();
    await gate.release();
    await waitFor(() => expect(dialog.getByRole('status').textContent).toBe(COPY.ready));
    expect(document.activeElement).toBe(name);
  });
});
