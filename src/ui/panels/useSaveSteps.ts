import { useCallback, useLayoutEffect, useRef, useState, type ComponentType } from 'react';

import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import type { HistoryState } from '@/state/history';

type LiveState = ReturnType<typeof useEditorStore.getState>;
export interface SaveStepsReview {
  readonly visit: object;
  readonly revision: number;
  readonly documentId: string;
  readonly name: string;
  readonly phase: 'reviewed' | 'stale' | 'retired';
}
export interface SaveStepsDialogProps {
  readonly workflow: SaveStepsWorkflow;
}
export interface SaveStepsWorkflow {
  readonly review: SaveStepsReview | null;
  readonly Dialog: ComponentType<SaveStepsDialogProps> | null;
  readonly loadFailed: boolean;
  readonly begin: (opener: HTMLElement) => void;
  readonly read: (visit: object) => LiveState | null;
  readonly refresh: (visit: object) => boolean;
  readonly close: (visit: object) => void;
  readonly admitPresentation: (visit: object) => boolean;
  readonly dismissLoadFailure: () => void;
  readonly invalidate: (visit: object) => void;
}
interface Owner {
  review: SaveStepsReview;
  document: WeakRef<Document>;
  history: WeakRef<HistoryState>;
  epoch: number;
  documentRevision: number;
  undoCount: number;
  redoCount: number;
  opener: WeakRef<HTMLElement>;
  focusOrigin: WeakRef<Element> | null;
  presented: boolean;
  identities: WeakMap<object, number>;
  nextIdentity: number;
  sourceStamp: string;
  unsubscribe: () => void;
}

function identity(owner: Owner, value: object | undefined): number {
  if (!value) return 0;
  let id = owner.identities.get(value);
  if (id === undefined) { id = ++owner.nextIdentity; owner.identities.set(value, id); }
  return id;
}
function historyStamp(owner: Owner, history: HistoryState): string {
  const stack = (commands: HistoryState['undoStack']) => commands.map((command) => [
    identity(owner, command), identity(owner, command.recipeMintWitness),
    identity(owner, command.do), identity(owner, command.undo), command.label.slice(0, 240),
  ]);
  return JSON.stringify([stack(history.undoStack), stack(history.redoStack)]);
}
function stopObserving(owner: Owner): void {
  const unsubscribe = owner.unsubscribe;
  owner.unsubscribe = () => undefined;
  unsubscribe();
}

