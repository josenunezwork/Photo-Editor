// @vitest-environment jsdom
import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ImageSizePack } from './ImageSizePack';
import { COPY } from './copy';
import { BUTTON_SECONDARY_LARGE } from '@/ui/primitives/buttonStyles';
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
  fireEvent.click(screen.getByLabelText(COPY.srgbLabel)); fireEvent.click(screen.getByRole('button', { name: COPY.prepare(1) }));
}
async function ready() {
  const bytes = new Uint8Array([1, 2, 3]); const hash = await hashBytes(bytes);
  act(() => {
    worker.onmessage?.({ data: { generation: request.generation, outcome: { id: '0:0', sourceIndex: 0, targetIndex: 0, sourceName: 'same.png',
      target: request.targets[0]!, state: 'ready', bytes, hash, sourceHash: hash, filename: 's01-source.png' } } } as MessageEvent<WorkerReply>);
    worker.onmessage?.({ data: { generation: request.generation, done: true } } as MessageEvent<WorkerReply>);
  });
  fireEvent.click(screen.getByRole('button', { name: COPY.inspect('s01-source.png') }));
  fireEvent.load(await screen.findByRole('img'));
  expect((screen.getByLabelText(COPY.selectOutput('s01-source.png')) as HTMLInputElement).disabled).toBe(false);
  fireEvent.click(screen.getByRole('radio', { name: COPY.native })); fireEvent.load(screen.getByRole('img'));
  // Every copy the person asked for is selected once it is made; nothing is saved until a save button is pressed.
  expect((screen.getByLabelText(COPY.selectOutput('s01-source.png')) as HTMLInputElement).checked).toBe(true);
}
it.each([true, false])('gives settled delivery primary styling with directory support %s', async directorySupported => {
  if (directorySupported) window.showDirectoryPicker = vi.fn();
  mount();
  expect(screen.getByRole('button', { name: COPY.prepare(1) }).classList.contains('bg-action')).toBe(true);
  start();
  expect(screen.getByText(COPY.selectionHint)).toBeTruthy();
  await ready();
  expect(screen.getByText(COPY.selectionReadyHint)).toBeTruthy();
  expect(screen.queryByText(COPY.selectionHint)).toBeNull();
  expect(screen.getByRole('button', { name: COPY.prepare(1) }).classList.contains('bg-action')).toBe(false);
  const zip = screen.getByRole('button', { name: COPY.zip });
  expect(zip.classList.contains('bg-action')).toBe(!directorySupported);
  expect((zip as HTMLButtonElement).disabled).toBe(false);
  if (directorySupported) {
    const destination = screen.getByRole('button', { name: COPY.directory });
    expect(destination.classList.contains('bg-action')).toBe(true);
    expect((destination as HTMLButtonElement).disabled).toBe(false);
  } else expect(screen.queryByRole('button', { name: COPY.directory })).toBeNull();
  fireEvent.change(screen.getByLabelText(`${COPY.width} 1`), { target: { value: '500' } });
  expect(screen.getByRole('button', { name: COPY.prepare(1) }).classList.contains('bg-action')).toBe(true);
  expect(screen.queryByText(COPY.selectionReadyHint)).toBeNull();
});
it('works in StrictMode and invalidates reviewed selection and URLs on replacement', async () => {
  mount(); start(); await ready(); expect((screen.getByRole('button', { name: COPY.zip }) as HTMLButtonElement).disabled).toBe(false);
  fireEvent.change(screen.getByLabelText(`${COPY.width} 1`), { target: { value: '500' } });
  expect(screen.queryByRole('img')).toBeNull(); expect(URL.revokeObjectURL).toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: COPY.zip })).toBeNull();
});
it('preserves planned stopped rows and disposes a worker at unmount', () => {
  const view = mount(); start(); fireEvent.click(screen.getByRole('button', { name: COPY.stop }));
  expect(screen.getByText(COPY.counts(0, 1))).toBeTruthy(); expect(document.querySelectorAll('[data-size-pack-row=held]')).toHaveLength(1); expect(worker.terminate).toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: COPY.prepare(1) })); view.unmount(); expect(worker.terminate).toHaveBeenCalledTimes(2);
});
it('single-flights a pending directory picker and rejects stale delivery after Stop', async () => {
  let resolve!: (value: FileSystemDirectoryHandle) => void;
  window.showDirectoryPicker = vi.fn(() => new Promise<FileSystemDirectoryHandle>(r => { resolve = r; }));
  mount(); start(); await ready();
  const destination = screen.getByRole('button', { name: COPY.directory });
  fireEvent.click(destination); fireEvent.click(destination); expect(window.showDirectoryPicker).toHaveBeenCalledTimes(1);
  expect((screen.getByLabelText(`${COPY.width} 1`) as HTMLInputElement).matches(':disabled')).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: COPY.stop }));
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
  await screen.findByRole('button', { name: COPY.prepare(1) });
  expect(zip.terminate).toHaveBeenCalled(); act(() => view.close()); expect(view.onClose).toHaveBeenCalledOnce();
});

