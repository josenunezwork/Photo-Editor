import { memo, useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';

import {
  appliedEffectStatus,
  stepAppliedEffect,
  subscribeAppliedEffects,
  undoAppliedEffect,
  type AppliedEffectOfferV1,
  type AppliedEffectStepDirection,
} from '@/lib/shell/lastAppliedEffect';
import { openTextEditRefusesUndo } from '@/lib/shell/canvasDraftHistory';
import { useEditorStore } from '@/state/editorStore';
import { Tooltip } from '@/ui/primitives/Tooltip';

import { INSTANT_EFFECT_PILL_COPY } from './InstantEffectPill.copy';
import { INSTANT_EFFECT_PILL_LIFTED_CLASS, INSTANT_EFFECT_PILL_SEAT_CLASS, NEXT_STEPS_STRIP_PORTAL_ID } from './canvasCornerSeats';
import { addCanvasKeyListener } from '@/ui/canvas/canvasKeyListener';

/**
 * Something else is showing a proposal on the photo: a speculative frame (Ask's
 * draft, an engine result) on the canvas, or Ask's reply controls. The pill is
 * exclusive with both, so while either is up it retires.
 */
const ON_PHOTO_PROPOSAL_SELECTOR = '#canvas-workspace[data-transient-document-preview-active="true"], [data-agent-canvas-reply-controls]';

const proposalShowing = (): boolean => globalThis.document.querySelector(ON_PHOTO_PROPOSAL_SELECTOR) !== null;

/** A press that starts a tool gesture on the canvas (not on a control floating over it). */
function startsCanvasGesture(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('#canvas-workspace') !== null
    && target.closest('button, a, input, select, textarea, [role="menu"], [role="dialog"], [role="toolbar"]') === null;
}

const keepFocus = (event: MouseEvent) => event.preventDefault();

/** E2-1: the action seat's 28 px ghost buttons, the same as the next-steps strip it replaces. */
const BUTTON_CLASS = 'btn btn-ghost focus-ring mo-press inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded px-2.5 text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary [@media(pointer:coarse)]:h-11';

/**
 * History owns the offer; navigation keeps it available while editing gestures retire it.
 * Memoised: it takes no props, and CanvasView re-renders on every layer, tool and zoom change.
 */
export const InstantEffectPill = memo(function InstantEffectPill() {
  const [offer, setOffer] = useState<AppliedEffectOfferV1 | null>(null);
  const [portal, setPortal] = useState<HTMLElement | null>(null);
  // Said in the polite status when Less or More was refused while the change is still current.
  const [refusal, setRefusal] = useState('');
  // A primitive keeps the selector stable between renders; an empty value retires a stale offer.
  const valueText = useEditorStore((state) => (offer ? appliedEffectStatus(offer, state)?.valueText ?? '' : ''));
  const status = offer ? appliedEffectStatus(offer, useEditorStore.getState()) : null;
  const hasSelection = useEditorStore((state) => Boolean(state.document?.selection));

  useEffect(() => {
    setPortal(globalThis.document.getElementById(NEXT_STEPS_STRIP_PORTAL_ID));
    return subscribeAppliedEffects((next) => { setRefusal(''); setOffer(proposalShowing() ? null : next); });
  }, []);

  /** The row's own room, measured apart from the pill's seat: that one moves when the pill is lifted. */
  const rowRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLElement>(null);
  const [lift, setLift] = useState<keyof typeof INSTANT_EFFECT_PILL_LIFTED_CLASS | null>(null);
  const shown = Boolean(offer && valueText);
  useLayoutEffect(() => {
    const row = rowRef.current, bar = barRef.current;
    if (!shown || !row || !bar || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      // A laid-out pill (`bar.scrollWidth > 0`) in a collapsed `0 px` seat does not fit and must lift.
      const fits = bar.scrollWidth === 0 || bar.scrollWidth <= row.clientWidth;
      setLift(fits ? null : globalThis.document.querySelector('[data-selection-hud]') ? 'two' : 'one');
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    observer.observe(bar);
    return () => observer.disconnect();
  }, [shown, hasSelection]);

  useEffect(() => {
    if (offer && !valueText) setOffer(null);
  }, [offer, valueText]);

  useEffect(() => {
    if (!offer) return;
    const retire = () => setOffer(null);
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') retire(); };
    const onPointerDown = (event: PointerEvent) => {
      const tool = useEditorStore.getState().activeTool;
      if (!['move', 'hand', 'zoom'].includes(tool) && startsCanvasGesture(event.target)) retire();
    };
    const observer = new MutationObserver(() => { if (proposalShowing()) retire(); });
    observer.observe(globalThis.document.body, {
      attributeFilter: ['data-transient-document-preview-active'], attributes: true, childList: true, subtree: true,
    });
    const removeKeyDown = addCanvasKeyListener(window, 'keydown', onKeyDown, {
      runsBehindHub: 'Escape dismisses the applied-effect pill without preventing default',
    });
    globalThis.document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      observer.disconnect();
      removeKeyDown();
      globalThis.document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [offer]);

  if (!portal) return null;

  // Less and More stay focusable at a limit (aria-disabled), so a keyboard press there is a no-op here.
  const step = (direction: AppliedEffectStepDirection) => {
    if (!offer || !status || !(direction === 'less' ? status.canLess : status.canMore) || openTextEditRefusesUndo()) return;
    const next = stepAppliedEffect(offer, direction);
    if (next) {
      setRefusal('');
      setOffer(next);
    } else if (appliedEffectStatus(offer, useEditorStore.getState())) {
      // Refused, but the change is still the newest: keep Undo on screen and say why nothing moved.
      setRefusal(INSTANT_EFFECT_PILL_COPY.stepRefused(offer.label, direction));
    } else {
      setRefusal('');
      setOffer(null);
    }
  };
  const openInInspector = () => {
    if (!offer) return;
    const state = useEditorStore.getState();
    if (!state.showPanels) state.togglePanels();
    state.focusPanel('properties');
    try { state.selectEffect(offer.nodeId); } catch { /* Selection is a courtesy; a guarded store leaves it as it was. */ }
  };

  return createPortal(
    <>
      <span aria-live="polite" aria-atomic="true" role="status" className="sr-only">
        {offer && status && valueText ? refusal || INSTANT_EFFECT_PILL_COPY.announcement(offer.label) : ''}
      </span>
      {offer && status && valueText ? <div aria-hidden="true" className={INSTANT_EFFECT_PILL_SEAT_CLASS + ' invisible'} ref={rowRef} /> : null}
      {offer && status && valueText ? <div className={INSTANT_EFFECT_PILL_SEAT_CLASS + (lift ? ' ' + INSTANT_EFFECT_PILL_LIFTED_CLASS[lift] : '')} data-instant-effect-pill-seat="true">
        <section
          aria-label={'Last change: ' + offer.label}
          className="floating-material pointer-events-auto inline-flex animate-pop-in items-center gap-0.5 rounded-floating p-1 shadow-xl shadow-black/25 ring-1 ring-inset ring-border"
          data-instant-effect-pill="true"
          onMouseDown={keepFocus}
          ref={barRef}
        >
          <Tooltip content="Open in the Adjust panel" side="top">
            <button
              aria-label={'Open ' + offer.label + ' in the Adjust panel, ' + valueText}
              className={BUTTON_CLASS + ' text-primary'}
              data-instant-effect-pill-action="inspect"
              onClick={openInInspector}
              type="button"
            >
              {offer.label} <span className="numeric text-muted">{valueText}</span>
            </button>
          </Tooltip>
          <button
            aria-label={'Less ' + offer.label}
            className={BUTTON_CLASS}
            data-instant-effect-pill-action="less"
            aria-disabled={!status.canLess}
            onClick={() => step('less')}
            type="button"
          >
            Less
          </button>
          <button
            aria-label={'More ' + offer.label}
            className={BUTTON_CLASS}
            data-instant-effect-pill-action="more"
            aria-disabled={!status.canMore}
            onClick={() => step('more')}
            type="button"
          >
            More
          </button>
          <button
            aria-label={'Undo ' + offer.label}
            className={BUTTON_CLASS}
            data-instant-effect-pill-action="undo"
            onClick={() => { if (openTextEditRefusesUndo()) return; undoAppliedEffect(offer); setOffer(null); }}
            type="button"
          >
            Undo
          </button>
        </section>
      </div> : null}
    </>,
    portal,
  );
});
