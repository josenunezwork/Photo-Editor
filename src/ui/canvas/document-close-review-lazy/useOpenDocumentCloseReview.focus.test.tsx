// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { DocumentTabTransitionObserver } from '@/lib/document/documentTabTransitionOutcome';
import { createBlankDocument } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { createHistoryState } from '@/state/history';
import type { OpenDocumentCloseVisit } from '@/ui/canvas/hooks/useOpenDocumentCloseLauncher';

import { DOCUMENT_CLOSE_REVIEW_COPY as COPY } from './documentCloseReviewCopy';
import type { CloseDocumentTab } from './documentCloseReviewModel';
import { OpenDocumentCloseReview } from './OpenDocumentCloseReview';

let frames: Map<number, FrameRequestCallback>;
let serial = 0;
beforeEach(() => {
  frames = new Map();
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    const id = ++serial;
    frames.set(id, callback);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
  useEditorStore.setState({ ...useEditorStore.getInitialState(), document: createBlankDocument(4, 4, 'First'),
    history: createHistoryState(), hubOpen: false, dirty: true });
  const session = useEditorStore.getState().captureDocumentSession();
  useDocumentTabsStore.setState({ ...useDocumentTabsStore.getInitialState(), activeTabId: 'first', tabs: [
    { id: 'first', title: 'First', kind: 'document', dirty: true, memoryBytes: 64, session },
    { id: 'second', title: 'Second', kind: 'document', dirty: true, memoryBytes: 64,
      session: { ...session, document: createBlankDocument(4, 4, 'Second'), history: createHistoryState() } },
  ] });
});
afterEach(() => { cleanup(); document.body.replaceChildren(); vi.unstubAllGlobals(); });

function flushFrames() {
  act(() => {
    const pending = [...frames.values()];
    frames.clear();
    pending.forEach((frame) => frame(0));
  });
}

async function pendingNativeCancel() {
  const canvas = document.createElement('section');
  document.body.append(canvas);
  const native = document.createElement('div');
  native.setAttribute('role', 'alertdialog');
  native.setAttribute('data-gimpshop-focus-layer', 'true');
  native.setAttribute('data-state', 'open');
  native.setAttribute('aria-labelledby', 'native-close-title');
  const title = document.createElement('h2');
  title.id = 'native-close-title';
  title.textContent = COPY.nativeCloseTitle;
  const cancel = document.createElement('button');
  native.append(title, cancel);
  let observer: DocumentTabTransitionObserver | undefined;
  let resolve: (() => void) | undefined;
  let nativeOpen = false;
  let nativeOpener: Element | null = null;
  const method: CloseDocumentTab = vi.fn((_id, observe) => {
    nativeOpener = document.activeElement;
    observer = observe;
    nativeOpen = true;
    canvas.setAttribute('aria-hidden', 'true');
    document.body.append(native);
    cancel.focus();
    return new Promise<void>((settle) => { resolve = settle; });
  });
  const editor = useEditorStore.getState();
  const visit: OpenDocumentCloseVisit = { token: 'focus-review', active: true, opener: null,
    canvas: new WeakRef(canvas), document: new WeakRef(editor.document!), history: new WeakRef(editor.history),
    epoch: editor.documentReplacementEpoch, tabId: 'first', hubOpen: false, method: new WeakRef(method) };
  render(<OpenDocumentCloseReview visit={visit} currentMethod={() => method} editIsActive={() => false}
    nativeCloseDialogOpen={() => nativeOpen} adopt={() => true} dismiss={() => undefined} />);
  fireEvent.click(screen.getByRole('checkbox', { name: COPY.choose(1, 'First') }));
  fireEvent.click(screen.getByRole('checkbox', { name: COPY.choose(2, 'Second') }));
  const review = screen.getByRole('button', { name: COPY.reviewCount(2) });
  review.focus();
  fireEvent.click(review);
  flushFrames();
  const inspected = screen.getByRole('button', { name: COPY.inspect(1, 'First') });
  expect(document.activeElement).toBe(inspected);
  const close = screen.getByRole('button', { name: COPY.close });
  close.focus();
  fireEvent.click(close);
  await act(async () => {
    nativeOpen = false;
    native.setAttribute('data-state', 'closed');
    observer?.({ phase: 'settled', outcome: { disposition: 'cancelled', code: 'none' } });
    resolve?.();
    await Promise.resolve();
  });
  await act(async () => {
    // Exit-time presentation notifications still see Radix's hidden canvas.
    canvas.setAttribute('aria-hidden', 'true');
    await Promise.resolve();
  });
  const removeNative = async () => {
    await act(async () => {
      canvas.removeAttribute('aria-hidden');
      native.remove();
      await Promise.resolve();
    });
  };
  return { inspected, native, cancel, close, method, removeNative, nativeOpener };
}

