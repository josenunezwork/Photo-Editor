import { useCallback, useLayoutEffect, useRef, useState, type ComponentType, type RefObject } from 'react';

import type { HistoryBookmark } from '@/lib/history/historyBookmarks';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import type { HistoryState } from '@/state/history';
import type { HistoryBookmarkReturnResult } from './historyBookmarkReturnReviewCopy';

export type BookmarkReturnLiveState = ReturnType<typeof useEditorStore.getState>;
export interface BookmarkReturnVisit {
  readonly token: object;
  readonly id: number;
  readonly revision: number;
  readonly phase: 'loading' | 'failed' | 'reviewed' | 'stale' | 'missing' | 'consumed';
}
interface Source {
  state: BookmarkReturnLiveState;
  bookmark: HistoryBookmark;
  version: number;
}
type DispatchObserver = (next: BookmarkReturnLiveState, previous: BookmarkReturnLiveState, live: BookmarkReturnLiveState) => void;
export interface BookmarkReturnReviewProps {
  workflow: BookmarkReturnWorkflow;
  /**
   * 'loading' means steps are still being read from disk: History has not moved, and `whenLoaded`
   * gets the outcome once. It returns whether the review was still open to show that outcome.
   */
  jump: (bookmark: HistoryBookmark, whenLoaded: (result: HistoryBookmarkReturnResult) => boolean) =>
    HistoryBookmarkReturnResult | { readonly status: 'loading' };
  timelineRef: RefObject<HTMLDivElement | null>;
  clearPreview: () => void;
  clearFilters: () => void;
  filtering: boolean;
}
export interface BookmarkReturnWorkflow {
  visit: BookmarkReturnVisit | null;
  Body: ComponentType<BookmarkReturnReviewProps> | null;
  begin: (bookmark: HistoryBookmark, opener: HTMLButtonElement) => void;
  read: (token: object, exact?: boolean) => Source | null;
  refresh: (token: object) => Source | null;
  consume: (token: object, observer: DispatchObserver) => Source | null;
  finish: (token: object) => boolean;
  close: (origin?: HTMLElement) => void;
}
interface Owner {
  visit: BookmarkReturnVisit;
  bookmark: HistoryBookmark;
  available: boolean;
  document: WeakRef<Document>;
  history: WeakRef<HistoryState>;
  documentId: string;
  epoch: number;
  documentRevision: number;
  sourceVersion: number;
  nativeJump: WeakRef<BookmarkReturnLiveState['jumpToHistory']>;
  showPanels: boolean;
  experienceMode: BookmarkReturnLiveState['experienceMode'];
  panel: WeakRef<HTMLElement>;
  opener: WeakRef<HTMLElement>;
  dispatchObserver: DispatchObserver | null;
  stop: () => void;
  drain: () => void;
}

