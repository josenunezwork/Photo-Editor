import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useSvgLoopsPauseWhenHidden } from '@/ui/primitives/motion';
import { generalImageConnection } from '@/ui/automation/agentRun/generalImage/generalImageConnection';
import { engineConnectionState, engineImageServiceOff } from '@/ui/automation/agentRun/generalImage/generalImageConnectionCopy';
import { usePaidImageGenerationPreference } from '@/lib/shell/paidImageGenerationPreference';
import { usePrefersReducedMotion } from '@/ui/hooks/usePrefersReducedMotion';
import { AskTip } from './AskTip';
import { askEngineChipKind, type AskEngineChipKind } from './askEngineChipKind';
import { ASK_ENGINE_CHIP_COPY, askEngineChipName, askEngineChipTip } from './askEngineChipCopy';

type ShownKind = Exclude<AskEngineChipKind, 'hidden'>;

// Motion tokens this chip uses; a later lane swaps this const for the shared motion module.
const MO = { swap: 160, enter: 240, tempo: 1200 } as const;
/** `--ease-out`, spelled out because Web Animations cannot read a custom property. */
const EASE_OUT = 'cubic-bezier(0.2, 0, 0, 1)';
/** Below this header width the words go and the glyph stays; the button keeps its full name. */
export const ASK_ENGINE_CHIP_LABEL_MIN_WIDTH = 400;

// The family's shapes on the 16-unit grid; see the glyph rules in the lane brief. Exact paths so a shared module can
// replace these later without a visible change.
const FRAME_OPEN = 'M8 2.25H5A2.75 2.75 0 0 0 2.25 5V11A2.75 2.75 0 0 0 5 13.75H11A2.75 2.75 0 0 0 13.75 11V8';
const CORNER_SPARK = 'M12 1.5Q12.39 3.61 14.5 4Q12.39 4.39 12 6.5Q11.61 4.39 9.5 4Q11.61 3.61 12 1.5Z';
/**
 * Two dots on the diagonal from the frame toward the corner spark: something travelling out of the photo. The second
 * sits at (7.6, 8.4) rather than (8.25, 7.75) so its ink stays out of the corner spark's quadrant (x > 8.25, y < 7.75).
 */
const TRAVEL_DOTS = [{ cx: 6, cy: 10, r: 1.1 }, { cx: 7.6, cy: 8.4, r: 0.9 }] as const;
const GLYPH_COLOUR: Readonly<Record<ShownKind, string>> = { on: 'text-secondary', working: 'text-primary', off: 'text-secondary', attention: 'text-secondary' };

export interface AskEngineChipProps {
  /** Today's click: opens More Options at its Engine group. Used when `onOpenDoor` is not given. */
  readonly onOpenEngineOptions: () => void;
  /** Opens the engine door anchored to the chip. The chip itself never connects, starts or sends anything. */
  readonly onOpenDoor?: () => void;
}

/**
 * Ask's header engine chip. It says nothing until there is a fact: no chip on a browser that has never connected to
 * an engine (or while a first check runs), a quiet glyph when the engine is on, and a word only while it works, once
 * it is gone after having been on, or when it needs a look. It reads the shared connection; the one check it relies
 * on is `probeEngineOnAskOpen`, which the host runs when Ask opens on a browser that has connected before.
 */
export function AskEngineChip({ onOpenEngineOptions, onOpenDoor }: AskEngineChipProps) {
  const connection = useSyncExternalStore(generalImageConnection.subscribe, generalImageConnection.get);
  const state = engineConnectionState(connection, connection.working === true);
  // A check (Disconnect, a re-check on focus) keeps what the chip last said rather than blinking it out and back:
  // a loopback check answers in a frame or two, and a first check on a fresh browser shows nothing at all.
  const shown = useRef<ShownKind | null>(null);
  // Whether what the chip shows came from the replay stand-in; held through a check like the look itself.
  const shownStandIn = useRef(false);
  const folded = askEngineChipKind(state, connection.seen === true);
  if (folded !== 'hidden') { shown.current = folded; shownStandIn.current = state === 'replay'; }
  else if (state !== 'checking') shown.current = null;
  const kind = shown.current;
  // As in the door: an engine with an image service still reads "off" once the person turned paid images off.
  // A task started before that keeps its own paid choice, so this chip must stay undrawn while the task panel is open
  // (AskExperience `taskWorkspaceActive`); a set's engine run re-checks the preference before every paid call.
  const paidImagesTurnedOff = usePaidImageGenerationPreference(preference => preference.choice) === false;
  const imagesOn = !paidImagesTurnedOff && (connection.worker?.imageService ?? null) !== null;
  const images = state === 'connected' || state === 'working' ? (paidImagesTurnedOff || engineImageServiceOff(connection) ? 'off' : imagesOn ? 'on' : null) : null;
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const narrow = useNarrowHeader(buttonRef, kind !== null);
  if (kind === null) return null;
  const tip = kind === 'on' && shownStandIn.current ? ASK_ENGINE_CHIP_COPY.standInTip
    : kind === 'on' || kind === 'working' ? askEngineChipTip(ASK_ENGINE_CHIP_COPY.tip[kind], images) : ASK_ENGINE_CHIP_COPY.tip[kind];
  const label = ASK_ENGINE_CHIP_COPY.label[kind];
  return <AskTip content={tip} side="bottom">
    <button ref={buttonRef} type="button" data-ask-engine-chip-button={kind} aria-label={askEngineChipName(kind, tip)} onClick={() => { (onOpenDoor ?? onOpenEngineOptions)(); }}
      className="btn btn-ghost focus-ring mo-press inline-flex h-7 shrink-0 cursor-pointer items-center justify-center gap-1 rounded px-1.5 font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:min-w-11">
      <AskEngineChipGlyph kind={kind} imagesOn={images === 'on'} />
      {narrow || label === null ? null : <span aria-hidden="true" className="text-[11px] font-medium leading-4">{label}</span>}
    </button>
  </AskTip>;
}

