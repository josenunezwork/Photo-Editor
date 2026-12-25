// @vitest-environment jsdom
import { TooltipProvider } from '@/ui/primitives';
import { act, cleanup, fireEvent, render as renderUnwrapped, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { beforeAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Size = { width: number; height: number } | null;
const reads = vi.hoisted(() => ({ pending: [] as Array<(size: { width: number; height: number } | null) => void>, calls: 0 }));

vi.mock('./askReferenceAttachmentState', async importOriginal => {
  const actual = await importOriginal<typeof import('./askReferenceAttachmentState')>();
  return {
    ...actual,
    readAskReferenceImageDimensions: () => {
      reads.calls += 1;
      return new Promise<Size>(resolve => { reads.pending.push(resolve); });
    },
  };
});

const canvas = vi.hoisted(() => ({ actions: null as { openImageFile: (file: File, mode?: string) => Promise<void> } | null }));
vi.mock('@/ui/canvas/CanvasActionsContext', async importOriginal => ({
  ...await importOriginal<typeof import('@/ui/canvas/CanvasActionsContext')>(), useOptionalCanvasActions: () => canvas.actions,
}));

import { useEditorStore } from '@/state/editorStore';
import { ASK_HELD_SEND_MS, AskComposer, type AskComposerProps } from './AskComposer';
import { ASK_COPY } from './askCopy';
import { ASK_REFERENCE_ATTACHMENT_COPY, peekAskReference, resetAskReferenceAttachmentState } from './askReferenceAttachmentState';
import { preloadAskReferenceSurfaces } from '@/ui/automation/agentRun/creative/partner/AskComposer';

// The surfaces these tests read load behind lazy seats; fetch them first so they draw at once, as after Ask paints.
beforeAll(() => Promise.all([preloadAskReferenceSurfaces()]));

function render(element: ReactElement) { return renderUnwrapped(element, { wrapper: TooltipProvider }); }

function props(overrides: Partial<AskComposerProps> = {}): AskComposerProps {
  return { text: '', continuation: false, requestHistory: [], requestSessionId: 'session', submitLabel: ASK_COPY.submit, canSubmit: true,
    disabledReason: null, onChange: vi.fn(), onSubmit: vi.fn(), onClear: vi.fn(),
    composing: false, onCompositionChange: vi.fn(), documentId: 'doc-1', ...overrides };
}

const WORDS = 'Make it look like this';
const png = (name: string) => new File([new Uint8Array(24)], name, { type: 'image/png' });
const field = () => screen.getByRole('textbox') as HTMLTextAreaElement;
const pill = () => document.querySelector<HTMLElement>('[data-ask-reference-pill="true"]');
const unreadableLine = () => document.querySelector<HTMLElement>('[data-ask-reference-unreadable="true"]');
function drop(file: File) {
  const form = field().closest('form')!;
  fireEvent.drop(form, { dataTransfer: { files: [file], items: [], types: ['Files'], getData: () => '' } });
}
const enter = (extra: Partial<KeyboardEventInit> = {}) => fireEvent.keyDown(field(), { key: 'Enter', ...extra });
async function settle(size: Size) {
  const resolve = reads.pending.shift();
  if (!resolve) throw new Error('no read in flight');
  await act(async () => { resolve(size); await Promise.resolve(); });
}

beforeEach(() => { reads.pending.length = 0; reads.calls = 0; });
afterEach(() => {
  cleanup();
  resetAskReferenceAttachmentState();
  canvas.actions = null;
  vi.useRealTimers();
});

describe('AskComposer: an image attached just before Enter', () => {
  it('holds the send until the read settles, then sends once with the image handed off', async () => {
    const onSubmit = vi.fn(() => { sentWith.push(peekAskReference('doc-1', WORDS)?.name ?? null); });
    const sentWith: Array<string | null> = [];
    render(<AskComposer {...props({ text: WORDS, onSubmit })} />);
    drop(png('reference.png'));
    expect(reads.calls).toBe(1);
    enter();
    expect(onSubmit).not.toHaveBeenCalled();
    await settle({ width: 640, height: 320 });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(sentWith).toEqual(['reference.png']);
    expect(peekAskReference('doc-1', WORDS)?.name).toBe('reference.png');
    expect(pill()).not.toBeNull();
  });

  it('double-start proof: three Enters and a Cmd+Enter while reading send exactly once', async () => {
    const onSubmit = vi.fn();
    render(<AskComposer {...props({ text: WORDS, onSubmit })} />);
    drop(png('reference.png'));
    enter();
    enter();
    enter();
    enter({ metaKey: true });
    expect(onSubmit).not.toHaveBeenCalled();
    await settle({ width: 640, height: 320 });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    // Nothing later re-fires the spent hold.
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(peekAskReference('doc-1', WORDS)?.name).toBe('reference.png');
  });

  it('sends once without the image when it cannot be read, and the unreadable line says so', async () => {
    const onSubmit = vi.fn();
    render(<AskComposer {...props({ text: WORDS, onSubmit })} />);
    drop(png('broken.png'));
    enter();
    expect(onSubmit).not.toHaveBeenCalled();
    await settle(null);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(peekAskReference('doc-1', WORDS)).toBeNull();
    expect(unreadableLine()?.textContent).toBe(ASK_REFERENCE_ATTACHMENT_COPY.unreadable('broken.png'));
  });

  it('does not send when the words change while held', async () => {
    const onSubmit = vi.fn();
    const mounted = render(<AskComposer {...props({ text: WORDS, onSubmit })} />);
    drop(png('reference.png'));
    enter();
    mounted.rerender(<AskComposer {...props({ text: `${WORDS} please`, onSubmit })} />);
    await settle({ width: 640, height: 320 });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(pill()).not.toBeNull();
  });

  it('lets the hold expire after ASK_HELD_SEND_MS with no send', async () => {
    vi.useFakeTimers();
    const onSubmit = vi.fn();
    render(<AskComposer {...props({ text: WORDS, onSubmit })} />);
    drop(png('reference.png'));
    enter();
    act(() => { vi.advanceTimersByTime(ASK_HELD_SEND_MS + 10); });
    await settle({ width: 640, height: 320 });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(pill()).not.toBeNull();
  });

  it('cancels the hold when composition starts', async () => {
    const onSubmit = vi.fn();
    render(<AskComposer {...props({ text: WORDS, onSubmit })} />);
    drop(png('reference.png'));
    enter();
    fireEvent.compositionStart(field());
    fireEvent.compositionEnd(field());
    await settle({ width: 640, height: 320 });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('a reload hold still sends once reload ends, even if an old read never settled', () => {
    vi.useFakeTimers();
    const onSubmit = vi.fn();
    const mounted = render(<AskComposer {...props({ text: WORDS, onSubmit, canSubmit: false, holdSendWhileReloading: true })} />);
    drop(png('hang.png'));
    act(() => { vi.advanceTimersByTime(ASK_HELD_SEND_MS + 10); });
    enter();
    mounted.rerender(<AskComposer {...props({ text: WORDS, onSubmit, canSubmit: true, holdSendWhileReloading: true })} />);
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('a reload hold waiting on a fresh read still expires ASK_HELD_SEND_MS after the Enter press', async () => {
    vi.useFakeTimers();
    const onSubmit = vi.fn();
    const mounted = render(<AskComposer {...props({ text: WORDS, onSubmit, canSubmit: false, holdSendWhileReloading: true })} />);
    enter();
    act(() => { vi.advanceTimersByTime(ASK_HELD_SEND_MS - 1000); });
    drop(png('slow.png'));
    act(() => { vi.advanceTimersByTime(900); });
    mounted.rerender(<AskComposer {...props({ text: WORDS, onSubmit, canSubmit: true, holdSendWhileReloading: true })} />);
    expect(onSubmit).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(2100); });
    await settle({ width: 640, height: 320 });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('Enter during reload while a read is fresh still sends when reload ends after the read goes stale', () => {
    vi.useFakeTimers();
    const onSubmit = vi.fn();
    const mounted = render(<AskComposer {...props({ text: WORDS, onSubmit, canSubmit: false, holdSendWhileReloading: true })} />);
    drop(png('hang.png'));
    act(() => { vi.advanceTimersByTime(1000); });
    enter();
    act(() => { vi.advanceTimersByTime(ASK_HELD_SEND_MS - 900); });
    mounted.rerender(<AskComposer {...props({ text: WORDS, onSubmit, canSubmit: true, holdSendWhileReloading: true })} />);
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('a reload hold waiting on a fresh unreadable read sends once and keeps the unreadable line if it settles in time', async () => {
    vi.useFakeTimers();
    const onSubmit = vi.fn();
    const mounted = render(<AskComposer {...props({ text: WORDS, onSubmit, canSubmit: false, holdSendWhileReloading: true })} />);
    enter();
    act(() => { vi.advanceTimersByTime(1000); });
    drop(png('broken.png'));
    act(() => { vi.advanceTimersByTime(500); });
    mounted.rerender(<AskComposer {...props({ text: WORDS, onSubmit, canSubmit: true, holdSendWhileReloading: false })} />);
    expect(onSubmit).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(500); });
    await settle(null);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(unreadableLine()?.textContent).toBe(ASK_REFERENCE_ATTACHMENT_COPY.unreadable('broken.png'));
  });

  it('sends immediately and once when no read is in flight', () => {
    const onSubmit = vi.fn();
    render(<AskComposer {...props({ text: WORDS, onSubmit })} />);
    enter();
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(reads.calls).toBe(0);
  });
});

describe('AskComposer: an added image where there is no image engine', () => {
  const uses = () => [...document.querySelectorAll<HTMLElement>('[data-ask-reference-use]')];

  it.each([true, false])('offers only what this device does with it: a layer in the photo (placed: %s)', async placed => {
    const onChange = vi.fn(), file = png('badge.png'), history = useEditorStore.getState().history;
    const openImageFile = vi.fn(async () => {
      if (placed) useEditorStore.setState({ history: { ...history, undoStack: [...history.undoStack, { label: 'Place image' } as never] } });
    });
    canvas.actions = { openImageFile };
    render(<AskComposer {...props({ noImageEngine: true, onChange })} />);
    drop(file);
    await settle({ width: 40, height: 40 });
    expect(uses().map(use => use.dataset.askReferenceUse)).toEqual(['insert']);
    await act(async () => { fireEvent.click(uses()[0]!); await Promise.resolve(); });
    expect(openImageFile).toHaveBeenCalledWith(file, 'place');
    expect(onChange).not.toHaveBeenCalled();
    // Refused, the image stays for another try.
    expect(pill() === null).toBe(placed);
    useEditorStore.setState({ history });
  });

  it('still writes the request for an engine that can take the image', async () => {
    const onChange = vi.fn();
    canvas.actions = { openImageFile: vi.fn(async () => {}) };
    render(<AskComposer {...props({ onChange })} />);
    drop(png('badge.png'));
    await settle({ width: 40, height: 40 });
    fireEvent.click(uses().find(use => use.dataset.askReferenceUse === 'insert')!);
    expect(onChange).toHaveBeenCalledWith('Put this image in the photo.');
    expect(canvas.actions.openImageFile).not.toHaveBeenCalled();
  });
});
