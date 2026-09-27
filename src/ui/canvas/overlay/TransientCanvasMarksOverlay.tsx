import { useRef, type PointerEvent as ReactPointerEvent } from 'react';

import {
  TRANSIENT_CANVAS_MARK_PIN_SIZE_PX,
  transientCanvasMarkHoverAuditionsV1,
  transientCanvasMarkPressActivatesV1,
  transientCanvasMarkFannedScreenPointsV1,
  type TransientCanvasMarkCanvasSizeV1,
  type TransientCanvasMarkV1,
  type TransientCanvasMarkViewportV1,
} from './transientCanvasMarkPainters';

/**
 * The DOM half of the transient marks: focusable pins projected into the
 * canvas viewport.
 *
 * It is deliberately agent-agnostic. It receives neutral DTOs and callbacks
 * and imports no agent module, no annotation slice and no store, so the eager
 * Canvas can host it without learning what a Look finding is.
 *
 * The wrapper is `pointer-events-none` and only the ≥ 44 px pin buttons are
 * `pointer-events-auto`, so empty canvas keeps driving brush and selection.
 * Pins stop propagation and never capture the pointer or drag: a mark carries
 * no spatial authority, so there is nothing to move.
 */
export interface TransientCanvasMarksOverlayProps {
  readonly marks: readonly TransientCanvasMarkV1[];
  readonly activeMarkId: string | null;
  readonly regionLabel: string;
  readonly viewport: TransientCanvasMarkViewportV1;
  readonly canvasSize: TransientCanvasMarkCanvasSizeV1;
  /**
   * CR1's published phone-peek strip height, in the overlay's own pixels.
   *
   * A pin is a 44 px touch target placed by geometry rather than by a CSS box,
   * so unlike every other bottom canvas corner it cannot lift itself with
   * `calc(... + var(--agent-canvas-reply-peek-inset))`. The host resolves that
   * one published value and hands it here. Absent — and `0`, its value with no
   * strip on screen — leaves every pin exactly where it has always projected.
   */
  readonly bottomInsetPx?: number;
  /** A deliberate activation. Never fired by hover, drag, or pointer cancel. */
  readonly onActivate: (markId: string) => void;
  /** Focus/hover twins. An audition may only change what is displayed. */
  readonly onAudition?: (markId: string | null) => void;
}

