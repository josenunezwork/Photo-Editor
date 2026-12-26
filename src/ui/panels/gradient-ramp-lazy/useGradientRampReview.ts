import { useCallback, useLayoutEffect, useRef, useState, type ComponentType, type RefObject } from 'react';

import { OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR } from '@/lib/shell/focusLayer';
import { findLayerById } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import type { GradientRampReviewProps } from '@/ui/panels/gradient-ramp-lazy/GradientRampReview';
import { captureEffectStackDrag } from '@/ui/panels/adjust/effectStackDragModel';
import { boundedGradientRamp, copyGradientRamp, gradientRampOwnsState, type GradientRampApplyResult, type GradientRampReviewOwner } from './gradientRampReviewOwner';
import { applyReviewedRamp } from './applyReviewedRamp';
import type { EffectReviewStack } from '@/ui/panels/adjust/useEffectStackBrowser';
import { GRADIENT_RAMP_REVIEW_COPY as COPY } from '@/ui/panels/adjust/gradientRampReviewCopy';
import {
  PROPERTIES_REVIEW_PREVIEW_ATTRIBUTES,
  drawerDeparted,
  ownReviewElement,
  panelPresented,
  previewDeparted,
} from '@/ui/panels/adjust/propertiesReviewPresentation';

export interface RampContext {
  readonly active: boolean;
  readonly documentId: string | null;
  readonly layerId: string;
  readonly nodeId: string;
  readonly sectionRef: RefObject<HTMLDivElement>;
  readonly previewConflict: () => boolean;
  readonly admit: () => boolean;
  readonly stack: EffectReviewStack;
}
interface Visit {
  readonly owner: GradientRampReviewOwner;
  readonly original: GradientRampReviewProps['original'];
  readonly panel: WeakRef<HTMLDivElement>;
  readonly opener: WeakRef<HTMLElement>;
  retired: boolean;
  applying: boolean;
  consumed: boolean;
  presented: boolean;
}
interface Observation {
  readonly drawer: Element | null;
  readonly observer: MutationObserver | null;
  readonly stop: () => void;
}
interface ReviewState {
  readonly visit: Visit | null;
  readonly Body: ComponentType<GradientRampReviewProps> | null;
  readonly message: string;
}

const RAMP_PANEL_PRESENTED_OPTIONS = { checkComputedStyle: false, allowOwnReviewInert: true } as const;

function ownReview(token?: string): HTMLElement | undefined {
  return ownReviewElement('data-gradient-ramp-review', 'gradientRampReview', token);
}

