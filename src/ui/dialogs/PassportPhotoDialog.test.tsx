// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { type CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

const actions = {
  snapshotComposite: vi.fn(async () => null),
  readExportPreviewPixels: vi.fn(async () => ({ width: 200, height: 200, data: new Uint8Array(200 * 200 * 4).fill(240) })),
} as unknown as CanvasActions;

vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useCanvasActions: () => actions }));
vi.mock('@/lib/export/encoderWorker', () => ({
  encodePassportInWorker: async () => new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' }),
}));

import { PassportPhotoDialog } from './PassportPhotoDialog';

beforeEach(() => {
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => undefined;
  Element.prototype.releasePointerCapture ??= () => undefined;
  Element.prototype.scrollIntoView ??= () => undefined;
  vi.stubGlobal('print', vi.fn());
  Object.assign(URL, { createObjectURL: () => 'blob:sheet', revokeObjectURL: () => undefined });
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((frame) => { frame(0); return 1; });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useEditorStore.setState({ document: null, resourceBridge: null });
});

describe('PassportPhotoDialog', () => {
  it('prints the sheet of the document that is chosen now, never the one before', async () => {
    useEditorStore.setState({ document: createBlankDocument(1600, 2000, 'portrait.jpg') });
    render(<TooltipProvider><PassportPhotoDialog onOpenChange={() => undefined} open /></TooltipProvider>);
    const user = userEvent.setup();
    const sheet = () => document.querySelector('[data-print-sheet="true"]');

    await user.click(screen.getByRole('radio', { name: 'Print sheet' }));
    await user.click(screen.getByRole('button', { name: 'Print…' }));
    await waitFor(() => expect(window.print).toHaveBeenCalledTimes(1));
    expect(sheet()).not.toBeNull();

    await user.click(screen.getByRole('combobox', { name: 'Document' }));
    await user.click(screen.getByRole('option', { name: /United Kingdom/ }));
    await waitFor(() => expect(sheet()).toBeNull());

    fireEvent.keyDown(window, { key: 'p', metaKey: true });
    await waitFor(() => expect(window.print).toHaveBeenCalledTimes(2));
    expect(sheet()?.getAttribute('data-print-width')).toBe('413');
    expect(sheet()?.getAttribute('data-print-height')).toBe('531');
  });
});
