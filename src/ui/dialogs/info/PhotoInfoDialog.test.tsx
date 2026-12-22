// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { INFO_COPY as COPY } from './infoCopy';
import { PhotoInfoDialog } from './PhotoInfoDialog';

const writeText = vi.fn();
beforeEach(() => {
  writeText.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
});
afterEach(cleanup);

const photo = (extra: Partial<LibraryDocumentRef> = {}): LibraryDocumentRef => ({
  id: 'p', title: 'Blue chair', width: 40, height: 30, layerCount: 1, thumbnail: null, addedAt: 1_700_000_000_000,
  source: { kind: 'snapshot', tileDocumentId: 't' }, ...extra,
});
function open(ref: LibraryDocumentRef) {
  const onClose = vi.fn();
  render(<PhotoInfoDialog onClose={onClose} photo={ref} />, { wrapper: TooltipProvider });
  return onClose;
}

it('copies one value and says so', async () => {
  open(photo());
  fireEvent.click(screen.getByRole('button', { name: COPY.copyRow(COPY.name) }));
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe(COPY.rowCopied(COPY.name)));
  expect(writeText).toHaveBeenCalledWith('Blue chair');
});

it('copies everything, and says when the clipboard refuses', async () => {
  open(photo());
  fireEvent.click(screen.getByRole('button', { name: COPY.copyAll }));
  expect(await screen.findByRole('button', { name: COPY.copied })).toBeTruthy();
  expect(writeText.mock.calls[0]![0]).toContain('File\nName: Blue chair');
  writeText.mockRejectedValue(new Error('no'));
  fireEvent.click(screen.getByRole('button', { name: COPY.copied }));
  expect(await screen.findByRole('button', { name: COPY.copyFailed })).toBeTruthy();
});

it('reads a linked file only when access is already granted, and never asks for it', async () => {
  const handle = {
    kind: 'file', name: 'IMG_2.png', queryPermission: vi.fn().mockResolvedValue('prompt'), requestPermission: vi.fn(), getFile: vi.fn(),
  };
  open(photo({ source: { kind: 'handle', handle: handle as unknown as FileSystemFileHandle } }));
  expect(await screen.findByText(COPY.noFileAccess)).toBeTruthy();
  expect(handle.requestPermission).not.toHaveBeenCalled();
  expect(handle.getFile).not.toHaveBeenCalled();
  expect(screen.getByText(COPY.privacy.linked)).toBeTruthy();
});

it('closes on the key that opened it', () => {
  const onClose = open(photo());
  fireEvent.keyDown(window, { key: 'i', repeat: true });
  fireEvent.keyDown(window, { key: 'i', metaKey: true });
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.keyDown(window, { key: 'i' });
  expect(onClose).toHaveBeenCalledOnce();
});
