import { useCallback, useLayoutEffect, useRef, useState, type ComponentType, type RefObject } from 'react';

import { OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR } from '@/lib/shell/focusLayer';
import { useEditorStore } from '@/state/editorStore';
import type { EffectColorReviewProps } from '@/ui/panels/effect-color-review-lazy/EffectColorReview';
import { getOpDefinition, hasOp } from '@/engine/ops/registry';
import { findLayerById } from '@/model/Layer';
import { captureEffectStackDrag } from './effectStackDragModel';
import { inspectorNumericDraftActive } from './effectStackBrowserModel';
import { captureEffectColorSources, storedEffectColor, effectColorOwnsState, type EffectColorApplyResult, type EffectColorReviewOwner, type EffectColorSource } from './effectColorReviewOwner';
import { EFFECT_COLOR_REVIEW_COPY as COPY } from './effectColorReviewCopy';

export interface EffectColorReviewContext {
  readonly active: boolean;
  readonly documentId: string | null;
  readonly layerId: string;
  readonly nodeId: string;
  readonly admit: () => boolean;
  readonly dispatch: (owner: EffectColorReviewOwner, candidate: string, presented: () => boolean) => EffectColorApplyResult;
  readonly sectionRef: RefObject<HTMLDivElement>;
  readonly previewConflict: () => boolean;
}
interface Visit {
  readonly owner: EffectColorReviewOwner;
  readonly original: EffectColorReviewProps['original'];
  readonly sources: readonly EffectColorSource[];
  readonly panel: WeakRef<HTMLDivElement>;
  readonly opener: WeakRef<HTMLElement>;
  retired: boolean;
  applying: boolean;
  consumed: boolean;
  presented: boolean;
}
interface Observation {
  readonly drawer: WeakRef<Element> | null;
  readonly observer: MutationObserver | null;
  readonly stop: () => void;
}
interface ReviewState {
  readonly visit: Visit | null;
  readonly Body: ComponentType<EffectColorReviewProps> | null;
  readonly message: string;
}

const PREVIEW_ATTRIBUTES = ['data-effect-comparison-active', 'data-effect-solo-active', 'data-look-preview-active', 'data-transient-document-preview-active', 'data-history-scrub-active', 'data-wand-preview-active'];

function ownReview(token?: string): HTMLElement | undefined {
  return token ? [...globalThis.document.querySelectorAll<HTMLElement>('[data-effect-color-review]')]
    .find((element) => element.dataset.effectColorReview === token) : undefined;
}

function previewDeparted(records: MutationRecord[]): boolean {
  const canvas = globalThis.document.getElementById('canvas-workspace');
  return PREVIEW_ATTRIBUTES.some((name) => canvas?.getAttribute(name) === 'true')
    || records.some((record) => record.target === canvas && PREVIEW_ATTRIBUTES.includes(record.attributeName ?? '')
      && record.oldValue === 'true');
}

function drawerDeparted(drawer: Element | null, records: MutationRecord[], token?: string): boolean {
  const maskedByReview = ownReview(token) !== undefined;
  return drawer !== null && (drawer.getAttribute('data-narrow-panel-sheet') !== 'open'
    || (!maskedByReview && drawer.getAttribute('aria-hidden') === 'true') || records.some((record) => record.target === drawer
      && ((record.attributeName === 'data-narrow-panel-sheet' && record.oldValue === 'closed')
        || (!maskedByReview && record.attributeName === 'aria-hidden' && record.oldValue === 'true'))));
}

function panelPresented(panel: HTMLDivElement, token?: string): boolean {
  if (!panel.isConnected || globalThis.document.visibilityState !== 'visible' || inspectorNumericDraftActive(panel) || previewDeparted([])) return false;
  const review = ownReview(token);
  for (let element: HTMLElement | null = panel; element; element = element.parentElement) {
    const style = getComputedStyle(element);
    if (element.hidden || element.hasAttribute('inert') || style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse'
      || (!review && element.getAttribute('aria-hidden') === 'true')) return false;
  }
  return [...globalThis.document.querySelectorAll(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR)]
    .every((surface) => surface.contains(panel) || Boolean(review && surface.contains(review)));
}

