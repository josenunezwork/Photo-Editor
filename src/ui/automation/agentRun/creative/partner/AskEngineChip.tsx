import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useSvgLoopsPauseWhenHidden } from '@/ui/primitives/motion';
import { generalImageConnection } from '@/ui/automation/agentRun/generalImage/generalImageConnection';
import { ENGINE_CONNECTION_STATES, engineConnectionState, engineImageServiceOff } from '@/ui/automation/agentRun/generalImage/generalImageConnectionCopy';
import { usePrefersReducedMotion } from '@/ui/hooks/usePrefersReducedMotion';
import { AskTip } from './AskTip';
import { askEngineChipKind, type AskEngineChipKind } from './askEngineChipKind';
import { ASK_ENGINE_CHIP_COPY, askEngineChipName, askEngineChipTip } from './askEngineChipCopy';

// Motion tokens this chip uses; a later lane swaps this const for the shared motion module.
const MO = { swap: 160, enter: 240, tempo: 1200 } as const;
/** `--ease-out`, spelled out because Web Animations cannot read a custom property. */
const EASE_OUT = 'cubic-bezier(0.2, 0, 0, 1)';
/** Below this header width the words go and the glyph stays; the button keeps its full name. */
export const ASK_ENGINE_CHIP_LABEL_MIN_WIDTH = 400;
/** A check the person started shows "Checking…" at least this long; a local probe answers in a frame or two. */
export const ASK_ENGINE_CHIP_CHECK_MIN_MS = 400;

// The family's shapes on the 16-unit grid; see the glyph rules in the lane brief. Exact paths so a shared module can
// replace these later without a visible change.
const FRAME_OPEN = 'M8 2.25H5A2.75 2.75 0 0 0 2.25 5V11A2.75 2.75 0 0 0 5 13.75H11A2.75 2.75 0 0 0 13.75 11V8';
const CORNER_SPARK = 'M12 1.5Q12.39 3.61 14.5 4Q12.39 4.39 12 6.5Q11.61 4.39 9.5 4Q11.61 3.61 12 1.5Z';
const DEVICE_SPARK = 'M8 4.75Q8.51 7.49 11.25 8Q8.51 8.51 8 11.25Q7.49 8.51 4.75 8Q7.49 7.49 8 4.75Z';
/**
 * Two dots on the diagonal from the frame toward the corner spark: something travelling out of the photo. The second
 * sits at (7.6, 8.4) rather than (8.25, 7.75) so its ink stays out of the corner spark's quadrant (x > 8.25, y < 7.75).
 */
const TRAVEL_DOTS = [{ cx: 6, cy: 10, r: 1.1 }, { cx: 7.6, cy: 8.4, r: 0.9 }] as const;
const GLYPH_COLOUR: Readonly<Record<AskEngineChipKind, string>> = {
  unchecked: 'text-muted', checking: 'text-secondary', device: 'text-secondary', linking: 'text-secondary', ready: 'text-primary', working: 'text-primary', attention: 'text-secondary',
};

export interface AskEngineChipProps {
  /** Opens More Options at its Engine group. The chip itself never connects, starts or sends anything. */
  readonly onOpenEngineOptions: () => void;
}

/**
 * Ask's header engine chip: one glyph and a short label saying whether Ask works on this device or through a model.
 * It reads the engine connection and never checks it by itself: until a check has run for another reason, it says
 * "Not checked yet". A click opens the engine options and, while nothing is known, runs the existing check.
 */
export function AskEngineChip({ onOpenEngineOptions }: AskEngineChipProps) {
  const connection = useSyncExternalStore(generalImageConnection.subscribe, generalImageConnection.get);
  // True while any check runs, whoever started it (the options, a send, Disconnect, this chip).
  const probing = useSyncExternalStore(generalImageConnection.subscribe, generalImageConnection.probing);
  const state = engineConnectionState(connection, connection.working === true);
  // A check is known to run after this chip's own click, or when `checking` returns after the engine was seen
  // (Disconnect publishes it and checks at once). The very first `checking` is "Not checked yet" unless clicked.
  const [ownCheck, setOwnCheck] = useState(false);
  const looked = useRef(false);
  if (connection.phase !== 'checking') looked.current = true;
  // The one fact "a check is really running": a check in flight anywhere, this chip's own, or a return to checking.
  const checkRunning = probing || ownCheck || looked.current;
  // The chip's own check keeps the checking look for its minimum time, also once the answer is in.
  const kind = ownCheck ? 'checking' : askEngineChipKind(state, connection.phase === 'checking' && checkRunning);
  const holdTimer = useRef<number | null>(null);
  useEffect(() => () => { if (holdTimer.current !== null) window.clearTimeout(holdTimer.current); }, []);
  const imagesOn = (connection.worker?.imageService ?? null) !== null;
  const images = state === 'connected' || state === 'working' ? (engineImageServiceOff(connection) ? 'off' : imagesOn ? 'on' : null) : null;
  const tip = kind === 'unchecked' ? ASK_ENGINE_CHIP_COPY.uncheckedTip : kind === 'checking' ? ENGINE_CONNECTION_STATES.checking.label : askEngineChipTip(ENGINE_CONNECTION_STATES[state].label, images);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const narrow = useNarrowHeader(buttonRef);
  return <AskTip content={tip} side="bottom">
    <button ref={buttonRef} type="button" data-ask-engine-chip-button={kind} aria-label={askEngineChipName(kind, tip)} onClick={() => {
        // The person asked: an engine nobody has checked yet is checked now, with the same probe the options run.
        if (generalImageConnection.get().phase === 'checking') {
          const started = Date.now();
          setOwnCheck(true);
          void Promise.resolve(generalImageConnection.discover()).finally(() => {
            holdTimer.current = window.setTimeout(() => setOwnCheck(false), Math.max(0, ASK_ENGINE_CHIP_CHECK_MIN_MS - (Date.now() - started)));
          });
        }
        onOpenEngineOptions();
      }}
      className="focus-ring inline-flex h-7 shrink-0 cursor-pointer items-center justify-center gap-1 rounded-[8px] px-1.5 text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:min-w-11">
      <AskEngineChipGlyph kind={kind} imagesOn={images === 'on'} />
      {narrow ? null : <span aria-hidden="true" className="text-[11px] font-medium leading-4">{ASK_ENGINE_CHIP_COPY.label[kind]}</span>}
    </button>
  </AskTip>;
}

