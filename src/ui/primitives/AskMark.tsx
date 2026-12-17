import { useEffect, useRef, useState } from 'react';

/**
 * Ask's one mark: a four-point spark drawn on a 16-unit grid. The points sit 0.75 inside the 1.5-unit frame and a
 * 1.5-unit round-joined stroke of the same colour closes them, so the tips stay solid at 14 px instead of thinning
 * to a hairline. `tone="ask"` fills it with the Ask hue (`--ask`, light and dark); `tone="current"` follows the
 * surrounding text colour. It is decoration: the control that holds it carries the name.
 */
export const ASK_MARK_PATH = 'M8 2.25Q8.9 7.1 13.75 8Q8.9 8.9 8 13.75Q7.1 8.9 2.25 8Q7.1 7.1 8 2.25Z';

export interface AskMarkProps {
  readonly size?: 14 | 16;
  readonly tone?: 'ask' | 'current';
  readonly className?: string;
  /**
   * Opt-in life, for the Ask launch control only. `engaged` (hover or focus on the control) turns the spark a
   * quarter-eighth turn and twinkles two satellites once; `working` (Ask is busy elsewhere) makes it breathe.
   * Under reduced motion nothing moves: the satellites simply stay lit while engaged or working.
   * `waiting` (a draft waits and Ask is not showing) holds one small satellite lit at the top right, and the spark
   * steps back to make room; `working` wins over it.
   */
  readonly live?: Readonly<{ engaged?: boolean; working?: boolean; waiting?: boolean }>;
}

/** The app's ease-out (`--ease-out`), spelled out because Web Animations cannot read the custom property. */
const EASE_OUT = 'cubic-bezier(0.2, 0, 0, 1)';
export const ASK_MARK_TWINKLE_MS = 300;
const ASK_MARK_TURN_MS = 240;
const ASK_MARK_BREATH_MS = 2400;
/** Local copy of the motion tokens this mark uses; a later lane swaps it for the shared module. */
const MO = { enter: 240, arrive: 320, exit: 120 } as const;
/** "A draft is waiting": the glyph family's small satellite. Every surface that draws it uses this exact path. */
export const ASK_MARK_WAITING_PATH = 'M13 1.5Q13.23 2.77 14.5 3Q13.23 3.23 13 4.5Q12.77 3.23 11.5 3Q12.77 2.77 13 1.5Z';
const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';

/** A small four-point sparkle centred on (cx, cy), `r` units to each tip. */
function satellitePath(cx: number, cy: number, r: number): string {
  const k = r * 0.18;
  return `M${cx} ${cy - r}Q${cx + k} ${cy - k} ${cx + r} ${cy}Q${cx + k} ${cy + k} ${cx} ${cy + r}Q${cx - k} ${cy + k} ${cx - r} ${cy}Q${cx - k} ${cy - k} ${cx} ${cy - r}Z`;
}
const SATELLITES = [
  { id: 'a', cx: 13.75, cy: 2.25, r: 1.25 },
  { id: 'b', cx: 2.25, cy: 13.75, r: 1 },
] as const;

function prefersReducedMotion(): boolean {
  try { return globalThis.matchMedia?.(REDUCED_MOTION).matches === true; } catch { return false; }
}

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(prefersReducedMotion);
  useEffect(() => {
    const query = globalThis.matchMedia?.(REDUCED_MOTION);
    if (!query) return undefined;
    const update = () => setReduced(query.matches);
    update();
    query.addEventListener?.('change', update);
    return () => query.removeEventListener?.('change', update);
  }, []);
  return reduced;
}

