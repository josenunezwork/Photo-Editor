import { Tooltip } from '@/ui/primitives';
import { useEffect, useId, useLayoutEffect, useRef, useState, type Ref } from 'react';
import { usePrefersReducedMotion } from '@/ui/hooks/usePrefersReducedMotion';
import { MOTION_EASE, MOTION_MS, motionStill } from '@/ui/primitives/motion';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { useHeldAfterSwap } from '@/ui/primitives/startHeldAfterStop';
import { ASK_CORNER_SPARK, ASK_FRAME_OPEN_PATH } from '@/ui/primitives/askSpark';
import { ASK_LIVE_LINE_COPY } from './askLiveLineCopy';
import { ASK_SEND_COPY } from './askSendCopy';
import { useAskStopOnce } from './AskStopControl';
import { askSendKind, type AskSendKind, type AskWordsSendKind } from './askSendKind';

const ASK_LAUNCH_MS = 200;

function play(node: Element | null, keyframes: Keyframe[], options: KeyframeAnimationOptions): void {
  if (node && typeof node.animate === 'function') node.animate(keyframes, options);
}

const SPARK_CLASS = '[transform-box:fill-box] origin-center transition-transform duration-[var(--mo-enter)] ease-pro group-enabled:group-hover:rotate-45 group-enabled:group-focus-visible:rotate-45 motion-reduce:transition-none motion-reduce:group-enabled:group-hover:rotate-0 motion-reduce:group-enabled:group-focus-visible:rotate-0';

function Spark() {
  return <path data-ask-send-spark="true" d={ASK_CORNER_SPARK} fill="currentColor" strokeWidth="0.75" className={SPARK_CLASS} />;
}

/** What the button shows: one of the four sends, or Stop while an engine turn runs. */
type AskSendFace = AskSendKind | 'stop';

/** Send becomes Stop (and back) by scale about the button's centre, so the eye reads one mark changing shape, not two glyphs passing. */
const MORPH_SMALL = 'scale(0.4)';

/**
 * The glyph for one face: 1.5px strokes on the 16-unit family grid (`data-ask-glyph` names
 * the drawing). Stop is a filled rounded square; once pressed it draws in to 0.6 and
 * stays there, still, until the turn ends.
 */
function SendGlyph({ kind, glyphRef, pressed = false, still = false }: { readonly kind: AskSendFace; readonly glyphRef?: Ref<SVGSVGElement>; readonly pressed?: boolean; readonly still?: boolean }) {
  return <svg ref={glyphRef} data-ask-send-glyph={glyphRef ? 'true' : undefined} data-ask-glyph={`send-${kind}`} width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor"
    strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    {kind === 'stop' ? <rect data-ask-send-stop-square={pressed ? 'pressed' : 'ready'} x="4.75" y="4.75" width="6.5" height="6.5" rx="1.75" fill="currentColor" stroke="none" className="[transform-box:fill-box] origin-center"
      style={{ transform: pressed ? 'scale(0.6)' : 'scale(1)', transition: still ? undefined : `transform ${String(MOTION_MS.swap)}ms ${MOTION_EASE.out}` }} />
      : kind === 'show' ? <><path d="M6 13.75V6.5" /><path d="M2.5 10 6 6.5 9.5 10" /><Spark /></>
      : kind === 'engine' ? <><path d={ASK_FRAME_OPEN_PATH} /><path d="M5.5 10.5 8 8" /><path d="M5.5 8H8V10.5" /><Spark /></>
      : kind === 'steer' ? <><path d="M4 13.5V9.5A3.5 3.5 0 0 1 7.5 6H12" /><path d="M9.5 3.5 12 6 9.5 8.5" /></>
      : <><path d="M13 12.5V10A3.5 3.5 0 0 0 9.5 6.5H3.5" /><path d="M6.5 3.5l-3 3 3 3" /></>}
  </svg>;
}

/**
 * The glyph being replaced, over the one that takes its place: between two sends it fades and drops 2px; to or from
 * Stop (`morph`) it shrinks into the centre instead. Mounted only while motion is allowed.
 */
