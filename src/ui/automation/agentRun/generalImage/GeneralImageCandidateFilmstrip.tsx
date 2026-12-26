import { useEffect, useId, useLayoutEffect, useRef, type RefObject } from 'react';
import { usePrefersReducedMotion } from '@/ui/hooks/usePrefersReducedMotion';
import { askSparkPath } from '@/ui/primitives/askSpark';
import { AskSelectedCheck } from '@/ui/primitives/askStatusGlyphs';
import { useGlidingMark, GLIDE_TARGET_ATTRIBUTE } from '@/ui/primitives/useGlidingMark';
import { MOTION_EASE, MOTION_MS, motionStill } from '@/ui/primitives/motion';
import { MOTION_LOOP_DUR, useSvgLoopsPauseWhenHidden } from '@/ui/primitives/svgLoops';
import type { GeneralImageCandidate } from '@/lib/automation/generalImage/types';
import { ASK_VERSIONS_EMPTY, askVersionsReducer, type AskVersionsSelection } from '@/ui/automation/agentRun/creative/partner/askVersionsSelection';
import { useCandidateImageUrl } from './useCandidateImageUrl';
import { GeneralImagePreviewImage } from './GeneralImagePreviewImage';
import { GENERAL_IMAGE_CANDIDATE_COPY as COPY } from './generalImageCandidateCopy';

/**
 * Which version of an engine result the photo shows. `versions` is the strip's own selection; `held` is the engine's
 * selection while the photo stays on the person's tile instead (the panel then selects that tile back).
 */
export type GeneralImageVersionsState = Readonly<{ taskId: string | null; versions: AskVersionsSelection; held: string | null }>;

export const GENERAL_IMAGE_VERSIONS_EMPTY: GeneralImageVersionsState = Object.freeze({ taskId: null, versions: ASK_VERSIONS_EMPTY, held: null });

/**
 * One render's step of the versions rule for an engine task. A version arriving while the person is on the newest tile
 * is followed (the engine's own selection of it stands); arriving while they are on an older tile leaves the photo there
 * and holds the engine's selection, so the panel can select the person's tile back. Any other change of the engine's
 * selection (a tile, a key, a fix) is the new choice and is followed. Do not follow every engine selection: that is the
 * swap under the person this rule exists to stop.
 */
export function generalImageVersionsStep(state: GeneralImageVersionsState, taskId: string | null, ids: readonly string[], engineSelectedId: string | null): GeneralImageVersionsState {
  const start = state.taskId === taskId ? state : { ...GENERAL_IMAGE_VERSIONS_EMPTY, taskId };
  const previousIds = start.versions.ids;
  const versions = askVersionsReducer(start.versions, { type: 'sync', ids });
  const settle = (next: AskVersionsSelection, held: string | null): GeneralImageVersionsState =>
    next === state.versions && held === state.held && taskId === state.taskId ? state : { taskId, versions: next, held };
  if (engineSelectedId === null || !ids.includes(engineSelectedId)) return settle(versions, null);
  const chosen = versions.selectedId;
  if (chosen === engineSelectedId) return settle(versions, null);
  const arrivedNow = previousIds.length > 0 && !previousIds.includes(engineSelectedId);
  if (chosen !== null && ids.includes(chosen) && (arrivedNow || start.held === engineSelectedId)) return settle(versions, engineSelectedId);
  return settle(askVersionsReducer(versions, { type: 'select', id: engineSelectedId }), null);
}

/**
 * A click on the tile the engine already has selected, while the photo is held on another: the person chose the
 * engine's version, so the hold ends there. Without it the engine sees no change and the photo never moves.
 */
export function generalImageVersionsRelease(state: GeneralImageVersionsState, engineSelectedId: string): GeneralImageVersionsState {
  if (state.held !== engineSelectedId) return state;
  return { ...state, versions: askVersionsReducer(state.versions, { type: 'select', id: engineSelectedId }), held: null };
}