it('selects settled ready outputs without inspection and preserves selection across preview modes', async () => {
  mount(); start();
  const bytes = new Uint8Array([4]); const hash = await hashBytes(bytes);
  act(() => worker.onmessage?.({ data: { generation: request.generation, outcome: { id: '0:0', sourceIndex: 0, targetIndex: 0, sourceName: 'same.png', target: request.targets[0]!, state: 'ready', bytes, hash, filename: 'one.png' } } } as MessageEvent<WorkerReply>));
  expect((screen.getByLabelText(COPY.selectOutput('one.png')) as HTMLInputElement).disabled).toBe(true);
  act(() => worker.onmessage?.({ data: { generation: request.generation, done: true } } as MessageEvent<WorkerReply>));
  expect(screen.queryByRole('img')).toBeNull();
  // The list's bulk action shares the 32 px, 13 px dialog size with the footer's buttons.
  expect(screen.getByRole('button', { name: COPY.allReady(1) }).className).toBe(BUTTON_SECONDARY_LARGE);
  expect((screen.getByLabelText(COPY.selectOutput('one.png')) as HTMLInputElement).checked).toBe(true);
  expect(screen.getByText(COPY.selected(1, 1))).toBeTruthy();
  for (const name of [COPY.allReady(1), COPY.zip]) expect(screen.getByRole('button', { name }).getAttribute('aria-disabled')).toBe(name === COPY.zip ? null : 'true');
  expect(createZipWorker).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: COPY.clearSelection }));
  expect((screen.getByLabelText(COPY.selectOutput('one.png')) as HTMLInputElement).checked).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: COPY.allReady(1) }));
  expect((screen.getByLabelText(COPY.selectOutput('one.png')) as HTMLInputElement).checked).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: COPY.inspect('one.png') }));
  fireEvent.load(await screen.findByRole('img'));
  fireEvent.click(screen.getByRole('radio', { name: COPY.native }));
  fireEvent.load(screen.getByRole('img'));
  expect((screen.getByLabelText(COPY.selectOutput('one.png')) as HTMLInputElement).checked).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: COPY.clearSelection }));
  expect((screen.getByLabelText(COPY.selectOutput('one.png')) as HTMLInputElement).checked).toBe(false);
});
it('preserves invalid typed values and focuses the first invalid field only on Prepare', () => {
  mount();
  fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [new File(['x'], 'same.png')] } });
  fireEvent.click(screen.getByLabelText(COPY.srgbLabel));
  const width = screen.getByLabelText(`${COPY.width} 1`);
  fireEvent.change(width, { target: { value: '-1.5' } });
  expect((width as HTMLInputElement).value).toBe('-1.5');
  fireEvent.click(screen.getByRole('button', { name: COPY.prepare(1) }));
  expect(document.activeElement).toBe(width);
  expect(worker.postMessage).not.toHaveBeenCalled();
  fireEvent.change(width, { target: { value: '500' } });
  fireEvent.click(screen.getByRole('button', { name: COPY.prepare(1) }));
  expect(worker.postMessage).toHaveBeenCalledOnce();
});
it('never moves focus on completion, background signals, dismissal or late replies', async () => {
  const view = mount(); start();
  const close = screen.getByRole('region', { name: COPY.preview }); close.focus();
  expect(document.activeElement).toBe(close);
  document.dispatchEvent(new Event('visibilitychange'));
  const late = worker.onmessage;
  act(() => worker.onmessage?.({ data: { generation: request.generation, done: true } } as MessageEvent<WorkerReply>));
  expect(document.activeElement).toBe(close);
  act(() => view.close()); view.unmount();
  const outside = document.createElement('button'); document.body.append(outside); outside.focus();
  act(() => late?.({ data: { generation: request.generation, done: true } } as MessageEvent<WorkerReply>));
  expect(document.activeElement).toBe(outside); outside.remove();
});

