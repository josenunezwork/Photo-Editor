import { useEffect, useRef, useState } from 'react';
import { MOTION_EASE, MOTION_MS, useSvgLoopsPauseWhenHidden } from '@/ui/primitives/motion';
import { useCanvasDraftPresent } from '@/lib/shell/canvasDraftPresence';
import { usePrefersReducedMotion } from '@/ui/hooks/usePrefersReducedMotion';
import { useEnergyLive } from '@/ui/primitives/energyEdge';
import { ASK_MARK_PATH, ASK_MARK_WAITING_PATH } from '@/ui/primitives/AskMark';
import { askPresenceState, type AskPresenceFacts } from './askPresence';

const MO = MOTION_MS;
const EASE_OUT = MOTION_EASE.out;
const EASE_AI = MOTION_EASE.ai;

/** `AskMark`'s own spark and waiting satellite, so the header spark is the same spark as the top-bar and rail ones. */
const SPARK = ASK_MARK_PATH;
const SATELLITE = ASK_MARK_WAITING_PATH;
/**
 * The ring and the comet's orbit. It sits one unit outside the spark's tips (5.75 + its 0.75 stroke): on the tips
 * themselves a comet of the same hue vanishes four times a turn, and the still comet at 12 o'clock would be hidden.
 */
const RING_R = 6.75;
const BURST_FROM_R = 4;
const BURST_TO_R = 7.5;
const ARC = 100;
const PULSE_GAP_MS = 240;
/** Work can end a moment before its draft is published; a draft that lands this soon after still gets its burst. */
const DONE_EDGE_GRACE_MS = 600;

const COMPOSER = 'textarea[data-ask-composer="true"]';
const PANEL = '[data-ask-experience]';
const PAUSED = '[data-ask-engine-paused]';
const NEEDS = '[data-ask-question], [data-object-model-ask="ask"], [data-ask-waiting], [data-ask-outcome] [data-ask-outcome-mark="needs-you"]';
const REFUSED = '[data-ask-outcome] [data-ask-outcome-mark="cannot"]';

type PanelFacts = Pick<AskPresenceFacts, 'listening' | 'held' | 'needs' | 'refused'>;
const NO_FACTS: PanelFacts = { listening: false, held: false, needs: false, refused: false };

const isComposer = (target: EventTarget | null): target is HTMLTextAreaElement =>
  target instanceof HTMLTextAreaElement && target.matches(COMPOSER);
const hasWords = (field: HTMLTextAreaElement) => field.value.trim() !== '';

function readPanel(panel: Element): PanelFacts {
  const field = panel.querySelector<HTMLTextAreaElement>(COMPOSER);
  return {
    listening: field !== null && panel.ownerDocument.activeElement === field && hasWords(field),
    held: panel.querySelector(PAUSED) !== null,
    needs: panel.querySelector(NEEDS) !== null,
    refused: panel.querySelector(REFUSED) !== null,
  };
}

/** Scale by `s` about (cx, cy), as one function list so the browser can interpolate between any two poses. */
const about = (cx: number, cy: number, s: number) =>
  `translate(${String(cx)}px, ${String(cy)}px) scale(${String(s)}) translate(${String(-cx)}px, ${String(-cy)}px)`;

/**
 * Ask's face in the open panel's header: the spark shows its state with no words. The top-right seat says what waits:
 * a small spark is a draft, a dot is a question for the person, a level bar is a request Ask cannot do.
 * It takes no props. Thinking and done come from the same stores the rest of the chrome reads; the others are read
 * from the enclosing Ask panel's own DOM (composer focus and words, the paused block, the thread's last line), so the
 * mark cannot claim a state the panel is not showing. Decoration only: the heading beside it carries the name.
 */
