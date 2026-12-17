import { Tooltip } from '@/ui/primitives';
import { useEffect, useId, useLayoutEffect, useRef, useState, type Ref } from 'react';
import { usePrefersReducedMotion } from '@/ui/hooks/usePrefersReducedMotion';
import { ASK_SEND_COPY } from './askSendCopy';
import { askSendKind, type AskSendKind } from './askSendKind';

/** Motion tokens this file uses, in ms. A later lane swaps this for the shared motion module. */
const MO = { swap: 160, exit: 120 } as const;
const EASE_OUT = 'cubic-bezier(0.2, 0, 0, 1)';
const EASE_IN = 'cubic-bezier(0.4, 0, 1, 1)';

const ASK_LAUNCH_MS = 200;

/** The family's corner spark: centre (12, 4), radius 2.5. Nothing else in a glyph enters x > 8.25, y < 7.75 beside it. */
const CORNER_SPARK = 'M12 1.5Q12.39 3.61 14.5 4Q12.39 4.39 12 6.5Q11.61 4.39 9.5 4Q11.61 3.61 12 1.5Z';
/** The photo's frame with its top-right corner open, where the spark sits: something leaves the photo for the engine. */
const FRAME_OPEN = 'M8 2.25H5A2.75 2.75 0 0 0 2.25 5V11A2.75 2.75 0 0 0 5 13.75H11A2.75 2.75 0 0 0 13.75 11V8';

function stillMotion(): boolean {
  try { return globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true; } catch { return false; }
}

function play(node: Element | null, keyframes: Keyframe[], options: KeyframeAnimationOptions): void {
  if (node && typeof node.animate === 'function') node.animate(keyframes, options);
}

const SPARK_CLASS = '[transform-box:fill-box] origin-center transition-transform duration-[240ms] ease-pro group-enabled:group-hover:rotate-45 group-enabled:group-focus-visible:rotate-45 motion-reduce:transition-none motion-reduce:group-enabled:group-hover:rotate-0 motion-reduce:group-enabled:group-focus-visible:rotate-0';

function Spark() {
  return <path data-ask-send-spark="true" d={CORNER_SPARK} fill="currentColor" strokeWidth="0.75" className={SPARK_CLASS} />;
}

/**
 * The Send glyph for one kind of send: 1.5px strokes on the 16-unit family grid, drawn here until the shared glyph
 * module lands (`data-ask-glyph` names the drawing to swap).
 */
function SendGlyph({ kind, glyphRef }: { readonly kind: AskSendKind; readonly glyphRef?: Ref<SVGSVGElement> }) {
  return <svg ref={glyphRef} data-ask-send-glyph={glyphRef ? 'true' : undefined} data-ask-glyph={`send-${kind}`} width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor"
    strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    {kind === 'show' ? <><path d="M6 13.75V6.5" /><path d="M2.5 10 6 6.5 9.5 10" /><Spark /></>
      : kind === 'engine' ? <><path d={FRAME_OPEN} /><path d="M5.5 10.5 8 8" /><path d="M5.5 8H8V10.5" /><Spark /></>
      : kind === 'steer' ? <><path d="M4 13.5V9.5A3.5 3.5 0 0 1 7.5 6H12" /><path d="M9.5 3.5 12 6 9.5 8.5" /></>
      : <><path d="M13 12.5V10A3.5 3.5 0 0 0 9.5 6.5H3.5" /><path d="M6.5 3.5l-3 3 3 3" /></>}
  </svg>;
}

/** The glyph being replaced: it fades and drops 2px over the one that takes its place. Mounted only while motion is allowed. */
function LeavingGlyph({ kind }: { readonly kind: AskSendKind }) {
  const ref = useRef<HTMLSpanElement | null>(null);
  useLayoutEffect(() => {
    play(ref.current, [{ opacity: 1, transform: 'translateY(0)' }, { opacity: 0, transform: 'translateY(2px)' }], { duration: MO.swap, easing: EASE_IN, fill: 'forwards' });
  }, []);
  return <span ref={ref} data-ask-send-glyph-leaving={kind} className="pointer-events-none absolute inset-0 inline-flex items-center justify-center"><SendGlyph kind={kind} /></span>;
}

