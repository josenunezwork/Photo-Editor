import { memo, useCallback, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { Ruler } from 'lucide-react';

import { OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR } from '@/lib/shell/focusLayer';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { Tooltip } from '@/ui/primitives/Tooltip';

import { VIEW_BAR_NOTE_CLASS, VIEW_BAR_NOTE_STYLE } from './canvasCornerSeats';
import { onGuideEditRequest } from './guideEditRequest';
import { GUIDE_WORKFLOW_LAUNCHER_COPY as COPY } from './guideWorkflowLauncherCopy';
import type { GuideEditorState, GuideFocusDestination, GuideVisit, GuideWorkspaceComponent } from './guideWorkflowTypes';

interface Props {
  readonly hasDocument: boolean;
  readonly editIsActive: () => boolean;
}

const PREVIEW_ATTRIBUTES = ['data-effect-comparison-active', 'data-effect-solo-active', 'data-look-preview-active', 'data-transient-document-preview-active', 'data-history-scrub-active', 'data-wand-preview-active'];

function workspace(visit: GuideVisit): HTMLElement | undefined {
  return [...globalThis.document.querySelectorAll<HTMLElement>('[data-guide-workspace]')]
    .find((element) => element.dataset.guideWorkspace === visit.token);
}

function settled(state: GuideEditorState): boolean {
  const tabs = useDocumentTabsStore.getState();
  return state.document !== null && state.document.revision >= 0 && !state.hubOpen
    && !state.effectDraft && !state.opacityDraft && !state.effectSoloTarget
    && !state.compareEffectsEnabled && !state.compareEffectsPeek
    && !state.automationDocumentIsolationActive && !state.automationIsolationQuarantine
    && !state.studioPublicationTransitionQuarantine && !tabs.busy && !tabs.transitioning
    && tabs.automationLease === null && tabs.automationIsolation === null;
}

function contextMatches(visit: GuideVisit, state: GuideEditorState): boolean {
  return settled(state) && state.document?.id === visit.documentId
    && state.documentReplacementEpoch === visit.epoch && state.document.width === visit.width
    && state.document.height === visit.height && state.zenMode === visit.zenMode
    && state.experienceMode === visit.experienceMode;
}

function ownsSource(visit: GuideVisit, state: GuideEditorState): boolean {
  return contextMatches(visit, state) && visit.document.deref() === state.document
    && visit.history.deref() === state.history && state.document?.revision === visit.revision
    && state.showGuides === visit.showGuides;
}

function presented(visit: GuideVisit, records: MutationRecord[] = []): boolean {
  const canvas = visit.canvas.deref();
  if (!canvas?.isConnected || (!visit.presented && globalThis.document.visibilityState !== 'visible')
    || PREVIEW_ATTRIBUTES.some((name) => canvas.getAttribute(name) === 'true')
    || records.some((record) => (record.target === canvas && PREVIEW_ATTRIBUTES.includes(record.attributeName ?? '') && record.oldValue === 'true')
      || (record.type === 'childList' && [...record.removedNodes].some((node) => node === canvas || node.contains(canvas)))
      || (record.attributeName === 'hidden' && record.oldValue !== null)
      || (record.attributeName === 'style' && /(?:display\s*:\s*none|visibility\s*:\s*hidden)/i.test(record.oldValue ?? '')))) return false;
  const own = workspace(visit);
  for (let element: HTMLElement | null = canvas; element; element = element.parentElement) {
    if (element.hidden || element.style.display === 'none' || element.style.visibility === 'hidden'
      || (!own && (element.hasAttribute('inert') || element.getAttribute('aria-hidden') === 'true'))) return false;
  }
  return [...globalThis.document.querySelectorAll(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR)]
    .every((surface) => Boolean(own && surface.contains(own)));
}

/**
 * This resident owner observes loading and open visits; native edit proof lives in guide-workflow-lazy.
 * Memoised on its two props: it sits in the view bar, which re-renders on every zoom step.
 */
export const CanvasGuideWorkflowLauncher = memo(function CanvasGuideWorkflowLauncher({ hasDocument, editIsActive }: Props) {
  const contextRef = useRef(editIsActive);
  contextRef.current = editIsActive;
  const visitRef = useRef<GuideVisit | null>(null);
  const observationRef = useRef<{ observer: MutationObserver; stop: () => void } | null>(null);
  const focusFrameRef = useRef<number | null>(null);
  const cancelLoadingRef = useRef<HTMLButtonElement>(null);
  const launchRef = useRef<HTMLButtonElement>(null);
  const [review, setReview] = useState<{ visit: GuideVisit | null; Body: GuideWorkspaceComponent | null; message: string }>({ visit: null, Body: null, message: '' });

  const stopObservation = useCallback(() => {
    const observation = observationRef.current;
    observationRef.current = null;
    observation?.observer.disconnect();
    observation?.stop();
  }, []);
  const retire = useCallback(() => {
    const visit = visitRef.current;
    if (!visit || visit.retired) return;
    visit.retired = true;
    stopObservation();
    setReview((previous) => previous.visit === visit ? { ...previous, Body: visit.presented ? previous.Body : null, message: visit.presented ? COPY.retired : COPY.retiredLoading } : previous);
  }, [stopObservation]);
  const available = useCallback((visit: GuideVisit): boolean => {
    const records = observationRef.current?.observer.takeRecords() ?? [];
    if (visitRef.current !== visit || visit.retired || contextRef.current() || !presented(visit, records)
      || !ownsSource(visit, useEditorStore.getState())) {
      if (visitRef.current === visit) retire();
      return false;
    }
    return true;
  }, [retire]);
  const validate = useCallback(() => {
    const visit = visitRef.current;
    if (visit && !visit.retired && !visit.busy) available(visit);
  }, [available]);

  const observe = useCallback((visit: GuideVisit) => {
    const observer = new MutationObserver((records) => {
      if (!presented(visit, records) || contextRef.current()) retire();
      else validate();
    });
    const unsubscribe = useEditorStore.subscribe((next, previous) => {
      if (visitRef.current !== visit || visit.retired) return;
      if (!contextMatches(visit, previous) || !contextMatches(visit, next) || !contextMatches(visit, useEditorStore.getState())
        || contextRef.current() || !presented(visit, observer.takeRecords())) { retire(); return; }
      if (visit.publication) {
        if (!visit.publication(next, previous)) retire();
      } else if (!ownsSource(visit, previous) || !ownsSource(visit, next) || !ownsSource(visit, useEditorStore.getState())) retire();
    });
    // Once shown, another window leaves the box as it is; the store watch still ends it when the photo moves on.
    const leave = () => { if (!visit.presented) retire(); };
    const gone = () => retire();
    const visibility = () => { if (!visit.presented && globalThis.document.visibilityState !== 'visible') retire(); };
    const focus = (event: FocusEvent) => {
      const target = event.target;
      const own = workspace(visit);
      if (target === visit.opener.deref()
        || (target === cancelLoadingRef.current && cancelLoadingRef.current?.dataset.guideLoadingVisit === visit.token)
        || (target instanceof Element
        && ((own && own.contains(target)) || target.hasAttribute('data-radix-focus-guard')))) return;
      retire();
    };
    const stop = () => {
      unsubscribe();
      window.removeEventListener('blur', leave);
      window.removeEventListener('pagehide', gone);
      globalThis.document.removeEventListener('visibilitychange', visibility);
      globalThis.document.removeEventListener('focusin', focus, true);
    };
    observationRef.current = { observer, stop };
    const canvas = visit.canvas.deref();
    try {
      if (canvas) observer.observe(canvas, { attributes: true, attributeOldValue: true, attributeFilter: [...PREVIEW_ATTRIBUTES, 'hidden', 'inert', 'aria-hidden', 'style'] });
      for (let parent = canvas?.parentElement; parent; parent = parent.parentElement) {
        observer.observe(parent, { childList: true, attributes: true, attributeOldValue: true, attributeFilter: ['hidden', 'inert', 'aria-hidden', 'style'] });
      }
      window.addEventListener('blur', leave);
      window.addEventListener('pagehide', gone);
      globalThis.document.addEventListener('visibilitychange', visibility);
      globalThis.document.addEventListener('focusin', focus, true);
    } catch { retire(); }
  }, [retire, validate]);

  const capture = useCallback((opener: WeakRef<HTMLElement>, previous?: GuideVisit, guideId?: string): GuideVisit | null => {
    const state = useEditorStore.getState();
    const document = state.document;
    const canvas = globalThis.document.getElementById('canvas-workspace');
    if (!document || !canvas || !settled(state) || contextRef.current() || !opener.deref()?.isConnected) return null;
    const visit: GuideVisit = {
      token: previous?.token ?? crypto.randomUUID(), guideId, canvas: new WeakRef(canvas), opener,
      document: new WeakRef(document), history: new WeakRef(state.history),
      documentId: document.id, epoch: state.documentReplacementEpoch, width: document.width, height: document.height,
      revision: document.revision, zenMode: state.zenMode, experienceMode: state.experienceMode,
      showGuides: state.showGuides, retired: false, presented: previous?.presented ?? false, busy: false, publication: null,
    };
    return presented(visit) && ownsSource(visit, useEditorStore.getState()) ? visit : null;
  }, []);

  const close = useCallback((destination?: GuideFocusDestination) => {
    const visit = visitRef.current;
    if (!visit || visit.busy) return;
    const ownedFocus = workspace(visit)?.contains(globalThis.document.activeElement) || globalThis.document.activeElement === visit.opener.deref()
      || (globalThis.document.activeElement === cancelLoadingRef.current && cancelLoadingRef.current?.dataset.guideLoadingVisit === visit.token);
    visit.retired = true;
    visitRef.current = null;
    stopObservation();
    setReview({ visit: null, Body: null, message: '' });
    if (focusFrameRef.current !== null) cancelAnimationFrame(focusFrameRef.current);
    if (!ownedFocus) return;
    focusFrameRef.current = requestAnimationFrame(() => {
      focusFrameRef.current = null;
      const active = globalThis.document.activeElement;
      if (visitRef.current || globalThis.document.visibilityState !== 'visible'
        || globalThis.document.querySelector(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR)
        || (active instanceof HTMLElement && active.isConnected && active !== globalThis.document.body
          && active !== globalThis.document.documentElement && !active.closest('[data-gimpshop-focus-layer="true"][data-state="closed"]'))) return;
      if (destination) {
        const state = useEditorStore.getState();
        if (!ownsSource(visit, state) || contextRef.current() || !state.showGuides
          || state.viewport.zoom !== destination.zoom || state.viewport.panX !== destination.panX || state.viewport.panY !== destination.panY
          || state.canvasSize.width !== destination.canvasWidth || state.canvasSize.height !== destination.canvasHeight
          || state.document?.guides.find((guide) => guide.id === destination.guide.id)?.position !== destination.guide.position) return;
        const control = [...(visit.canvas.deref()?.querySelectorAll<HTMLButtonElement>('[data-canvas-guide-id]') ?? [])]
          .find((element) => element.dataset.canvasGuideId === destination.guide.id);
        if (control?.isConnected) control.focus({ preventScroll: true });
      } else if (visit.opener.deref()?.isConnected) visit.opener.deref()?.focus({ preventScroll: true });
    });
  }, [stopObservation]);

  const open = useCallback(async (opener: WeakRef<HTMLElement>, guideId?: string) => {
    if (visitRef.current) return;
    opener.deref()?.focus({ preventScroll: true });
    const visit = capture(opener, undefined, guideId);
    if (!visit) { setReview({ visit: null, Body: null, message: COPY.unavailable }); return; }
    if (focusFrameRef.current !== null) { cancelAnimationFrame(focusFrameRef.current); focusFrameRef.current = null; }
    visitRef.current = visit;
    observe(visit);
    setReview({ visit, Body: null, message: COPY.loading });
    try {
      const loaded = await import('@/ui/canvas/guide-workflow-lazy/GuideWorkspace');
      if (visitRef.current !== visit || !available(visit)) return;
      if (globalThis.document.activeElement !== opener.deref()) { retire(); return; }
      setReview({ visit, Body: loaded.GuideWorkspace, message: '' });
    } catch {
      if (visitRef.current !== visit) return;
      visit.retired = true;
      visitRef.current = null;
      stopObservation();
      setReview({ visit: null, Body: null, message: COPY.failed });
    }
  }, [available, capture, observe, retire, stopObservation]);
  useLayoutEffect(() => onGuideEditRequest((guideId) => {
    if (!launchRef.current || visitRef.current) return false;
    void open(new WeakRef(launchRef.current), guideId);
    return true;
  }), [open]);
  const present = useCallback((visit: GuideVisit) => {
    if (!available(visit) || (!visit.presented && globalThis.document.activeElement !== visit.opener.deref())) return false;
    visit.presented = true;
    return true;
  }, [available]);
  const reviewCurrent = useCallback(() => {
    const old = visitRef.current;
    if (!old || old.busy || !workspace(old)?.contains(globalThis.document.activeElement)) return;
    const visit = capture(old.opener, old);
    if (!visit) { retire(); return; }
    old.retired = true;
    stopObservation();
    visitRef.current = visit;
    observe(visit);
    setReview((previous) => ({ ...previous, visit, message: '' }));
  }, [capture, observe, retire, stopObservation]);

  useLayoutEffect(() => { validate(); });
  useLayoutEffect(() => () => {
    if (visitRef.current) visitRef.current.retired = true;
    visitRef.current = null;
    stopObservation();
    if (focusFrameRef.current !== null) cancelAnimationFrame(focusFrameRef.current);
  }, [stopObservation]);

  const Body = review.Body;
  // The note is a sibling of the view bar, with the zoom notice's classes and seat: inside the bar it widened it,
  // and the bell, Jobs capsule and action bar read that width. Standing alone (no bar) it stays inline.
  const note = (message: string, anchor: HTMLElement | null) => {
    const host = anchor?.closest('[data-canvas-bottom-controls]')?.parentElement;
    const text = <p className={host ? VIEW_BAR_NOTE_CLASS : 'max-w-[240px] shrink-0 text-[11px] leading-[14px] text-secondary'}
      data-guide-launcher-note="true" role="status" style={host ? VIEW_BAR_NOTE_STYLE : undefined}>{message}</p>;
    return host ? createPortal(text, host) : text;
  };
  return <>
    {/* Below the row: above it the tip covered Keep and Discard on the Ask draft bar. */}
    <Tooltip content={hasDocument ? COPY.tooltip : COPY.noDocument} side="bottom">
      <button ref={launchRef} aria-disabled={!hasDocument || review.visit !== null || undefined} aria-haspopup="dialog" aria-label={COPY.launch}
        className="btn btn-ghost focus-ring mo-press grid h-7 w-7 shrink-0 place-items-center rounded text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
        // A refusal is a passing note: it leaves with focus so the row returns to its own width and centre.
        onBlur={() => setReview((previous) => previous.visit === null && previous.message ? { visit: null, Body: null, message: '' } : previous)}
        onClick={(event) => { if (hasDocument) void open(new WeakRef(event.currentTarget)); }} type="button">
        {/* The glyph its own window and New Guide wear. */}
        <Ruler aria-hidden="true" className="h-3.5 w-3.5" />
      </button>
    </Tooltip>
    {review.visit && Body ? <Body visit={review.visit} message={review.message} available={available} present={present}
      retire={retire} reviewCurrent={reviewCurrent} close={close} /> : null}
    {!Body && review.message ? note(review.message, launchRef.current) : null}
    {review.visit && !Body ? <button ref={cancelLoadingRef} data-guide-loading-visit={review.visit.token}
      aria-label={COPY.cancelLoadingLabel}
      className="btn btn-quiet focus-ring mo-press inline-flex h-7 shrink-0 items-center rounded border border-transparent bg-button-fill px-2.5 text-[12px] font-medium text-primary hover:bg-button-fill-hover"
      onClick={() => close()} type="button">{COPY.cancelLoading}</button> : null}
  </>;
});
