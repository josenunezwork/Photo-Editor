import { useLayoutEffect, useMemo, useRef, useState } from 'react';

import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { pixelFailureReason } from '@/state/graphicsMemoryNotice';
import { OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR, RADIX_FOCUS_GUARD_SELECTOR } from '@/lib/shell/focusLayer';
import { useCanvasActions, type CapturedImagePalette } from '@/ui/canvas/CanvasActionsContext';
import type { ExtractedPaletteReviewModel } from '@/ui/panels/palette-extraction-lazy/extractedPaletteModel';
import { palettePlanIsCurrent, runPaletteMutation, type PaletteMutationOutcome } from './paletteReviewModel';
import { paletteOutcomeMessage } from './paletteReviewCopy';
import { EXTRACTED_PALETTE_WORKFLOW_COPY as COPY } from './extractedPaletteCopy';

type Module = typeof import('@/ui/panels/palette-extraction-lazy/ExtractedPaletteReview');
type Capture = (options: { isCurrent: () => boolean }) => Promise<CapturedImagePalette | null>;
type Editor = ReturnType<typeof useEditorStore.getState>;
type Phase = 'loading' | 'capturing' | 'ready' | 'empty' | 'retired' | 'applying' | 'settled' | 'unconfirmed';
interface Presentation {
  phase: Phase;
  module: Module | null;
  review: ExtractedPaletteReviewModel | null;
  stale: boolean;
  message: string;
}
interface Visit {
  readonly opener: WeakRef<HTMLButtonElement>;
  readonly experience: Editor['experienceMode'];
  panelsShown: boolean;
  readonly capture: WeakRef<Capture>;
  source: { document: WeakRef<Document>; epoch: number; revision: number; id: string } | null;
  content: WeakRef<HTMLElement> | null;
  departed: boolean;
  snapshot: Presentation;
  drain: () => void;
  dispose: () => void;
}

function panelPresented(state: Editor, visit: Visit): boolean {
  return !state.hubOpen && !state.zenMode && state.experienceMode === visit.experience
    && !(visit.panelsShown && !state.showPanels)
    && (state.experienceMode === 'essentials' ? state.activeEssentialPanel === 'color' : !state.collapsedPanels.color);
}
function visible(element: HTMLElement | undefined): boolean {
  if (!element?.isConnected || element.getClientRects().length === 0) return false;
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    const style = node.ownerDocument.defaultView?.getComputedStyle(node);
    if (node.hidden || node.hasAttribute('inert') || node.getAttribute('data-narrow-panel-sheet') === 'closed'
      || style?.display === 'none' || style?.visibility === 'hidden' || style?.visibility === 'collapse') return false;
  }
  return true;
}
function sourceCurrent(visit: Visit, state: Editor): boolean {
  return !visit.source || state.document === visit.source.document.deref()
    && state.documentReplacementEpoch === visit.source.epoch && state.document?.revision === visit.source.revision;
}

