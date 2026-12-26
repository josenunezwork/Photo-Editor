// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { type CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

const encodePassportMock = vi.fn(async () => new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' }));
const downloadBlobMock = vi.fn();
let currentMockActions: CanvasActions | null = null;

vi.mock('@/ui/canvas/CanvasActionsContext', () => ({
  useCanvasActions: () => currentMockActions,
}));

vi.mock('@/lib/export/encoderWorker', () => ({
  encodePassportInWorker: (...args: unknown[]) => encodePassportMock(...(args as [])),
}));

vi.mock('@/lib/export/exportFormats', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/export/exportFormats')>();
  return {
    ...actual,
    downloadBlob: (...args: unknown[]) => downloadBlobMock(...args),
  };
});

import { PassportPhotoDialog } from './PassportPhotoDialog';

function makeMockActions(): CanvasActions {
  return {
    snapshotComposite: vi.fn(async () => null),
    readExportPreviewPixels: vi.fn(async () => ({
      width: 200,
      height: 200,
      data: new Uint8Array(200 * 200 * 4).fill(240),
    })),
  } as unknown as CanvasActions;
}

function openPassportDialog() {
  const doc = createBlankDocument(1600, 2000, 'portrait.jpg');
  useEditorStore.setState({ document: doc });
  currentMockActions = makeMockActions();
  const onOpenChangeSpy = vi.fn<(open: boolean) => void>();

  function Host() {
    const [open, setOpen] = useState(true);
    return (
      <TooltipProvider>
        <PassportPhotoDialog
          onOpenChange={(next) => {
            onOpenChangeSpy(next);
            setOpen(next);
          }}
          open={open}
        />
      </TooltipProvider>
    );
  }

  render(<Host />);
  return { onOpenChangeSpy, user: userEvent.setup() };
}

const origCreateObjectUrl = URL.createObjectURL;
const origRevokeObjectUrl = URL.revokeObjectURL;

beforeEach(() => {
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => undefined;
  Element.prototype.releasePointerCapture ??= () => undefined;
  Element.prototype.scrollIntoView ??= () => undefined;
  encodePassportMock.mockClear();
  downloadBlobMock.mockClear();
  vi.stubGlobal('print', vi.fn());
  URL.createObjectURL = vi.fn(() => 'blob:mock-passport-print');
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
    cb(0);
    return 1;
  });
});

afterEach(() => {
  cleanup();
  URL.createObjectURL = origCreateObjectUrl;
  URL.revokeObjectURL = origRevokeObjectUrl;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useEditorStore.setState({ document: null, resourceBridge: null });
});

describe('PassportPhotoDialog', () => {
  it('keeps Cancel and Print working after Save Photo and Save Print Sheet', async () => {
    const { onOpenChangeSpy, user } = openPassportDialog();

    await user.click(screen.getByRole('button', { name: 'Save Photo' }));
    await waitFor(() => expect(downloadBlobMock).toHaveBeenCalledTimes(1));

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onOpenChangeSpy).toHaveBeenLastCalledWith(false);

    cleanup();
    const second = openPassportDialog();
    await second.user.click(screen.getByRole('radio', { name: 'Print sheet' }));
    await second.user.click(screen.getByRole('button', { name: 'Save Print Sheet' }));
    await waitFor(() => expect(downloadBlobMock).toHaveBeenCalledTimes(2));

    await second.user.click(screen.getByRole('button', { name: 'Print…' }));
    await waitFor(() => expect(window.print).toHaveBeenCalledTimes(1));

    await second.user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(second.onOpenChangeSpy).toHaveBeenLastCalledWith(false);
  });

  it('unmounts stale PrintSheetPortal when switching country and intercepts Cmd+P for the new sheet', async () => {
    const { user } = openPassportDialog();

    await user.click(screen.getByRole('radio', { name: 'Print sheet' }));
    await user.click(screen.getByRole('button', { name: 'Print…' }));
    await waitFor(() => expect(document.querySelector('[data-print-sheet="true"]')).not.toBeNull());
    expect(window.print).toHaveBeenCalledTimes(1);

    // Switching country must immediately remove the old print sheet portal.
    const countryTrigger = screen.getByRole('combobox', { name: 'Document' });
    await user.click(countryTrigger);
    await user.click(screen.getByRole('option', { name: /United Kingdom/i }));
    await waitFor(() => expect(document.querySelector('[data-print-sheet="true"]')).toBeNull());

    // Pressing Cmd+P prepares and prints the newly selected UK sheet.
    fireEvent.keyDown(window, { key: 'p', metaKey: true });
    await waitFor(() => expect(window.print).toHaveBeenCalledTimes(2));
    const portal = document.querySelector('[data-print-sheet="true"]');
    expect(portal?.getAttribute('data-print-width')).toBe('413');
    expect(portal?.getAttribute('data-print-height')).toBe('531');
  });

  it('disables Save Print Sheet and Print when Own size does not fit on the selected paper', async () => {
    const { user } = openPassportDialog();

    await user.click(screen.getByRole('combobox', { name: 'Document' }));
    await user.click(screen.getByRole('option', { name: 'Own size' }));

    const widthInput = screen.getByRole('spinbutton', { name: 'Width' });
    const heightInput = screen.getByRole('spinbutton', { name: 'Height' });
    await user.clear(widthInput);
    await user.type(widthInput, '150');
    await user.tab();
    await user.clear(heightInput);
    await user.type(heightInput, '180');
    await user.tab();

    await user.click(screen.getByRole('radio', { name: 'Print sheet' }));
    const paperTrigger = screen.getByRole('combobox', { name: 'Paper' });
    await user.click(paperTrigger);
    await user.click(screen.getByRole('option', { name: '10 × 15 cm' }));

    expect(document.querySelector('[data-passport-sheet-empty]')).not.toBeNull();
    expect((screen.getByRole('button', { name: 'Save Print Sheet' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Print…' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('resets Turn 90° along with framing adjustments when Reset is clicked', async () => {
    const { user } = openPassportDialog();
    const resetBtn = screen.getByRole('button', { name: 'Reset' }) as HTMLButtonElement;
    expect(resetBtn.disabled).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Turn 90°' }));
    expect(resetBtn.disabled).toBe(false);

    await user.click(resetBtn);
    expect(resetBtn.disabled).toBe(true);

    // Export job after Reset must report quarterTurns === 0.
    await user.click(screen.getByRole('button', { name: 'Save Photo' }));
    await waitFor(() => expect(encodePassportMock).toHaveBeenCalledTimes(1));
    const job = (encodePassportMock.mock.calls[0] as unknown[])[1] as { quarterTurns: number };
    expect(job.quarterTurns).toBe(0);
  });
});