/**
 * Selects the person's tile back in the engine while a version is held. The engine refuses a selection while its
 * transition is pending, so the attempt runs again when that clears: do not drop `transitionPending` from the
 * dependencies, or Keep stays bound to a version the photo is not showing and refuses every press.
 */
export function useGeneralImageHeldSelectBack(heldVersionId: string | null, held: string | null, transitionPending: boolean,
  controller: Readonly<{ selectCandidate: (id: string) => unknown }> | null, isCurrent: () => boolean, onSelectBack: () => void): void {
  useLayoutEffect(() => {
    if (heldVersionId === null || held === null || !controller || !isCurrent() || transitionPending) return;
    onSelectBack();
    controller.selectCandidate(heldVersionId);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- isCurrent and onSelectBack are read at that moment.
  }, [heldVersionId, held, transitionPending, controller]);
}

/** A thumbnail's arrival: scale 0.92 -> 1 and opacity 0.6 -> 1 over the swap token; returns the animation so a caller can cancel it. */
function playArrival(node: HTMLElement | null): Animation | null {
  if (!node || typeof node.animate !== 'function') return null;
  return node.animate([{ transform: 'scale(0.92)', opacity: 0.6 }, { transform: 'scale(1)', opacity: 1 }], { duration: MOTION_MS.swap, easing: MOTION_EASE.settle });
}

/** Plays the arrival once on mount while `enabled`; reduced motion gets none. */
function useArrival(node: RefObject<HTMLElement | null>, enabled: boolean, extra?: (node: HTMLElement) => Animation | null): void {
  const reduced = usePrefersReducedMotion();
  useEffect(() => {
    if (reduced || !enabled || !node.current) return undefined;
    const played = [playArrival(node.current), extra ? extra(node.current) : null];
    return () => { for (const animation of played) animation?.cancel(); };
  }, [reduced, enabled, node, extra]);
}

/** Selected is shape as well as colour: a 2px Ask ring (the border) and this small check in the corner. */
function SelectedCheck() {
  return <AskSelectedCheck className="absolute right-0.5 top-0.5" dataAttribute="data-general-image-selected-check" />;
}

const THUMB_LIFT = 'transition-transform duration-150 hover:-translate-y-px motion-reduce:transition-none motion-reduce:hover:translate-y-0';

function thumbBorder(selected: boolean): string { return selected ? 'border-ask' : 'border-border'; }

/** Ask's own spark, the one drawing every Ask mark uses, centred in the slot's 44 x 36 box. */
const DRAFTING_SPARK = askSparkPath(22, 18, 7);

/** The waiting slot: a panel-raised frame, a diagonal sheen sweeping every half loop beat, and a small Ask spark at the centre. */
function DraftingSlot() {
  const reduced = usePrefersReducedMotion();
  const frame = useRef<SVGSVGElement>(null);
  useSvgLoopsPauseWhenHidden(frame, !reduced);
  const sheen = `drafting-sheen-${useId().replace(/:/g, '')}`;
  return <span aria-hidden="true" data-general-image-drafting-slot={reduced ? 'still' : 'shimmer'} className="relative block h-10 w-12 overflow-hidden rounded border-2 border-border bg-panel-raised text-white [--sheen:0.12] [[data-theme=light]_&]:text-black [[data-theme=light]_&]:[--sheen:0.08]">
    <svg ref={frame} viewBox="0 0 44 36" className="absolute inset-0 h-full w-full" preserveAspectRatio="none">
      <defs>
        <linearGradient id={sheen} gradientTransform="rotate(20)">
          <stop offset="0" stopColor="currentColor" style={{ stopOpacity: 0 }} />
          <stop offset="0.5" stopColor="currentColor" style={{ stopOpacity: 'var(--sheen)' }} />
          <stop offset="1" stopColor="currentColor" style={{ stopOpacity: 0 }} />
        </linearGradient>
      </defs>
      {reduced ? null : <rect x="-14" y="-6" width="14" height="48" fill={`url(#${sheen})`}>
        <animateTransform attributeName="transform" type="translate" from="0 0" to="58 0" dur={MOTION_LOOP_DUR.half} repeatCount="indefinite" calcMode="spline" keyTimes="0;1" keySplines="0.2 0 0.2 1" />
      </rect>}
      <path d={DRAFTING_SPARK} fill="var(--ask)" />
    </svg>
  </span>;
}

