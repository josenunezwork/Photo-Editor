// @vitest-environment jsdom
import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ImageSizePack } from './ImageSizePack';
import { COPY } from './copy';
import { createPackWorker, createZipWorker } from '@/lib/export/pngSizePack/session';
import { hashBytes, type RunRequest, type WorkerReply } from '@/lib/export/pngSizePack/contract';
import type { PackWorker } from '@/lib/export/pngSizePack/session';
vi.mock('@/lib/export/pngSizePack/session', async original => ({ ...await original<typeof import('@/lib/export/pngSizePack/session')>(), createPackWorker: vi.fn(), createZipWorker: vi.fn() }));
let worker: PackWorker, request: RunRequest;
beforeEach(() => {
  vi.stubGlobal('crypto', webcrypto);
  URL.createObjectURL = vi.fn(() => 'blob:exact-output'); URL.revokeObjectURL = vi.fn();
  worker = { onmessage: null, onerror: null, terminate: vi.fn(), postMessage: vi.fn(r => { request = r; }) };
  vi.mocked(createPackWorker).mockReturnValue(worker);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); delete window.showDirectoryPicker; });
function mount() {
  let close: (() => void) | null = null;
  const onClose = vi.fn(); const result = render(<StrictMode><ImageSizePack onClose={onClose} registerClose={handler => { close = handler; }} /></StrictMode>);
  return { ...result, close: () => close?.(), onClose };
}
function start() {
  fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [new File(['x'], 'same.png')] } });
  fireEvent.click(screen.getByLabelText(COPY.srgb)); fireEvent.click(screen.getByRole('button', { name: COPY.prepare }));
}
async function ready() {
  const bytes = new Uint8Array([1, 2, 3]); const hash = await hashBytes(bytes);
  act(() => {
    worker.onmessage?.({ data: { generation: request.generation, outcome: { id: '0:0', sourceIndex: 0, targetIndex: 0, sourceName: 'same.png',
      target: request.targets[0]!, state: 'ready', bytes, hash, sourceHash: hash, filename: 's01-source.png' } } } as MessageEvent<WorkerReply>);
    worker.onmessage?.({ data: { generation: request.generation, done: true } } as MessageEvent<WorkerReply>);
  });
  fireEvent.click(screen.getByRole('button', { name: /same.png.*Ready/u }));
  fireEvent.load(await screen.findByRole('img'));
  expect((screen.getByLabelText(COPY.select) as HTMLInputElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: COPY.native })); fireEvent.load(screen.getByRole('img'));
  fireEvent.click(screen.getByLabelText(COPY.select));
}
it('works in StrictMode and invalidates reviewed selection and URLs on replacement', async () => {
  mount(); start(); await ready(); expect((screen.getByRole('button', { name: COPY.zip }) as HTMLButtonElement).disabled).toBe(false);
  fireEvent.change(screen.getByLabelText(`${COPY.width} 1`), { target: { value: '500' } });
  expect(screen.queryByRole('img')).toBeNull(); expect(URL.revokeObjectURL).toHaveBeenCalled();
  expect((screen.getByRole('button', { name: COPY.zip }) as HTMLButtonElement).disabled).toBe(true);
});
it('preserves planned stopped rows and disposes a worker at unmount', () => {
  const view = mount(); start(); fireEvent.click(screen.getByRole('button', { name: COPY.stop }));
  expect(screen.getByText(COPY.progress(1, 1))).toBeTruthy(); expect(worker.terminate).toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: COPY.prepare })); view.unmount(); expect(worker.terminate).toHaveBeenCalledTimes(2);
});
it('single-flights a pending directory picker and rejects stale delivery after an edit', async () => {
  let resolve!: (value: FileSystemDirectoryHandle) => void;
  window.showDirectoryPicker = vi.fn(() => new Promise<FileSystemDirectoryHandle>(r => { resolve = r; }));
  mount(); start(); await ready();
  const destination = screen.getByRole('button', { name: COPY.directory });
  fireEvent.click(destination); fireEvent.click(destination); expect(window.showDirectoryPicker).toHaveBeenCalledTimes(1);
  fireEvent.change(screen.getByLabelText(`${COPY.width} 1`), { target: { value: '500' } });
  const getDirectoryHandle = vi.fn(); await act(async () => resolve({ getDirectoryHandle } as unknown as FileSystemDirectoryHandle));
  expect(getDirectoryHandle).not.toHaveBeenCalled();
});
it('releases delivery after a synchronous destination failure', async () => {
  window.showDirectoryPicker = vi.fn(() => { throw new DOMException('denied', 'SecurityError'); });
  mount(); start(); await ready();
  fireEvent.click(screen.getByRole('button', { name: COPY.directory }));
  await screen.findByText(COPY.deliveryStartError);
  expect((screen.getByRole('button', { name: COPY.directory }) as HTMLButtonElement).disabled).toBe(false);
});
it('settles ZIP cancellation and retains the shell when close interrupts delivery', async () => {
  const view = mount(); start(); await ready();
  const zip = { onmessage: null, onerror: null, postMessage: vi.fn(), terminate: vi.fn() };
  vi.mocked(createZipWorker).mockReturnValue(zip as unknown as Worker);
  fireEvent.click(screen.getByRole('button', { name: COPY.zip }));
  await waitFor(() => expect(zip.postMessage).toHaveBeenCalled());
  act(() => view.close()); expect(view.onClose).not.toHaveBeenCalled();
  await waitFor(() => expect((screen.getByRole('button', { name: COPY.prepare }) as HTMLButtonElement).disabled).toBe(false));
  expect(zip.terminate).toHaveBeenCalled(); act(() => view.close()); expect(view.onClose).toHaveBeenCalledOnce();
});