export function returnReviewVisible(element: HTMLElement | null | undefined): element is HTMLElement {
  const view = element?.ownerDocument.defaultView;
  if (!element?.isConnected || !view || !element.getClientRects().length) return false;
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    if (node.hidden || node.hasAttribute('inert') || node.getAttribute('aria-hidden') === 'true') return false;
    const style = view.getComputedStyle(node);
    if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse' || style.opacity === '0') return false;
  }
  return true;
}
function presented(owner: Owner, state: BookmarkReturnLiveState): boolean {
  const panel = owner.panel.deref();
  return !!panel && state.document?.id === owner.documentId && state.documentReplacementEpoch === owner.epoch
    && !state.hubOpen && !state.zenMode && state.showPanels === owner.showPanels && state.experienceMode === owner.experienceMode
    && (state.experienceMode === 'essentials' ? state.activeEssentialPanel === 'history' : !state.collapsedPanels.history)
    && panel.dataset.historyDocumentId === owner.documentId && returnReviewVisible(panel)
    && (owner.visit.phase !== 'loading' || (panel.ownerDocument.visibilityState !== 'hidden' && panel.ownerDocument.hasFocus()));
}
function exact(owner: Owner, state: BookmarkReturnLiveState): boolean {
  return state.document === owner.document.deref() && state.history === owner.history.deref()
    && state.document?.revision === owner.documentRevision && state.jumpToHistory === owner.nativeJump.deref();
}
function captureSource(owner: Owner, state: BookmarkReturnLiveState): void {
  if (!state.document) return;
  owner.document = new WeakRef(state.document);
  owner.history = new WeakRef(state.history);
  owner.documentRevision = state.document.revision;
  owner.nativeJump = new WeakRef(state.jumpToHistory);
}
function sameBookmark(a: HistoryBookmark, b: HistoryBookmark): boolean {
  return a.id === b.id && a.createdAt === b.createdAt && a.name === b.name && a.targetLabel === b.targetLabel
    && a.anchor.sessionId === b.anchor.sessionId && a.anchor.commandToken === b.anchor.commandToken
    && a.anchor.baselineFirstCommandToken === b.anchor.baselineFirstCommandToken;
}
function sameBookmarkIdentity(a: HistoryBookmark, b: HistoryBookmark): boolean {
  return a.id === b.id && a.createdAt === b.createdAt && a.anchor.sessionId === b.anchor.sessionId
    && a.anchor.commandToken === b.anchor.commandToken
    && (a.anchor.baselineFirstCommandToken === b.anchor.baselineFirstCommandToken
      || (a.anchor.commandToken === null && a.anchor.baselineFirstCommandToken === null));
}
function detachedBookmark(bookmark: HistoryBookmark): HistoryBookmark {
  return { ...bookmark, name: bookmark.name.slice(0, 80), targetLabel: bookmark.targetLabel.slice(0, 160), anchor: { ...bookmark.anchor } };
}

function observeReturnVisit(
  owner: Owner,
  isCurrent: () => boolean,
  publish: (owner: Owner, phase: BookmarkReturnVisit['phase']) => void,
  depart: () => void,
): void {
  const panel = owner.panel.deref();
  if (!panel) { depart(); return; }
  const page = panel.ownerDocument;
  const view = page.defaultView;
  const drawer = panel.closest('[data-narrow-panel-sheet]');
  const inspectDrawer = (records: MutationRecord[] = []) => {
    if (drawer && (drawer.getAttribute('data-narrow-panel-sheet') !== 'open'
      || drawer.getAttribute('aria-hidden') === 'true'
      || records.some(record => record.oldValue === 'closed' || record.oldValue === 'true'))) depart();
  };
  const observer = drawer ? new MutationObserver(inspectDrawer) : null;
  if (drawer) observer?.observe(drawer, { attributes: true, attributeOldValue: true, attributeFilter: ['data-narrow-panel-sheet', 'aria-hidden'] });
  const unsubscribe = useEditorStore.subscribe((next, previous) => {
    if (!isCurrent()) return;
    const live = useEditorStore.getState();
    if ([previous, next, live].some(value => !presented(owner, value))) { depart(); return; }
    if (previous.document !== next.document || previous.history !== next.history || previous.jumpToHistory !== next.jumpToHistory
      || next.document !== live.document || next.history !== live.history || next.jumpToHistory !== live.jumpToHistory) owner.sourceVersion += 1;
    if (owner.dispatchObserver) { owner.dispatchObserver(next, previous, live); return; }
    if (owner.visit.phase === 'consumed' || owner.visit.phase === 'failed') return;
    if ([previous, next, live].some(value => !exact(owner, value))) {
      if (owner.visit.phase === 'loading') depart();
      else if (owner.visit.phase === 'reviewed') publish(owner, 'stale');
    }
  });
  // Once shown, another window leaves the review as it is; the store watch marks it stale if the photo moves on.
  const away = () => { if (owner.visit.phase === 'loading') depart(); };
  const visibility = () => { if (owner.visit.phase === 'loading' && page.visibilityState === 'hidden') depart(); };
  const pendingInteraction = (event: Event) => {
    const target = event.target;
    if (owner.visit.phase === 'loading' && target !== owner.opener.deref()
      && !(target instanceof Element && target.closest('[data-history-return-review]'))) depart();
  };
  page.addEventListener('visibilitychange', visibility);
  page.addEventListener('pointerdown', pendingInteraction, true);
  page.addEventListener('keydown', pendingInteraction, true);
  page.addEventListener('focusin', pendingInteraction, true);
  view?.addEventListener('blur', away);
  view?.addEventListener('pagehide', depart);
  owner.drain = () => inspectDrawer(observer?.takeRecords());
  owner.stop = () => {
    unsubscribe(); observer?.disconnect();
    page.removeEventListener('visibilitychange', visibility);
    page.removeEventListener('pointerdown', pendingInteraction, true);
    page.removeEventListener('keydown', pendingInteraction, true);
    page.removeEventListener('focusin', pendingInteraction, true);
    view?.removeEventListener('blur', away);
    view?.removeEventListener('pagehide', depart);
  };
}