/**
 * A chooser thumbnail fills its frame: fitted whole, any photo that is not the frame's shape got dark letterbox bars
 * from the transparency checkerboard. The checkerboard still shows through a draft's own transparent pixels.
 */
const THUMB_IMAGE = 'h-full w-full object-cover checkerboard';

function Thumbnail({ candidate, number, local, selected, disabled, compact, arrives, onSelect }: Readonly<{ candidate: GeneralImageCandidate; number: number; local: boolean; selected: boolean; disabled: boolean; compact: boolean; arrives: boolean; onSelect: () => void }>) {
  const url = useCandidateImageUrl(candidate.pixels);
  const button = useRef<HTMLButtonElement>(null);
  useArrival(button, arrives && !compact);
  const label = local ? COPY.localOption(number, candidate.localVariant?.option) : COPY.option(number);
  if (compact) {
    return <button type="button" className={`focus-ring relative h-8 w-9 shrink-0 overflow-hidden rounded border-2 ${THUMB_LIFT} ${thumbBorder(selected)}`} aria-label={label} title={label} aria-pressed={selected} disabled={disabled} onPointerEnter={onSelect} onFocus={onSelect} onClick={onSelect}>
      {url ? <img src={url} alt="" className={THUMB_IMAGE} /> : null}
      {selected ? <SelectedCheck /> : null}
      <span className="absolute bottom-0 right-0 rounded-tl bg-panel px-1 text-[11px] leading-4 tabular-nums text-primary">{String(number)}</span>
    </button>;
  }
  return <button ref={button} type="button" {...{ [GLIDE_TARGET_ATTRIBUTE]: candidate.id }} className="focus-ring relative h-12 w-16 shrink-0 overflow-hidden rounded border border-border transition-transform duration-150 hover:-translate-y-0.5 motion-reduce:transition-none motion-reduce:hover:translate-y-0" aria-label={label} title={label} aria-pressed={selected} disabled={disabled} onPointerEnter={onSelect} onFocus={onSelect} onClick={onSelect}>
    {url ? <img src={url} alt="" className={THUMB_IMAGE} /> : null}
    {selected ? <SelectedCheck /> : null}
    <span className="absolute bottom-0 right-0 rounded-tl bg-[color-mix(in_srgb,var(--bg-panel)_85%,transparent)] px-1 text-[11px] leading-4 tabular-nums text-primary">{String(number)}</span>
  </button>;
}

export function GeneralImageCandidateFilmstrip(props: Readonly<{
  compact?: boolean; local?: boolean; candidates: readonly GeneralImageCandidate[]; selectedId: string; busy: boolean; onSelect: (id: string) => void;
}>) {
  if (props.candidates.length < 2) return null;
  return <FilmstripBody {...props} />;
}