/** Ancestor removal and concealment retire even when a later mutation restores the same presentation. */
function presentationDeparted(visit: Visit, records: MutationRecord[]): boolean {
  const panel = visit.panel.deref();
  if (!panel?.isConnected) return true;
  const review = ownReview(visit.owner.token);
  return records.some((record) => {
    if (record.type === 'childList') return [...record.removedNodes].some((node) => node === panel || node.contains(panel));
    if (!(record.target instanceof HTMLElement) || !record.target.contains(panel)) return false;
    if (record.attributeName === 'hidden' || record.attributeName === 'inert') return true;
    if (record.attributeName === 'aria-hidden') return !review && record.oldValue === 'true';
    if (record.attributeName === 'class') return record.target !== globalThis.document.body && record.target !== globalThis.document.documentElement;
    if (record.attributeName === 'style') return /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*(?:hidden|collapse))\b/i.test(record.oldValue ?? '');
    return false;
  });
}

/** Admission captures only settled native state; previews and active numeric drafts refuse the visit. */
function settleEffectColorAdmission(context: EffectColorReviewContext, opener: WeakRef<HTMLElement>, parameter: string): Visit | null {
  const panel = context.sectionRef.current;
  const target = opener.deref();
  if (!context.active || context.previewConflict() || !panel || !target?.isConnected || !panel.contains(target)
    || globalThis.document.activeElement !== target || !panelPresented(panel)
    || drawerDeparted(panel.closest('[data-narrow-panel-sheet]'), [])) return null;
  const state = useEditorStore.getState();
  if (state.document?.id !== context.documentId || state.activeLayerId !== context.layerId) return null;
  const base = captureEffectStackDrag(state, context.nodeId);
  const node = findLayerById(state.document?.layers, context.layerId)?.effects.find((entry) => entry.id === context.nodeId);
  const definition = node && hasOp(node.type) ? getOpDefinition(node.type) : null;
  const spec = definition?.params.find((entry) => entry.name === parameter && entry.kind === 'color');
  const original = node?.params[parameter];
  const owner = base && node && spec && definition && typeof original === 'string' && storedEffectColor(original)
    ? { ...base, node: new WeakRef(node), parameter, label: spec.label, effectLabel: definition.label, original } : null;
  if (!owner || !effectColorOwnsState(owner, useEditorStore.getState())) return null;
  return { owner, original: owner.original, sources: captureEffectColorSources(state), panel: new WeakRef(panel), opener,
    retired: false, applying: false, consumed: false, presented: false };
}

function observeEffectColorVisit(visit: Visit, closeLoadingRef: RefObject<HTMLButtonElement>, validate: () => void, retire: () => void): Observation {
  const drawerElement = visit.panel.deref()?.closest('[data-narrow-panel-sheet]');
  const drawer = drawerElement ? new WeakRef(drawerElement) : null;
  const observer = new MutationObserver((records) => {
    if (drawerDeparted(drawer?.deref() ?? null, records, visit.owner.token) || previewDeparted(records) || presentationDeparted(visit, records)) retire();
    else validate();
  });
  const leave = () => retire();
  const visibility = () => { if (globalThis.document.visibilityState !== 'visible') retire(); };
  const focus = (event: FocusEvent) => {
    const target = event.target;
    const review = ownReview(visit.owner.token);
    if (target === visit.opener.deref()
      || (target === closeLoadingRef.current && closeLoadingRef.current?.dataset.effectColorLoadingVisit === visit.owner.token)
      || (target instanceof Element && review
      && (target.closest(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR)?.contains(review) || target.hasAttribute('data-radix-focus-guard')))) return;
    retire();
  };
  const unsubscribe = useEditorStore.subscribe((next, previous) => {
    if (!visit.applying && !visit.consumed && (!effectColorOwnsState(visit.owner, previous)
      || !effectColorOwnsState(visit.owner, next) || !effectColorOwnsState(visit.owner, useEditorStore.getState()))) retire();
    validate();
  });
  const stop = () => {
    unsubscribe();
    window.removeEventListener('blur', leave);
    window.removeEventListener('pagehide', leave);
    globalThis.document.removeEventListener('visibilitychange', visibility);
    globalThis.document.removeEventListener('focusin', focus, true);
  };
  try {
    for (let element: HTMLElement | null = visit.panel.deref() ?? null; element; element = element.parentElement) {
      observer.observe(element, { attributes: true, attributeFilter: ['hidden', 'inert', 'aria-hidden', 'class', 'style', 'data-narrow-panel-sheet'], attributeOldValue: true, childList: true });
    }
    const canvas = globalThis.document.getElementById('canvas-workspace');
    if (canvas) observer.observe(canvas, { attributes: true, attributeFilter: PREVIEW_ATTRIBUTES, attributeOldValue: true });
    window.addEventListener('blur', leave);
    window.addEventListener('pagehide', leave);
    globalThis.document.addEventListener('visibilitychange', visibility);
    globalThis.document.addEventListener('focusin', focus, true);
  } catch (error) {
    observer.disconnect();
    stop();
    throw error;
  }
  return { drawer, observer, stop };
}

