// @vitest-environment jsdom
import { act, cleanup, fireEvent, render as renderUnwrapped, renderHook, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/ui/primitives';
import { AskReferenceDrop } from './AskReferenceDrop';
import { AskReferencePill, type AskReferencePillProps } from './AskReferencePill';
import { resetAskReferenceAttachmentState, useStagedAskReference } from './askReferenceAttachmentState';
import { ASK_REFERENCE_DROP_COPY } from './askReferenceDropCopy';

function render(element: ReactElement) { return renderUnwrapped(element, { wrapper: TooltipProvider }); }

/** The 24 leading bytes of a PNG, enough for the size read the attachment makes on the device. */
function png(name = 'look.png'): File {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(bytes.buffer).setUint32(16, 640);
  new DataView(bytes.buffer).setUint32(20, 320);
  return new File([bytes as BlobPart], name, { type: 'image/png' });
}

type Item = { kind: string; type: string; getAsFile: () => File | null };
const imageDrag = (file = png()) => ({ types: ['Files'], files: [file], items: [{ kind: 'file', type: file.type, getAsFile: () => file }] as Item[] });
const textDrag = { types: ['text/plain'], files: [], items: [{ kind: 'string', type: 'text/plain', getAsFile: () => null }] as Item[] };
const linkDrag = { types: ['text/uri-list', 'text/plain'], files: [], items: [
  { kind: 'string', type: 'text/uri-list', getAsFile: () => null }, { kind: 'string', type: 'text/plain', getAsFile: () => null }] as Item[] };

const panelOverlay = () => document.querySelector('[data-ask-reference-drop-overlay="true"]');
const photoSplit = () => document.querySelector('[data-ask-photo-drop="true"]');
const half = (which: 'open' | 'ask') => document.querySelector<HTMLElement>(`[data-ask-photo-drop-half="${which}"]`)!;
const flush = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); await new Promise(resolve => setTimeout(resolve, 0)); });

let canvas: HTMLElement;
let photo: HTMLElement;

beforeEach(() => {
  canvas = document.createElement('section');
  canvas.id = 'canvas-workspace';
  photo = document.createElement('canvas');
  canvas.append(photo);
  document.body.append(canvas);
});

afterEach(() => {
  cleanup();
  canvas.remove();
  resetAskReferenceAttachmentState();
});

function mountPanel(documentId: string | null = 'doc-1') {
  render(<AskReferenceDrop documentId={documentId}><div data-testid="thread">Thread</div><textarea data-ask-composer="true" /></AskReferenceDrop>);
  return screen.getByTestId('thread');
}

describe('AskReferenceDrop', () => {
  it('a drag of text or a link lights nothing, on the panel or on the photo', () => {
    const thread = mountPanel();
    for (const dataTransfer of [textDrag, linkDrag]) {
      fireEvent.dragEnter(thread, { dataTransfer });
      fireEvent.dragOver(thread, { dataTransfer });
      fireEvent.dragEnter(photo, { dataTransfer });
      fireEvent.dragOver(photo, { dataTransfer });
      expect(panelOverlay()).toBeNull();
      expect(photoSplit()).toBeNull();
      expect(document.querySelector('[data-ask-reference-drop-lit="true"]')).toBeNull();
    }
  });

  it('lights the whole panel for an image and attaches it when dropped there', async () => {
    const staged = renderHook(() => useStagedAskReference('doc-1'));
    const thread = mountPanel();
    const dataTransfer = imageDrag();
    fireEvent.dragEnter(thread, { dataTransfer });
    expect(panelOverlay()?.textContent).toBe(ASK_REFERENCE_DROP_COPY.panelDrop);
    // The canvas's own open-a-file notice steps aside for a target that cancels the enter.
    const seen = vi.fn((event: DragEvent) => event.defaultPrevented);
    window.addEventListener('dragenter', seen);
    fireEvent.dragEnter(panelOverlay()!, { dataTransfer });
    window.removeEventListener('dragenter', seen);
    expect(seen).toHaveReturnedWith(true);
    fireEvent.drop(panelOverlay()!, { dataTransfer });
    await flush();
    expect(staged.result.current).toMatchObject({ name: 'look.png', width: 640, height: 320 });
    expect(panelOverlay()).toBeNull();
    expect(document.activeElement).toBe(document.querySelector('textarea'));
  });

  it('splits the photo for an image; a drop on "Open as a photo" goes on to open it and never stages a reference', async () => {
    const staged = renderHook(() => useStagedAskReference('doc-1'));
    mountPanel();
    const dataTransfer = imageDrag();
    fireEvent.dragEnter(photo, { dataTransfer });
    expect(half('open').textContent).toBe(ASK_REFERENCE_DROP_COPY.openAsPhoto);
    expect(half('ask').textContent).toBe(ASK_REFERENCE_DROP_COPY.showAsk);
    // The window fallback that opens dropped files must still receive this drop, uncancelled.
    const opened = vi.fn((event: DragEvent) => event.defaultPrevented);
    window.addEventListener('drop', opened);
    try {
      fireEvent.dragEnter(half('open'), { dataTransfer });
      fireEvent.dragOver(half('open'), { dataTransfer });
      fireEvent.drop(half('open'), { dataTransfer });
      await flush();
    } finally { window.removeEventListener('drop', opened); }
    expect(opened).toHaveBeenCalledTimes(1);
    expect(opened).toHaveReturnedWith(false);
    expect(staged.result.current).toBeNull();
    expect(photoSplit()).toBeNull();
  });

  it('a drop on "Add to Ask" attaches the image and keeps it from the open-a-file fallback', async () => {
    const staged = renderHook(() => useStagedAskReference('doc-1'));
    mountPanel();
    const dataTransfer = imageDrag();
    fireEvent.dragEnter(photo, { dataTransfer });
    const opened = vi.fn();
    window.addEventListener('drop', opened);
    try {
      fireEvent.dragEnter(half('ask'), { dataTransfer });
      fireEvent.dragOver(half('ask'), { dataTransfer });
      fireEvent.drop(half('ask'), { dataTransfer });
      await flush();
    } finally { window.removeEventListener('drop', opened); }
    expect(opened).not.toHaveBeenCalled();
    expect(staged.result.current?.name).toBe('look.png');
  });

  it('stays inert without a photo to attach to', () => {
    const thread = mountPanel(null);
    fireEvent.dragEnter(thread, { dataTransfer: imageDrag() });
    fireEvent.dragEnter(photo, { dataTransfer: imageDrag() });
    expect(panelOverlay()).toBeNull();
    expect(photoSplit()).toBeNull();
  });
});

