// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SAM_SELECTION_CHECKPOINT_SHA256, SAM_SELECTION_MODEL_ID, SAM_SELECTION_VERSION, type SamSelectionRequest, type SamSelectionResponse } from '@/lib/segmentation/samSelectionProtocol';
import { TooltipProvider } from '@/ui/primitives';
import { SamSelectionHost, type SamSelectionHostProps } from './SamSelectionHost';
import type { SamSelectionClient } from './samSelectionClient';
import { samSelectionCopy as copy } from './samSelectionCopy';

const status = vi.fn<SamSelectionClient['status']>();
const segment = vi.fn<SamSelectionClient['segment']>();
vi.mock('./samSelectionClient', () => ({ createSamSelectionClient: () => ({ status, segment }) }));
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
const ready = { state: 'ready', version: SAM_SELECTION_VERSION, modelId: SAM_SELECTION_MODEL_ID, checkpointSha256: SAM_SELECTION_CHECKPOINT_SHA256, backend: 'mps' } as const;
function response(request: SamSelectionRequest): SamSelectionResponse {
  return { version: SAM_SELECTION_VERSION, requestId: request.requestId, sourceSha256: request.source.sha256, width: 2, height: 2, modelId: SAM_SELECTION_MODEL_ID, checkpointSha256: SAM_SELECTION_CHECKPOINT_SHA256, backend: 'mps', masks: [{ alpha8Base64: '/wAAAA==', score: .9, scoreKind: 'predicted-iou' }, { alpha8Base64: 'AP8AAA==', score: .6, scoreKind: 'predicted-iou' }], elapsedMs: { encode: 1, decode: 1 } };
}
beforeEach(() => {
  status.mockReset().mockResolvedValue(ready); segment.mockReset().mockImplementation(async request => response(request));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
function renderHost(overrides: Partial<SamSelectionHostProps> = {}) {
  const captureSource = vi.fn(() => ({ document: {}, documentId: 'd', revision: 1, generation: 1, width: 2, height: 2, rgba: new Uint8Array(16).fill(255) }));
  const publishAcceptedSelection = vi.fn<SamSelectionHostProps['publishAcceptedSelection']>(() => true);
  const props = { captureSource, onClose: vi.fn(), onPreparationFailure: vi.fn(), publishAcceptedSelection, sourceVersion: '1', ...overrides };
  const tree = (next: Partial<SamSelectionHostProps> = {}) => <TooltipProvider><SamSelectionHost {...props} {...next} /></TooltipProvider>;
  const view = render(tree());
  return { ...view, props, captureSource, publishAcceptedSelection, update: (next: Partial<SamSelectionHostProps>) => view.rerender(tree(next)) };
}
async function connect() {
  const user = userEvent.setup(); await user.type(screen.getByLabelText(copy.pairing), 'pair'); await user.click(screen.getByRole('button', { name: copy.check })); return user;
}
async function markPoint() {
  const user = userEvent.setup(); await screen.findByRole('img', { name: copy.source }); await user.click(screen.getByText(copy.coordinates)); await user.click(screen.getByRole('button', { name: copy.addPoint }));
}

describe('SAM selection source and publication lifecycle', () => {
  it('keeps portaled dialog gestures out of the enclosing canvas tools', async () => {
    const canvasGesture = vi.fn();
    render(<TooltipProvider><div onPointerDown={canvasGesture} onPointerMove={canvasGesture}
      onPointerUp={canvasGesture} onDoubleClick={canvasGesture} onWheel={canvasGesture} onContextMenu={canvasGesture}>
      <SamSelectionHost captureSource={() => null} onClose={() => undefined} onPreparationFailure={() => undefined} publishAcceptedSelection={() => false} />
    </div></TooltipProvider>);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(copy.pairing), 'pair');
    const check = screen.getByRole('button', { name: copy.check });
    await user.click(check);
    await waitFor(() => expect(status).toHaveBeenCalledOnce());
    fireEvent.pointerMove(check); fireEvent.pointerUp(check); fireEvent.doubleClick(check); fireEvent.wheel(check); fireEvent.contextMenu(check);
    fireEvent.pointerDown(screen.getByRole('heading', { name: copy.title }));
    expect(canvasGesture).not.toHaveBeenCalled();
  });
  it('waits for readiness, draws the source, and requires a deliberate prompt', async () => {
    const context = { createImageData: vi.fn(() => ({ data: new Uint8ClampedArray(16) })), putImageData: vi.fn(), beginPath: vi.fn(), arc: vi.fn(), fill: vi.fn(), stroke: vi.fn() };
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(context as unknown as CanvasRenderingContext2D);
    const check = deferred<Awaited<ReturnType<SamSelectionClient['status']>>>(); status.mockReturnValueOnce(check.promise);
    const { captureSource } = renderHost(); const user = await connect(); expect(captureSource).not.toHaveBeenCalled();
    await act(async () => check.resolve(ready));
    await screen.findByRole('img', { name: copy.source }); expect(context.putImageData).toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: copy.generate })); expect(segment).not.toHaveBeenCalled();
    expect(screen.getByRole('status').textContent).toBe(copy.promptRequired);
  });
  it.each(['cancel', 'unmount', 'pairing'] as const)('revokes a pending readiness check on %s before any pixel capture', async action => {
    const check = deferred<Awaited<ReturnType<SamSelectionClient['status']>>>(); status.mockReturnValueOnce(check.promise);
    const host = renderHost(); const user = await connect();
    const signal = status.mock.calls[0]![0];
    if (action === 'cancel') await user.click(screen.getByRole('button', { name: copy.cancel }));
    else if (action === 'unmount') host.unmount();
    else fireEvent.change(screen.getByLabelText(copy.pairing), { target: { value: 'replacement' } });
    expect(signal.aborted).toBe(true); await act(async () => check.resolve(ready));
    expect(host.captureSource).not.toHaveBeenCalled();
  });
  it('keeps alternatives inert and accepts the selected mask with its captured source', async () => {
    const host = renderHost(); const user = await connect(); await markPoint();
    await user.click(screen.getByRole('button', { name: copy.generate }));
    const first = await screen.findByRole('radio', { name: new RegExp(`^${copy.candidate(0)}`) });
    const second = await screen.findByRole('radio', { name: new RegExp(`^${copy.candidate(1)}`) });
    expect(first.textContent).toContain('90% predicted quality');
    expect(second.textContent).toContain('60% predicted quality');
    expect(second.textContent).not.toContain('Predicted mask quality:');
    await user.click(second); expect(host.publishAcceptedSelection).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: copy.use }));
    expect(host.publishAcceptedSelection).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ document: host.captureSource.mock.results[0]!.value.document, documentId: 'd', revision: 1 }), new Float32Array([0, 1, 0, 0]), copy.selectionLabel, 'selection');
  });
  it('draws a distinct mask thumbnail per candidate from the in-memory mask without extra worker calls and supports radiogroup arrow keys', async () => {
    const host = renderHost(); const user = await connect(); await markPoint();
    await user.click(screen.getByRole('button', { name: copy.generate }));
    const group = await screen.findByRole('radiogroup', { name: copy.alternatives });
    const first = screen.getByRole('radio', { name: new RegExp(`^${copy.candidate(0)}`) });
    const second = screen.getByRole('radio', { name: new RegExp(`^${copy.candidate(1)}`) });
    expect(group.contains(first)).toBe(true);
    expect(segment).toHaveBeenCalledOnce();

    const firstThumb = first.querySelector('[data-sam-mask-thumb] svg');
    const secondThumb = second.querySelector('[data-sam-mask-thumb] svg');
    expect(firstThumb?.getAttribute('viewBox')).toBe('0 0 2 2');
    expect(secondThumb?.getAttribute('viewBox')).toBe('0 0 2 2');
    const firstPath = firstThumb?.querySelector('path')?.getAttribute('d');
    const secondPath = secondThumb?.querySelector('path')?.getAttribute('d');
    expect(firstPath).toBe('M0 0h1v1h-1Z');
    expect(secondPath).toBe('M1 0h1v1h-1Z');

    expect(first.getAttribute('aria-checked')).toBe('true');
    expect(first.tabIndex).toBe(0);
    expect(second.getAttribute('aria-checked')).toBe('false');
    expect(second.tabIndex).toBe(-1);

    first.focus();
    fireEvent.keyDown(first, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(second);
    expect(second.getAttribute('aria-checked')).toBe('true');
    expect(second.tabIndex).toBe(0);
    expect(first.tabIndex).toBe(-1);

    fireEvent.keyDown(second, { key: 'Home' });
    expect(document.activeElement).toBe(first);
    expect(first.getAttribute('aria-checked')).toBe('true');

    fireEvent.keyDown(first, { key: 'End' });
    expect(document.activeElement).toBe(second);
    expect(second.getAttribute('aria-checked')).toBe('true');

    expect(segment).toHaveBeenCalledOnce();
    expect(host.publishAcceptedSelection).not.toHaveBeenCalled();
  });
  it.each(['source', 'pairing', 'cancel'] as const)('rejects late inference after %s changes', async action => {
    const inference = deferred<SamSelectionResponse>(); segment.mockReturnValueOnce(inference.promise);
    const host = renderHost(); const user = await connect(); await markPoint();
    await user.click(screen.getByRole('button', { name: copy.generate })); await waitFor(() => expect(segment).toHaveBeenCalledOnce());
    const [request, signal] = segment.mock.calls[0]!;
    if (action === 'source') host.update({ sourceVersion: '2' });
    else if (action === 'pairing') fireEvent.change(screen.getByLabelText(copy.pairing), { target: { value: 'replacement' } });
    else await user.click(screen.getByRole('button', { name: copy.cancel }));
    expect(signal.aborted).toBe(true); await act(async () => inference.resolve(response(request)));
    expect(host.publishAcceptedSelection).not.toHaveBeenCalled();
    expect(screen.queryByRole('radio', { name: new RegExp(`^${copy.candidate(0)}`) })).toBeNull();
  });
  it('discards a result when the publication currentness check refuses it', async () => {
    const publish = vi.fn(() => false); renderHost({ publishAcceptedSelection: publish });
    const user = await connect(); await markPoint(); await user.click(screen.getByRole('button', { name: copy.generate }));
    await screen.findByRole('radio', { name: new RegExp(`^${copy.candidate(0)}`) }); await user.click(screen.getByRole('button', { name: copy.use }));
    expect(publish).toHaveBeenCalledOnce(); expect(screen.getByRole('status').textContent).toBe(copy.changed);
    // The refused source is gone, so the footer steps back to checking the worker again.
    expect(screen.queryByRole('button', { name: copy.use })).toBeNull();
    expect(screen.getByRole('button', { name: copy.check }).hasAttribute('disabled')).toBe(false);
  });
});