/** One settled effect owns one detached review; departure permanently retires the visit, including late loading. */
export function useEffectColorReview(context: EffectColorReviewContext) {
  const contextRef = useRef(context);
  contextRef.current = context;
  const visitRef = useRef<Visit | null>(null);
  const observationRef = useRef<Observation | null>(null);
  const openingRef = useRef(false);
  const closeLoadingRef = useRef<HTMLButtonElement>(null);
  const focusFrameRef = useRef<number | null>(null);
  const [review, setReview] = useState<ReviewState>({ visit: null, Body: null, message: '' });

  const stopObservation = useCallback(() => {
    const observation = observationRef.current;
    observationRef.current = null;
    observation?.observer?.disconnect();
    observation?.stop();
  }, []);
  const close = useCallback(() => {
    const visit = visitRef.current;
    const ownedPendingFocus = visit && !visit.presented && (globalThis.document.activeElement === visit.opener.deref()
      || (globalThis.document.activeElement === closeLoadingRef.current
        && closeLoadingRef.current?.dataset.effectColorLoadingVisit === visit.owner.token));
    if (visit) visit.retired = true;
    visitRef.current = null;
    stopObservation();
    setReview({ visit: null, Body: null, message: '' });
    if (focusFrameRef.current !== null) { cancelAnimationFrame(focusFrameRef.current); focusFrameRef.current = null; }
    if (!visit || !ownedPendingFocus) return;
    focusFrameRef.current = requestAnimationFrame(() => {
      focusFrameRef.current = null;
      const active = globalThis.document.activeElement;
      if (visitRef.current || globalThis.document.visibilityState !== 'visible' || !globalThis.document.hasFocus()
        || (active instanceof HTMLElement && active.isConnected && active !== globalThis.document.body
          && active !== globalThis.document.documentElement && !active.closest('[data-gimpshop-focus-layer="true"][data-state="closed"]'))) return;
      const target = visit.opener.deref();
      const panel = visit.panel.deref();
      if (target?.isConnected && panel?.contains(target) && panelPresented(panel) && target.getClientRects().length > 0
        && getComputedStyle(target).visibility === 'visible' && !target.closest('[hidden], [inert], [aria-hidden="true"]')) {
        target.focus({ preventScroll: true });
      }
    });
  }, [stopObservation]);
  const retire = useCallback(() => {
    const visit = visitRef.current;
    if (!visit || visit.consumed) return;
    visit.retired = true;
    stopObservation();
    setReview((previous) => previous.visit === visit && (previous.message !== COPY.retired || (!visit.presented && previous.Body !== null))
      ? { ...previous, Body: visit.presented ? previous.Body : null, message: COPY.retired } : previous);
  }, [stopObservation]);
  const presented = useCallback((visit: Visit): boolean => {
    const current = contextRef.current;
    const panel = visit.panel.deref();
    const observation = observationRef.current;
    const records = observation?.observer?.takeRecords() ?? [];
    if (drawerDeparted(observation?.drawer?.deref() ?? null, records, visit.owner.token) || previewDeparted(records)
      || presentationDeparted(visit, records)) visit.retired = true;
    return visitRef.current === visit && !visit.retired && current.active && !current.previewConflict()
      && current.documentId === visit.owner.documentId && current.layerId === visit.owner.layerId && current.nodeId === visit.owner.sourceId
      && panel !== undefined && panel === current.sectionRef.current
      && panelPresented(panel, visit.owner.token);
  }, []);
  const validate = useCallback(() => {
    const visit = visitRef.current;
    if (visit && !visit.consumed && !visit.applying
      && (!presented(visit) || !effectColorOwnsState(visit.owner, useEditorStore.getState()))) retire();
  }, [presented, retire]);
  const present = useCallback((owner: EffectColorReviewOwner): boolean => {
    const visit = visitRef.current;
    const opener = visit?.opener.deref();
    if (!visit || visit.owner !== owner || visit.consumed || !presented(visit)
      || !effectColorOwnsState(owner, useEditorStore.getState())
      || (!visit.presented && (!opener?.isConnected || !visit.panel.deref()?.contains(opener)
        || globalThis.document.activeElement !== opener))) {
      if (visit?.owner === owner) retire();
      return false;
    }
    visit.presented = true;
    return true;
  }, [presented, retire]);
  useLayoutEffect(() => { validate(); });
  useLayoutEffect(() => () => {
    if (visitRef.current) visitRef.current.retired = true;
    visitRef.current = null;
    stopObservation();
    if (focusFrameRef.current !== null) { cancelAnimationFrame(focusFrameRef.current); focusFrameRef.current = null; }
  }, [stopObservation]);

  const open = useCallback(async (parameter: string, opener: WeakRef<HTMLElement>) => {
    if (openingRef.current || visitRef.current) return;
    openingRef.current = true;
    let visit: Visit | null = null;
    try {
      const current = contextRef.current;
      const target = opener.deref();
      if (current.active && !current.previewConflict() && target?.isConnected && current.sectionRef.current?.contains(target)
        && current.admit()) {
        target.focus({ preventScroll: true });
        visit = settleEffectColorAdmission(current, opener, parameter);
      }
    }
    catch { visit = null; }
    finally { openingRef.current = false; }
    if (!visit) { setReview({ visit: null, Body: null, message: COPY.unavailable }); return; }
    if (focusFrameRef.current !== null) { cancelAnimationFrame(focusFrameRef.current); focusFrameRef.current = null; }
    visitRef.current = visit;
    const ownedVisit = visit;
    try {
      observationRef.current = observeEffectColorVisit(ownedVisit, closeLoadingRef, validate, retire);
      setReview({ visit: ownedVisit, Body: null, message: COPY.loading });
      const loaded = await import('@/ui/panels/effect-color-review-lazy/EffectColorReview');
      validate();
      if (visitRef.current !== ownedVisit || ownedVisit.retired) return;
      if (globalThis.document.activeElement !== ownedVisit.opener.deref()) { retire(); return; }
      setReview({ visit: ownedVisit, Body: loaded.EffectColorReview, message: '' });
    } catch {
      if (visitRef.current !== ownedVisit) return;
      ownedVisit.retired = true;
      ownedVisit.consumed = true;
      stopObservation();
      setReview({ visit: ownedVisit, Body: null, message: COPY.loadFailed });
    }
  }, [retire, stopObservation, validate]);

  const dispatch = useCallback<EffectColorReviewProps['dispatch']>((owner, candidate) => {
    const visit = visitRef.current;
    if (!visit || visit.owner !== owner || visit.consumed || visit.applying) return 'refused';
    if (!presented(visit) || !effectColorOwnsState(owner, useEditorStore.getState())) {
      visit.retired = true;
      visit.consumed = true;
      stopObservation();
      setReview((previous) => previous.visit === visit ? { ...previous, message: COPY.refused } : previous);
      return 'refused';
    }
    visit.applying = true;
    let result: EffectColorApplyResult = 'unconfirmed';
    try { result = contextRef.current.dispatch(owner, candidate, () => presented(visit)); }
    catch { result = 'unconfirmed'; }
    finally {
      visit.applying = false;
      visit.consumed = true;
      stopObservation();
    }
    setReview((previous) => previous.visit === visit ? { ...previous, message: COPY[result] } : previous);
    return result;
  }, [presented, stopObservation]);

  return { ...review, open, close, closeLoadingRef, dispatch, present, available: Boolean(review.visit && !review.visit.retired && !review.visit.consumed) };
}