it('revokes a queued target change before a pending delivery can receive its destination', async () => {
  let resolve!: (value: FileSystemDirectoryHandle) => void;
  window.showDirectoryPicker = vi.fn(() => new Promise<FileSystemDirectoryHandle>(r => { resolve = r; }));
  mount(); start(); await ready();
  fireEvent.click(screen.getByRole('button', { name: COPY.directory }));
  const width = screen.getByLabelText(`${COPY.width} 1`);
  expect((width as HTMLInputElement).matches(':disabled')).toBe(true);
  // Synthetic dispatch represents an already queued setup handler crossing the lock.
  fireEvent.change(width, { target: { value: '500' } });
  const getDirectoryHandle = vi.fn();
  await act(async () => resolve({ getDirectoryHandle } as unknown as FileSystemDirectoryHandle));
  expect(getDirectoryHandle).not.toHaveBeenCalled();
  expect(screen.queryByRole('img')).toBeNull();
  expect(screen.queryByLabelText(COPY.selectOutput('s01-source.png'))).toBeNull();
});

it('binds ZIP completion to its intent and ignores valid replies for another intent', async () => {
  mount(); start(); await ready();
  const zip = { onmessage: null as Worker['onmessage'], onerror: null, postMessage: vi.fn(), terminate: vi.fn() };
  vi.mocked(createZipWorker).mockReturnValue(zip as unknown as Worker);
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
  fireEvent.click(screen.getByRole('button', { name: COPY.zip }));
  await waitFor(() => expect(zip.postMessage).toHaveBeenCalledOnce());
  const intent = zip.postMessage.mock.calls[0]![0]; expect(intent.task).toBe('zip'); expect(intent.files).toHaveLength(1);
  act(() => zip.onmessage?.call(zip as unknown as Worker, { data: { id: 'other', zip: new Uint8Array([1]) } } as MessageEvent));
  expect(click).not.toHaveBeenCalled();
  await act(async () => zip.onmessage?.call(zip as unknown as Worker, { data: { id: intent.id, zip: new Uint8Array([1]) } } as MessageEvent));
  expect(click).toHaveBeenCalledOnce(); expect(zip.terminate).toHaveBeenCalled();
  const receipt = document.querySelector('[data-size-pack-receipt]')!;
  expect(receipt.textContent).toContain(COPY.zipRequested(1));
  expect(receipt.textContent).toContain(COPY.zipFact);
  expect(receipt.textContent).toContain(COPY.downloaded);
  expect(receipt.textContent).not.toContain(COPY.saved);
  // Spoken: the outcome, and never the file list, which changes with every file.
  const spoken = within(receipt as HTMLElement).getByRole('status').textContent;
  expect(spoken).toContain(COPY.zipRequested(1));
  expect(spoken).not.toContain(COPY.downloaded);
});
it.each([null, {}, { id: 'current', zip: 'bad' }, { generation: 'wrong-phase', done: true }])('refuses malformed ZIP replies without download: %j', async data => {
  mount(); start(); await ready();
  const zip = { onmessage: null as Worker['onmessage'], onerror: null, postMessage: vi.fn(), terminate: vi.fn() };
  vi.mocked(createZipWorker).mockReturnValue(zip as unknown as Worker);
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
  fireEvent.click(screen.getByRole('button', { name: COPY.zip }));
  await waitFor(() => expect(zip.postMessage).toHaveBeenCalledOnce());
  const reply = data && 'id' in data ? { ...data, id: zip.postMessage.mock.calls[0]![0].id } : data;
  await act(async () => zip.onmessage?.call(zip as unknown as Worker, { data: reply } as MessageEvent));
  expect(click).not.toHaveBeenCalled(); expect(zip.terminate).toHaveBeenCalled();
  expect(screen.getByText(COPY.deliveryStartError)).toBeTruthy();
});
it('terminates ZIP on Stop and refuses its late completion', async () => {
  mount(); start(); await ready();
  const zip = { onmessage: null as Worker['onmessage'], onerror: null, postMessage: vi.fn(), terminate: vi.fn() };
  vi.mocked(createZipWorker).mockReturnValue(zip as unknown as Worker);
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
  fireEvent.click(screen.getByRole('button', { name: COPY.zip }));
  await waitFor(() => expect(zip.postMessage).toHaveBeenCalledOnce());
  const id = zip.postMessage.mock.calls[0]![0].id;
  fireEvent.click(screen.getByRole('button', { name: COPY.stop }));
  await act(async () => zip.onmessage?.call(zip as unknown as Worker, { data: { id, zip: new Uint8Array([1]) } } as MessageEvent));
  expect(zip.terminate).toHaveBeenCalled(); expect(click).not.toHaveBeenCalled();
});
it('fits the measured remaining viewport on resize while preserving selection and Native dimensions', async () => {
  let height = 244;
  // The preview's segmented control observes its own size too, so every observer is told.
  const observers = new Set<() => void>();
  const resize = () => observers.forEach(notify => notify());
  const scroll = vi.fn();
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => height);
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { observers.add(callback); }
    observe() {} disconnect() {}
  });
  Element.prototype.scrollIntoView = scroll;
  mount(); start();
  const focused = screen.getByRole('region', { name: COPY.preview }); focused.focus();
  expect(document.activeElement).toBe(focused);
  await ready();
  const stage = document.querySelector('div[role=region]') as HTMLDivElement;
  expect(stage.style.height).toBe('244px');
  expect(screen.getByRole('img').style.width).toBe('600px');
  expect(screen.getByRole('img').style.height).toBe('600px');
  expect(scroll).toHaveBeenCalledWith({ block: 'nearest' });
  fireEvent.click(screen.getByRole('radio', { name: COPY.fit }));
  expect(screen.getByRole('img').style.width).toBe('auto');
  act(() => { height = 180; resize(); });
  expect(stage.style.height).toBe('180px');
  expect((screen.getByLabelText(COPY.selectOutput('s01-source.png')) as HTMLInputElement).checked).toBe(true);
  expect(document.activeElement).toBe(focused);
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
});
it('sizes to setup until files arrive and leaves closing to the dialog chrome', () => {
  const view = mount();
  const root = view.container.firstElementChild as HTMLElement;
  expect(root.hasAttribute('data-image-size-pack-expanded')).toBe(false);
  expect((document.querySelector('section[aria-label="' + COPY.preview + '"]') as HTMLElement).hidden).toBe(true);
  expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
  expect(screen.getByText(COPY.needFiles)).toBeTruthy();
  fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [new File(['x'], 'same.png')] } });
  expect(root.hasAttribute('data-image-size-pack-expanded')).toBe(true);
  expect(screen.getByRole('region', { name: COPY.preview }).hidden).toBe(false);
  expect(screen.getByText(COPY.selectionHint)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
});
it('takes dropped PNG and JPEG files like the picker, as a switch-gated count-carrying primary', () => {
  mount();
  const zone = document.querySelector('[data-image-size-pack-drop-zone]')!;
  fireEvent.drop(zone, { dataTransfer: { types: ['Files'], files: [new File(['x'], 'a.png', { type: 'image/png' }), new File(['x'], 'b.txt', { type: 'text/plain' })] } });
  expect(screen.getByText(COPY.files(1))).toBeTruthy();
  const prepare = screen.getByRole('button', { name: COPY.prepare(1) }) as HTMLButtonElement;
  expect(prepare.getAttribute('aria-disabled')).toBe('true');
  const srgb = screen.getByRole('switch', { name: COPY.srgbLabel });
  expect(srgb.getAttribute('aria-describedby')).toBe(screen.getByText(COPY.srgb).id);
  fireEvent.click(srgb);
  expect(prepare.getAttribute('aria-disabled')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: COPY.add }));
  expect(screen.getByRole('button', { name: COPY.prepare(2) })).toBeTruthy();
  expect(COPY.prepare(3)).toBe('Prepare 3 Sizes');
});
it('keeps Prepare focusable and says why while the colour confirmation is off', () => {
  mount();
  const prepare = () => screen.getByRole('button', { name: COPY.prepare(1) });
  expect(document.getElementById(prepare().getAttribute('aria-describedby')!)!.textContent).toBe(COPY.needFiles);
  fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [new File(['x'], 'same.png')] } });
  expect(prepare().hasAttribute('disabled')).toBe(false);
  expect(prepare().getAttribute('aria-disabled')).toBe('true');
  expect(document.getElementById(prepare().getAttribute('aria-describedby')!)!.textContent).toBe(COPY.needSrgb);
  fireEvent.click(prepare());
  expect(worker.postMessage).not.toHaveBeenCalled();
  expect(screen.queryByText(COPY.progress(0, 1))).toBeNull();
  fireEvent.click(screen.getByLabelText(COPY.srgbLabel));
  expect(prepare().hasAttribute('aria-disabled')).toBe(false);
  fireEvent.click(prepare());
  expect(worker.postMessage).toHaveBeenCalledOnce();
});
it('names each size’s fields as a group, and its buttons as one', () => {
  mount();
  fireEvent.click(screen.getByRole('button', { name: COPY.add }));
  expect(within(screen.getByRole('group', { name: 'Size 2' })).getByRole('button', { name: COPY.removeSize(1) })).toBeTruthy();
  expect(within(screen.getByRole('group', { name: COPY.delivery })).getByRole('button', { name: /^Prepare/u })).toBeTruthy();
  expect(screen.queryByRole('contentinfo')).toBeNull();
});
it('holds both delivery buttons with their reason until an output is selected', async () => {
  window.showDirectoryPicker = vi.fn();
  mount(); start(); await ready();
  const zipWorker = { onmessage: null, onerror: null, postMessage: vi.fn(), terminate: vi.fn() };
  vi.mocked(createZipWorker).mockReturnValue(zipWorker as unknown as Worker);
  fireEvent.click(screen.getByRole('button', { name: COPY.clearSelection }));
  for (const name of [COPY.directory, COPY.zip]) {
    const button = screen.getByRole('button', { name }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.title).toBe(COPY.selectFirst);
    fireEvent.click(button);
  }
  expect(window.showDirectoryPicker).not.toHaveBeenCalled();
  expect(createZipWorker).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText(COPY.selectOutput('s01-source.png')));
  for (const name of [COPY.directory, COPY.zip]) {
    const button = screen.getByRole('button', { name });
    expect(button.hasAttribute('aria-disabled')).toBe(false);
    expect(button.hasAttribute('title')).toBe(false);
  }
});
it('leaves a new size unmarked until it is typed in or Prepare is tried, and keeps focus while sizes change', () => {
  mount();
  fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [new File(['x'], 'same.png')] } });
  fireEvent.click(screen.getByLabelText(COPY.srgbLabel));
  fireEvent.click(screen.getByRole('button', { name: COPY.add }));
  const name = screen.getByLabelText(`${COPY.name} 2`), width = screen.getByLabelText(`${COPY.width} 2`);
  expect(document.activeElement).toBe(name);
  expect(document.querySelectorAll('[aria-invalid=true]')).toHaveLength(0);
  fireEvent.change(width, { target: { value: '9999' } });
  expect([...document.querySelectorAll('[aria-invalid=true]')]).toEqual([width]);
  fireEvent.click(screen.getByRole('button', { name: COPY.prepare(2) }));
  expect(document.querySelectorAll('[aria-invalid=true]')).toHaveLength(3);
  expect(document.activeElement).toBe(name);
  expect(worker.postMessage).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: COPY.removeSize(1) }));
  expect(document.activeElement).toBe(screen.getByRole('button', { name: COPY.add }));
  for (let i = 0; i < 7; i++) fireEvent.click(screen.getByRole('button', { name: COPY.add }));
  const add = screen.getByRole('button', { name: COPY.add });
  expect(add.getAttribute('aria-disabled')).toBe('true');
  expect(add.title).toBe(COPY.sizeLimit);
  fireEvent.click(add);
  expect(screen.queryByLabelText(`${COPY.name} 9`)).toBeNull();
});
it('groups each photo’s sizes under its name, says why one was not made, and closes a preview on a second press', async () => {
  mount();
  fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [new File(['x'], 'a.png'), new File(['y'], 'b.png')] } });
  fireEvent.click(screen.getByLabelText(COPY.srgbLabel)); fireEvent.click(screen.getByRole('button', { name: COPY.prepare(1) }));
  const bytes = new Uint8Array([7]); const hash = await hashBytes(bytes);
  const send = (data: unknown) => act(() => worker.onmessage?.({ data } as MessageEvent<WorkerReply>));
  send({ generation: request.generation, outcome: { id: '0:0', sourceIndex: 0, targetIndex: 0, sourceName: 'a.png', target: request.targets[0]!, state: 'ready', bytes, hash, filename: 'a-out.png' } });
  send({ generation: request.generation, outcome: { id: '1:0', sourceIndex: 1, targetIndex: 0, sourceName: 'b.png', target: request.targets[0]!, state: 'held', reason: 'upscale-required' } });
  send({ generation: request.generation, done: true });
  const list = screen.getByRole('list', { name: COPY.results });
  expect([...list.children].map(item => item.querySelector('p')!.textContent)).toEqual([`a.png${COPY.photo(0)}`, `b.png${COPY.photo(1)}`]);
  expect(list.children[1]!.textContent).toContain(COPY.held);
  expect(list.children[1]!.textContent).toContain('This size would enlarge the photo.');
  expect(list.children[1]!.querySelector('button, input')).toBeNull();
  const preview = screen.getByRole('button', { name: COPY.inspect('a-out.png') });
  fireEvent.click(preview);
  expect(await screen.findByRole('img')).toBeTruthy();
  expect(preview.getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(preview);
  expect(screen.queryByRole('img')).toBeNull();
  expect(preview.getAttribute('aria-pressed')).toBe('false');
});
it('hands focus from Prepare to Stop and on to the results, and shows progress as a bar', async () => {
  mount();
  fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [new File(['x'], 'a.png')] } });
  fireEvent.click(screen.getByLabelText(COPY.srgbLabel));
  expect(screen.getByText(COPY.plan(1))).toBeTruthy();
  const prepare = screen.getByRole('button', { name: COPY.prepare(1) });
  prepare.focus(); fireEvent.click(prepare);
  expect(document.activeElement).toBe(screen.getByRole('button', { name: COPY.stop }));
  // Prepare and the saves arrive at the footer's end, so Stop is at its start.
  expect(screen.getByRole('group', { name: COPY.delivery }).firstElementChild).toBe(document.activeElement);
  const bar = screen.getByRole('progressbar', { name: COPY.preparing });
  expect([bar.getAttribute('aria-valuenow'), bar.getAttribute('aria-valuemax')]).toEqual(['0', '1']);
  await act(async () => worker.onmessage?.({ data: { generation: request.generation, outcome: { id: '0:0', sourceIndex: 0, targetIndex: 0, sourceName: 'a.png', target: request.targets[0]!, state: 'held', reason: 'upscale-required' } } } as MessageEvent<WorkerReply>));
  act(() => worker.onmessage?.({ data: { generation: request.generation, done: true } } as MessageEvent<WorkerReply>));
  expect(screen.queryByRole('progressbar')).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole('region', { name: COPY.preview }));
  expect(screen.getByText(COPY.noneReady)).toBeTruthy();
  expect(screen.queryByRole('button', { name: COPY.allReady(0) })).toBeNull();
});
it('says so when dropped files are not photos, and keeps the drop highlight while crossing its own contents', () => {
  mount();
  const zone = document.querySelector('[data-image-size-pack-drop-zone]') as HTMLElement;
  fireEvent.dragOver(zone, { dataTransfer: { types: ['Files'] } });
  expect(zone.className).toContain('border-accent');
  fireEvent(zone, new MouseEvent('dragleave', { bubbles: true, relatedTarget: zone.firstElementChild }));
  expect(zone.className).toContain('border-accent');
  fireEvent(zone, new MouseEvent('dragleave', { bubbles: true, relatedTarget: document.body }));
  expect(zone.className).not.toContain('border-accent');
  fireEvent.drop(zone, { dataTransfer: { types: ['Files'], files: [new File(['x'], 'b.txt', { type: 'text/plain' })] } });
  expect(screen.getByText(COPY.wrongType(1))).toBeTruthy();
  fireEvent.drop(zone, { dataTransfer: { types: ['Files'], files: [new File(['x'], 'a.png', { type: 'image/png' })] } });
  expect(screen.queryByText(COPY.wrongType(1))).toBeNull();
});