describe('SAM selection footer', () => {
  const footerButtons = () => [...screen.getByRole('button', { name: copy.cancel }).parentElement!.querySelectorAll('button')].map(button => button.textContent);
  it('names what an unpaired dialog needs instead of showing three dead buttons', async () => {
    renderHost();
    expect(footerButtons()).toEqual([copy.cancel, copy.check]);
    const check = screen.getByRole('button', { name: copy.check });
    expect(check.hasAttribute('disabled')).toBe(true);
    expect(screen.getByText(copy.needsPairing)).toBeTruthy();
    expect(document.getElementById(check.getAttribute('aria-describedby')!)?.textContent).toBe(copy.needsPairing);
    expect(screen.queryByRole('button', { name: copy.generate })).toBeNull();
    expect(screen.queryByRole('button', { name: copy.use })).toBeNull();

    await userEvent.setup().type(screen.getByLabelText(copy.pairing), 'pair');
    expect(screen.queryByText(copy.needsPairing)).toBeNull();
    expect(screen.getByRole('button', { name: copy.check }).hasAttribute('disabled')).toBe(false);
    expect(screen.getByRole('button', { name: copy.check }).hasAttribute('aria-describedby')).toBe(false);
  });
  it('keeps one primary, last, as the work moves from check to generate to use', async () => {
    renderHost();
    const primary = () => screen.getByRole('button', { name: copy.cancel }).parentElement!.lastElementChild!;
    expect(primary().textContent).toBe(copy.check);
    const user = await connect(); await markPoint();
    expect(footerButtons()).toEqual([copy.cancel, copy.check, copy.generate]);
    expect(primary().textContent).toBe(copy.generate);
    await user.click(screen.getByRole('button', { name: copy.generate })); await screen.findByRole('radio', { name: new RegExp(`^${copy.candidate(0)}`) });
    expect(footerButtons()).toEqual([copy.cancel, copy.check, copy.use]);
    expect(primary().textContent).toBe(copy.use);
  });
});

