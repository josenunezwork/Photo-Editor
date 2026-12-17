import { ChevronDown } from 'lucide-react';
import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useSvgLoopsHeldWhileHidden } from '@/ui/primitives/askLoopPause';
import { MOTION_MS } from '@/ui/primitives/motion';
import type { Document } from '@/model/Document';
import { regionGridIsAdmittedV1 } from '@/lib/automation/agent/creativePartner/regions/regionMaskAlgebra';
import { CREATIVE_ASSIGNMENT_STEPS_V1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { CREATIVE_ASSIGNMENT_REGIONAL_OPERATIONS_V1, creativeAssignmentLookV1 } from '@/lib/automation/agent/creativePartner/treatmentMapping';
import type { CreativeAssignmentGraphV1, CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { SUBJECT_BACKGROUND_REFUSAL_COPY } from '@/ui/canvas/agent/partner/creativePartnerSubjectBackgroundCopy';
import type { AskStarterSubjectStatus } from './askPresentationTypes';
import { ASK_COPY, ASK_MORE_MOODS, ASK_STARTERS, ASK_SUBJECT_STARTERS, type AskStarter } from './askCopy';
import { askSparkPath } from '@/ui/primitives/askSpark';
import { ASK_STARTING_POINTS_COPY } from './askStartingPointsCopy';

export type AskStarterTileRoom = 'featured';
export type AskBackgroundStarterRenderOptions = Readonly<{
  ariaDisabled: boolean;
  describedBy?: string;
  onExplainChange: (show: boolean) => void;
}>;

/** A measured correction is offered only when every operation is admitted for an area. */
export function askStarterAvailableInArea(starter: AskStarter, measured: CreativeAssignmentGraphV1 | null = null): boolean {
  const kinds = starter.id === 'enhance' ? measured?.operations.map(operation => operation.kind) : starter.property ? CREATIVE_ASSIGNMENT_STEPS_V1[starter.property].steps.map(([kind]) => kind)
    : starter.look ? creativeAssignmentLookV1(starter.look)?.operations?.map(operation => operation.kind) : null;
  const admitted: readonly CreativeAssignmentOperationValueV1['kind'][] = CREATIVE_ASSIGNMENT_REGIONAL_OPERATIONS_V1;
  return !!kinds?.length && kinds.every(kind => admitted.includes(kind));
}

/** Metadata check for local subject/background starters; cutout inference runs in idle time after whole-photo tiles paint. */
export function askSubjectStartersEligible(document: Document | null): boolean {
  if (!document || !regionGridIsAdmittedV1(document.width, document.height, Number.MAX_SAFE_INTEGER)) return false;
  const [base, ...rest] = document.layers;
  if (!base || base.type !== 'raster' || base.text !== undefined || base.vector !== undefined || base.smartObject !== undefined) {
    return false;
  }
  if (rest.length === 0 && base.effects.length > 0 && base.locked) return false;
  return rest.every(layer => layer.type === 'adjustment');
}

/**
 * The starting points in the order the photo ranks them (or one of each kind, then catalogue order), and the further
 * moods that wait behind "More starting points". A look that cannot preview on this photo is left out.
 */
export function askRankedStarters({ area, measuredEnhance = null, ranked, looks }: Readonly<{ area: boolean;
  measuredEnhance?: CreativeAssignmentGraphV1 | null; ranked?: readonly string[]; looks?: Readonly<Record<string, string | null>> }>):
  { leadingTiles: AskStarter[]; moreMoods: AskStarter[] } {
  const usable = (starter: AskStarter) => (!area || askStarterAvailableInArea(starter, measuredEnhance)) && looks?.[starter.text] !== null;
  if (ranked) {
    const allTileStarters = [...ASK_STARTERS, ...ASK_MORE_MOODS];
    return {
      leadingTiles: ranked.flatMap(text => {
        const starter = allTileStarters.find(item => item.text === text);
        return starter && usable(starter) ? [starter] : [];
      }),
      moreMoods: ASK_MORE_MOODS.filter(starter => !ranked.includes(starter.text) && usable(starter)),
    };
  }
  const ordered = ASK_STARTERS.filter(usable);
  const leading = (['fixes', 'moods', 'finishing'] as const).flatMap(group => {
    const match = ordered.find(starter => starter.group === group);
    return match ? [match] : [];
  });
  return { leadingTiles: [...leading, ...ordered.filter(starter => !leading.includes(starter))], moreMoods: ASK_MORE_MOODS.filter(usable) };
}

/** ASKTOUR2: after "Ask can't make this change", the photo's best few starting points, as chips under that line. */
export const ASK_REFUSAL_STARTER_COUNT = 3;

/** Photo tiles shown before "More starting points": two rows of three at every desktop size. */
export const ASK_STARTER_TILES_VISIBLE = 6;

/**
 * The plain photo thumbnail travels on the looks record itself, as a hidden (non-enumerable) symbol property set by the
 * starter-thumbnail hook, so the grid can show the person's own photo in every tile before any look has rendered.
 */
const ASK_STARTER_PLAIN = Symbol('askStarterPlain');
export function withAskStarterPlainUrl<T extends Readonly<Record<string, string | null>>>(looks: T, plainUrl: string | null): T {
  if (plainUrl) Object.defineProperty(looks, ASK_STARTER_PLAIN, { value: plainUrl, enumerable: false });
  return looks;
}
export function askStarterPlainUrl(looks: Readonly<Record<string, string | null>> | undefined): string | null {
  const value = looks ? (looks as Readonly<Record<symbol, unknown>>)[ASK_STARTER_PLAIN] : undefined;
  return typeof value === 'string' ? value : null;
}

/** How long the grid holds unlabelled photo tiles for the photo's ranking before it labels them in catalogue order. */
export const ASK_STARTER_RANKING_WAIT_MS = 3000;
/** A look wipes in over the plain photo, left to right, one tile after another. */
export const ASK_STARTER_DEVELOP_MS = 250;
export const ASK_STARTER_DEVELOP_STAGGER_MS = 60;
/** A thumbnail arrives with a fade and a 4 px rise, one tile after another. */
export const ASK_STARTER_ENTER_MS = 220;
export const ASK_STARTER_ENTER_STAGGER_MS = 40;
/** The chosen tile's badge pops in once, right after the click. */
export const ASK_STARTER_BADGE_MS = 180;
/** One sheen crosses a placeholder tile every half loop tempo (1.2 s) while its look is being made. */
export const ASK_STARTER_SHEEN_SECONDS = MOTION_MS.tempo / 2000;
/** Each waiting tile's sheen starts this much later than the previous tile's. */
export const ASK_STARTER_SHEEN_PHASE_S = 0.18;

interface AskStarterTileSlot { readonly plainUrl: string | null; readonly index: number; readonly develop: boolean;
  readonly enter: boolean; readonly id: string | null; readonly chosen: boolean }
const AskStarterTileSlotContext = createContext<AskStarterTileSlot>({ plainUrl: null, index: 0, develop: false, enter: false, id: null, chosen: false });

function prefersReducedMotion(): boolean {
  try { return globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true; } catch { return false; }
}

/**
 * A starter photo tile: a square as wide as its column, the plain photo at once, its look wiped in over it when ready.
 * `previews` is true only when hovering or focusing the tile really previews its look on the canvas, so the caption
 * never promises a preview that does not happen.
 */
export const ASK_STARTER_TILE_CLASS = 'focus-ring group grid w-full min-w-0 content-start gap-1 rounded p-0 text-left';
export function AskStarterTileFace({ label, lookUrl, placeholder = false, previews = false }: Readonly<{ label: string; lookUrl: string | null; placeholder?: boolean; previews?: boolean }>) {
  const { plainUrl, index, develop, enter, id, chosen } = useContext(AskStarterTileSlotContext);
  const lookRef = useRef<HTMLImageElement | null>(null);
  const thumbRef = useRef<HTMLSpanElement | null>(null);
  const badgeRef = useRef<HTMLSpanElement | null>(null);
  // The thumbnail arrives with a fade and a small rise, 40 ms apart, only when its tile is new on screen.
  useLayoutEffect(() => {
    const thumb = thumbRef.current;
    if (!thumb || !enter || placeholder || typeof thumb.animate !== 'function' || prefersReducedMotion()) return;
    thumb.animate([{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'translateY(0)' }],
      { duration: ASK_STARTER_ENTER_MS, delay: index * ASK_STARTER_ENTER_STAGGER_MS, easing: 'cubic-bezier(0.2, 0, 0, 1)', fill: 'backwards' });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the tile first appears
  }, []);
  useLayoutEffect(() => {
    const badge = badgeRef.current;
    if (!badge || !chosen || typeof badge.animate !== 'function' || prefersReducedMotion()) return;
    badge.animate([{ opacity: 0, transform: 'scale(0.6)' }, { opacity: 1, transform: 'scale(1)' }],
      { duration: ASK_STARTER_BADGE_MS, easing: 'cubic-bezier(0.2, 0, 0, 1)', fill: 'backwards' });
  }, [chosen]);
  const shownLook = useRef<string | null>(null);
  useLayoutEffect(() => {
    const previous = shownLook.current;
    shownLook.current = lookUrl;
    const image = lookRef.current;
    if (!image || !lookUrl || previous === lookUrl || !develop || !plainUrl || typeof image.animate !== 'function' || prefersReducedMotion()) return;
    image.animate([{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0% 0 0)' }],
      { duration: ASK_STARTER_DEVELOP_MS, delay: index * ASK_STARTER_DEVELOP_STAGGER_MS, easing: 'cubic-bezier(0.2, 0, 0, 1)', fill: 'backwards' });
  }, [lookUrl, develop, plainUrl, index]);
  const sheenId = useId().replace(/:/g, '');
  const reduced = prefersReducedMotion();
  const sheenRef = useRef<SVGSVGElement>(null);
  useSvgLoopsHeldWhileHidden(sheenRef, placeholder && !reduced);
  const state = placeholder ? 'placeholder' : lookUrl ? 'ready' : 'empty';
  return <>
    <span ref={thumbRef} aria-hidden="true" data-ask-starter-thumb={state} data-ask-starter-id={id ?? undefined}
      data-ask-starter-chosen={chosen ? 'true' : undefined}
      className={`relative block aspect-square w-full overflow-hidden rounded transition-[transform,box-shadow] duration-150 ease-pro motion-safe:group-hover:-translate-y-0.5 group-hover:shadow-lg group-focus-visible:shadow-lg ${chosen ? 'shadow-[0_0_0_2px_var(--ask)]' : ''} ${lookUrl || plainUrl ? 'bg-canvas' : 'bg-panel-raised'}`}>
      {/* The look comes first and stacks above the plain photo it wipes over. */}
      {lookUrl ? <img ref={lookRef} src={lookUrl} alt="" decoding="async"
        className="absolute inset-0 z-[1] size-full object-cover transition-[filter] duration-150 ease-pro group-hover:brightness-110 group-focus-visible:brightness-110" /> : null}
      {plainUrl ? <img src={plainUrl} alt="" decoding="async" data-ask-starter-plain="true" className={`absolute inset-0 size-full object-cover ${placeholder ? 'brightness-90 saturate-[0.7]' : ''}`} /> : null}
      {/* Drawn from the attribute, so the tile's text stays its label alone. */}
      {lookUrl && previews ? <span data-ask-starter-caption={ASK_STARTING_POINTS_COPY.tilePreviewCaption}
        className="pointer-events-none absolute inset-x-0 top-0 z-[2] bg-gradient-to-b from-black/55 to-transparent px-1 pb-2 pt-0.5 text-center text-[10px] leading-3 truncate text-white opacity-0 transition-opacity duration-150 after:content-[attr(data-ask-starter-caption)] group-hover:opacity-100 group-focus-visible:opacity-100 [@media(pointer:coarse)]:hidden" /> : null}
      {/* The label rises over a soft scrim on hover; drawn from the attribute so the tile's text stays its label alone. */}
      {lookUrl ? <span data-ask-starter-scrim={label}
        className="pointer-events-none absolute inset-x-0 bottom-0 z-[2] bg-gradient-to-t from-black/70 to-transparent px-1.5 pb-1 pt-4 text-center text-[11px] font-medium leading-4 truncate text-white opacity-0 transition-[opacity,transform] duration-200 ease-pro after:content-[attr(data-ask-starter-scrim)] motion-safe:translate-y-1 group-hover:opacity-100 group-focus-visible:opacity-100 motion-safe:group-hover:translate-y-0 motion-safe:group-focus-visible:translate-y-0 [@media(pointer:coarse)]:hidden" /> : null}
      {placeholder ? <svg ref={sheenRef} data-ask-starter-sheen="true" aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-[2] size-full opacity-[0.24] [:root[data-theme=light]_&]:opacity-100" preserveAspectRatio="none" viewBox="0 0 100 100">
        <defs><linearGradient id={`${sheenId}-g`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="white" stopOpacity="0" />
          <stop offset="0.5" stopColor="white" stopOpacity="0.5" />
          <stop offset="1" stopColor="white" stopOpacity="0" />
        </linearGradient></defs>
        {/* A soft glass band, 40% of the tile wide and slanted, sweeping left to right; each tile starts a little later than
            the one before so the grid ripples. Still, and centred, under reduced motion. */}
        <rect x={reduced ? 30 : -50} y="-10" width="40" height="120" fill={`url(#${sheenId}-g)`} transform="skewX(-20)">
          {reduced ? null : <animate attributeName="x" values="-50;130" dur={`${ASK_STARTER_SHEEN_SECONDS}s`} begin={`-${((index * ASK_STARTER_SHEEN_PHASE_S) % ASK_STARTER_SHEEN_SECONDS).toFixed(2)}s`} repeatCount="indefinite" />}
        </rect>
      </svg> : null}
      {chosen ? <span ref={badgeRef} data-ask-starter-badge="true"
        className="pointer-events-none absolute right-1 top-1 z-[3] grid size-4 place-items-center rounded-full bg-[var(--ask-action,var(--ask))]">
        <svg viewBox="0 0 16 16" width="12" height="12" fill="white" stroke="white" strokeWidth="0.75" strokeLinejoin="round">
          <path d={askSparkPath(8, 8, 5.5)} />
        </svg>
      </span> : null}
    </span>
    <span className="block h-4 truncate text-[11px] leading-4 text-secondary transition-colors duration-150 group-hover:text-primary group-focus-visible:text-primary">{label || !placeholder ? label
      : <span data-ask-starter-skeleton="true" className="mt-1 block h-2 rounded-full bg-border" style={{ width: `${[68, 52, 60][index % 3]}%` }} />}</span>
  </>;
}
/** Subject-and-background and text starters: one wrapping row of 28 px chips (44 px under a coarse pointer). */
export const ASK_STARTER_CHIP_CLASS = 'focus-ring inline-flex h-7 items-center rounded-full border border-border px-3 text-[12px] font-medium leading-4 text-primary transition-colors duration-150 hover:bg-hover aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:bg-transparent [@media(pointer:coarse)]:min-h-11';

export function AskStartingPoints({
  area,
  engineStarters,
  engineNote = null,
  engineEstimate,
  renderStarter,
  renderTileStarter = renderStarter,
  renderBackgroundStarter,
  onMoreMoodsOpenChange,
  measuredEnhance = null,
  subjectBackground = false,
  subjectStatus = 'pending',
  introduced = true,
  ranked,
  looks,
}: Readonly<{
  introduced?: boolean;
  ranked?: readonly string[];
  /** Rendered looks by starter text: a URL when ready, `null` when the look cannot preview on this photo. */
  looks?: Readonly<Record<string, string | null>>;
  subjectBackground?: boolean;
  subjectStatus?: AskStarterSubjectStatus;
  measuredEnhance?: CreativeAssignmentGraphV1 | null;
  onMoreMoodsOpenChange?: (open: boolean) => void;
  area: boolean;
  engineStarters: readonly AskStarter[];
  /** One plain line under the engine's starting points saying why some are not offered. */
  engineNote?: string | null;
  engineEstimate?: ReactNode;
  renderStarter: (starter: AskStarter) => ReactNode;
  renderTileStarter?: (starter: AskStarter, room: AskStarterTileRoom) => ReactNode;
  renderBackgroundStarter?: (starter: AskStarter, options: AskBackgroundStarterRenderOptions) => ReactNode;
}>) {
  const [explainNoSubject, setExplainNoSubject] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [rankingTimedOut, setRankingTimedOut] = useState(false);
  const [chosenId, setChosenId] = useState<string | null>(null);
  const noSubjectReasonId = useId();
  const gridId = useId();
  const tileDescriptionId = useId();
  const gridRef = useRef<HTMLDivElement | null>(null);
  const noSubject = subjectStatus === 'no-subject';
  const available = (starter: AskStarter) => !area || askStarterAvailableInArea(starter, measuredEnhance);
  const wholePhoto = ASK_STARTERS.filter(available);
  // Nothing on the canvas for a look to change: every whole-photo look came back unavailable.
  const blank = looks !== undefined && wholePhoto.length > 0 && wholePhoto.every(starter => looks[starter.text] === null);
  const plainUrl = askStarterPlainUrl(looks);
  // One order: while the looks render and the photo's ranking is unknown, the tiles show the photo with no label, so a
  // label never appears in one place and then moves to another.
  const waiting = looks !== undefined && ranked === undefined && !rankingTimedOut && !blank
    && wholePhoto.some(starter => !(starter.text in looks));
  useEffect(() => {
    if (ranked !== undefined) { setRankingTimedOut(false); return undefined; }
    if (!waiting) return undefined;
    const timer = window.setTimeout(() => setRankingTimedOut(true), ASK_STARTER_RANKING_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [ranked, waiting]);
  // Labels keep the order they first appeared in: a later ranking (More starting points, a slow photo) only adds tiles
  // after them and drops looks that can no longer preview.
  // Only while looks render for this photo: with no renderer the catalogue order is already fixed, and a change between
  // the whole photo and an area is a different set of tiles.
  const frozenOrder = useRef<Readonly<{ area: boolean; order: readonly string[] }> | null>(null);
  const developing = useRef(false);
  if (waiting || looks === undefined || frozenOrder.current?.area !== area) frozenOrder.current = null;
  if (waiting) developing.current = true;
  const ranking = askRankedStarters({ area, measuredEnhance, ranked, looks });
  let leadingTiles = ranking.leadingTiles;
  if (!waiting && looks !== undefined) {
    const current = leadingTiles.map(starter => starter.text);
    const kept = (frozenOrder.current?.order ?? []).filter(text => current.includes(text));
    const order = [...kept, ...current.filter(text => !kept.includes(text))];
    frozenOrder.current = { area, order };
    leadingTiles = order.flatMap(text => ranking.leadingTiles.filter(starter => starter.text === text));
  }
  const moreMoods = ranking.moreMoods;
  const shown = leadingTiles.slice(0, ASK_STARTER_TILES_VISIBLE);
  const extra = [...leadingTiles.slice(ASK_STARTER_TILES_VISIBLE), ...moreMoods];
  const placeholderCount = Math.min(ASK_STARTER_TILES_VISIBLE, wholePhoto.filter(starter => looks?.[starter.text] !== null).length);
  // The tiles come from the host's renderer; each one gets the shared description of what choosing it does.
  useLayoutEffect(() => {
    for (const tile of gridRef.current?.querySelectorAll('button[data-ask-starter-tile]') ?? []) {
      if (!tile.hasAttribute('aria-describedby')) tile.setAttribute('aria-describedby', tileDescriptionId);
    }
  });
  const tile = (starter: AskStarter, index: number, more = false) => <AskStarterTileSlotContext.Provider key={starter.id}
    value={{ plainUrl, index, develop: developing.current, enter: developing.current || more, id: starter.id, chosen: chosenId === starter.id }}>
    {renderTileStarter(starter, 'featured')}
  </AskStarterTileSlotContext.Provider>;
  const toggleMore = () => {
    const next = !expanded;
    setExpanded(next);
    onMoreMoodsOpenChange?.(next);
  };
  const intro = blank ? ASK_STARTING_POINTS_COPY.blankIntro : area ? ASK_STARTING_POINTS_COPY.areaIntro : ASK_STARTING_POINTS_COPY.intro;
  if (blank) {
    return <div role="group" aria-label={ASK_COPY.starters} data-ask-starters="true" data-ask-starters-blank="true" className="grid gap-1">
      {introduced ? <p data-ask-intro="true" className="text-[13px] leading-5 text-primary">{intro}</p> : null}
      <p className="text-[11px] leading-4 text-secondary">{ASK_STARTING_POINTS_COPY.blankLine}</p>
    </div>;
  }
  const backgroundGroup = !area && subjectBackground ? <div role="group" aria-label={ASK_COPY.subjectBackground}
    data-ask-starter-group="background" className="grid gap-1">
    <div className="flex flex-wrap gap-2" data-ask-starter-tiles="background">
      {ASK_SUBJECT_STARTERS.map(starter => renderBackgroundStarter
        ? renderBackgroundStarter(starter, {
            ariaDisabled: noSubject,
            describedBy: noSubject ? noSubjectReasonId : undefined,
            onExplainChange: setExplainNoSubject,
          })
        : <button type="button" key={starter.id} className={ASK_STARTER_CHIP_CLASS}
            aria-disabled={noSubject || undefined}
            aria-describedby={noSubject ? noSubjectReasonId : undefined}
            onPointerEnter={() => { if (noSubject) setExplainNoSubject(true); }}
            onPointerLeave={() => setExplainNoSubject(false)}
            onFocus={() => { if (noSubject) setExplainNoSubject(true); }}
            onBlur={() => setExplainNoSubject(false)}>{starter.label}</button>)}
    </div>
    {noSubject ? <p id={noSubjectReasonId} data-ask-subject-reason="true"
      className={explainNoSubject ? 'text-[11px] leading-4 text-secondary' : 'sr-only'}>
      {SUBJECT_BACKGROUND_REFUSAL_COPY['no-subject']}
    </p> : null}
  </div> : null;
  const engineGroup = !area && engineStarters.length > 0 ? <div role="group" aria-label={ASK_COPY.withEngine}
      className="grid gap-1">
      <p className="text-[11px] leading-4 text-secondary">{ASK_COPY.withEngine}</p>
      {engineEstimate}
      <div className="flex flex-wrap gap-2">{engineStarters.map(renderStarter)}</div>
      {engineNote ? <p data-ask-engine-note="true" className="text-[11px] leading-4 text-secondary">{engineNote}</p> : null}
    </div> : null;
  return <div role="group" aria-label={ASK_COPY.starters} data-ask-starters="true" className="grid gap-3">
    {introduced ? <p data-ask-intro="true" className="text-[13px] leading-5 text-primary">{intro}</p> : null}
    {/* Three equal columns across the panel: a tile's size comes from its column, never from its look. */}
    <div id={gridId} ref={gridRef} className="grid grid-cols-3 content-start gap-2" data-ask-starter-tiles="recommended"
      aria-busy={waiting || undefined}
      onClick={event => {
        // Choosing a tile rings it; the host's own click handler does the choosing.
        const id = (event.target as Element).closest('button[data-ask-starter-tile]')?.querySelector('[data-ask-starter-thumb]')?.getAttribute('data-ask-starter-id');
        if (id) setChosenId(id);
      }}>
      {waiting ? Array.from({ length: placeholderCount }, (_, index) => <div key={`placeholder-${index}`} aria-hidden="true"
        data-ask-starter-placeholder="true" className="grid w-full min-w-0 content-start gap-1">
        <AskStarterTileSlotContext.Provider value={{ plainUrl, index, develop: false, enter: false, id: null, chosen: false }}>
          <AskStarterTileFace label="" lookUrl={null} placeholder />
        </AskStarterTileSlotContext.Provider>
      </div>) : shown.map((starter, index) => tile(starter, index))}
      {!waiting && expanded && extra.length > 0 ? <div className="contents" data-ask-starter-tiles="more-moods">
        {extra.map((starter, index) => tile(starter, index, true))}
      </div> : null}
    </div>
    <p id={tileDescriptionId} className="sr-only">{ASK_STARTING_POINTS_COPY.tileDescription}</p>
    {backgroundGroup}
    {engineGroup}
    {/* Not while the first tiles render: opening it then shows nothing and makes the host restart the render with more
        looks, so the six tiles being waited for arrive later. The placeholders hold the grid's height meanwhile. */}
    {extra.length > 0 && !waiting ? <button type="button" data-ask-starters-more="true" aria-expanded={expanded} aria-controls={gridId}
      className="focus-ring -ml-1 inline-flex h-7 w-fit items-center gap-1 rounded px-1 text-[12px] font-medium text-secondary transition-colors duration-150 hover:bg-hover hover:text-primary [@media(pointer:coarse)]:min-h-11"
      onClick={toggleMore}>
      <ChevronDown aria-hidden="true" size={14} strokeWidth={1.5} absoluteStrokeWidth className={`transition-transform duration-150 ease-pro motion-reduce:transition-none ${expanded ? 'rotate-180' : ''}`} />
      {expanded ? ASK_STARTING_POINTS_COPY.fewerStartingPoints : ASK_STARTING_POINTS_COPY.moreStartingPoints}
    </button> : null}
  </div>;
}