describe('Close dialog focus', () => {
  it('waits for exact portal cleanup without retiring the review, then focuses the cancelled inspected row', async () => {
    const { inspected, cancel, close, method, removeNative } = await pendingNativeCancel();
    flushFrames();
    expect(document.activeElement).toBe(cancel);
    expect(screen.getByRole('status').textContent).not.toBe(COPY.retired);
    expect(close.hasAttribute('disabled')).toBe(true);
    expect(method).toHaveBeenCalledTimes(1);
    await removeNative();
    flushFrames();
    expect(document.activeElement).toBe(inspected);
    expect(screen.getByRole('status').textContent).not.toBe(COPY.retired);
  });

  it('preserves a newer review focus while the exact portal exits', async () => {
    const { removeNative } = await pendingNativeCancel();
    const second = screen.getByRole('button', { name: COPY.inspect(2, 'Second') });
    act(() => second.focus());
    await removeNative();
    flushFrames();
    expect(document.activeElement).toBe(second);
  });

  it('gives native return focus a stable opener across the disabled close action', async () => {
    const { inspected, nativeOpener, removeNative } = await pendingNativeCancel();
    const review = screen.getByRole('dialog', { name: COPY.title });
    expect(nativeOpener).toBe(review);
    act(() => review.focus());
    expect(screen.getByRole('status').textContent).not.toBe(COPY.retired);
    await removeNative();
    flushFrames();
    expect(document.activeElement).toBe(inspected);
    expect(screen.getByRole('status').textContent).not.toBe(COPY.retired);
  });

  it('does not restore after a newer keyboard gesture in the review', async () => {
    const { inspected, removeNative } = await pendingNativeCancel();
    fireEvent.keyDown(screen.getByRole('dialog', { name: COPY.title }), { key: 'Tab' });
    await removeNative();
    flushFrames();
    expect(document.activeElement).not.toBe(inspected);
  });

  it('cancels the handoff when the source changes during native exit', async () => {
    const { inspected, removeNative } = await pendingNativeCancel();
    act(() => {
      const state = useEditorStore.getState();
      state.setLayerName(state.document!.layers[0].id, 'Changed during native exit');
    });
    await removeNative();
    flushFrames();
    expect(document.activeElement).not.toBe(inspected);
    expect(screen.getByRole('status').textContent).toBe(COPY.retired);
    expect(screen.queryByRole('button', { name: COPY.close })).toBeNull();
  });

  it('releases the waiting handoff when the review unmounts', async () => {
    const { inspected, removeNative } = await pendingNativeCancel();
    cleanup();
    await removeNative();
    flushFrames();
    expect(document.activeElement).not.toBe(inspected);
    expect(frames.size).toBe(0);
  });

  it('does not restore after an outside gesture on a nonfocusable surface', async () => {
    const { inspected, removeNative } = await pendingNativeCancel();
    const outside = document.createElement('div');
    document.body.append(outside);
    fireEvent.pointerDown(outside);
    await removeNative();
    flushFrames();
    expect(document.activeElement).not.toBe(inspected);
  });

  it('does not steal a newer outside focus after removal and before the settlement frame', async () => {
    const { removeNative } = await pendingNativeCancel();
    await removeNative();
    const outside = document.createElement('button');
    document.body.append(outside);
    act(() => outside.focus());
    flushFrames();
    expect(document.activeElement).toBe(outside);
  });
});

describe('Document close review copy', () => {
  it('explains Save and Close for background tabs without promising the removed Switch to Save button', () => {
    expect(COPY.saveGuidance).not.toMatch(/Switch to Save/iu);
    expect(COPY.saveGuidance).toContain('Save and Close');

    const canvas = document.createElement('section');
    document.body.append(canvas);
    const method: CloseDocumentTab = vi.fn(() => Promise.resolve());
    const editor = useEditorStore.getState();
    const visit: OpenDocumentCloseVisit = {
      token: 'copy-review', active: true, opener: null,
      canvas: new WeakRef(canvas), document: new WeakRef(editor.document!), history: new WeakRef(editor.history),
      epoch: editor.documentReplacementEpoch, tabId: 'first', hubOpen: false, method: new WeakRef(method),
    };
    render(<OpenDocumentCloseReview visit={visit} currentMethod={() => method} editIsActive={() => false}
      nativeCloseDialogOpen={() => false} adopt={() => true} dismiss={() => undefined} />);

    const dialogText = screen.getByRole('dialog', { name: COPY.title }).textContent ?? '';
    expect(dialogText).toContain(COPY.saveGuidance);
    expect(dialogText).not.toMatch(/Switch to Save/iu);
  });
});
