import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useEditorStore } from '@/state/editorStore';
import { readAskKeepStanding, type AskKeepSightings, type AskKeepStanding, type AskTurnFate } from './askTurnFate';
import { askKeepReceipt, askKeepReceiptsVersion, subscribeAskKeepReceipts } from './host/askDocumentConversations';
import { ASK_TURN_MARKS_COPY } from './askTurnMarksCopy';
import { MOTION_EASE, MOTION_MS, MOTION_SCALE } from '@/ui/primitives/motion';
import { Tooltip } from '@/ui/primitives/Tooltip';

export type AskTurnGlyphKind = AskTurnFate;

/** The tick starts drawing this long after the ring. */
const TICK_DELAY_MS = 140;
/** How long a fresh Keep holds the Ask hue before it settles to the line's grey. */
const KEPT_HUE_HOLD_MS = 900;
const EASE_OUT = MOTION_EASE.out;

/** The shared family shapes, drawn here until the shared glyph module lands; `data-ask-turn-glyph` marks each for the swap. */
const RING = { cx: 8, cy: 8, r: 5.75 } as const;
const TICK = 'M5.2 8.3l2 2 3.6-4';
const RETURN_ARROW = 'M4.2 6.2H9.6a3.4 3.4 0 0 1 0 6.8H6.4';
const RETURN_HEAD = 'M6.6 3.8L4.2 6.2L6.6 8.6';
const DISCARD_BAR = 'M5.75 10.25L10.25 5.75';
/** A plain reply's mark: the family's small dot (a dash here read as a minus sign before the words). */
const SAID_DOT = { cx: 8, cy: 8, r: 1.5 } as const;
/** Stroke in screen pixels for each size; the SVG width is that times 16 / size. */
const STROKE_PX = { 12: 1.25, 14: 1.5 } as const;

const TONE: Readonly<Record<AskTurnGlyphKind, string>> = {
  kept: 'text-secondary',
  undone: 'text-secondary',
  // The one mark here in the Ask hue: this draft is on the photo now.
  draft: 'text-ask',
  discarded: 'text-muted',
  said: 'text-muted',
};