/** Own departure before optional loading; late imports never recreate a retired visit. */
export function useHistoryBookmarkReturnReview(bookmarks: readonly HistoryBookmark[]): BookmarkReturnWorkflow {
  const ownerRef = useRef<Owner | null>(null);
  const mountedRef = useRef(false);
  const sequenceRef = useRef(0);
  const [visit, setVisit] = useState<BookmarkReturnVisit | null>(null);
  const [Body, setBody] = useState<ComponentType<BookmarkReturnReviewProps> | null>(null);
  // Admit by what the panel renders from (document id, epoch, History): a layer switch rewraps
  // the document object without changing them and must not refuse a review.
  const rendered = useEditorStore.getState();
  const renderedDocumentId = rendered.document?.id ?? null;
  const renderedHistory = new WeakRef(rendered.history);
  const renderedEpoch = rendered.documentReplacementEpoch;

  const release = useCallback(() => {
    const owner = ownerRef.current;
    ownerRef.current = null;
    if (owner) {
      const stop = owner.stop;
      owner.dispatchObserver = null;
      owner.stop = () => undefined;
      owner.drain = () => undefined;
      stop();
    }
    if (mountedRef.current) setVisit(null);
  }, []);
  useLayoutEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; release(); };
  }, [release]);
  const publish = useCallback((owner: Owner, phase: BookmarkReturnVisit['phase']) => {
    if (ownerRef.current !== owner || !mountedRef.current) return;
    owner.visit = { ...owner.visit, phase, revision: owner.visit.revision + 1 };
    setVisit(owner.visit);
  }, []);
  const close = useCallback((origin?: HTMLElement) => {
    const owner = ownerRef.current;
    owner?.drain();
    if (!owner || ownerRef.current !== owner) return;
    const opener = owner.opener.deref();
    const restore = origin && owner.panel.deref()?.contains(origin)
      && origin.ownerDocument.activeElement === origin && presented(owner, useEditorStore.getState());
    release();
    if (restore && returnReviewVisible(opener)) {
      try { opener.focus({ preventScroll: true }); } catch { /* Closing does not require focus acceptance. */ }
    }
  }, [release]);
  const read = useCallback((token: object, requireExact = true): Source | null => {
    const owner = ownerRef.current;
    owner?.drain();
    if (!owner || ownerRef.current !== owner || owner.visit.token !== token || !mountedRef.current) return null;
    const state = useEditorStore.getState();
    if (!presented(owner, state)) { release(); return null; }
    if (requireExact && (!owner.available || owner.visit.phase !== 'reviewed' || !exact(owner, state))) {
      if (owner.visit.phase === 'reviewed') publish(owner, owner.available ? 'stale' : 'missing');
      return null;
    }
    return { state, bookmark: owner.bookmark, version: owner.sourceVersion };
  }, [publish, release]);

  // Bookmark metadata belongs to the panel; reconcile only its selected descriptor after commit.
  useLayoutEffect(() => {
    const owner = ownerRef.current;
    if (!owner) return;
    if (!presented(owner, useEditorStore.getState())) { release(); return; }
    const current = bookmarks.find(bookmark => bookmark.id === owner.bookmark.id);
    const surviving = owner.available && !!current && sameBookmarkIdentity(owner.bookmark, current);
    const changed = surviving && !sameBookmark(owner.bookmark, current);
    if (surviving) owner.bookmark = detachedBookmark(current);
    owner.available = surviving;
    if (owner.visit.phase === 'consumed' || owner.visit.phase === 'failed') return;
    if (!surviving && owner.visit.phase !== 'missing') publish(owner, 'missing');
    else if (changed && owner.visit.phase !== 'stale') publish(owner, 'stale');
  });

  const begin = (bookmark: HistoryBookmark, opener: HTMLButtonElement) => {
    const state = useEditorStore.getState();
    const panel = opener.closest<HTMLElement>('[data-history-document-id]');
    if (!mountedRef.current || !state.document || !panel || !returnReviewVisible(opener)
      || state.document.id !== renderedDocumentId || state.history !== renderedHistory.deref()
      || state.documentReplacementEpoch !== renderedEpoch || !bookmarks.some(value => sameBookmark(value, bookmark))) return;
    release();
    const owner: Owner = {
      visit: { token: {}, id: ++sequenceRef.current, phase: 'loading', revision: 0 }, bookmark: detachedBookmark(bookmark), available: true,
      document: new WeakRef(state.document), history: new WeakRef(state.history), documentId: state.document.id,
      epoch: state.documentReplacementEpoch, documentRevision: state.document.revision, sourceVersion: 0,
      nativeJump: new WeakRef(state.jumpToHistory),
      showPanels: state.showPanels, experienceMode: state.experienceMode, panel: new WeakRef(panel), opener: new WeakRef(opener),
      dispatchObserver: null, stop: () => undefined, drain: () => undefined,
    };
    if (!presented(owner, state)) return;
    ownerRef.current = owner;
    const depart = () => { if (ownerRef.current === owner) release(); };
    observeReturnVisit(owner, () => ownerRef.current === owner, publish, depart);
    setVisit(owner.visit);
    void import('./history-return-lazy/HistoryBookmarkReturnReview').then(module => {
      owner.drain();
      if (ownerRef.current !== owner || !mountedRef.current) return;
      if (!presented(owner, useEditorStore.getState()) || !exact(owner, useEditorStore.getState())) { depart(); return; }
      setBody(() => module.HistoryBookmarkReturnReview);
      publish(owner, owner.visit.phase === 'loading' ? 'reviewed' : owner.visit.phase);
    }).catch(() => { if (ownerRef.current === owner) publish(owner, 'failed'); });
  };
  const refresh = useCallback((token: object): Source | null => {
    const source = read(token, false);
    const owner = ownerRef.current;
    if (!source || !owner || owner.dispatchObserver) return null;
    captureSource(owner, source.state);
    publish(owner, owner.available ? 'reviewed' : 'missing');
    return owner.available ? source : null;
  }, [publish, read]);
  const consume = useCallback((token: object, observer: DispatchObserver): Source | null => {
    const source = read(token);
    const owner = ownerRef.current;
    if (!source || !owner) return null;
    owner.dispatchObserver = observer;
    publish(owner, 'consumed');
    return source;
  }, [publish, read]);
  const finish = useCallback((token: object): boolean => {
    const owner = ownerRef.current;
    if (!owner || owner.visit.token !== token) return false;
    owner.dispatchObserver = null;
    if (!read(token, false)) return false;
    captureSource(owner, useEditorStore.getState());
    return true;
  }, [read]);
  return { visit, Body, begin, read, refresh, consume, finish, close };
}