function FilmstripBody({ compact = false, local = false, candidates, selectedId, busy, onSelect }: Readonly<{
  compact?: boolean; local?: boolean; candidates: readonly GeneralImageCandidate[]; selectedId: string; busy: boolean; onSelect: (id: string) => void;
}>) {
  const strip = useRef<HTMLDivElement>(null);
  const ring = useRef<HTMLSpanElement>(null);
  const present = useRef<ReadonlySet<string> | null>(null);
  present.current ??= new Set(candidates.map(candidate => candidate.id));
  useGlidingMark(strip, ring, compact ? null : selectedId, candidates.map(candidate => candidate.id).join('|'));
  return <div className={compact ? 'flex shrink-0 items-center' : 'grid gap-1'} data-general-image-filmstrip="true">
    <div ref={strip} role="group" aria-label={local ? COPY.drafts : COPY.filmstrip} className={compact ? 'flex items-center gap-1' : 'relative flex items-center gap-1.5'} onKeyDown={event => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const index = candidates.findIndex(candidate => candidate.id === selectedId);
      const next = event.key === 'ArrowLeft' ? (index + candidates.length - 1) % candidates.length : event.key === 'ArrowRight' ? (index + 1) % candidates.length : /^[1-4]$/.test(event.key) ? candidates.findIndex(candidate => (candidate.humanOptionNumber ?? candidates.indexOf(candidate) + 1) === Number(event.key)) : -1;
      if (next < 0 || next >= candidates.length) return;
      event.preventDefault(); event.stopPropagation();
      if (!busy) { onSelect(candidates[next]!.id); strip.current?.querySelectorAll('button')[next]?.focus(); }
    }}>
      {compact ? null : <span ref={ring} aria-hidden="true" data-general-image-ring="true" className="pointer-events-none absolute left-0 top-0 opacity-0 transition-[transform,width,height] duration-[var(--motion-glide)] ease-pro motion-reduce:transition-none">
        <span className="absolute -inset-0.5 rounded border-2" style={{ borderColor: 'var(--ask)' }} />
      </span>}
      {candidates.map((candidate, index) => <Thumbnail key={candidate.id} candidate={candidate} local={local} compact={compact} arrives={!present.current!.has(candidate.id)} number={candidate.humanOptionNumber ?? index + 1} selected={selectedId === candidate.id} disabled={busy} onSelect={() => { if (!busy) onSelect(candidate.id); }} />)}
    </div>
    {!compact ? <GeneralImageCandidateNotes /> : null}
  </div>;
}

/** A try's state as the run knows it now: its check is running, the check flagged something, or it passed. */
export type GeneralImageTryState = Readonly<{ state: 'checking' | 'flagged' | 'passed'; reason: string | null }>;

const TRY_STATE_TONE: Readonly<Record<GeneralImageTryState['state'], string>> = Object.freeze({
  checking: 'text-secondary', flagged: 'text-warn', passed: 'text-success',
});

/**
 * The tries a running request has made, from the first one: each thumbnail carries its true state, a flagged try its
 * short reason as a muted line, and an empty pulsing slot stands for the draft being made now. Choosing one shows it
 * on the photo; nothing here keeps or discards.
 */