/** Strong native state exists only during synchronous settlement, never across the optional import. */
function settleRampAdmission(contextRef: { current: RampContext }, opener: WeakRef<HTMLElement>): Visit | null {
  const initial = contextRef.current;
  const before = useEditorStore.getState();
  const initialPanel = initial.sectionRef.current;
  const drawer = initialPanel?.closest('[data-narrow-panel-sheet]') ?? null;
  let interrupted = false;
  const observer = drawer ? new MutationObserver((records) => { if (drawerDeparted(drawer, records)) interrupted = true; }) : null;
  const sameIntake = (state: typeof before) => state.document?.id === before.document?.id
    && state.documentReplacementEpoch === before.documentReplacementEpoch && state.activeLayerId === before.activeLayerId
    && state.selectedEffectId === before.selectedEffectId && state.selectedLayerIds.length === before.selectedLayerIds.length
    && state.selectedLayerIds.every((id, index) => id === before.selectedLayerIds[index])
    && state.activeEditTarget?.kind === before.activeEditTarget?.kind && state.activeEditTarget?.layerId === before.activeEditTarget?.layerId
    && state.hubOpen === before.hubOpen && state.zenMode === before.zenMode && state.showPanels === before.showPanels
    && state.experienceMode === before.experienceMode && state.activeEssentialPanel === before.activeEssentialPanel
    && state.collapsedPanels.properties === before.collapsedPanels.properties;
  const unsubscribe = useEditorStore.subscribe((next, previous) => {
    if (!sameIntake(previous) || !sameIntake(next) || !sameIntake(useEditorStore.getState())) interrupted = true;
  });
  try {
    if (drawer && observer) observer.observe(drawer, { attributes: true, attributeFilter: ['data-narrow-panel-sheet', 'aria-hidden'], attributeOldValue: true });
    if (!initial.active || initial.previewConflict() || before.document?.id !== initial.documentId || before.activeLayerId !== initial.layerId
      || !initial.admit()) return null;
    const current = contextRef.current;
    const state = useEditorStore.getState();
    const panel = current.sectionRef.current;
    const base = captureEffectStackDrag(state, initial.nodeId);
    const node = findLayerById(state.document?.layers, initial.layerId)?.effects.find((entry) => entry.id === initial.nodeId);
    const owner = base && node && boundedGradientRamp(node.params.gradient)
      ? { ...base, node: new WeakRef(node), original: copyGradientRamp(node.params.gradient) } : null;
    interrupted ||= drawerDeparted(drawer, observer?.takeRecords() ?? []);
    if (interrupted || !sameIntake(state) || current.previewConflict() || current.nodeId !== initial.nodeId || !owner || !node
      || !gradientRampOwnsState(owner, state) || !boundedGradientRamp(node.params.gradient)
      || !panel || panel !== initialPanel || !opener.deref()?.isConnected || !panel.contains(opener.deref() ?? null)
      || !panelPresented(panel, undefined, RAMP_PANEL_PRESENTED_OPTIONS) || drawerDeparted(panel.closest('[data-narrow-panel-sheet]'), [])) {
      return null;
    }
    return { owner, original: owner.original, panel: new WeakRef(panel), opener, retired: false, applying: false, consumed: false, presented: false };
  } catch {
    return null;
  } finally {
    unsubscribe();
    observer?.disconnect();
  }
}

