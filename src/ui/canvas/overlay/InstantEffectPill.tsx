import { useEffect, useState, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';

import {
  appliedEffectStatus,
  stepAppliedEffect,
  subscribeAppliedEffects,
  undoAppliedEffect,
  APPLIED_EFFECT_STRENGTH_FLOOR,
  type AppliedEffectOfferV1,
  type AppliedEffectStepDirection,
} from '@/lib/shell/lastAppliedEffect';
import { useEditorStore } from '@/state/editorStore';
import { Tooltip } from '@/ui/primitives';

import { INSTANT_EFFECT_PILL_SEAT_CLASS } from './canvasCornerSeats';
import { CONTEXTUAL_ACTION_BAR_PORTAL_ID } from './ContextualActionBar';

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

const BUTTON_CLASS = 'focus-ring rounded-full px-2.5 py-1 text-[11px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:pointer-events-none disabled:opacity-40 [@media(pointer:coarse)]:min-h-11';

/**
 * MAGIC2 I1 — an instant operation answers back. After Image > Auto Levels /
 * Auto Color / Auto Contrast / Auto White Balance, or a filter or adjustment
 * added at its defaults, a pill names the new effect over the photo with Less,
 * More and Undo, and opens it in the Inspector. Everything it knows comes from
 * History through `lastAppliedEffect`; no command announces itself.
 *
 * It leaves when its effect stops being the newest change (any other edit, an
 * Undo, a document switch, a draft), on Escape, when a press on the canvas
 * starts a tool gesture, and when Ask's draft or an engine result shows on the
 * photo. It never takes focus: nothing focuses it on arrival, and a mouse press
 * on it leaves focus where it was.
 */
export function InstantEffectPill() {
  const [offer, setOffer] = useState<AppliedEffectOfferV1 | null>(null);
  const [portal, setPortal] = useState<HTMLElement | null>(null);
  // A primitive, so the selector is stable between renders; -1 once the offer is stale.
  const percent = useEditorStore((state) => (offer ? appliedEffectStatus(offer, state)?.strengthPercent ?? -1 : -1));

  useEffect(() => {
    setPortal(globalThis.document.getElementById(CONTEXTUAL_ACTION_BAR_PORTAL_ID));
    return subscribeAppliedEffects((next) => setOffer(proposalShowing() ? null : next));
  }, []);

  useEffect(() => {
    if (offer && percent < 0) setOffer(null);
  }, [offer, percent]);

  useEffect(() => {
    if (!offer) return;
    const retire = () => setOffer(null);
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') retire(); };
    const onPointerDown = (event: PointerEvent) => { if (startsCanvasGesture(event.target)) retire(); };
    const observer = new MutationObserver(() => { if (proposalShowing()) retire(); });
    observer.observe(globalThis.document.body, {
      attributeFilter: ['data-transient-document-preview-active'], attributes: true, childList: true, subtree: true,
    });
    window.addEventListener('keydown', onKeyDown);
    globalThis.document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      observer.disconnect();
      window.removeEventListener('keydown', onKeyDown);
      globalThis.document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [offer]);

  if (!offer || !portal || percent < 0) return null;

  const step = (direction: AppliedEffectStepDirection) => setOffer(stepAppliedEffect(offer, direction));
  const openInInspector = () => {
    const state = useEditorStore.getState();
    if (!state.showPanels) state.togglePanels();
    state.focusPanel('properties');
    try { state.selectEffect(offer.nodeId); } catch { /* Selection is a courtesy; a guarded store leaves it as it was. */ }
  };

  return createPortal(
    <div className={INSTANT_EFFECT_PILL_SEAT_CLASS} data-instant-effect-pill-seat="true">
      <section
        aria-label={'Last change: ' + offer.label}
        className="pointer-events-auto inline-flex items-center gap-0.5 rounded-full border border-accent-muted bg-panel p-1 shadow-xl shadow-black/25 backdrop-blur-md"
        data-instant-effect-pill="true"
        onMouseDown={keepFocus}
      >
        <Tooltip content="Open in Inspector" side="top">
          <button
            aria-label={'Open ' + offer.label + ' in Inspector, ' + percent.toString() + '%'}
            className={BUTTON_CLASS + ' text-primary'}
            data-instant-effect-pill-action="inspect"
            onClick={openInInspector}
            type="button"
          >
            {offer.label} <span className="numeric text-muted">{percent}%</span>
          </button>
        </Tooltip>
        <button
          aria-label={'Less ' + offer.label}
          className={BUTTON_CLASS}
          data-instant-effect-pill-action="less"
          disabled={percent <= APPLIED_EFFECT_STRENGTH_FLOOR * 100}
          onClick={() => step('less')}
          type="button"
        >
          Less
        </button>
        <button
          aria-label={'More ' + offer.label}
          className={BUTTON_CLASS}
          data-instant-effect-pill-action="more"
          disabled={percent >= 100}
          onClick={() => step('more')}
          type="button"
        >
          More
        </button>
        <button
          aria-label={'Undo ' + offer.label}
          className={BUTTON_CLASS}
          data-instant-effect-pill-action="undo"
          onClick={() => { undoAppliedEffect(offer); setOffer(null); }}
          type="button"
        >
          Undo
        </button>
      </section>
    </div>,
    portal,
  );
}