/** Only the capture request owns an image revision; the completed review owns detached colors and a Saved preimage. */
export function useExtractedPaletteWorkflow() {
  const actions = useCanvasActions();
  const capture = actions?.captureImagePalette;
  const [snapshot, setSnapshot] = useState<Presentation | null>(null);
  const runtimeRef = useRef<{ mounted: boolean; capture: WeakRef<Capture> | null; visit: Visit | null }>({ mounted: false, capture: null, visit: null });

  const controller = useMemo(() => {
    const live = runtimeRef.current;
    const publish = (visit: Visit, patch: Partial<Presentation>) => {
      if (!live.mounted || live.visit !== visit) return;
      visit.snapshot = { ...visit.snapshot, ...patch };
      setSnapshot(visit.snapshot);
    };
    const retire = (visit: Visit, message: string = COPY.retired) => {
      if (live.visit !== visit || visit.departed) return;
      visit.departed = true;
      visit.source = null;
      visit.dispose();
      publish(visit, { phase: 'retired', message });
    };
    const current = (visit: Visit): boolean => {
      visit.drain();
      if (!live.mounted || live.visit !== visit || visit.departed) return false;
      const state = useEditorStore.getState();
      if (!panelPresented(state, visit) || !sourceCurrent(visit, state)
        || visit.source && live.capture?.deref() !== visit.capture.deref()) {
        retire(visit); return false;
      }
      return true;
    };
    const observe = (visit: Visit, opener: HTMLButtonElement) => {
      const dom = opener.ownerDocument;
      const ancestors: HTMLElement[] = [];
      for (let node: HTMLElement | null = opener.parentElement; node && node !== dom.body; node = node.parentElement) ancestors.push(node);
      const ownsSurface = (surface: Element) => {
        const content = visit.content?.deref();
        return Boolean(content && surface.contains(content)) || surface.contains(opener);
      };
      const ownsInteraction = (target: EventTarget | null) => {
        const content = visit.content?.deref();
        const surface = content?.closest(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR);
        return target instanceof Node && (target === opener || content?.contains(target) || surface?.contains(target));
      };
      const presented = () => (visit.snapshot.review !== null || dom.visibilityState === 'visible') && visible(opener)
        && [...dom.querySelectorAll(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR)].every(ownsSurface);
      const process = (records: MutationRecord[]) => {
        if (visit.departed) return;
        if (!presented()) { retire(visit); return; }
        for (const record of records) {
          if (ancestors.includes(record.target as HTMLElement) && record.type === 'attributes') {
            // The owned Radix modal hides the background accessibility tree without departing the panel.
            if (record.attributeName === 'aria-hidden') continue;
            retire(visit); return;
          }
          if (record.target instanceof Element && record.attributeName === 'data-state'
            && record.target.getAttribute('data-gimpshop-focus-layer') === 'true' && !ownsSurface(record.target)) {
            retire(visit); return;
          }
          for (const removed of record.removedNodes) {
            if (removed instanceof Element && (removed.contains(opener) || removed.contains(visit.content?.deref() ?? null))) {
              retire(visit); return;
            }
          }
          for (const added of record.addedNodes) {
            if (added instanceof Element && [added, ...added.querySelectorAll(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR)]
              .some(node => node.matches(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR) && !ownsSurface(node))) {
              retire(visit); return;
            }
          }
        }
      };
      const observer = new MutationObserver(process);
      for (const node of ancestors) observer.observe(node, { attributes: true, attributeOldValue: true,
        attributeFilter: ['hidden', 'inert', 'style', 'class', 'data-state', 'data-narrow-panel-sheet', 'aria-hidden'] });
      observer.observe(dom.body, { subtree: true, childList: true, attributes: true, attributeOldValue: true,
        attributeFilter: ['data-state', 'data-gimpshop-focus-layer'] });
      visit.drain = () => process(observer.takeRecords());
      const unsubscribe = useEditorStore.subscribe((next, previous) => {
        if (visit.departed) return;
        if (!panelPresented(next, visit) || !sourceCurrent(visit, previous) || !sourceCurrent(visit, next)) { retire(visit); return; }
        visit.panelsShown = next.showPanels;
        const review = visit.snapshot.review;
        if (review && visit.snapshot.phase !== 'applying' && visit.snapshot.phase !== 'settled'
          && (next.savedColors !== previous.savedColors || !palettePlanIsCurrent(review.plan))) {
          publish(visit, { stale: true, message: COPY.stale });
        }
      });
      const gesture = (event: Event) => {
        visit.drain();
        if (ownsInteraction(event.target)) return;
        retire(visit);
      };
      const focus = (event: FocusEvent) => {
        visit.drain();
        const target = event.target;
        if (target instanceof Element && (target === dom.body || target === dom.documentElement
          || target.matches(RADIX_FOCUS_GUARD_SELECTOR) || ownsInteraction(target))) return;
        retire(visit);
      };
      // Once shown, another window leaves the box as it is; the store watch still ends it when the photo moves on.
      const visibility = () => { if (!visit.snapshot.review && dom.visibilityState !== 'visible') retire(visit); };
      const leave = () => { if (!visit.snapshot.review) retire(visit); };
      const gone = () => retire(visit);
      dom.addEventListener('pointerdown', gesture, true);
      dom.addEventListener('keydown', gesture, true);
      dom.addEventListener('focusin', focus, true);
      dom.addEventListener('visibilitychange', visibility);
      dom.defaultView?.addEventListener('blur', leave);
      dom.defaultView?.addEventListener('pagehide', gone);
      visit.dispose = () => {
        unsubscribe(); observer.disconnect();
        dom.removeEventListener('pointerdown', gesture, true);
        dom.removeEventListener('keydown', gesture, true);
        dom.removeEventListener('focusin', focus, true);
        dom.removeEventListener('visibilitychange', visibility);
        dom.defaultView?.removeEventListener('blur', leave);
        dom.defaultView?.removeEventListener('pagehide', gone);
        visit.drain = () => undefined; visit.dispose = () => undefined;
      };
      if (!presented()) retire(visit);
    };
    return {
      connect() {
        live.mounted = true;
        return () => {
          live.mounted = false;
          const visit = live.visit;
          if (visit) { visit.departed = true; visit.source = null; visit.dispose(); }
          live.visit = null;
        };
      },
      bindCapture(method: Capture | undefined) {
        live.capture = method ? new WeakRef(method) : null;
        if (live.visit?.source && method !== live.visit.capture.deref()) retire(live.visit);
      },
      present(element: HTMLDivElement | null) {
        if (live.visit) live.visit.content = element ? new WeakRef(element) : null;
      },
      open(opener: HTMLButtonElement) {
        if (!live.mounted || live.visit || !visible(opener)) return;
        const method = live.capture?.deref(), state = useEditorStore.getState();
        if (!method || !state.document) return;
        const visit: Visit = {
          opener: new WeakRef(opener), experience: state.experienceMode, panelsShown: state.showPanels,
          capture: new WeakRef(method), source: { document: new WeakRef(state.document), epoch: state.documentReplacementEpoch,
            revision: state.document.revision, id: state.document.id }, content: null, departed: false,
          snapshot: { phase: 'loading', module: null, review: null, stale: false, message: COPY.loading },
          drain: () => undefined, dispose: () => undefined,
        };
        if (!panelPresented(state, visit)) return;
        live.visit = visit;
        opener.focus({ preventScroll: true });
        setSnapshot(visit.snapshot);
        observe(visit, opener);
        if (!current(visit)) return;
        void import('@/ui/panels/palette-extraction-lazy/ExtractedPaletteReview').then(async module => {
          if (!current(visit)) return;
          publish(visit, { phase: 'capturing', module, message: COPY.capturing });
          const nativeCapture = visit.capture.deref();
          if (!nativeCapture) { retire(visit, COPY.unavailable); return; }
          if (!current(visit)) return;
          let captured: CapturedImagePalette | null;
          try { captured = await nativeCapture({ isCurrent: () => current(visit) }); }
          catch { if (current(visit)) retire(visit, pixelFailureReason(COPY.captureFailed, 'other')); return; }
          if (!current(visit)) return;
          if (!captured || !visit.source || captured.documentId !== visit.source.id || captured.revision !== visit.source.revision) {
            retire(visit, COPY.unavailable); return;
          }
          const detached = module.detachedImagePalette(captured);
          if (!detached) { retire(visit, COPY.captureFailed); return; }
          visit.source = null;
          if (!detached.colors.length) { publish(visit, { phase: 'empty', message: COPY.empty }); return; }
          const review = module.buildExtractedPaletteReview(detached, module.allExtractedColorsMask(detached), useEditorStore.getState().savedColors);
          publish(visit, { phase: 'ready', review, message: COPY.ready });
        }, () => { if (current(visit)) retire(visit, COPY.failed); });
      },
      close() {
        const visit = live.visit;
        if (!visit || visit.snapshot.phase === 'applying') return;
        visit.departed = true; visit.source = null; visit.dispose();
        live.visit = null;
        if (live.mounted) setSnapshot(null);
      },
      select(mask: number) {
        const visit = live.visit;
        if (!visit || !current(visit) || visit.snapshot.phase !== 'ready') return;
        const { review, module } = visit.snapshot;
        if (!review || !module || !Number.isInteger(mask) || mask < 0 || mask > module.allExtractedColorsMask(review.capture)) return;
        const next = module.buildExtractedPaletteReview(review.capture, mask, review.plan.base);
        // Subset changes preserve the reviewed preimage identity; they never acknowledge a newer Saved palette.
        next.plan.baseIdentity = review.plan.baseIdentity;
        publish(visit, { review: next });
      },
      recalculate() {
        const visit = live.visit;
        if (!visit || !current(visit) || !['ready', 'unconfirmed'].includes(visit.snapshot.phase)) return;
        const { review, module } = visit.snapshot;
        if (!review || !module) return;
        const next = module.buildExtractedPaletteReview(review.capture, review.selectedMask, useEditorStore.getState().savedColors);
        publish(visit, { phase: 'ready', review: next, stale: false, message: COPY.recalculated });
      },
      apply(): PaletteMutationOutcome | null {
        const visit = live.visit;
        if (!visit || !current(visit) || visit.snapshot.phase !== 'ready' || visit.snapshot.stale) return null;
        const review = visit.snapshot.review;
        if (!review || !review.plan.batch.incoming.length) return null;
        if (!palettePlanIsCurrent(review.plan)) { publish(visit, { stale: true, message: COPY.stale }); return null; }
        publish(visit, { phase: 'applying', message: COPY.applying });
        if (!current(visit)) return null;
        if (!palettePlanIsCurrent(review.plan)) { publish(visit, { phase: 'ready', stale: true, message: COPY.stale }); return null; }
        const outcome = runPaletteMutation('intake', review.plan.result, () => useEditorStore.getState().addSavedColors(review.plan.batch.incoming));
        if (!current(visit)) return null;
        publish(visit, { phase: outcome.status === 'unconfirmed' ? 'unconfirmed' : 'settled',
          stale: outcome.status === 'unconfirmed', message: paletteOutcomeMessage(outcome) });
        return outcome;
      },
    };
  }, []);

  useLayoutEffect(() => controller.connect(), [controller]);
  useLayoutEffect(() => controller.bindCapture(capture), [capture, controller]);
  return { snapshot, controller, available: typeof capture === 'function' };
}

export type ExtractedPaletteWorkflow = ReturnType<typeof useExtractedPaletteWorkflow>;