/** True while the Ask header around `ref` is narrower than the label threshold. jsdom has no layout: never narrow. */
function useNarrowHeader(ref: { readonly current: HTMLElement | null }, mounted: boolean): boolean {
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const header = ref.current?.closest<HTMLElement>('[data-ask-header]');
    if (!header || typeof ResizeObserver === 'undefined') return undefined;
    const measure = () => { const width = header.getBoundingClientRect().width; setNarrow(width > 0 && width < ASK_ENGINE_CHIP_LABEL_MIN_WIDTH); };
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    measure();
    return () => observer.disconnect();
  }, [ref, mounted]);
  return narrow;
}

/**
 * The chip's 16 px glyph. A kind change fades the new glyph in over `swap`; `off` or `attention` arriving swells the
 * warn dot once. The travelling dots exist only while working and loop as SMIL nodes; under reduced motion no
 * animation node is rendered and nothing is played: the shape alone says the state.
 */
export function AskEngineChipGlyph({ kind, imagesOn = false }: Readonly<{ kind: ShownKind; imagesOn?: boolean }>) {
  const reduced = usePrefersReducedMotion();
  const svgRef = useRef<SVGSVGElement | null>(null);
  const dotRef = useRef<SVGCircleElement | null>(null);
  const shownKind = useRef(kind);
  const warn = kind === 'off' || kind === 'attention';
  useLayoutEffect(() => {
    if (shownKind.current === kind) return;
    const wasWarn = shownKind.current === 'off' || shownKind.current === 'attention';
    shownKind.current = kind;
    if (reduced) return;
    svgRef.current?.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: MO.swap, easing: EASE_OUT });
    if (warn && !wasWarn) dotRef.current?.animate?.([{ transform: 'scale(0)' }, { transform: 'scale(1.06)' }, { transform: 'scale(1)' }], { duration: MO.enter, easing: EASE_OUT });
  }, [kind, reduced, warn]);
  const loop = !reduced;
  useSvgLoopsPauseWhenHidden(svgRef, loop && kind === 'working');
  const sparkTone = imagesOn ? { fill: 'var(--ask)', stroke: 'var(--ask)' } : undefined;
  return <svg ref={svgRef} data-ask-engine-chip={kind} viewBox="0 0 16 16" width={16} height={16} aria-hidden="true" focusable="false"
    fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" className={`shrink-0 ${GLYPH_COLOUR[kind]}`}>
    <path d={FRAME_OPEN} />
    {warn ? <circle ref={dotRef} cx="12" cy="4" r="2" stroke="none" style={{ fill: 'var(--warn)', transformBox: 'fill-box', transformOrigin: 'center' }} /> : <>
      <path d={CORNER_SPARK} fill="currentColor" strokeWidth={0.5} style={sparkTone} data-ask-engine-chip-spark={imagesOn ? 'images' : 'model'} />
      {kind === 'working' ? TRAVEL_DOTS.map((dot, index) => <circle key={index} cx={dot.cx} cy={dot.cy} r={dot.r} fill="currentColor" stroke="none">
        {loop ? <animate attributeName="opacity" values={index === 0 ? '1;0.3;1' : '0.3;1;0.3'} dur={`${MO.tempo}ms`} repeatCount="indefinite" /> : null}
      </circle>) : null}
    </>}
  </svg>;
}
