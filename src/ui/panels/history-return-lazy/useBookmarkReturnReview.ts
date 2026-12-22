import { useLayoutEffect, useRef, useState } from 'react';

import { resolveHistoryBookmark } from '@/lib/history/historyBookmarks';
import { historyThumbnailKey } from '@/lib/history/historyVisuals';
import { useEditorStore } from '@/state/editorStore';
import { currentHistoryIndex } from '@/state/history';
import type { HistoryBookmarkReturnResult } from '@/ui/panels/historyBookmarkReturnReviewCopy';
import { returnReviewVisible, type BookmarkReturnReviewProps } from '@/ui/panels/useHistoryBookmarkReturnReview';
import { BOOKMARK_RETURN_REVIEW_COPY } from './bookmarkReturnReviewCopy';
import { projectBookmarkReturnInterval, sameReturnTimeline, type BookmarkReturnInterval } from './bookmarkReturnReviewModel';

interface Display {
  interval: BookmarkReturnInterval | null;
  result: HistoryBookmarkReturnResult | null;
  /** The return was asked for and its steps are still loading from disk. */
  pending?: boolean;
  revealFailed: boolean;
  revealRepeatAnnouncement: boolean;
}
interface Reveal {
  origin: WeakRef<HTMLButtonElement>;
  focus: WeakRef<Element> | null;
  document: WeakRef<NonNullable<ReturnType<typeof useEditorStore.getState>['document']>>;
  history: WeakRef<ReturnType<typeof useEditorStore.getState>['history']>;
  epoch: number;
  sourceVersion: number;
  focusing: HTMLElement | null;
  stop: () => void;
}