/** True where nothing may move: reduced motion, a hidden tab, or no Web Animations. */
function motionStill(): boolean {
  try {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return true;
    return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch { return false; }
}

export interface AskTurnGlyphProps {
  readonly kind: AskTurnGlyphKind;
  readonly size: 12 | 14;
  /**
   * Plays the mark's arrival once, at mount: a kept ring and tick draw themselves, an undone arrow turns in. Only
   * `kept` and `undone` have one. Under reduced motion the mark mounts in its final shape and `data-drawn` is absent.
   */
  readonly drawn?: boolean;
  /** The mark's name when no words beside it say the same; without it the mark is hidden from assistive technology. */
  readonly label?: string;
  readonly className?: string;
}

/** One mark for what became of a reply: kept, undone, an unkept draft, discarded, or only said. */
export function AskTurnGlyph({ kind, size, drawn = false, label, className }: AskTurnGlyphProps) {
  const root = useRef<SVGSVGElement>(null);
  // Decided once: a mark that mounted still never starts moving later.
  const [plays] = useState(() => drawn && (kind === 'kept' || kind === 'undone') && !motionStill());
  const [fresh, setFresh] = useState(plays && kind === 'kept');
  useLayoutEffect(() => {
    const svg = root.current;
    if (!plays || !svg || typeof svg.animate !== 'function') return undefined;
    const running: Animation[] = [];
    if (kind === 'undone') {
      running.push(svg.animate([{ transform: 'rotate(-40deg)', opacity: 0 }, { transform: 'rotate(0deg)', opacity: 1 }], { duration: MOTION_MS.enter, easing: EASE_OUT }));
    } else {
      // The stroke is hidden for its first frames so a round cap never shows as a dot before the line starts.
      const draw = [{ strokeDasharray: '1', strokeDashoffset: 1, opacity: 0 }, { strokeDasharray: '1', strokeDashoffset: 0.9, opacity: 1, offset: 0.1 }, { strokeDasharray: '1', strokeDashoffset: 0, opacity: 1 }];
      const ring = svg.querySelector<SVGElement>('[data-ask-turn-glyph-part="ring"]');
      const tick = svg.querySelector<SVGElement>('[data-ask-turn-glyph-part="tick"]');
      if (ring) running.push(ring.animate(draw, { duration: MOTION_MS.arrive, easing: EASE_OUT }));
      if (tick) running.push(tick.animate(draw, { duration: MOTION_MS.tick, delay: TICK_DELAY_MS, easing: EASE_OUT, fill: 'backwards' }));
      running.push(svg.animate([{ transform: 'scale(1)' }, { transform: `scale(${MOTION_SCALE.confirm})` }, { transform: 'scale(1)' }],
        { duration: MOTION_MS.arrive, delay: TICK_DELAY_MS + MOTION_MS.tick, easing: EASE_OUT }));
    }
    return () => { for (const animation of running) animation.cancel(); };
  }, [plays, kind]);
  useEffect(() => {
    if (!fresh) return undefined;
    const timer = window.setTimeout(() => setFresh(false), KEPT_HUE_HOLD_MS);
    return () => window.clearTimeout(timer);
  }, [fresh]);
  const tone = fresh ? 'text-ask' : TONE[kind];
  const named = label ? { role: 'img', 'aria-label': label } as const : { 'aria-hidden': true } as const;
  return <svg ref={root} {...named} data-ask-turn-glyph={kind} data-drawn={plays ? 'true' : undefined} focusable="false"
    width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={STROKE_PX[size] * 16 / size}
    strokeLinecap="round" strokeLinejoin="round"
    className={`shrink-0 transition-colors ease-pro motion-reduce:transition-none ${tone}${className ? ` ${className}` : ''}`}
    style={{ transitionDuration: `${MOTION_MS.arrive}ms` }}>
    {kind === 'kept' || kind === 'draft' || kind === 'discarded'
      // Turned a quarter back so the ring starts at twelve o'clock and draws clockwise.
      ? <circle data-ask-turn-glyph-part="ring" cx={RING.cx} cy={RING.cy} r={RING.r} pathLength={1} transform="rotate(-90 8 8)" /> : null}
    {kind === 'kept' ? <path data-ask-turn-glyph-part="tick" d={TICK} pathLength={1} /> : null}
    {kind === 'undone' ? <><path d={RETURN_ARROW} /><path d={RETURN_HEAD} /></> : null}
    {kind === 'draft' ? <circle cx={8} cy={8} r={1.75} fill="currentColor" stroke="none" /> : null}
    {kind === 'discarded' ? <path d={DISCARD_BAR} /> : null}
    {kind === 'said' ? <circle {...SAID_DOT} fill="currentColor" stroke="none" /> : null}
  </svg>;
}

/** The turns the Ask Keeps in the photo's Undo and Redo stacks settled, read from History and never written. */
export function useAskKeepStanding(): AskKeepStanding {
  const undoStack = useEditorStore(state => state.history.undoStack);
  const redoStack = useEditorStore(state => state.history.redoStack);
  const receipts = useSyncExternalStore(subscribeAskKeepReceipts, askKeepReceiptsVersion, askKeepReceiptsVersion);
  // Where each turn's Keep was last seen, so a Keep whose Redo is cleared reads as gone (see `readAskKeepStanding`).
  const sightings = useRef<AskKeepSightings>(new Map());
  return useMemo(() => readAskKeepStanding(undoStack, redoStack, command => askKeepReceipt(command)?.turns, sightings.current),
    // A Keep's receipt may be written after its command enters History, so `receipts` re-reads the WeakMap when it lands.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `receipts` re-runs the read; its value is not used.
    [undoStack, redoStack, receipts]);
}

/** Shows the History panel, as the rail's History button does. It changes nothing in History. */
export function showHistoryPanel(): void {
  useAgentWorkspaceStore.setState({ askDockExpanded: true });
  const editor = useEditorStore.getState();
  editor.focusPanel('history');
  editor.requestPanelDockFocus('history');
}

/**
 * The mark in an earlier turn's 16 px gutter. A kept turn's mark is the way to its History entry; the others only
 * say what happened. `Discarded` is written beside its mark and a plain reply needs no name, so those two are hidden;
 * a draft and an undone Keep carry their names.
 */
export function AskTurnMark({ fate, inHistory = true }: Readonly<{ fate: AskTurnFate;
  /** False for a Keep of an earlier session: this page's History has no entry to show. */ inHistory?: boolean }>) {
  if (fate === 'kept' && inHistory) {
    return <Tooltip content={ASK_TURN_MARKS_COPY.showInHistory} side="top"><button type="button" data-ask-turn-history="true" aria-label={ASK_TURN_MARKS_COPY.showInHistory} aria-description={ASK_TURN_MARKS_COPY.kept} onClick={showHistoryPanel}
      // The 16 px mark answers a 24 px press area.
      className="focus-ring group relative mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded before:absolute before:-inset-1 before:content-['']">
      <AskTurnGlyph kind="kept" size={12} className="group-hover:text-primary" />
    </button></Tooltip>;
  }
  return <span className="mt-0.5 grid h-4 w-4 shrink-0 place-items-center">
    <AskTurnGlyph kind={fate} size={12} label={fate === 'draft' ? ASK_TURN_MARKS_COPY.draft : fate === 'undone' ? ASK_TURN_MARKS_COPY.undone : undefined} />
  </span>;
}

/** One hairline between the rows a reopened thread came back with and the first row added since. */
export function AskEarlierDivider() {
  const line = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = line.current;
    if (!element || motionStill() || typeof element.animate !== 'function') return undefined;
    const fade = element.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MOTION_MS.swap, easing: EASE_OUT });
    return () => fade.cancel();
  }, []);
  return <div ref={line} role="separator" aria-label={ASK_TURN_MARKS_COPY.earlier} data-ask-earlier-divider="true"
    className="mb-2 flex w-full items-center gap-2 justify-self-stretch text-[11px] leading-4 text-muted">
    <span aria-hidden="true" className="h-px flex-1 bg-border" />
    <span aria-hidden="true">{ASK_TURN_MARKS_COPY.earlier}</span>
    <span aria-hidden="true" className="h-px flex-1 bg-border" />
  </div>;
}