function LeavingGlyph({ kind, morph }: { readonly kind: AskSendFace; readonly morph: boolean }) {
  const ref = useRef<HTMLSpanElement | null>(null);
  useLayoutEffect(() => {
    play(ref.current, morph ? [{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: MORPH_SMALL }] : [{ opacity: 1, transform: 'translateY(0)' }, { opacity: 0, transform: 'translateY(2px)' }],
      { duration: morph ? MOTION_MS.exit : MOTION_MS.swap, easing: MOTION_EASE.in, fill: 'forwards' });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- played once, at mount, for the swap that mounted it
  }, []);
  return <span ref={ref} data-ask-send-glyph-leaving={kind} className="pointer-events-none absolute inset-0 inline-flex items-center justify-center"><SendGlyph kind={kind} /></span>;
}

/** The launch: the arrow travels up and fades, then comes back in place. Nothing moves under reduced motion. */
export function launchAskSendGlyph(glyph: SVGSVGElement | null): boolean {
  if (!glyph || typeof glyph.animate !== 'function' || motionStill()) return false;
  glyph.animate([
    { transform: 'translateY(0)', opacity: 1 },
    { transform: 'translateY(-8px)', opacity: 0, offset: 0.6 },
    { transform: 'translateY(4px)', opacity: 0, offset: 0.61 },
    { transform: 'translateY(0)', opacity: 1 },
  ], { duration: ASK_LAUNCH_MS, easing: MOTION_EASE.out });
  return true;
}

/** A send that was pressed and is waiting to go: when the wait began, how long it may last, and what it waits for. */
export interface AskSendHeld {
  readonly sinceMs: number;
  readonly forMs: number;
  /** The wait is for an attached image to be read, not for the photo. */
  readonly forImage?: boolean;
}

/**
 * The ring round a held send. It only shows the wait: it drains over the time the hold has left and never decides
 * when, or whether, the send goes. Under reduced motion it is a full, still ring.
 */
function HeldRing({ held, still, pill = false }: { readonly held: AskSendHeld; readonly still: boolean; readonly pill?: boolean }) {
  const ref = useRef<SVGCircleElement & SVGRectElement | null>(null);
  const { sinceMs, forMs } = held;
  useLayoutEffect(() => {
    if (still || forMs <= 0) return;
    const spent = Math.min(1, Math.max(0, (Date.now() - sinceMs) / forMs));
    const shape = ref.current;
    if (!shape || typeof shape.animate !== 'function') return;
    const drain = shape.animate([{ strokeDashoffset: spent }, { strokeDashoffset: 1 }], { duration: Math.max(1, (1 - spent) * forMs), easing: 'linear', fill: 'forwards' });
    return () => drain.cancel?.();
  }, [sinceMs, forMs, still]);
  const steady = still || forMs <= 0;
  if (pill) {
    return <svg data-ask-send-held-ring={steady ? 'still' : 'draining'} fill="none" stroke="var(--ask-action)" strokeWidth="1.5" aria-hidden="true" focusable="false"
      className="pointer-events-none absolute -left-px -top-px h-[calc(100%+2px)] w-[calc(100%+2px)] overflow-visible">
      <rect x="0" y="0" width="100%" height="100%" rx="15" strokeOpacity="0.25" />
      <rect ref={ref} x="0" y="0" width="100%" height="100%" rx="15" pathLength={1} strokeDasharray="1" strokeDashoffset="0" strokeLinecap="round" />
    </svg>;
  }
  return <svg data-ask-send-held-ring={steady ? 'still' : 'draining'} viewBox="0 0 30 30" fill="none" stroke="var(--ask-action)" strokeWidth="1.5" aria-hidden="true" focusable="false"
    className="pointer-events-none absolute -left-px -top-px h-[calc(100%+2px)] w-[calc(100%+2px)]">
    <circle cx="15" cy="15" r="13" strokeOpacity="0.25" />
    <circle ref={ref} cx="15" cy="15" r="13" pathLength={1} strokeDasharray="1" strokeDashoffset="0" strokeLinecap="round" transform="rotate(-90 15 15)" />
  </svg>;
}