describe('SAM selection dialogParts layout and password safety', () => {
  it('uses an ask icon tile, one-line subtitle, collapsed How it works fold, pinned footer, and password field attributes', async () => {
    renderHost();
    const dialog = screen.getByRole('dialog');
    expect(dialog.querySelector('[data-dialog-icon-tile="ask"]')).not.toBeNull();
    expect(screen.getByText('On this Mac · local image engine')).toBeTruthy();

    const pairingInput = screen.getByLabelText(copy.pairing) as HTMLInputElement;
    expect(pairingInput.type).toBe('password');
    expect(pairingInput.getAttribute('autocomplete')).toBe('off');
    expect(pairingInput.getAttribute('spellcheck')).toBe('false');
    expect(pairingInput.placeholder.length).toBeGreaterThan(0);

    const secret = 'http://127.0.0.1:48732#secret-token-never-shown';
    const user = userEvent.setup();
    await user.type(pairingInput, secret);
    expect(dialog.textContent).not.toContain(secret);

    const howDetails = screen.getByText('How local SAM 3.1 works').closest('details');
    expect(howDetails).not.toBeNull();
    expect(howDetails?.hasAttribute('open')).toBe(false);

    // Pinned footer sits directly on the dialog surface (outside the scrolling body).
    const cancelFooter = screen.getByRole('button', { name: copy.cancel }).parentElement!;
    expect(cancelFooter.parentElement).toBe(dialog);
  });

  it('uses segmented Keep/Exclude/Box controls and updates the subtitle with source dimensions once connected', async () => {
    renderHost();
    const user = await connect();
    await screen.findByRole('img', { name: copy.source });
    expect(screen.getByText('On this Mac · 2 × 2 px')).toBeTruthy();

    const keep = screen.getByRole('radio', { name: 'Keep' });
    const exclude = screen.getByRole('radio', { name: 'Exclude' });
    const box = screen.getByRole('radio', { name: 'Box' });
    expect(keep.getAttribute('data-state')).toBe('on');
    expect(exclude.getAttribute('data-state')).toBe('off');
    expect(box.getAttribute('data-state')).toBe('off');

    await user.click(exclude);
    expect(exclude.getAttribute('data-state')).toBe('on');
    expect(keep.getAttribute('data-state')).toBe('off');
  });
});