export function GeneralImageTriesStrip({ candidates, states, drafting, selectedId, busy, onSelect, copy }: Readonly<{
  candidates: readonly GeneralImageCandidate[];
  states: ReadonlyMap<string, GeneralImageTryState>;
  drafting: boolean;
  selectedId: string | null;
  busy: boolean;
  onSelect: (id: string) => void;
  copy: Readonly<{ tries: string; drafting: string; state: Readonly<Record<GeneralImageTryState['state'], string>>; label: (number: number, state: string) => string }>;
}>) {
  const row = useRef<HTMLDivElement>(null);
  const newest = `${candidates[candidates.length - 1]?.id ?? ''}:${String(drafting)}`;
  // The strip is wider than its column after a few drafts: when one is added, or the waiting slot opens, its end comes
  // into view. Only the row scrolls (never the panel), and choosing an older draft does not move it.
  useLayoutEffect(() => {
    const element = row.current;
    if (!element || element.scrollWidth <= element.clientWidth) return;
    if (typeof element.scrollTo === 'function') element.scrollTo({ left: element.scrollWidth, behavior: motionStill() ? 'auto' : 'smooth' });
    else element.scrollLeft = element.scrollWidth;
  }, [newest]);
  if (candidates.length === 0 && !drafting) return null;
  const shown = candidates.find(candidate => candidate.id === selectedId) ?? candidates[candidates.length - 1] ?? null;
  const shownState = shown ? states.get(shown.id) : undefined;
  return <section data-general-image-tries="true" aria-label={copy.tries} className="grid gap-1">
    <p aria-hidden="true" className="text-[11px] leading-4 text-secondary">{copy.tries}</p>
    <div ref={row} data-general-image-tries-row="true" className="flex items-end gap-1.5 overflow-x-auto pb-0.5">
      {candidates.map((candidate, index) => {
        const tryState = states.get(candidate.id) ?? { state: 'checking', reason: null } as const;
        const word = copy.state[tryState.state];
        return <div key={candidate.id} className="grid shrink-0 justify-items-center gap-0.5" data-general-image-try={tryState.state}>
          <TryThumbnail candidate={candidate} label={copy.label(index + 1, word)} selected={shown?.id === candidate.id} disabled={busy} onSelect={() => { if (!busy) onSelect(candidate.id); }} number={index + 1} />
          <span className={`text-[11px] leading-4 ${TRY_STATE_TONE[tryState.state]}`}>{word}</span>
        </div>;
      })}
      {drafting ? <div className="grid shrink-0 justify-items-center gap-0.5" data-general-image-try="drafting">
        <DraftingSlot />
        <span className="text-[11px] leading-4 text-secondary">{copy.drafting}</span>
      </div> : null}
    </div>
    {shownState?.state === 'flagged' && shownState.reason ? <p data-general-image-try-reason="true" className="break-words text-[11px] leading-4 text-secondary" title={shownState.reason}>{shownState.reason}</p> : null}
  </section>;
}

function ringFlash(node: HTMLElement): Animation | null {
  if (typeof node.animate !== 'function') return null;
  return node.animate([{ boxShadow: '0 0 0 3px var(--ask)' }, { boxShadow: '0 0 0 0 transparent' }], { duration: MOTION_MS.arrive, easing: MOTION_EASE.settle });
}

function TryThumbnail({ candidate, number, label, selected, disabled, onSelect }: Readonly<{ candidate: GeneralImageCandidate; number: number; label: string; selected: boolean; disabled: boolean; onSelect: () => void }>) {
  const button = useRef<HTMLButtonElement>(null);
  // A new try arrives like a draft does, plus a one-shot Ask ring flash; reduced motion gets neither.
  useArrival(button, true, ringFlash);
  return <button ref={button} type="button" data-general-image-try-button="true" className={`focus-ring relative h-10 w-12 shrink-0 overflow-hidden rounded border-2 ${THUMB_LIFT} ${thumbBorder(selected)}`} aria-label={label} title={label} aria-pressed={selected} disabled={disabled} onClick={onSelect}>
    <GeneralImagePreviewImage pixels={candidate.pixels} assetId={candidate.id} role="candidate" className="h-full w-full checkerboard" alt="" />
    {selected ? <SelectedCheck /> : null}
    <span className="absolute bottom-0 right-0 rounded-tl bg-panel px-1 text-[11px] leading-4 tabular-nums text-primary">{String(number)}</span>
  </button>;
}

const KEY_CAP = 'rounded border border-border bg-panel-raised px-1 font-sans text-[11px] leading-4 text-primary';

/** The standing key line: 1-4 and the arrow keys as key caps with the copy words between them. */
export function GeneralImageCandidateNotes() {
  return <p data-general-image-key-hint="true" className="flex flex-wrap items-center gap-1 text-[11px] leading-4 text-muted">
    <span>{COPY.keyWords.hover}</span>
    <kbd className={KEY_CAP}>1</kbd>–<kbd className={KEY_CAP}>4</kbd>
    <span>{COPY.keyWords.or}</span>
    <kbd className={KEY_CAP}>←</kbd><kbd className={KEY_CAP}>→</kbd>
    <span>{COPY.keyWords.choose}</span>
  </p>;
}