export interface AskSendButtonProps {
  /** The button's name. An image engine name makes the engine pill (see `askSendKind`). */
  readonly label: string;
  /** What words for this device do (a new edit, a steer, a reply): the glyph, since all three are named "Send". */
  readonly wordsKind?: AskWordsSendKind;
  readonly sendable: boolean;
  /** An input-method composition is open; nothing may be sent or animated as sendable. */
  readonly composing: boolean;
  /** False beside another primary action: the fill is neutral. */
  readonly primary: boolean;
  /** The box holds no words. Readiness plays once per empty-to-sendable edge and is armed again only here. */
  readonly empty: boolean;
  readonly held: AskSendHeld | null;
  /** A counter: each change replays the refusal nudge. */
  readonly nudge: number;
  readonly glyphRef: Ref<SVGSVGElement>;
  /** The tooltip while sending is possible. */
  readonly tooltip: string;
  /** Why sending is not possible now, if it is not. */
  readonly reason: string | null;
  readonly describedBy: string | null;
  /**
   * Set for the whole of a running engine turn: the button is then Stop, in Send's place and at Send's size. A click
   * calls this once and never sends; words typed meanwhile still go with Enter. Escape is advertised, not handled
   * here: the Ask panel's own key handler already stops a running request, and a second handler would stop twice.
   */
  readonly onStop?: (() => void) | null;
  /** The running turn is the image engine's, so Stop's name says it stops the engine's request. Words only. */
  readonly stopsEngine?: boolean;
}

/**
 * Ask's Send button. It shows four things and decides none of them: that the words can go (the fill arrives), which
 * send this is (the glyph), that a pressed send is waiting (the ring), and that a press was refused (the nudge).
 * While an engine turn runs (`onStop`) the same button is Stop: the disc stays, quiet, and the glyph becomes a square.
 */