/** True while the Ask header around `ref` is narrower than the label threshold. jsdom has no layout: never narrow. */
function useNarrowHeader(ref: { readonly current: HTMLElement | null }): boolean {
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const header = ref.current?.closest<HTMLElement>('[data-ask-header]');
    if (!header || typeof ResizeObserver === 'undefined') return undefined;
    const measure = () => { const width = header.getBoundingClientRect().width; setNarrow(width > 0 && width < ASK_ENGINE_CHIP_LABEL_MIN_WIDTH); };
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    measure();
    return () => observer.disconnect();
  }, [ref]);
  return narrow;
}

/**
 * The chip's 16 px glyph. A kind change fades the new glyph in over `swap`; `attention` arriving swells its dot once.
 * The loops (the linking frame's dash, the working dots) are SMIL nodes mounted only in their kind, and under reduced
 * motion no animation node is rendered and nothing is played: the shape alone says the state.
 */
export function AskEngineChipGlyph({ kind, imagesOn = false }: Readonly<{ kind: AskEngineChipKind; imagesOn?: boolean }>) {
  const reduced = usePrefersReducedMotion();
  const svgRef = useRef<SVGSVGElement | null>(null);
  const dotRef = useRef<SVGCircleElement | null>(null);
  const shownKind = useRef(kind);
  useLayoutEffect(() => {
    if (shownKind.current === kind) return;
    shownKind.current = kind;
    if (reduced) return;
    svgRef.current?.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: MO.swap, easing: EASE_OUT });
    if (kind === 'attention') dotRef.current?.animate?.([{ transform: 'scale(0)' }, { transform: 'scale(1.06)' }, { transform: 'scale(1)' }], { duration: MO.enter, easing: EASE_OUT });
  }, [kind, reduced]);
  const loop = !reduced;
  useSvgLoopsPauseWhenHidden(svgRef, loop && (kind === 'linking' || kind === 'checking' || kind === 'working'));
  const sparkTone = imagesOn && (kind === 'ready' || kind === 'working') ? { fill: 'var(--ask)', stroke: 'var(--ask)' } : undefined;
  return <svg ref={svgRef} data-ask-engine-chip={kind} viewBox="0 0 16 16" width={16} height={16} aria-hidden="true" focusable="false"
    fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" className={`shrink-0 ${GLYPH_COLOUR[kind]}`}>
    {kind === 'device' ? <>
      <rect x="2.25" y="2.25" width="11.5" height="11.5" rx="2.75" />
      <path d={DEVICE_SPARK} fill="currentColor" strokeWidth={0.5} />
    </> : null}
    {kind === 'unchecked' ? <>
      <path d={FRAME_OPEN} />
      <path d={CORNER_SPARK} strokeWidth={1} />
    </> : null}
    {kind === 'linking' || kind === 'checking' ? <>
      <path d={FRAME_OPEN} strokeDasharray="2.5 2.1">
        {loop ? <animate attributeName="stroke-dashoffset" values="0;-4.6" dur={`${MO.tempo}ms`} calcMode="linear" repeatCount="indefinite" /> : null}
      </path>
      <path d={CORNER_SPARK} strokeWidth={1} />
    </> : null}
    {kind === 'ready' || kind === 'working' ? <>
      <path d={FRAME_OPEN} />
      <path d={CORNER_SPARK} fill="currentColor" strokeWidth={0.5} style={sparkTone} data-ask-engine-chip-spark={imagesOn ? 'images' : 'model'} />
      {TRAVEL_DOTS.map((dot, index) => <circle key={index} cx={dot.cx} cy={dot.cy} r={dot.r} fill="currentColor" stroke="none">
        {kind === 'working' && loop ? <animate attributeName="opacity" values={index === 0 ? '1;0.3;1' : '0.3;1;0.3'} dur={`${MO.tempo}ms`} repeatCount="indefinite" /> : null}
      </circle>)}
    </> : null}
    {kind === 'attention' ? <>
      <path d={FRAME_OPEN} />
      <circle ref={dotRef} cx="12" cy="4" r="2" stroke="none" style={{ fill: 'var(--warn)', transformBox: 'fill-box', transformOrigin: 'center' }} />
    </> : null}
  </svg>;
}