describe('SAM selection coordinate fields take percentages of the photo', () => {
  async function openCoordinates() {
    renderHost(); const user = await connect(); await screen.findByRole('img', { name: copy.source }); await user.click(screen.getByText(copy.coordinates)); return user;
  }
  async function generateRequest(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole('button', { name: copy.generate })); await waitFor(() => expect(segment).toHaveBeenCalledOnce());
    return segment.mock.calls[0]![0];
  }
  it('sends 50 % across and 25 % down as the point [0.5, 0.25]', async () => {
    const user = await openCoordinates();
    fireEvent.change(screen.getByLabelText(copy.pointX), { target: { value: '50' } });
    fireEvent.change(screen.getByLabelText(copy.pointY), { target: { value: '25' } });
    await user.click(screen.getByRole('button', { name: copy.addPoint }));
    expect((await generateRequest(user)).prompts.foreground).toEqual([[0.5, 0.25]]);
  });
  it('refuses 150 % with the percentage message', async () => {
    const user = await openCoordinates();
    fireEvent.change(screen.getByLabelText(copy.pointX), { target: { value: '150' } });
    await user.click(screen.getByRole('button', { name: copy.addPoint }));
    expect(screen.getByRole('status').textContent).toBe('Enter a percentage from 0 to 100.');
  });
  it('labels the fields in percent, not 0–1, and starts the box at 20 and 80', async () => {
    const user = await openCoordinates();
    const labels = () => [...document.querySelectorAll('label')].map(label => label.textContent ?? '');
    expect(labels().filter(text => text.includes('%'))).toEqual(['Point across (%)', 'Point down (%)']);
    await user.click(screen.getByRole('radio', { name: 'Box' }));
    expect([copy.boxFields[0], copy.boxFields[1], copy.boxFields[2], copy.boxFields[3]].map(label => (screen.getByLabelText(label) as HTMLInputElement).value)).toEqual(['20', '20', '80', '80']);
    expect(labels().some(text => text.includes('0–1'))).toBe(false);
    await user.click(screen.getByRole('button', { name: copy.setBox }));
    expect((await generateRequest(user)).prompts.box).toEqual([[0.2, 0.2], [0.8, 0.8]]);
  });
  it('fills the box fields in percent after a drawn box', async () => {
    const user = await openCoordinates();
    await user.click(screen.getByRole('radio', { name: 'Box' }));
    const canvas = screen.getByRole('img', { name: copy.source });
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 200, height: 100, right: 200, bottom: 100, x: 0, y: 0, toJSON: () => ({}) });
    fireEvent.click(canvas, { clientX: 50, clientY: 10 }); fireEvent.click(canvas, { clientX: 150, clientY: 90 });
    expect(copy.boxFields.map(label => (screen.getByLabelText(label) as HTMLInputElement).value)).toEqual(['25', '10', '75', '90']);
  });
});