function visible(opener: HTMLElement | undefined): boolean {
  if (!opener?.isConnected || opener.matches(':disabled') || opener.getClientRects().length === 0
    || opener.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
  for (let node: HTMLElement | null = opener; node; node = node.parentElement) {
    const style = window.getComputedStyle(node);
    if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse' || style.opacity === '0') return false;
  }
  return true;
}
function mayPresent(owner: Owner): boolean {
  const active = globalThis.document.activeElement;
  return !globalThis.document.hidden && visible(owner.opener.deref())
    && (active === owner.opener.deref() || active === owner.focusOrigin?.deref()
      || active === globalThis.document.body || active === globalThis.document.documentElement);
}
function phase(owner: Owner, state: LiveState): SaveStepsReview['phase'] {
  if (owner.review.phase === 'retired' || state.hubOpen || state.document?.id !== owner.review.documentId
    || state.documentReplacementEpoch !== owner.epoch) return 'retired';
  if (owner.review.phase === 'stale' || state.document !== owner.document.deref()
    || state.document.revision !== owner.documentRevision || state.history !== owner.history.deref()
    || state.history.undoStack.length !== owner.undoCount || state.history.redoStack.length !== owner.redoCount
    || historyStamp(owner, state.history) !== owner.sourceStamp) return 'stale';
  return 'reviewed';
}

/** The resident owner admits one optional visit without retaining native History commands. */
export function useSaveSteps(): SaveStepsWorkflow {
  const ownerRef = useRef<Owner | null>(null);
  const mountedRef = useRef(false);
  const focusFrameRef = useRef<number | null>(null);
  const [review, setReview] = useState<SaveStepsReview | null>(null);
  const [Dialog, setDialog] = useState<ComponentType<SaveStepsDialogProps> | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  const release = useCallback(() => {
    const owner = ownerRef.current;
    ownerRef.current = null;
    if (owner) stopObserving(owner);
    if (focusFrameRef.current !== null) window.cancelAnimationFrame(focusFrameRef.current);
    focusFrameRef.current = null;
  }, []);
  useLayoutEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; release(); };
  }, [release]);

  const publishPhase = useCallback((owner: Owner, next: SaveStepsReview['phase']) => {
    if (!mountedRef.current || ownerRef.current !== owner || next === owner.review.phase) return;
    owner.review = { ...owner.review, phase: next };
    if (!owner.presented) {
      release();
      setReview(null);
      return;
    }
    setReview(owner.review);
    if (next === 'retired') stopObserving(owner);
  }, [release]);

  const begin = useCallback((opener: HTMLElement) => {
    const state = useEditorStore.getState();
    if (!mountedRef.current || ownerRef.current || !state.document || state.hubOpen
      || !state.history.undoStack.length || !visible(opener)) return;
    release();
    setLoadFailed(false);
    const owner: Owner = {
      review: { visit: {}, revision: 0, documentId: state.document.id,
        name: state.document.name.slice(0, 160), phase: 'reviewed' },
      document: new WeakRef(state.document), history: new WeakRef(state.history),
      epoch: state.documentReplacementEpoch, documentRevision: state.document.revision,
      undoCount: state.history.undoStack.length, redoCount: state.history.redoStack.length,
      opener: new WeakRef(opener), presented: false, unsubscribe: () => undefined,
      focusOrigin: globalThis.document.activeElement ? new WeakRef(globalThis.document.activeElement) : null,
      identities: new WeakMap(), nextIdentity: 0, sourceStamp: '',
    };
    owner.sourceStamp = historyStamp(owner, state.history);
    ownerRef.current = owner;
    const observe = (live: LiveState, previous: LiveState) => {
      const before = phase(owner, previous);
      const after = phase(owner, live);
      publishPhase(owner, before === 'retired' || after === 'retired' ? 'retired'
        : before === 'stale' || after === 'stale' ? 'stale' : 'reviewed');
    };
    const unsubscribe = useEditorStore.subscribe(observe);
    const pendingGesture = () => {
      if (!owner.presented && ownerRef.current === owner) { release(); setReview(null); }
    };
    const depart = () => publishPhase(owner, 'retired');
    // Once shown, another window leaves the review as it is; the store watch marks it stale if the photo moves on.
    const away = () => { if (!owner.presented) depart(); };
    const visibility = () => { if (globalThis.document.hidden) away(); };
    const drawer = opener.closest('[data-narrow-panel-sheet]');
    const observer = new MutationObserver(() => {
      if (drawer?.getAttribute('data-narrow-panel-sheet') !== 'open') depart();
    });
    if (drawer) observer.observe(drawer, { attributes: true, attributeFilter: ['data-narrow-panel-sheet'] });
    globalThis.document.addEventListener('pointerdown', pendingGesture, true);
    globalThis.document.addEventListener('keydown', pendingGesture, true);
    globalThis.document.addEventListener('visibilitychange', visibility);
    window.addEventListener('blur', away);
    owner.unsubscribe = () => {
      unsubscribe(); observer.disconnect();
      globalThis.document.removeEventListener('pointerdown', pendingGesture, true);
      globalThis.document.removeEventListener('keydown', pendingGesture, true);
      globalThis.document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('blur', away);
    };
    setReview(owner.review);
    void import('./SaveStepsDialog').then((module) => {
      if (!mountedRef.current || ownerRef.current !== owner) return;
      if (owner.presented) return;
      if (phase(owner, useEditorStore.getState()) !== 'reviewed' || !mayPresent(owner)) {
        release(); setReview(null); return;
      }
      setDialog(() => module.SaveStepsDialog);
    }).catch(() => {
      if (!mountedRef.current || ownerRef.current !== owner || owner.presented) return;
      release(); setReview(null); setLoadFailed(true);
    });
  }, [publishPhase, release]);

  const admitPresentation = useCallback((visit: object) => {
    const owner = ownerRef.current;
    if (!mountedRef.current || !owner || owner.review.visit !== visit) return false;
    if (owner.presented) return true;
    if (phase(owner, useEditorStore.getState()) !== 'reviewed' || !mayPresent(owner)) {
      release(); setReview(null); return false;
    }
    owner.presented = true;
    return true;
  }, [release]);
  const read = useCallback((visit: object) => {
    const owner = ownerRef.current;
    if (!mountedRef.current || !owner || owner.review.visit !== visit || !owner.presented) return null;
    const live = useEditorStore.getState();
    const next = phase(owner, live);
    publishPhase(owner, next);
    return next === 'reviewed' ? live : null;
  }, [publishPhase]);
  const refresh = useCallback((visit: object) => {
    const owner = ownerRef.current;
    if (!mountedRef.current || !owner || owner.review.visit !== visit || !owner.presented) return false;
    const live = useEditorStore.getState();
    if (phase(owner, live) === 'retired' || !live.document) { publishPhase(owner, 'retired'); return false; }
    owner.document = new WeakRef(live.document); owner.history = new WeakRef(live.history);
    owner.documentRevision = live.document.revision;
    owner.undoCount = live.history.undoStack.length; owner.redoCount = live.history.redoStack.length;
    owner.sourceStamp = historyStamp(owner, live.history);
    owner.review = { ...owner.review, revision: owner.review.revision + 1, name: live.document.name.slice(0, 160), phase: 'reviewed' };
    setReview(owner.review);
    return true;
  }, [publishPhase]);
  const close = useCallback((visit: object) => {
    const owner = ownerRef.current;
    if (!owner || owner.review.visit !== visit) return;
    const mayRestore = phase(owner, useEditorStore.getState()) !== 'retired';
    release(); setReview(null);
    if (!mayRestore) return;
    focusFrameRef.current = window.requestAnimationFrame(() => {
      focusFrameRef.current = null;
      if (!mountedRef.current || ownerRef.current || phase(owner, useEditorStore.getState()) === 'retired') return;
      const active = globalThis.document.activeElement;
      if (active instanceof HTMLElement && active.isConnected && active !== globalThis.document.body
        && active !== globalThis.document.documentElement && !active.closest('[data-gimpshop-focus-layer="true"][data-state="closed"]')) return;
      const opener = owner.opener.deref();
      if (visible(opener)) opener?.focus({ preventScroll: true });
    });
  }, [release]);
  const dismissLoadFailure = useCallback(() => setLoadFailed(false), []);
  const invalidate = useCallback((visit: object) => {
    const owner = ownerRef.current;
    if (owner?.review.visit === visit) publishPhase(owner, 'stale');
  }, [publishPhase]);
  return { review, Dialog, loadFailed, begin, read, refresh, close, admitPresentation, dismissLoadFailure, invalidate };
}
