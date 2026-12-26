import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type FocusEvent } from 'react';
import { MOTION_MS, playMotion } from '@/ui/primitives/motion';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { useHeldAfterSwap } from '@/ui/primitives/startHeldAfterStop';
import { AskDraftKeepGlyph } from './AskDraftBarGlyphs';
import { playAskDraftBarSettle, playAskDraftStatusSwap, type AskDraftBarSettleBox } from './askDraftBarMotion';
import { ASK_KEPT_PILL_COPY } from './askKeptPillCopy';

/** How long each answer stays on the photo; the clock stops while the pill is hovered or holds keyboard focus. */
export const ASK_KEPT_PILL_MS = Object.freeze({ kept: 6000, discarded: 8000 });
/** After the pointer or focus leaves, the pill stays at least this long, so it never vanishes under a departing hand. */
const RESUME_FLOOR_MS = 1500;
/** The bar's height when the mount gives no measured box to settle from. */
const BAR_HEIGHT_PX = 36;

export interface AskKeptPillProps {
  /** Which judgement the bar settled into. */
  readonly kind: 'kept' | 'discarded';
  /** Kept: the same Undo the thread's row calls. */
  readonly onUndo?: () => void;
  /** After Undo on the pill: Redo of that same History step. */
  readonly onRedo?: () => void;
  /** Kept: the mount's word that the Keep is undone, wherever it was undone; a remounted pill then still says so. */
  readonly undone?: boolean;
  /** Discarded: puts the same draft back on the photo, unkept. */
  readonly onBringBack?: () => void;
  /** The pill has left (its time ran out, or Bring back was pressed); the mount can drop it. */
  readonly onLeave?: () => void;
  /** The bar's box when it was judged. Without it the settle starts from the seat's own width. */
  readonly from?: AskDraftBarSettleBox | null;
  /** `seat` places the pill where the bar stood on the photo; `inline` leaves placing to the mount. Both settle from the bar's box. */
  readonly placement?: 'seat' | 'inline';
  /** The bar settled into this answer before, and Undo or Redo remounted it: it fades in instead of settling again. */
  readonly returning?: boolean;
}

const SEAT_STYLE: CSSProperties = {
  bottom: 'var(--canvas-draft-bottom, 12px)', left: 'var(--canvas-draft-x, 50%)', width: 'var(--canvas-draft-width, calc(100% - 24px))', maxWidth: 640,
};
const ACTION_CLASS = 'btn btn-ghost focus-ring mo-press inline-flex h-6 shrink-0 items-center whitespace-nowrap rounded-full px-2 text-[12px] font-medium text-secondary [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11 transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary';

/** Keyboard focus holds the pill; the focus a mouse press leaves on a button does not, or one click would pin it. */
function focusHolds(target: Element): boolean {
  try { return target.matches(':focus-visible'); } catch { return true; }
}

/**
 * The answer a judged draft leaves on the photo, in the bar's seat: "✓ Kept · Undo" or "Discarded · Bring back",
 * and "Undone · Redo" after Undo. It changes no state itself; every button is a callback. It leaves by itself
 * when its time is up, and tells the mount through `onLeave`.
 */
