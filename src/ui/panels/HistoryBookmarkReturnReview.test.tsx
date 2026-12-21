// @vitest-environment jsdom
import { useRef } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createHistoryBookmark, type HistoryBookmark } from '@/lib/history/historyBookmarks';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { currentHistoryIndex } from '@/state/history';
import { useHistoryBookmarkReturnReview } from './useHistoryBookmarkReturnReview';
import { useHistorySnapshotWorkflow } from './useHistorySnapshotWorkflow';
import { BOOKMARK_RETURN_REVIEW_COPY as COPY } from './history-return-lazy/bookmarkReturnReviewCopy';
import { projectBookmarkReturnInterval } from './history-return-lazy/bookmarkReturnReviewModel';

beforeEach(() => {
  vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  useEditorStore.getState().setDocument(createBlankDocument(2, 2));
  useEditorStore.setState({ hubOpen: false, zenMode: false, showPanels: true, experienceMode: 'pro', collapsedPanels: { ...useEditorStore.getState().collapsedPanels, history: false } });
});
afterEach(() => { cleanup(); useEditorStore.getState().setDocument(null); vi.restoreAllMocks(); });

function bookmarkHere() {
  const result = createHistoryBookmark([], useEditorStore.getState().history, 'Named target');
  if (!result.bookmark) throw new Error('Expected native bookmark.');
  return result.bookmark;
}
function edit() {
  const state = useEditorStore.getState();
  const layer = state.document!.layers[0]!;
  state.setLayerVisibility(layer.id, !layer.visible);
}
function Host({ bookmark }: { bookmark: HistoryBookmark }) {
  const documentId = useEditorStore(state => state.document?.id ?? null);
  const workflow = useHistoryBookmarkReturnReview([bookmark]);
  const snapshots = useHistorySnapshotWorkflow();
  const timelineRef = useRef<HTMLDivElement>(null);
  const Body = workflow.Body;
  return <section data-history-document-id={documentId}>
    <button onClick={event => workflow.begin(bookmark, event.currentTarget)}>Review</button>
    <div ref={timelineRef} />
    {workflow.visit && Body ? <div data-history-return-review>
      <Body workflow={workflow} jump={value => snapshots.jump(value, documentId)} timelineRef={timelineRef}
        clearPreview={() => undefined} clearFilters={() => undefined} filtering={false} />
    </div> : null}
  </section>;
}
async function open(bookmark: HistoryBookmark) {
  render(<Host bookmark={bookmark} />);
  const opener = screen.getByRole('button', { name: 'Review' });
  opener.focus(); fireEvent.click(opener);
  const submit = await screen.findByRole('button', { name: COPY.submit });
  await waitFor(() => expect(submit.getAttribute('aria-disabled')).toBe('false'));
  return submit;
}

describe('named return review native replay', () => {
  it('says what will happen in plain words and fills only the return button', async () => {
    const bookmark = bookmarkHere(); edit(); edit();
    const submit = await open(bookmark);
    expect(screen.getByText('These steps will be undone or redone to reach the bookmark.')).toBeTruthy();
    expect(submit.textContent).toBe('Return to this step');
    const filled = screen.getAllByRole('button').filter(button => button.className.includes('bg-action'));
    expect(filled).toEqual([submit]);
  });

  it('confirms document-then-cursor Undo steps and consumes the exact gesture', async () => {
    const bookmark = bookmarkHere(); edit(); edit();
    const submit = await open(bookmark);
    expect(screen.getByRole('list', { name: COPY.commands }).children).toHaveLength(2);
    fireEvent.click(submit);
    expect(screen.getByText(COPY.confirmed)).toBeTruthy();
    expect(currentHistoryIndex(useEditorStore.getState().history)).toBe(-1);
    const settled = useEditorStore.getState().history;
    fireEvent.click(submit);
    expect(useEditorStore.getState().history).toBe(settled);
  });

  it('confirms the same native sequence in the Redo direction', async () => {
    edit(); edit(); const bookmark = bookmarkHere();
    useEditorStore.getState().jumpToHistory(-1);
    const submit = await open(bookmark);
    fireEvent.click(submit);
    expect(screen.getByText(COPY.confirmed)).toBeTruthy();
    expect(currentHistoryIndex(useEditorStore.getState().history)).toBe(1);
  });

  it('classifies document away/back reentry as unconfirmed even when the native destination is reached', async () => {
    const bookmark = bookmarkHere(); edit(); edit();
    let armed = false;
    let injected = false;
    const stop = useEditorStore.subscribe((next, previous) => {
      if (!armed || injected || next.document === previous.document) return;
      injected = true;
      useEditorStore.setState({ document: { ...next.document!, name: 'Foreign reentry' } });
      useEditorStore.setState({ document: next.document });
    });
    try {
      const submit = await open(bookmark);
      armed = true;
      fireEvent.click(submit);
      expect(injected).toBe(true);
      expect(currentHistoryIndex(useEditorStore.getState().history)).toBe(-1);
      expect(screen.getByText(COPY.unconfirmed)).toBeTruthy();
      expect(screen.queryByText(COPY.confirmed)).toBeNull();
    } finally { stop(); }
  });

  it('classifies nested native Redo and Undo as unconfirmed even when the destination is reached', async () => {
    const bookmark = bookmarkHere(); edit();
    let armed = false;
    let injected = false;
    const stop = useEditorStore.subscribe((next, previous) => {
      if (!armed || injected || next.history.undoStack.length !== previous.history.undoStack.length - 1) return;
      injected = true;
      useEditorStore.getState().redo();
      useEditorStore.getState().undo();
    });
    try {
      const submit = await open(bookmark);
      armed = true;
      fireEvent.click(submit);
      expect(injected).toBe(true);
      expect(currentHistoryIndex(useEditorStore.getState().history)).toBe(-1);
      expect(screen.getByText(COPY.unconfirmed)).toBeTruthy();
      expect(screen.queryByText(COPY.confirmed)).toBeNull();
    } finally { stop(); }
  });

  it('retires a review after a synchronous panel departure and return', async () => {
    const bookmark = bookmarkHere(); edit();
    await open(bookmark);
    act(() => { useEditorStore.setState({ hubOpen: true }); useEditorStore.setState({ hubOpen: false }); });
    expect(screen.queryByRole('button', { name: COPY.submit })).toBeNull();
    expect(currentHistoryIndex(useEditorStore.getState().history)).toBe(0);
  });

  it('makes a changed source stale until the same bookmark is explicitly reviewed again', async () => {
    const bookmark = bookmarkHere(); edit();
    const submit = await open(bookmark);
    act(edit);
    expect(submit.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(submit);
    expect(currentHistoryIndex(useEditorStore.getState().history)).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: COPY.refresh }));
    expect(submit.getAttribute('aria-disabled')).toBe('false');
    fireEvent.click(submit);
    expect(screen.getByText(COPY.confirmed)).toBeTruthy();
  });

  it('projects bounded pages of the exact native return order', () => {
    const bookmark = bookmarkHere();
    for (let index = 0; index < 61; index += 1) edit();
    const history = useEditorStore.getState().history;
    const first = projectBookmarkReturnInterval(history, bookmark)!;
    const last = projectBookmarkReturnInterval(history, bookmark, 50)!;
    expect(first.rows).toHaveLength(50);
    expect(last.rows).toHaveLength(11);
    expect(first.rows[0]?.label).toBe(history.undoStack[60]!.label);
    expect(last.rows[10]?.label).toBe(history.undoStack[0]!.label);
    expect(last.rows[10]?.ordinal).toBe(61);
  });
});