/** The launch: the arrow travels up and fades, then comes back in place. Nothing moves under reduced motion. */
export function launchAskSendGlyph(glyph: SVGSVGElement | null): boolean {
  if (!glyph || typeof glyph.animate !== 'function' || stillMotion()) return false;
  glyph.animate([
    { transform: 'translateY(0)', opacity: 1 },
    { transform: 'translateY(-8px)', opacity: 0, offset: 0.6 },
    { transform: 'translateY(4px)', opacity: 0, offset: 0.61 },
    { transform: 'translateY(0)', opacity: 1 },
  ], { duration: ASK_LAUNCH_MS, easing: EASE_OUT });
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
function HeldRing({ held, still }: { readonly held: AskSendHeld; readonly still: boolean }) {
  const ref = useRef<SVGCircleElement | null>(null);
  const { sinceMs, forMs } = held;
  useLayoutEffect(() => {
    if (still || forMs <= 0) return;
    const spent = Math.min(1, Math.max(0, (Date.now() - sinceMs) / forMs));
    const circle = ref.current;
    if (!circle || typeof circle.animate !== 'function') return;
    const drain = circle.animate([{ strokeDashoffset: spent }, { strokeDashoffset: 1 }], { duration: Math.max(1, (1 - spent) * forMs), easing: 'linear', fill: 'forwards' });
    return () => drain.cancel?.();
  }, [sinceMs, forMs, still]);
  return <svg data-ask-send-held-ring={still ? 'still' : 'draining'} viewBox="0 0 30 30" fill="none" stroke="var(--ask-action)" strokeWidth="1.5" aria-hidden="true" focusable="false"
    className="pointer-events-none absolute -left-px -top-px h-[calc(100%+2px)] w-[calc(100%+2px)]">
    <circle cx="15" cy="15" r="13" strokeOpacity="0.25" />
    <circle ref={ref} cx="15" cy="15" r="13" pathLength={1} strokeDasharray="1" strokeDashoffset="0" strokeLinecap="round" transform="rotate(-90 15 15)" />
  </svg>;
}

export interface AskSendButtonProps {
  /** The button's name; it also picks the glyph (see `askSendKind`). */
  readonly label: string;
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
}

/**
 * Ask's Send button. It shows four things and decides none of them: that the words can go (the fill arrives), which
 * send this is (the glyph), that a pressed send is waiting (the ring), and that a press was refused (the nudge).
 */
export function AskSendButton({ label, sendable, composing, primary, empty, held, nudge, glyphRef, tooltip, reason, describedBy }: AskSendButtonProps) {
  const heldId = useId();
  // The hook follows a change of the setting; the direct read covers the first render, before the hook has looked.
  const watchedReduced = usePrefersReducedMotion();
  const reduced = watchedReduced || stillMotion();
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
    play(liftRef.current, [{ transform: 'translateY(0)' }, { transform: 'translateY(-1px)' }, { transform: 'translateY(0)' }], { duration: MO.exit, easing: EASE_OUT });
    if (readyTimer.current !== null) clearTimeout(readyTimer.current);
    readyTimer.current = setTimeout(() => { readyTimer.current = null; setReady(false); }, MO.swap);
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
        { duration: MO.swap, easing: EASE_OUT });
    }
    if (nudgeTimer.current !== null) clearTimeout(nudgeTimer.current);
    nudgeTimer.current = setTimeout(() => { nudgeTimer.current = null; setNudging(null); }, MO.swap);
  }, [nudgeKey, reduced]);

  // Glyph swap: the old kind fades and drops while the new one rises. Under reduced motion the glyph simply changes.
  const kind = askSendKind(label);
  const shownKind = useRef(kind);
  const [leaving, setLeaving] = useState<AskSendKind | null>(null);
  const swapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useLayoutEffect(() => {
    const previous = shownKind.current;
    if (previous === kind) return;
    shownKind.current = kind;
    if (swapTimer.current !== null) { clearTimeout(swapTimer.current); swapTimer.current = null; }
    if (reduced) { setLeaving(null); return; }
    setLeaving(previous);
    play(currentRef.current, [{ opacity: 0, transform: 'translateY(2px)' }, { opacity: 1, transform: 'translateY(0)' }], { duration: MO.swap, easing: EASE_OUT });
    swapTimer.current = setTimeout(() => { swapTimer.current = null; setLeaving(null); }, MO.swap);
  }, [kind, reduced]);

  // The ring leaves when the hold's time is up, even if nothing else re-renders the composer at that moment.
  const heldSince = held?.sinceMs ?? null;
  const heldFor = held?.forMs ?? 0;
  const [lapsed, setLapsed] = useState<number | null>(null);
  useEffect(() => {
    if (heldSince === null) return;
    const timer = setTimeout(() => setLapsed(heldSince), Math.max(0, heldSince + heldFor - Date.now()));
    return () => clearTimeout(timer);
  }, [heldSince, heldFor]);
  const holding = held !== null && lapsed !== held.sinceMs;
  const heldWords = holding ? (held.forImage ? ASK_SEND_COPY.heldForImage : ASK_SEND_COPY.held) : null;

  useEffect(() => () => {
    for (const timer of [readyTimer, nudgeTimer, swapTimer]) if (timer.current !== null) clearTimeout(timer.current);
  }, []);

  const tone = !lit ? 'text-muted' : primary ? 'text-on-ask-action before:bg-ask-action enabled:hover:before:bg-ask-action-hover' : 'text-primary before:bg-active enabled:hover:before:bg-hover';
  // The fill is a disc behind the glyph. It grows in only on the readiness edge (armed); otherwise it just fades.
  const disc = lit ? 'before:scale-100 before:opacity-100 before:transition-[transform,opacity,background-color] before:duration-[160ms] before:ease-pro'
    : `before:opacity-0 before:transition-opacity before:duration-[120ms] before:ease-[cubic-bezier(0.4,0,1,1)] ${armed ? 'before:scale-[0.6] motion-reduce:before:scale-100' : 'before:scale-100'}`;
  const sendClass = `group focus-ring ask-focus-ring relative isolate inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-transparent transition-[color,transform] duration-[160ms] ease-pro motion-reduce:transition-none disabled:cursor-not-allowed enabled:hover:-translate-y-px motion-reduce:enabled:hover:translate-y-0 enabled:active:scale-[0.97] enabled:active:duration-[90ms] motion-reduce:enabled:active:scale-100 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11 before:absolute before:inset-0 before:-z-10 before:rounded-full before:content-[''] motion-reduce:before:transition-none ${disc} ${tone}`;
  return <Tooltip content={heldWords ?? reason ?? tooltip} side="top"><span
    className="focus-ring ask-focus-ring relative inline-flex h-7 w-7 shrink-0 rounded-full [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" tabIndex={reason ? 0 : -1}
    role={reason ? 'group' : undefined} aria-label={reason ?? undefined} aria-describedby={describedBy ?? undefined}
    onPointerDown={() => { if (!sendable && !composing && !empty && !holding) setPressed(count => count + 1); }}>
    <button ref={buttonRef} className={sendClass} data-testid="drive-ask-send" data-ask-send-kind={kind} data-mo-ready={ready ? 'true' : undefined} data-mo-nudge={nudging ?? undefined}
      type="submit" aria-label={heldWords ? `${label}. ${heldWords}` : label} aria-keyshortcuts="Enter Meta+Enter Control+Enter" aria-describedby={describedBy ?? undefined} disabled={!sendable || composing}>
      <span ref={liftRef} data-ask-send-lift="true" className="relative inline-flex items-center justify-center">
        <span ref={currentRef} key={kind} className="inline-flex"><SendGlyph kind={kind} glyphRef={glyphRef} /></span>
        {leaving !== null && leaving !== kind ? <LeavingGlyph key={`leaving-${leaving}`} kind={leaving} /> : null}
      </span>
    </button>
    {holding ? <HeldRing held={held} still={reduced} /> : null}
    {/* Spoken once when a hold begins; the ring and the tooltip say the same to the eye. A live region without the
        status role, so Ask's own status line stays the panel's one status. */}
    <span id={heldId} data-ask-send-held-words="true" aria-live="polite" aria-atomic="true" className="sr-only">{heldWords}</span>
  </span></Tooltip>;
}