export function AskSendButton({ label, wordsKind = 'show', sendable, composing, primary, empty, held, nudge, glyphRef, tooltip, reason, describedBy, onStop = null, stopsEngine = false }: AskSendButtonProps) {
  const stopping = onStop !== null;
  const stop = useAskStopOnce(onStop, stopping);
  // A late press on Stop must not send the words in the box. Stop itself is never held: it answers from its first frame.
  // Presses on this button only; Enter and Escape are the panel's.
  const swapHeld = useHeldAfterSwap(stopping ? 'stop' : 'send');
  const heldId = useId();
  // The hook follows a change of the setting; the direct read covers the first render, before the hook has looked.
  const watchedReduced = usePrefersReducedMotion();
  const reduced = watchedReduced || motionStill();
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const liftRef = useRef<HTMLSpanElement | null>(null);
  const currentRef = useRef<HTMLSpanElement | null>(null);
  const lit = sendable && !composing;

  // Readiness: once per empty -> sendable edge. Typing more, or a busy moment passing, never replays it.
  const [armed, setArmed] = useState(empty);
  const [ready, setReady] = useState(false);
  const readyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (empty) { if (!armed) setArmed(true); return; }
    if (!lit || !armed) return;
    setArmed(false);
    if (reduced) return;
    setReady(true);
    play(liftRef.current, [{ transform: 'translateY(0)' }, { transform: 'translateY(-1px)' }, { transform: 'translateY(0)' }], { duration: MOTION_MS.exit, easing: MOTION_EASE.out });
    if (readyTimer.current !== null) clearTimeout(readyTimer.current);
    readyTimer.current = setTimeout(() => { readyTimer.current = null; setReady(false); }, MOTION_MS.swap);
  }, [empty, lit, armed, reduced]);

  // Refusal nudge: a press that could not send. The pointer path covers a press on the disabled button itself.
  const [pressed, setPressed] = useState(0);
  const nudgeKey = nudge + pressed;
  const seenNudge = useRef(nudgeKey);
  const [nudging, setNudging] = useState<'moving' | 'still' | null>(null);
  const nudgeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (seenNudge.current === nudgeKey) return;
    seenNudge.current = nudgeKey;
    setNudging(reduced ? 'still' : 'moving');
    if (!reduced) {
      play(buttonRef.current, [{ transform: 'translateX(0)' }, { transform: 'translateX(-3px)' }, { transform: 'translateX(2px)' }, { transform: 'translateX(0)' }],
        { duration: MOTION_MS.swap, easing: MOTION_EASE.out });
    }
    if (nudgeTimer.current !== null) clearTimeout(nudgeTimer.current);
    nudgeTimer.current = setTimeout(() => { nudgeTimer.current = null; setNudging(null); }, MOTION_MS.swap);
  }, [nudgeKey, reduced]);

  // Glyph swap: the old kind fades and drops while the new one rises. Under reduced motion the glyph simply changes.
  const kind = askSendKind(label, wordsKind);
  const face: AskSendFace = stopping ? 'stop' : kind;
  const shownKind = useRef(face);
  const [leaving, setLeaving] = useState<AskSendFace | null>(null);
  const swapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useLayoutEffect(() => {
    const previous = shownKind.current;
    if (previous === face) return;
    shownKind.current = face;
    if (swapTimer.current !== null) { clearTimeout(swapTimer.current); swapTimer.current = null; }
    if (reduced) { setLeaving(null); return; }
    setLeaving(previous);
    // To or from Stop the new glyph grows out of the centre as the old one shrinks into it; the old one is gone
    // (exit) before the new one settles (enter), so the two shapes never sit at full size together.
    if (previous === 'stop' || face === 'stop') play(currentRef.current, [{ opacity: 0, transform: MORPH_SMALL }, { opacity: 1, transform: 'scale(1)' }], { duration: MOTION_MS.enter, easing: MOTION_EASE.settle });
    else play(currentRef.current, [{ opacity: 0, transform: 'translateY(2px)' }, { opacity: 1, transform: 'translateY(0)' }], { duration: MOTION_MS.swap, easing: MOTION_EASE.out });
    swapTimer.current = setTimeout(() => { swapTimer.current = null; setLeaving(null); }, MOTION_MS.swap);
  }, [face, reduced]);

  // The ring leaves when the hold's time is up, even if nothing else re-renders the composer at that moment.
  const heldSince = held?.sinceMs ?? null;
  const heldFor = held?.forMs ?? 0;
  const [lapsed, setLapsed] = useState<number | null>(null);
  useEffect(() => {
    if (heldSince === null || heldFor <= 0) return;
    const timer = setTimeout(() => setLapsed(heldSince), Math.max(0, heldSince + heldFor - Date.now()));
    return () => clearTimeout(timer);
  }, [heldSince, heldFor]);
  const holding = !stopping && held !== null && (heldFor <= 0 || lapsed !== held.sinceMs);
  const heldWords = holding ? (held.forImage ? ASK_SEND_COPY.heldForImage : ASK_SEND_COPY.held) : null;

  useEffect(() => () => {
    for (const timer of [readyTimer, nudgeTimer, swapTimer]) if (timer.current !== null) clearTimeout(timer.current);
  }, []);

  // Stop keeps the disc but not the action colour: waiting is calm, and the one filled accent is kept for a result's Keep.
  // The engine send becomes a pill naming the image engine before the click; the other three sends stay icon discs.
  const enginePill = !stopping && kind === 'engine';
  const filled = lit || stopping;
  const tone = stopping ? 'text-primary before:bg-active hover:before:bg-hover [&[aria-disabled=true]]:text-secondary [&[aria-disabled=true]]:hover:before:bg-active'
    : !lit ? 'text-muted' : primary ? 'text-on-ask-action before:bg-ask-action enabled:hover:before:bg-ask-action-hover' : 'text-primary before:bg-active enabled:hover:before:bg-hover';
  // The fill is behind the glyph (and the engine label). It grows in only on the readiness edge (armed); otherwise it just fades.
  const disc = filled ? 'before:scale-100 before:opacity-100 before:transition-[transform,opacity,background-color] before:duration-[var(--mo-swap)] before:ease-pro'
    : `before:opacity-0 before:transition-opacity before:duration-[var(--mo-exit)] before:ease-[var(--ease-in)] ${armed ? 'before:scale-[0.6] motion-reduce:before:scale-100' : 'before:scale-100'}`;
  const shape = enginePill
    ? 'h-7 w-auto gap-1.5 whitespace-nowrap pl-2.5 pr-1.5 text-[12px] font-medium leading-4 [@media(pointer:coarse)]:h-11'
    : 'h-7 w-7 justify-center [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11';
  const sendClass = `group focus-ring ask-focus-ring relative isolate inline-flex shrink-0 items-center rounded-full bg-transparent mo-press disabled:cursor-not-allowed enabled:hover:-translate-y-px motion-reduce:enabled:hover:translate-y-0 [&[aria-disabled=true]]:cursor-default [&[aria-disabled=true]]:hover:translate-y-0 before:absolute before:inset-0 before:-z-10 before:rounded-full before:content-[''] motion-reduce:before:transition-none ${shape} ${disc} ${tone}`;
  const stopName = stop.locked ? ASK_LIVE_LINE_COPY.stopping : stopsEngine ? ASK_LIVE_LINE_COPY.stopEngineRequest : ASK_LIVE_LINE_COPY.stopThisRequest;
  const glyphs = <span ref={liftRef} data-ask-send-lift="true" className="relative inline-flex items-center justify-center">
    <span ref={currentRef} key={face} className="inline-flex"><SendGlyph kind={face} glyphRef={stopping ? undefined : glyphRef} pressed={stop.locked} still={reduced} /></span>
    {leaving !== null && leaving !== face ? <LeavingGlyph key={`leaving-${leaving}`} kind={leaving} morph={leaving === 'stop' || face === 'stop'} /> : null}
  </span>;
  if (stopping) {
    // Its own test id: a script that means to send must not find this button and stop the turn instead.
    return <Tooltip content={stopName} side="top"><span
      className="relative inline-flex h-7 w-7 shrink-0 rounded-full [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11">
      <button ref={buttonRef} className={sendClass} data-testid="drive-ask-stop" data-ask-send-face="stop" data-ask-stop="true" type="button" aria-label={stopName}
        aria-keyshortcuts="Escape" aria-disabled={stop.locked || undefined} onClick={stop.press}>{glyphs}</button>
    </span></Tooltip>;
  }
  return <Tooltip content={heldWords ?? reason ?? tooltip} side="top"><span
    className={`focus-ring ask-focus-ring relative inline-flex h-7 shrink-0 rounded-full [@media(pointer:coarse)]:h-11 ${enginePill ? 'w-auto' : 'w-7 [@media(pointer:coarse)]:w-11'}`} tabIndex={reason ? 0 : -1}
    role={reason ? 'group' : undefined} aria-label={reason ?? undefined} aria-describedby={describedBy ?? undefined}
    onPointerDown={() => { if (!sendable && !composing && !empty && !holding) setPressed(count => count + 1); }}>
    <button ref={buttonRef} className={sendClass} data-testid="drive-ask-send" data-ask-send-kind={kind} data-ask-send-face={face} data-mo-ready={ready ? 'true' : undefined} data-mo-nudge={nudging ?? undefined}
      type="submit" aria-label={heldWords ? `${label}. ${heldWords}` : label} aria-keyshortcuts="Enter Meta+Enter Control+Enter" aria-describedby={describedBy ?? undefined} disabled={!sendable || composing} {...busyRefusal(swapHeld)}>
      {enginePill ? <span aria-hidden="true">{label}</span> : null}
      {glyphs}
    </button>
    {holding ? <HeldRing held={held} still={reduced} pill={enginePill} /> : null}
    {/* Spoken once when a hold begins; the ring and the tooltip say the same to the eye. A live region without the
        status role, so Ask's own status line stays the panel's one status. */}
    <span id={heldId} data-ask-send-held-words="true" aria-live="polite" aria-atomic="true" className="sr-only">{heldWords}</span>
  </span></Tooltip>;
}