export function AskPresenceMark() {
  const working = useEnergyLive();
  const draft = useCanvasDraftPresent();
  const reduced = usePrefersReducedMotion();
  const [facts, setFacts] = useState<PanelFacts>(NO_FACTS);
  const [burst, setBurst] = useState(false);
  const svg = useRef<SVGSVGElement>(null);
  const beat = useRef<SVGGElement>(null);
  const ring = useRef<SVGCircleElement>(null);
  const burstRing = useRef<SVGCircleElement>(null);
  const reducedNow = useRef(reduced);
  const lastPulse = useRef(-Infinity);
  const previous = useRef<{ state: string; thinkingEndedAt: number }>({ state: 'idle', thinkingEndedAt: -Infinity });

  const state = askPresenceState({ working, draft, ...facts });

  useEffect(() => { reducedNow.current = reduced; }, [reduced]);

  // `working` and `draft` are dependencies on purpose: Send and Keep empty the box without an `input` event, so
  // the panel is read again whenever either changes and a stale "has words" cannot outlive the request.
  useEffect(() => {
    const panel = svg.current?.closest(PANEL);
    if (!panel) return undefined;
    const sync = (next: PanelFacts) => {
      setFacts(current => (current.listening === next.listening && current.held === next.held && current.needs === next.needs && current.refused === next.refused ? current : next));
    };
    const read = () => { sync(readPanel(panel)); };
    const onFocus = (event: Event) => { if (isComposer(event.target)) read(); };
    // `activeElement` still names the box in some engines while it loses focus, so this does not read it.
    const onBlur = (event: Event) => { if (isComposer(event.target)) sync({ ...readPanel(panel), listening: false }); };
    const onInput = (event: Event) => {
      if (!isComposer(event.target)) return;
      read();
      const now = Date.now();
      if (reducedNow.current || !hasWords(event.target) || now - lastPulse.current < PULSE_GAP_MS) return;
      lastPulse.current = now;
      // One small beat per burst of typing; it starts and ends at 1 so it composes with the pose's own scale.
      beat.current?.animate?.([{ transform: 'scale(1)' }, { transform: 'scale(1.074)' }, { transform: 'scale(1)' }], { duration: MO.exit, easing: EASE_OUT });
    };
    read();
    panel.addEventListener('focusin', onFocus);
    panel.addEventListener('focusout', onBlur);
    panel.addEventListener('input', onInput);
    const observer = typeof MutationObserver === 'function' ? new MutationObserver(read) : null;
    observer?.observe(panel, { childList: true, subtree: true });
    return () => {
      panel.removeEventListener('focusin', onFocus);
      panel.removeEventListener('focusout', onBlur);
      panel.removeEventListener('input', onInput);
      observer?.disconnect();
    };
  }, [working, draft]);

  // Confirm, once: only when a draft arrives out of work. A draft that was already waiting when the panel opened,
  // or one that follows typing, rests in the done pose without the burst.
  useEffect(() => {
    const before = previous.current;
    const now = Date.now();
    const fromThinking = before.state === 'thinking' || now - before.thinkingEndedAt < DONE_EDGE_GRACE_MS;
    previous.current = { state, thinkingEndedAt: before.state === 'thinking' && state !== 'thinking' ? now : before.thinkingEndedAt };
    if (state !== 'done' || !fromThinking || reduced) return undefined;
    setBurst(true);
    const timer = window.setTimeout(() => { setBurst(false); }, MO.arrive);
    return () => { window.clearTimeout(timer); setBurst(false); };
  }, [state, reduced]);

  useEffect(() => {
    if (!burst) return;
    const from = BURST_FROM_R / BURST_TO_R;
    burstRing.current?.animate?.([{ transform: `scale(${String(from)})`, opacity: 1 }, { transform: 'scale(1)', opacity: 0 }], { duration: MO.arrive, easing: EASE_AI });
    beat.current?.animate?.([{ transform: 'scale(1)' }, { transform: 'scale(1.06)' }, { transform: 'scale(1)' }], { duration: MO.arrive, easing: EASE_AI });
  }, [burst]);

  const ringed = state === 'listening' || state === 'thinking' || state === 'held';
  const held = state === 'held';
  // Held is the one pose where nothing moves at all, so its ring does not fade in either.
  const ringFades = ringed && !held;
  useEffect(() => {
    if (!ringFades || reducedNow.current) return;
    ring.current?.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: MO.swap, easing: EASE_OUT });
  }, [ringFades]);

  const thinking = state === 'thinking';
  const moving = thinking && !reduced;
  useSvgLoopsPauseWhenHidden(svg, moving);
  const refused = state === 'refused';
  const seated = state === 'done' || state === 'needs' || refused;
  const hue = held ? 'var(--border-control)' : refused ? 'var(--text-secondary)' : 'var(--ask)';
  const faint = held ? hue : 'color-mix(in srgb, var(--ask) 30%, transparent)';
  // A mark in the top-right seat gets its room from the spark shrinking toward the lower left; listening leans in.
  const pose = seated ? about(7, 9, 0.85) : state === 'listening' ? about(8, 8, 1.08) : about(8, 8, 1);
  const swap = `${String(MO.swap)}ms var(--ease-out)`;
  const orbit = { cx: 8, cy: 8, r: RING_R, fill: 'none', strokeLinecap: 'round', pathLength: ARC } as const;

  return <svg ref={svg} data-ask-mark="true" data-ask-presence-mark="true" data-ask-presence={state} aria-hidden="true" focusable="false"
    width={16} height={16} viewBox="0 0 16 16" className="shrink-0" fill="none" strokeLinecap="round" strokeLinejoin="round">
    {ringed && <circle ref={ring} data-ask-presence-ring="true" {...orbit} strokeWidth={1} style={{ stroke: faint }} />}
    {thinking && <g data-ask-presence-comet={moving ? 'orbiting' : 'still'}>
      {moving && <circle {...orbit} strokeWidth={1.5} strokeDasharray="14 86" strokeDashoffset="12.5" transform="rotate(-90 8 8)" style={{ stroke: hue, opacity: 0.35 }} />}
      {/* The 7-unit dash is centred on 12 o'clock; that is where it rests under reduced motion. */}
      <circle {...orbit} strokeWidth={1.5} strokeDasharray="7 93" strokeDashoffset="3.5" transform="rotate(-90 8 8)" style={{ stroke: hue }} />
      {moving && <animateTransform attributeName="transform" type="rotate" from="0 8 8" to="360 8 8" dur={`${String(MO.tempo / 2000)}s`} repeatCount="indefinite" />}
    </g>}
    {burst && <circle ref={burstRing} data-ask-presence-burst="true" cx={8} cy={8} r={BURST_TO_R} strokeWidth={1} vectorEffect="non-scaling-stroke"
      style={{ stroke: hue, opacity: 0, transformOrigin: '8px 8px' }} />}
    <g data-ask-presence-pose="true" style={{ transformOrigin: '0 0', transform: pose, opacity: state === 'idle' ? 0.8 : 1, transition: reduced ? 'none' : `transform ${swap}, opacity ${swap}` }}>
      <g ref={beat} style={{ transformOrigin: '8px 8px' }}>
        <g transform="translate(8 8)">
          <g data-ask-presence-spark={moving ? 'breathing' : 'still'}>
            <path d={SPARK} transform="translate(-8 -8)" strokeWidth={1.5} style={{ fill: hue, stroke: hue, transition: reduced ? 'none' : `fill ${swap}, stroke ${swap}` }} />
            {moving && <animateTransform attributeName="transform" type="scale" values="1;0.88;1" keyTimes="0;0.5;1" calcMode="spline"
              keySplines="0.2 0 0 1;0.2 0 0 1" dur={`${String(MO.tempo / 1000)}s`} repeatCount="indefinite" />}
          </g>
        </g>
      </g>
    </g>
    {state === 'needs' && <circle data-ask-presence-needs="true" cx={13} cy={3} r={2} style={{ fill: hue }} />}
    {refused && <path data-ask-presence-refused="true" d="M11 3H14.5" strokeWidth={1.5} style={{ stroke: hue }} />}
    {state === 'done' && <path data-ask-presence-satellite="true" d={SATELLITE} style={{ fill: hue }} />}
  </svg>;
}