/** The consumed gesture calls the parent native adapter once; presentation cannot retry it. */
export function useBookmarkReturnReview(props: BookmarkReturnReviewProps) {
  const { workflow, jump, timelineRef, clearPreview, clearFilters, filtering } = props;
  const token = workflow.visit?.token;
  const controllerRef = useRef<{ initialized: boolean; consumed: boolean; display: Display }>({
    initialized: false, consumed: false, display: { interval: null, result: null, revealFailed: false, revealRepeatAnnouncement: false },
  });
  const revealRef = useRef<Reveal | null>(null);
  const [display, setDisplay] = useState<Display>(controllerRef.current.display);
  const publish = (next: Display) => { controllerRef.current.display = next; setDisplay(next); };
  const stopReveal = () => {
    const request = revealRef.current;
    revealRef.current = null;
    request?.stop();
  };
  useLayoutEffect(() => {
    const pending = revealRef;
    return () => { pending.current?.stop(); pending.current = null; };
  }, []);

  const failReveal = () => {
    stopReveal();
    const current = controllerRef.current.display;
    publish({ ...current, revealFailed: true, revealRepeatAnnouncement: !current.revealRepeatAnnouncement });
  };
  const finishReveal = () => {
    const request = revealRef.current;
    if (!request || !token) return;
    const source = workflow.read(token, false);
    const timeline = timelineRef.current;
    const origin = request.origin.deref();
    if (!source?.state.document || source.version !== request.sourceVersion
      || source.state.document !== request.document.deref() || source.state.history !== request.history.deref()
      || source.state.documentReplacementEpoch !== request.epoch || !returnReviewVisible(origin) || !returnReviewVisible(timeline)
      || !timeline.ownerDocument.hasFocus() || timeline.ownerDocument.activeElement !== request.focus?.deref()) { failReveal(); return; }
    const { state } = source;
    const index = currentHistoryIndex(state.history);
    const documentId = source.state.document.id;
    const key = historyThumbnailKey(documentId, state.history.undoStack[index] ?? null, index);
    const rows = timeline.querySelectorAll<HTMLButtonElement>('[data-history-key][aria-current="step"]');
    const row = rows[0];
    if (rows.length !== 1 || !returnReviewVisible(row) || row.disabled || row.getAttribute('role') !== 'option'
      || row.dataset.historyKey !== key || row.dataset.historyIndex !== index.toString()
      || timeline.closest<HTMLElement>('[data-history-document-id]')?.dataset.historyDocumentId !== documentId) { failReveal(); return; }
    request.focusing = row;
    try { row.focus({ preventScroll: true }); } catch { failReveal(); return; }
    const settled = workflow.read(token, false);
    const after = settled?.state;
    if (revealRef.current !== request) return;
    if (!settled || !after || settled.version !== request.sourceVersion || after.document !== request.document.deref() || after.history !== request.history.deref()
      || after.documentReplacementEpoch !== request.epoch || timelineRef.current !== timeline
      || timeline.ownerDocument.activeElement !== row || !returnReviewVisible(row) || !timeline.contains(row)
      || row.dataset.historyKey !== key || row.getAttribute('aria-current') !== 'step') { failReveal(); return; }
    stopReveal();
    try { row.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
    catch { failReveal(); return; }
    publish({ ...controllerRef.current.display, revealFailed: false });
  };

  useLayoutEffect(() => {
    if (!token) return;
    if (!controllerRef.current.initialized) {
      controllerRef.current.initialized = true;
      const source = workflow.read(token);
      publish({ interval: source ? projectBookmarkReturnInterval(source.state.history, source.bookmark) : null, result: null, revealFailed: false, revealRepeatAnnouncement: false });
    }
    if (revealRef.current && !filtering) finishReveal();
  });

  const refresh = () => {
    if (!token || controllerRef.current.display.pending) return;
    stopReveal();
    const source = workflow.refresh(token);
    controllerRef.current.consumed = false;
    publish({ interval: source ? projectBookmarkReturnInterval(source.state.history, source.bookmark) : null, result: null, revealFailed: false, revealRepeatAnnouncement: false });
  };
  const page = (offset: number) => {
    if (!token || controllerRef.current.consumed) return;
    const source = workflow.read(token);
    if (!source) return;
    publish({ interval: projectBookmarkReturnInterval(source.state.history, source.bookmark, offset), result: null, revealFailed: false, revealRepeatAnnouncement: false });
  };
  const submit = () => {
    if (!token || controllerRef.current.consumed) return;
    const reviewed = controllerRef.current.display.interval;
    const before = workflow.read(token);
    if (!reviewed || !before) return;
    const target = resolveHistoryBookmark(before.bookmark, before.state.history);
    if (!target || target.entryIndex !== reviewed.to || currentHistoryIndex(before.state.history) !== reviewed.from) return;
    let divergent = false;
    let documentPublished = false;
    const source = workflow.consume(token, (next, previous, live) => {
      for (const state of [previous, next, live]) {
        if (!sameReturnTimeline(before.state.history, state.history)
          || state.jumpToHistory !== before.state.jumpToHistory) divergent = true;
      }
      const from = currentHistoryIndex(previous.history);
      const to = currentHistoryIndex(next.history);
      if (to !== from && (Math.abs(to - from) !== 1 || Math.abs(reviewed.to - to) >= Math.abs(reviewed.to - from))) divergent = true;
      // Confirmation admits one document transition per native document-then-cursor step.
      // Track publications so an active-layer away/back pair cannot restore confirmation.
      if (previous.document !== next.document) {
        if (documentPublished || from === reviewed.to || to !== from) divergent = true;
        documentPublished = true;
      }
      if (to !== from) documentPublished = false;
      if (next.history !== live.history || next.document !== live.document) divergent = true;
    });
    if (!source) return;
    controllerRef.current.consumed = true;
    stopReveal();
    const unconfirmed: HistoryBookmarkReturnResult = { status: 'unconfirmed', notice: BOOKMARK_RETURN_REVIEW_COPY.unconfirmed };
    // Returns false when this visit closed before its answer came; the token keeps a late answer off a newer visit.
    const settle = (result: HistoryBookmarkReturnResult): boolean => {
      workflow.finish(token);
      const after = workflow.read(token, false);
      if (!after) return false;
      stopReveal();
      const final = resolveHistoryBookmark(source.bookmark, after.state.history);
      const doubtful = divergent || !sameReturnTimeline(before.state.history, after.state.history)
        || (result.status === 'confirmed' && (documentPublished || !final || final.entryIndex !== reviewed.to
          || currentHistoryIndex(after.state.history) !== reviewed.to));
      publish({ interval: { ...reviewed, rows: [] }, result: doubtful ? unconfirmed : result, revealFailed: false, revealRepeatAnnouncement: false });
      return true;
    };
    let outcome: ReturnType<typeof jump>;
    try { outcome = jump(source.bookmark, settle); }
    catch { outcome = unconfirmed; }
    // The visit stays consumed and observed until the load ends, so nothing can start a second return.
    if (outcome.status === 'loading') publish({ ...controllerRef.current.display, pending: true });
    else settle(outcome);
  };
  const showCurrent = (origin: HTMLButtonElement) => {
    if (!token || !returnReviewVisible(origin)) return;
    const source = workflow.read(token, false);
    const timeline = timelineRef.current;
    if (!source?.state.document || !timeline
      || origin.closest('[data-history-document-id]') !== timeline.closest('[data-history-document-id]')) return;
    stopReveal();
    const page = origin.ownerDocument;
    const request: Reveal = {
      origin: new WeakRef(origin), focus: page.activeElement ? new WeakRef(page.activeElement) : null,
      document: new WeakRef(source.state.document), history: new WeakRef(source.state.history),
      epoch: source.state.documentReplacementEpoch, sourceVersion: source.version, focusing: null, stop: () => undefined,
    };
    const cancel = () => { if (revealRef.current === request) stopReveal(); };
    const onFocus = (event: FocusEvent) => { if (event.target !== request.focusing) cancel(); };
    page.addEventListener('pointerdown', cancel, true);
    page.addEventListener('keydown', cancel, true);
    page.addEventListener('click', cancel, true);
    page.addEventListener('focusin', onFocus, true);
    request.stop = () => {
      page.removeEventListener('pointerdown', cancel, true);
      page.removeEventListener('keydown', cancel, true);
      page.removeEventListener('click', cancel, true);
      page.removeEventListener('focusin', onFocus, true);
    };
    revealRef.current = request;
    try { clearPreview(); } catch { failReveal(); return; }
    if (revealRef.current !== request) return;
    if (filtering) clearFilters();
    else finishReveal();
  };
  return { display, refresh, page, submit, showCurrent };
}