export function AskKeptPill({ kind, undone: undoneByMount, onUndo, onRedo, onBringBack, onLeave, from = null, placement = 'seat', returning = false }: AskKeptPillProps) {
  const [undone, setUndone] = useState(undoneByMount === true);
  useEffect(() => { if (undoneByMount !== undefined) setUndone(undoneByMount); }, [undoneByMount]);
  const [gone, setGone] = useState(false);
  // Filled after mount, so a screen reader hears the word as a change to a live region, once per answer.
  const [said, setSaid] = useState(false);
  // Counts the answers shown; each new one restarts the clock.
  const [turn, setTurn] = useState(0);
  const seatRef = useRef<HTMLDivElement | null>(null);
  const pillRef = useRef<HTMLDivElement | null>(null);
  const wordRef = useRef<HTMLSpanElement | null>(null);
  const held = useRef({ hover: false, focus: false });
  const clock = useRef({ timer: 0, exit: 0, left: 0, since: 0, leaving: null as Animation | null });
  const leaveRef = useRef(onLeave);
  useEffect(() => { leaveRef.current = onLeave; }, [onLeave]);

  const state = kind === 'discarded' ? 'discarded' : undone ? 'undone' : 'kept';
  const word = ASK_KEPT_PILL_COPY[state];
  // The pill settles inside the bar's seat, and its own answers swap in place: the second click of a
  // double click must not reverse the choice just made.
  const swapHeld = useHeldAfterSwap(state, true);

  const leave = useCallback(() => {
    window.clearTimeout(clock.current.timer);
    const finish = () => { setGone(true); leaveRef.current?.(); };
    const pill = pillRef.current;
    const exit = pill ? playMotion(pill, 'dismiss') : null;
    if (!exit) { finish(); return; }
    clock.current.leaving = exit;
    // A timer, not the animation's `finish`: a hidden tab never ends an animation, and the pill must still go.
    clock.current.exit = window.setTimeout(finish, MOTION_MS.exit);
  }, []);

  const run = useCallback((ms: number) => {
    window.clearTimeout(clock.current.timer);
    clock.current.left = ms;
    clock.current.since = Date.now();
    if (held.current.hover || held.current.focus) return;
    clock.current.timer = window.setTimeout(leave, ms);
  }, [leave]);

  const hold = useCallback((by: 'hover' | 'focus') => {
    const already = held.current.hover || held.current.focus;
    held.current[by] = true;
    if (already) return;
    window.clearTimeout(clock.current.timer);
    clock.current.left = Math.max(0, clock.current.left - (Date.now() - clock.current.since));
  }, []);
  const release = useCallback((by: 'hover' | 'focus') => {
    held.current[by] = false;
    if (held.current.hover || held.current.focus) return;
    run(Math.max(clock.current.left, RESUME_FLOOR_MS));
  }, [run]);

  useEffect(() => {
    const timers = clock.current;
    run(ASK_KEPT_PILL_MS[kind]);
    // An answer pressed while the pill was already leaving brings it back whole.
    return () => { window.clearTimeout(timers.timer); window.clearTimeout(timers.exit); timers.leaving?.cancel(); timers.leaving = null; };
  }, [kind, turn, run]);

  useEffect(() => { setSaid(true); }, []);

  // The settle plays once, as the bar becomes the pill; later answers on the same pill only swap the word.
  useLayoutEffect(() => {
    // The bar's answer can arrive a render after the bar left (Discard's Bring back is offered by the host a tick later),
    // so the bar's leaving copy may still be drawn in the seat. The pill takes the seat at once: only its settle is seen.
    for (const ghost of document.querySelectorAll('[data-ask-draft-bar-ghost]')) ghost.remove();
    const pill = pillRef.current;
    if (returning) {
      const fade = playAskDraftStatusSwap(pill);
      return () => fade?.cancel();
    }
    // Inline, the mount's own seat (the pill's parent) is the bar's box, so it stands in when the bar left no measured one.
    const seat = seatRef.current ?? pill?.parentElement ?? null;
    const box = from ?? { width: seat?.getBoundingClientRect().width ?? 0, height: BAR_HEIGHT_PX };
    const settle = playAskDraftBarSettle(pill, box);
    return () => settle?.cancel();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, from the box the bar had when it was judged.
  }, []);
  useLayoutEffect(() => {
    if (turn === 0) return undefined;
    const swap = playAskDraftStatusSwap(wordRef.current);
    return () => swap?.cancel();
  }, [turn]);

  if (gone) return null;

  const answer = (next: boolean, call: (() => void) | undefined) => { call?.(); setUndone(next); setTurn(count => count + 1); };
  const focusIn = (event: FocusEvent<HTMLDivElement>) => {
    if (focusHolds(event.target)) hold('focus');
  };
  const focusOut = (event: FocusEvent<HTMLDivElement>) => {
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
    release('focus');
  };

  const pill = <div ref={pillRef} data-ask-kept-pill={state} data-automation-workspace-host="true"
    className="pointer-events-auto inline-flex h-9 shrink-0 items-center justify-start gap-1.5 whitespace-nowrap rounded-full border border-border floating-material pl-3 pr-1 text-[12px] leading-4 text-primary shadow-xl shadow-black/20"
    onMouseEnter={() => hold('hover')} onMouseLeave={() => release('hover')}
    onFocus={focusIn} onBlur={focusOut}>
    <span role="status" className="sr-only">{said ? word : ''}</span>
    <span ref={wordRef} aria-hidden="true" data-ask-kept-pill-word="true" className="inline-flex shrink-0 items-center gap-1.5 font-medium">
      {state === 'kept' ? <AskDraftKeepGlyph beat={turn + 1} /> : null}{word}
    </span>
    <span aria-hidden="true" className="text-secondary">·</span>
    {state === 'kept' ? <button type="button" className={ACTION_CLASS} data-ask-kept-pill-action="undo" {...busyRefusal(swapHeld, () => answer(true, onUndo))}>{ASK_KEPT_PILL_COPY.undo}</button>
      : state === 'undone' ? <button type="button" className={ACTION_CLASS} data-ask-kept-pill-action="redo" {...busyRefusal(swapHeld, () => answer(false, onRedo))}>{ASK_KEPT_PILL_COPY.keepAgain}</button>
        : <button type="button" className={ACTION_CLASS} data-ask-kept-pill-action="bring-back"
          {...busyRefusal(swapHeld, () => { window.clearTimeout(clock.current.timer); onBringBack?.(); setGone(true); leaveRef.current?.(); })}>{ASK_KEPT_PILL_COPY.bringBack}</button>}
  </div>;

  if (placement === 'inline') return pill;
  // Anchored to the start of the bar's seat, opposite Keep on the right, so Undo never lands under a second click on Keep.
  return <div ref={seatRef} data-ask-kept-pill-seat="true" style={SEAT_STYLE}
    className="pointer-events-none absolute z-[9] flex -translate-x-1/2 items-end justify-start">{pill}</div>;
}