export function TransientCanvasMarksOverlay({
  marks,
  activeMarkId,
  regionLabel,
  viewport,
  canvasSize,
  bottomInsetPx = 0,
  onActivate,
  onAudition,
}: TransientCanvasMarksOverlayProps) {
  /*
    Which pin this pointer has already asked about, for the current stay over
    it. `pointermove` — not `pointerenter` — is what may audition (see
    `transientCanvasMarkHoverAuditionsV1`), and a move repeats at the pointer's
    sample rate, so without this the pin would re-ask on every sample and each
    ask costs the owner a fresh readback. Reset when the pointer leaves, so
    returning to the same pin auditions it again.
  */
  const askedRef = useRef<string | null>(null);
  /*
    The press now in flight, and whether ITS OWN focus is what auditioned the
    pin it is about to activate. A tap is one gesture that the browser spends
    as focus-then-click, and the owner can stage its speculative frame in the
    milliseconds between — so without this the FIRST tap on a pin resolves it.
    See `transientCanvasMarkPressActivatesV1`.

    Only a host that actually auditions can record one: `onAudition` is what
    makes a focus an audition, and where the owner passes none there is
    nothing for the click to resolve early.
  */
  const pressRef = useRef<string | null>(null);
  const pressAuditionRef = useRef<string | null>(null);
  const ignoredPointerClickRef = useRef<string | null>(null);
  if (marks.length === 0) return null;
  /*
    §11.28. Two findings in one 3 x 3 cell share an anchor, so without this
    they draw two 44 px pins at one point and the covered one has no touch
    target — none at all once a phone is in peek, where the review column that
    is their other surface is inert. The fan is applied to the PROJECTED
    points, in screen pixels, because a pin is 44 CSS px at every zoom.
  */
  const points = transientCanvasMarkFannedScreenPointsV1(marks, viewport, canvasSize, bottomInsetPx);
  const stop = (event: ReactPointerEvent<HTMLButtonElement>) => event.stopPropagation();
  const retirePress = (markId: string) => {
    if (pressRef.current !== markId) return;
    pressRef.current = null;
    pressAuditionRef.current = null;
    ignoredPointerClickRef.current = markId;
  };
  return (
    <div
      aria-label={regionLabel}
      className="pointer-events-none absolute inset-0 z-[7]"
      data-automation-workspace-host="true"
      data-transient-canvas-marks="true"
      role="group"
    >
      {marks.map((mark, index) => {
        const point = points[index];
        if (!point) return null;
        const active = mark.id === activeMarkId;
        return (
          <button
            aria-label={mark.label}
            aria-pressed={active}
            className={
              'focus-ring pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 touch-none rounded-full border text-[11px] font-semibold tabular-nums shadow-sm shadow-black/25 transition-[background-color,border-color] duration-150 ease-pro motion-reduce:transition-none '
              + (active
                // The active pin is an ACTION control, so it takes the action
                // fill rather than a raw accent one: `ui:contract:check`'s
                // rule is that a raw accent fill may not carry label text.
                ? 'border-action-border bg-action text-white ring-1 ring-inset ring-action-border'
                : 'border-accent-muted bg-panel-raised text-accent-hover hover:bg-hover')
            }
            data-transient-canvas-mark-active={active ? 'true' : 'false'}
            data-transient-canvas-mark-id={mark.id}
            key={mark.id}
            onBlur={(event) => {
              /*
                A pin's blur is a departure only when the operator chose a new
                control.

                On a phone the owner's strip is the SAME review as these pins,
                and CR1 hands focus into it by focusing the host REGION — a
                `tabindex="-1"` container inside the workspace boundary, never
                a control, so a key still finishing its press cannot resolve
                anything. Measured in Chromium at 375 x 812 on 2026-09-05: a
                press anywhere on that strip blurred the auditioned pin, and
                the "one last clear" here took the very frame the strip was
                offering to approve down with it. A host hand-off inside the
                same workspace boundary is not a request to stop looking. A
                real control — anything sequentially focusable — still is, so
                a Tab out of the canvas clears exactly as it always did.
              */
              const next = event.relatedTarget;
              if (next instanceof HTMLElement
                && next.tabIndex < 0
                && next.closest('[data-automation-workspace-host="true"]') !== null) return;
              onAudition?.(null);
            }}
            onClick={(event) => {
              event.stopPropagation();
              // A captured pointer may click its down target after releasing outside; detail 0 keeps keyboard activation available.
              const interruptedPointerClick = event.detail > 0 && ignoredPointerClickRef.current === mark.id;
              ignoredPointerClickRef.current = null;
              const bornOfThisPress = pressAuditionRef.current === mark.id;
              pressAuditionRef.current = null;
              pressRef.current = null;
              if (interruptedPointerClick || !transientCanvasMarkPressActivatesV1(bornOfThisPress)) return;
              onActivate(mark.id);
            }}
            onFocus={() => {
              /*
                A press-audition is only recorded for an owner that auditions.
                The post-edit change hotspots pass `onActivate` alone — a pin
                explains a frame that already committed and stages nothing —
                and recording one for them barred every pointer and touch
                activation for good, leaving the reading reachable only by Tab
                then Enter. Chromium proved it in both Cut B scenarios.
              */
              if (onAudition && pressRef.current === mark.id && activeMarkId !== mark.id) {
                pressAuditionRef.current = mark.id;
              }
              onAudition?.(mark.id);
            }}
            onPointerDown={(event) => {
              stop(event);
              pressAuditionRef.current = null;
              ignoredPointerClickRef.current = null;
              pressRef.current = mark.id;
            }}
            onPointerCancel={(event) => {
              stop(event);
              retirePress(mark.id);
            }}
            onPointerLeave={(event) => {
              if (askedRef.current === mark.id) askedRef.current = null;
              if (event.buttons !== 0) retirePress(mark.id);
              if (event.pointerType === 'touch') return;
              onAudition?.(null);
            }}
            onPointerMove={(event) => {
              if (pressRef.current === mark.id && event.buttons !== 0) {
                const bounds = event.currentTarget.getBoundingClientRect();
                if (event.clientX < bounds.left || event.clientX > bounds.right
                  || event.clientY < bounds.top || event.clientY > bounds.bottom) {
                  retirePress(mark.id);
                }
              }
              if (askedRef.current === mark.id) return;
              if (!transientCanvasMarkHoverAuditionsV1(event.pointerType, event.buttons)) return;
              askedRef.current = mark.id;
              onAudition?.(mark.id);
            }}
            onPointerUp={(event) => {
              stop(event);
              const bounds = event.currentTarget.getBoundingClientRect();
              if (event.clientX < bounds.left || event.clientX > bounds.right
                || event.clientY < bounds.top || event.clientY > bounds.bottom) {
                retirePress(mark.id);
              }
            }}
            style={{
              height: TRANSIENT_CANVAS_MARK_PIN_SIZE_PX,
              left: point.x,
              minHeight: TRANSIENT_CANVAS_MARK_PIN_SIZE_PX,
              minWidth: TRANSIENT_CANVAS_MARK_PIN_SIZE_PX,
              top: point.y,
              width: TRANSIENT_CANVAS_MARK_PIN_SIZE_PX,
            }}
            type="button"
          >
            {mark.ordinal}
          </button>
        );
      })}
    </div>
  );
}