describe('AskReferencePill route line and uses', () => {
  const pill = (overrides: Partial<AskReferencePillProps> = {}) => render(<AskReferencePill state="ready" name="look.png" previewUrl={null}
    width={1200} height={800} unused={false} disabled={false} onRemove={vi.fn()} {...overrides} />);
  const routeLine = () => document.querySelector('[data-ask-reference-route]');

  it('the pill reads "Stays on this device unless you confirm" when the route is on-device', () => {
    pill({ route: 'device' });
    expect(routeLine()?.textContent).toBe('Stays on this device unless you confirm');
  });

  it('while the unused line says the image stayed here, the "Stays" line is not said twice, but a route to the engine still is', () => {
    pill({ route: 'device', unused: true });
    expect(routeLine()).toBeNull();
    expect(document.querySelector('[data-ask-reference-unused]')?.textContent).toBe('Stayed on this device. Only the image engine uses images.');
    cleanup();
    pill({ route: 'engine', unused: true });
    expect(routeLine()?.textContent).toBe('Can go to the image engine after you confirm');
  });

  it('says where the image goes only for the engine route, and nothing for an unknown one', () => {
    const { rerender } = pill({ route: 'engine' });
    expect(routeLine()?.textContent).toBe(ASK_REFERENCE_DROP_COPY.sent);
    rerender(<AskReferencePill state="ready" name="look.png" previewUrl={null} width={1200} height={800} unused={false} disabled={false} onRemove={vi.fn()} route={null} />);
    expect(routeLine()).toBeNull();
    expect(screen.getByText('1200 × 800')).toBeTruthy();
  });

  it('offers the three uses on their own row under the pill only when asked, and a busy box refuses the tap', () => {
    const onUse = vi.fn();
    const { rerender } = pill({ onUse, use: 'background' });
    const labels = Array.from(document.querySelectorAll('[data-ask-reference-use]')).map(button => button.textContent);
    expect(labels).toEqual(['For its look', 'As background', 'In the photo']);
    expect(document.querySelector('[data-ask-reference-pill-row] [data-ask-reference-uses]')).toBeNull();
    expect(document.querySelector('[data-ask-reference-use="background"]')?.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByText('In the photo'));
    expect(onUse).toHaveBeenCalledWith('insert');
    rerender(<AskReferencePill state="ready" name="look.png" previewUrl={null} width={1200} height={800} unused={false} disabled onRemove={vi.fn()} onUse={onUse} />);
    fireEvent.click(screen.getByText('For its look'));
    expect(onUse).toHaveBeenCalledTimes(1);
    rerender(<AskReferencePill state="ready" name="look.png" previewUrl={null} width={1200} height={800} unused={false} disabled={false} onRemove={vi.fn()} />);
    expect(document.querySelector('[data-ask-reference-uses]')).toBeNull();
  });
});