function observeRampVisit(visit: Visit, validate: () => void, retire: () => void): Observation {
  const drawer = visit.panel.deref()?.closest('[data-narrow-panel-sheet]') ?? null;
  const observer = new MutationObserver((records) => {
    if (drawerDeparted(drawer, records, ownReview(visit.owner.token)) || previewDeparted(records)) retire();
    else validate();
  });
  // Once shown, another window leaves the review as it is; the store and layout watch still end it when the photo moves on.
  const leave = () => { if (!visit.presented) retire(); };
  const gone = () => retire();
  const visibility = () => { if (!visit.presented && globalThis.document.visibilityState !== 'visible') retire(); };
  const focus = (event: FocusEvent) => {
    const target = event.target;
    const review = ownReview(visit.owner.token);
    if (target === visit.opener.deref() || (target instanceof Element && review
      && (target.closest(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR)?.contains(review) || target.hasAttribute('data-radix-focus-guard')))) return;
    retire();
  };
  const unsubscribe = useEditorStore.subscribe((next, previous) => {
    if (!visit.applying && !visit.consumed && (!gradientRampOwnsState(visit.owner, previous)
      || !gradientRampOwnsState(visit.owner, next) || !gradientRampOwnsState(visit.owner, useEditorStore.getState()))) retire();
    validate();
  });
  const stop = () => {
    unsubscribe();
    window.removeEventListener('blur', leave);
    window.removeEventListener('pagehide', gone);
    globalThis.document.removeEventListener('visibilitychange', visibility);
    globalThis.document.removeEventListener('focusin', focus, true);
  };
  try {
    if (drawer) observer.observe(drawer, { attributes: true, attributeFilter: ['data-narrow-panel-sheet', 'aria-hidden'], attributeOldValue: true });
    const canvas = globalThis.document.getElementById('canvas-workspace');
    if (canvas) observer.observe(canvas, { attributes: true, attributeFilter: [...PROPERTIES_REVIEW_PREVIEW_ATTRIBUTES], attributeOldValue: true });
    window.addEventListener('blur', leave);
    window.addEventListener('pagehide', gone);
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
export function useGradientRampReview(context: RampContext) {
  const contextRef = useRef(context);
  contextRef.current = context;
  const visitRef = useRef<Visit | null>(null);
  const observationRef = useRef<Observation | null>(null);
  const openingRef = useRef(false);
  const [review, setReview] = useState<ReviewState>({ visit: null, Body: null, message: '' });

  const stopObservation = useCallback(() => {
    const observation = observationRef.current;
    observationRef.current = null;
    observation?.observer?.disconnect();
    observation?.stop();
  }, []);
  const close = useCallback(() => {
    if (visitRef.current) visitRef.current.retired = true;
    visitRef.current = null;
    stopObservation();
    setReview({ visit: null, Body: null, message: '' });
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
    const review = ownReview(visit.owner.token);
    if (drawerDeparted(observation?.drawer ?? null, records, review) || previewDeparted(records)) visit.retired = true;
    return visitRef.current === visit && !visit.retired && current.active && !current.previewConflict()
      && current.documentId === visit.owner.documentId && current.layerId === visit.owner.layerId
      && current.nodeId === visit.owner.sourceId && panel !== undefined && panel === current.sectionRef.current
      && panelPresented(panel, review, RAMP_PANEL_PRESENTED_OPTIONS);
  }, []);
  const validate = useCallback(() => {
    const visit = visitRef.current;
    if (visit && !visit.consumed && !visit.applying
      && (!presented(visit) || !gradientRampOwnsState(visit.owner, useEditorStore.getState()))) retire();
  }, [presented, retire]);
  const present = useCallback((owner: GradientRampReviewOwner): boolean => {
    const visit = visitRef.current;
    const opener = visit?.opener.deref();
    if (!visit || visit.owner !== owner || visit.consumed || !presented(visit)
      || !gradientRampOwnsState(owner, useEditorStore.getState())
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
  }, [stopObservation]);

  const open = useCallback(async (opener: WeakRef<HTMLElement>) => {
    if (openingRef.current || visitRef.current) return;
    openingRef.current = true;
    let visit: Visit | null = null;
    try { visit = settleRampAdmission(contextRef, opener); }
    finally { openingRef.current = false; }
    if (!visit) { setReview({ visit: null, Body: null, message: COPY.unavailable }); return; }
    visitRef.current = visit;
    const ownedVisit = visit;
    try {
      observationRef.current = observeRampVisit(ownedVisit, validate, retire);
      setReview({ visit: ownedVisit, Body: null, message: COPY.loading });
      const loaded = await import('@/ui/panels/gradient-ramp-lazy/GradientRampReview');
      validate();
      if (visitRef.current !== ownedVisit || ownedVisit.retired) return;
      if (globalThis.document.activeElement !== ownedVisit.opener.deref()) { retire(); return; }
      setReview({ visit: ownedVisit, Body: loaded.GradientRampReview, message: '' });
    } catch {
      if (visitRef.current !== ownedVisit) return;
      ownedVisit.retired = true;
      visitRef.current = null;
      stopObservation();
      setReview({ visit: null, Body: null, message: COPY.loadFailed });
    }
  }, [retire, stopObservation, validate]);

  const dispatch = useCallback<GradientRampReviewProps['dispatch']>((owner, candidate) => {
    const visit = visitRef.current;
    if (!visit || visit.owner !== owner || visit.consumed || visit.applying || !presented(visit)
      || !gradientRampOwnsState(owner, useEditorStore.getState())) { retire(); return 'refused'; }
    visit.applying = true;
    let result: GradientRampApplyResult = 'unconfirmed';
    try { result = applyReviewedRamp(contextRef.current.stack, owner, candidate, () => presented(visit)); }
    catch { result = 'unconfirmed'; }
    finally {
      visit.applying = false;
      visit.consumed = true;
      stopObservation();
    }
    // The photo shows the change and Undo takes it back, so the box goes with the click.
    if (result === 'applied') close();
    else setReview((previous) => previous.visit === visit ? { ...previous, message: COPY[result] } : previous);
    return result;
  }, [close, presented, retire, stopObservation]);

  return { ...review, open, close, dispatch, present, available: Boolean(review.visit && !review.visit.retired && !review.visit.consumed) };
}