function LiveAskMark({ size, paint, className, engaged, working, waiting }: {
  size: 14 | 16; paint: string; className?: string; engaged: boolean; working: boolean; waiting: boolean;
}) {
  const reduced = useReducedMotion();
  const body = useRef<SVGGElement>(null);
  const sparks = useRef<SVGGElement>(null);
  const waitingSpark = useRef<SVGPathElement>(null);
  // Work is the louder fact: while Ask works the mark breathes and the waiting satellite stays out.
  const held = waiting && !working;
  // One twinkle as the satellite arrives; after that it rests, lit, until the draft is answered.
  useEffect(() => {
    const path = waitingSpark.current;
    if (reduced || !held || !path?.animate) return undefined;
    const animation = path.animate(
      [{ opacity: 0, transform: 'rotate(0deg)' }, { opacity: 1, transform: 'rotate(45deg)', offset: 0.5 }, { opacity: 1, transform: 'rotate(0deg)' }],
      { duration: MO.arrive, easing: EASE_OUT },
    );
    return () => animation.cancel();
  }, [held, reduced]);
  // One twinkle per engagement: Web Animations where they exist, otherwise the satellites simply show.
  useEffect(() => {
    const paths = [...(sparks.current?.querySelectorAll('path') ?? [])];
    // The held satellite owns the top-right corner, so the hover twinkle sits out while it is lit.
    if (reduced || !engaged || held || !paths[0]?.animate) return undefined;
    // The second satellite follows 60 ms behind, so the whole twinkle still ends inside 300 ms.
    const animations = paths.map((path, index) => path.animate(
      [{ opacity: 0, transform: 'scale(0.4)' }, { opacity: 1, transform: 'scale(1)', offset: 0.45 }, { opacity: 0, transform: 'scale(0.4)' }],
      { duration: ASK_MARK_TWINKLE_MS - 60, delay: index * 60, easing: EASE_OUT },
    ));
    return () => { for (const animation of animations) animation.cancel(); };
  }, [engaged, held, reduced]);
  // Breathing only while work runs; it stops the moment work does.
  useEffect(() => {
    const group = body.current;
    if (reduced || !working || !group?.animate) return undefined;
    const animation = group.animate(
      [{ opacity: 1, transform: 'scale(1)' }, { opacity: 0.72, transform: 'scale(0.9)' }, { opacity: 1, transform: 'scale(1)' }],
      { duration: ASK_MARK_BREATH_MS, easing: 'ease-in-out', iterations: Infinity },
    );
    return () => animation.cancel();
  }, [working, reduced]);
  const turned = engaged && !reduced;
  // Still states (reduced motion) are shown by shape: the satellites stay while engaged or working.
  const sparksVisible = reduced && (engaged || working) && !held;
  return <svg data-ask-mark="true" data-ask-mark-live="true" data-ask-mark-engaged={engaged ? 'true' : undefined}
    data-ask-mark-working={working ? 'true' : undefined} data-ask-mark-waiting={held ? 'true' : undefined} aria-hidden="true" focusable="false" width={size} height={size}
    viewBox="0 0 16 16" className={className ? `shrink-0 ${className}` : 'shrink-0'}>
    <g data-ask-mark-room="true" style={{
      transformOrigin: '7px 9px',
      transform: held ? 'scale(0.85)' : 'scale(1)',
      transition: reduced ? 'none' : `transform ${MO.enter}ms var(--ease-out)`,
    }}>
      <g ref={body} style={{ transformOrigin: '8px 8px' }}>
        <g data-ask-mark-body="true" style={{
          transformOrigin: '8px 8px',
          transform: turned ? 'rotate(45deg)' : 'rotate(0deg)',
          transition: reduced ? 'none' : `transform ${ASK_MARK_TURN_MS}ms var(--ease-out)`,
        }}>
          <path d={ASK_MARK_PATH} fill={paint} stroke={paint} strokeWidth={1.5} strokeLinejoin="round" />
        </g>
      </g>
    </g>
    <path ref={waitingSpark} data-ask-mark-waiting-spark="true" d={ASK_MARK_WAITING_PATH} fill={paint} opacity={held ? 1 : 0}
      style={{ transformBox: 'fill-box', transformOrigin: 'center', transition: reduced ? 'none' : `opacity ${MO.exit}ms var(--ease-in)` }} />
    <g ref={sparks} data-ask-mark-satellites="true">
      {SATELLITES.map(spark => <path key={spark.id} d={satellitePath(spark.cx, spark.cy, spark.r)} fill={paint}
        opacity={sparksVisible ? 1 : 0} style={{ transformBox: 'fill-box', transformOrigin: 'center' }} />)}
    </g>
  </svg>;
}

export function AskMark({ size = 16, tone = 'ask', className, live }: AskMarkProps) {
  const paint = tone === 'ask' ? 'var(--ask)' : 'currentColor';
  if (live) return <LiveAskMark size={size} paint={paint} className={className} engaged={live.engaged === true} working={live.working === true} waiting={live.waiting === true} />;
  return <svg data-ask-mark="true" aria-hidden="true" focusable="false" width={size} height={size} viewBox="0 0 16 16"
    className={className ? `shrink-0 ${className}` : 'shrink-0'}>
    <path d={ASK_MARK_PATH} fill={paint} stroke={paint} strokeWidth={1.5} strokeLinejoin="round" />
  </svg>;
}
