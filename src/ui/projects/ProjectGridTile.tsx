import { memo, useEffect, useId, useLayoutEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { MoreHorizontal } from 'lucide-react';
import type { ProjectMethodFixKind, ProjectPhotoResolvedLookState } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { energyView, type EnergyTints } from '@/ui/primitives/energy';
import { ASK_TICK_PATH } from '@/ui/primitives/askSpark';
import { Checkbox, Tooltip } from '@/ui/primitives';
import { COMPARE_PILL_CLASS } from '@/ui/primitives/beforeCompare';
import { DoorMark } from '@/ui/primitives/DoorMark';
import { EnergyEdge } from '@/ui/primitives/energyEdge';
import { EnergyMark } from '@/ui/primitives/energyMark';
import { MOTION_EASE, MOTION_MS } from '@/ui/primitives/motion';
import { documentFlag, documentRating } from './browserModel';
import type { ProjectMenuMarks } from './projectMenuMarks';
import { documentSourceBadge, flagBadge, ratingLabel, shouldShowSourceBadge } from './detailModel';
import { useProjectRunTileState, type ProjectRunTileState, type ProjectTileProgressState } from './catalogue-flow/useProjectRunTileState';
import { ASK_SET_GRID_COPY } from './askSetGridCopy';
import { ProjectFlagBadge, rejectDimClass } from './ProjectFlagBadge';
import { ProjectGridThumbnail } from './ProjectGridThumbnail';
import { ProjectPhotoHostMenu } from './ProjectPhotoContextMenu';
import { NotThisOne } from './first-row/NotThisOne';
import { PROJECT_DOCUMENT_SELECTION_COPY } from './projectDetailCopy';
import { PROJECT_GRID_COPY, projectLookStateWord, type ProjectGridHoldReason } from './projectGridCopy';
import { ProjectHoldGlyph } from './projectHoldGlyphs';
import { PROJECT_LINKED_COPY } from './projectLinkedCopy';
import { projectPhotoCardMetaLine, projectPhotoCardTooltip, projectPhotoProductLabel } from './projectPhotoCardMeta';
import { projectTileEnergyTints } from './projectTileEnergy';
import { projectTileSpokenName } from './projectTileSpokenName';
import { PROJECT_SOURCE_RECOVERY_COPY } from './projectSourceRecoveryCopy';
import { useProjectPhotoHoldReason, useProjectReadyDraft } from './useProjectPhotoLookStates';

/**
 * What a tile asks of the project view when a person acts on it. The view hands every tile the same ref and
 * refreshes `current` after each commit, so a handler always runs against the latest selection and busy state
 * without making each tile re-render whenever the view does.
 */
export interface ProjectGridTileHost {
  activate: (photo: LibraryDocumentRef, event: MouseEvent<HTMLButtonElement>) => void;
  /** Opens the photo in the editor. `withSelection` opens the whole selection when the photo belongs to it. */
  open: (photo: LibraryDocumentRef, opener: HTMLButtonElement, withSelection?: boolean) => void;
  keyDown: (event: KeyboardEvent<HTMLButtonElement>, photo: LibraryDocumentRef) => void;
  focus: (id: string, target: HTMLButtonElement) => void;
  blur: (event: FocusEvent<HTMLButtonElement>) => void;
  check: (photo: LibraryDocumentRef, extendRange: boolean) => void;
  /** Renames the selection when the photo belongs to it, otherwise just this photo. */
  renameFromMenu: (photo: LibraryDocumentRef) => void;
  rename: (photo: LibraryDocumentRef) => void;
  info: (photo: LibraryDocumentRef) => void;
  quickLook: (photo: LibraryDocumentRef) => void;
  /** How many photos the right-click menu acts on: the selection when the photo belongs to it, otherwise 1. */
  menuTargets: (photo: LibraryDocumentRef) => number;
  /** True while photos are being ticked, when Space ticks one. */
  selecting?: () => boolean;
  /** The flag and rating the menu's actions would change, shared across them (see `sharedMenuMarks`). Optional. */
  menuMarks?: (photo: LibraryDocumentRef) => ProjectMenuMarks;
  /** Flags the selection when the photo belongs to it, otherwise just this photo. Null clears the flag. */
  flagFromMenu: (photo: LibraryDocumentRef, value: 'pick' | 'reject' | null) => void;
  /** Rates the selection when the photo belongs to it, otherwise just this photo. Null clears the rating. */
  rateFromMenu: (photo: LibraryDocumentRef, value: number | null) => void;
  /** Asks to remove the selection (or just this photo) through the existing confirm. */
  removeFromMenu: (photo: LibraryDocumentRef, opener: HTMLElement | null) => void;
  detailsChange: (photo: LibraryDocumentRef, open: boolean) => void;
  /** True while this photo's versions list is open, which takes the details panel's opening focus. */
  versionsOpen: (photo: LibraryDocumentRef) => boolean;
  /** True when another photo's details panel has just opened, so this one must not pull focus back as it closes. */
  otherDetailsOpen: (photo: LibraryDocumentRef) => boolean;
  /** Moves a ready Look draft aside from the tile's corner control. */
  setAside?: (photo: LibraryDocumentRef) => void;
  /** Drafts an Ask set's photo again. */
  retryDraft?: (photo: LibraryDocumentRef) => void;
  /** Opens the photo large in Ask, where a click shows the product. */
  showProduct?: (photo: LibraryDocumentRef) => void;
}

/**
 * Where a right-click flag or rating goes. A photo in the selection marks the whole selection through the batch path
 * (one Undo); a lone photo uses the quiet single-photo write the P/X/1-5 keys use, except a clear, which only the
 * batch path can write.
 */
export function projectMenuMarkRoute(inSelection: boolean, value: unknown): 'selection' | 'photo-batch' | 'photo' {
  return inSelection ? 'selection' : value === null ? 'photo-batch' : 'photo';
}

export interface ProjectGridTileProps {
  host: RefObject<ProjectGridTileHost>;
  photo: LibraryDocumentRef;
  projectId: string;
  /** The details panel portals into the scroll pane so it scrolls with its tile. */
  pane: RefObject<HTMLDivElement>;
  selected: boolean;
  searchHit: boolean;
  tabStop: boolean;
  working: boolean;
  selectionMode: boolean;
  square: boolean;
  thumbnailHeight: number;
  triageReason: string | undefined;
  /** The live editor appearance when this photo is open with unsaved edits. */
  preview: string | null;
  edited: boolean;
  edits: number | null;
  lookState?: ProjectPhotoResolvedLookState;
  detailsOpen: boolean;
  /** Reserves a uniform second footer line across the grid when any photo in the project carries a matched SKU. */
  showProductSlot?: boolean;
  /** The details panel's body, built by the view only for the one open tile. */
  details: ReactNode;
  /** True while the band's Before (or the B key) is held: a tile showing a run's After shows its original instead. */
  showOriginal?: boolean;
  /**
   * True while this photo's ready draft is still being measured at full size: the tile reads as measuring and carries no
   * ready label until the draft has passed.
   */
  measuring?: boolean;
  /** A control at the thumbnail's top-left (the run's "Not This One"), shown on hover, focus or selection like the details button. */
  corner?: ReactNode;
  /** Renders the run's "Not This One" corner control inside the memoized tile so ready tiles do not re-render on unrelated page updates. */
  offerSetAside?: boolean;
  /** Ask could not draft this photo, or was stopped before it: Try Again sits on the photo, always in view. */
  offerRetry?: boolean;
  /** Ask is in doubt which thing is the product, and a click can say it: the button sits on the photo. */
  offerProduct?: boolean;
  /**
   * A small tile outside the windowed grid (the first row): its caption is one line, the insets are 2 px, and the
   * details button sits over the end of the name until the tile is pointed at or holds focus.
   */
  compact?: boolean;
  /** The state word in place of the plain one (a set-aside result reads "Set aside", not "Held"). */
  lookStateWord?: string;
  /** Full refusal sentence for hover and screen readers when a set photo's Keep was refused. */
  lookStateDetail?: string;
  /** How the person settled a `fixed` photo; Leave Out and Use the Original have their own words. */
  fixKind?: ProjectMethodFixKind;
  /** The photo's place in the grid, given only while another shown photo has the same name (`sameNameNumbers`). */
  nameNumber?: number;
  /** The result was made by a choice the person asked the app to remember: "Your usual choice" follows the state word. */
  usualChoice?: boolean;
}

/** Each look state's glyph hue (the glyph draws in `currentColor`): yellow needs a check, the ink accent is a draft, grey is kept, fixed or held. */
export const LOOK_STATE_GLYPH_CLASS: Record<Exclude<ProjectPhotoResolvedLookState, 'none'>, string> = {
  'needs-check': 'text-warn',
  ready: 'text-accent',
  kept: 'text-muted',
  // Neutral on purpose: a fix is a recorded resolution, not a Keep, so it must not look like a kept or ready result.
  fixed: 'text-secondary',
  // A draft the person held in Review waits on them, not on Keep, so it must not read as ready.
  held: 'text-secondary',
};

const stillRequested = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function'
  && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const GLYPH_RING = 6.25;
/** 1.25 px at the 12 px these are drawn at, the icon family's weight for that size. */
const GLYPH_STROKE = 1.25 * 16 / 12;
const glyphStroke = { fill: 'none', stroke: 'currentColor', strokeWidth: GLYPH_STROKE, cx: 8, cy: 8 } as const;

/**
 * The look state as a 12px glyph on a 16-unit grid, one shape per state so it reads without its colour: a draft is a
 * dashed ring, a kept photo a filled dot inside its ring, a photo that needs a check a solid warn dot, a fixed photo a ring
 * with a tick, a photo left out a ring with a bar through it, a draft the person held in Review a ring with a pause mark.
 */
export function ProjectLookGlyph({ state, leftOut = false }: { state: Exclude<ProjectPhotoResolvedLookState, 'none'>; leftOut?: boolean }) {
  return <svg aria-hidden="true" focusable="false" viewBox="0 0 16 16" width="12" height="12" className={'shrink-0 ' + LOOK_STATE_GLYPH_CLASS[state]}
    data-project-look-glyph={state}>
    {state === 'ready' ? <circle {...glyphStroke} r={GLYPH_RING - 0.5} strokeDasharray="2.6 2.6" strokeLinecap="round" /> : null}
    {state === 'kept' ? <><circle {...glyphStroke} r={GLYPH_RING} /><circle cx="8" cy="8" r="2.6" fill="currentColor" /></> : null}
    {state === 'needs-check' ? <circle cx="8" cy="8" r="4.75" fill="currentColor" /> : null}
    {state === 'fixed' ? <><circle {...glyphStroke} r={GLYPH_RING} /><path d={leftOut ? 'M5.2 8H10.8' : 'M5.2 8.2L7.2 10.2L10.8 6'} fill="none" stroke="currentColor" strokeWidth={GLYPH_STROKE} strokeLinecap="round" strokeLinejoin="round" /></> : null}
    {state === 'held' ? <><circle {...glyphStroke} r={GLYPH_RING} /><path d="M6.6 5.9V10.1M9.4 5.9V10.1" fill="none" stroke="currentColor" strokeWidth={GLYPH_STROKE} strokeLinecap="round" /></> : null}
  </svg>;
}

/** A hollow ring with one gap at the top, the notch where the photo's turn will come: Waiting. */
function ProjectRunWaitingGlyph() {
  return <svg aria-hidden="true" focusable="false" viewBox="0 0 16 16" width="14" height="14" data-project-run-glyph="waiting" style={{ color: 'var(--text-muted)' }}>
    <circle {...glyphStroke} r={GLYPH_RING} strokeLinecap="round" strokeDasharray="34 5.3" transform="rotate(-80 8 8)" />
  </svg>;
}

/** How long the finished check stays in place of the look glyph, and the one-shot ring flash on the photo. */
const FINISH_MS = 1400;
const FLASH_MS = MOTION_MS.arrive;
const DRAW_MS = MOTION_MS.tick;

/** A check that draws itself once (stroke-dashoffset, 220ms) inside a success ring; still under reduced motion. */
function ProjectRunDoneGlyph() {
  const stroke = useRef<SVGPathElement>(null);
  useLayoutEffect(() => {
    const node = stroke.current;
    if (!node || stillRequested() || typeof node.animate !== 'function') return;
    node.animate([{ strokeDashoffset: 100 }, { strokeDashoffset: 0 }], { duration: DRAW_MS, easing: MOTION_EASE.settle, fill: 'backwards' });
  }, []);
  return <svg aria-hidden="true" focusable="false" viewBox="0 0 16 16" width="12" height="12" className="shrink-0" data-project-run-glyph="done" style={{ color: 'var(--success)' }}>
    <circle {...glyphStroke} r={GLYPH_RING} style={{ opacity: 0.35 }} />
    <path ref={stroke} d={ASK_TICK_PATH} fill="none" stroke="currentColor" strokeWidth={GLYPH_STROKE} strokeLinecap="round" strokeLinejoin="round"
      pathLength={100} strokeDasharray="100" />
  </svg>;
}

/** How long a tile that watched its photo being made keeps the light while the result is still being read. */
const LANDING_MS = 1200;

/**
 * The hand-over from "being made" to the result, for a tile that saw its photo's turn come. The run moves past a
 * photo a moment before the page has read what it made, so `landing` holds the working light through that gap (at
 * most `LANDING_MS`): the light goes straight into the turn to the After, with no dead beat between. `finished` is
 * then true for `FINISH_MS` once the result is a draft, kept or fixed. A photo the run held is not a success: its
 * light just ends and its reason takes the caption.
 */
function useRunLanding(runState: ProjectRunTileState, lookState: ProjectPhotoResolvedLookState): { landing: boolean; finished: boolean } {
  const [phase, setPhase] = useState<'idle' | 'landing' | 'finished'>('idle');
  const worked = useRef(false);
  const timer = useRef<number | null>(null);
  // Before the paint: a frame between the two would drop the light and flash the old caption.
  useLayoutEffect(() => {
    const settle = (next: 'idle' | 'landing' | 'finished', ms: number | null) => {
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = ms === null ? null : window.setTimeout(() => { timer.current = null; worked.current = false; setPhase('idle'); }, ms);
      setPhase(next);
    };
    // A quick photo can be done before the page ever saw it in work.
    if (runState === 'working' || runState === 'waiting') { worked.current = true; settle('idle', null); return; }
    if (!worked.current) return;
    // Only while the run is still going: a stopped run must not leave a tile lit.
    if (lookState === 'none') { settle(runState === 'settled' ? 'landing' : 'idle', runState === 'settled' ? LANDING_MS : null); return; }
    worked.current = false;
    if (lookState === 'needs-check') settle('idle', null);
    else settle('finished', FINISH_MS);
  }, [runState, lookState]);
  useEffect(() => () => { if (timer.current !== null) window.clearTimeout(timer.current); }, []);
  return { landing: phase === 'landing', finished: phase === 'finished' };
}

/** One soft ring in the success colour around the photo as its run finishes. Nothing is drawn under reduced motion. */
function ProjectTileFinishFlash({ square, thumbnailHeight }: { square: boolean; thumbnailHeight: number }) {
  const ring = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const node = ring.current;
    if (!node || stillRequested() || typeof node.animate !== 'function') return;
    node.animate([
      { boxShadow: '0 0 0 0 color-mix(in srgb, var(--success) 55%, transparent)', opacity: 1 },
      { boxShadow: '0 0 0 6px color-mix(in srgb, var(--success) 0%, transparent)', opacity: 0 },
    ], { duration: FLASH_MS, easing: MOTION_EASE.settle, fill: 'both' });
  }, []);
  return <span ref={ring} aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 rounded-lg" data-project-run-flash=""
    style={{ height: square ? undefined : thumbnailHeight, aspectRatio: square ? '1 / 1' : undefined, opacity: 0 }} />;
}

/** The last characters of a caption name that never shrink, so names that differ only at the end stay apart. */
const CAPTION_NAME_TAIL = 10;

/**
 * A name shortened once, to the width it has: the head gives way with a single ellipsis and the tail keeps its
 * last characters. The two spans read as the whole name to a screen reader and to `textContent`.
 */
export function ProjectGridName({ name, className = '', skuOf }: { name: string; className?: string; skuOf?: string }) {
  const chars = Array.from(name);
  const tail = chars.length > CAPTION_NAME_TAIL ? chars.slice(-CAPTION_NAME_TAIL).join('') : '';
  const head = tail ? chars.slice(0, chars.length - CAPTION_NAME_TAIL).join('') : name;
  return <span className={`flex min-w-0 ${className}`} data-project-doc-sku={skuOf}>
    {/* `pre` over `truncate`'s nowrap: the space where the two parts meet would collapse and join two words. */}
    <span className="min-w-0 truncate whitespace-pre">{head}</span>
    {tail ? <span className="shrink-0 whitespace-pre">{tail}</span> : null}
  </span>;
}

/**
 * A state as a dot and a word on the caption, so nothing sits over the photo. A held photo whose reason is known says
 * the reason instead, cut to one line, with the full sentence on hover, and draws that reason in place of the dot (the
 * yellow already means "needs a check").
 */
export function ProjectGridLookState({ state, reason, finished = false, word: shownWord, detail, fixKind }: { state: Exclude<ProjectPhotoResolvedLookState, 'none'>; reason?: ProjectGridHoldReason | null; finished?: boolean; word?: string; detail?: string; fixKind?: ProjectMethodFixKind }) {
  const settled = state === 'fixed' && (fixKind === 'original' || fixKind === 'left-out') ? fixKind : null;
  const word = shownWord ?? projectLookStateWord(state, fixKind);
  const held = state === 'needs-check' && reason ? reason : null;
  // The drawing enters only where it replaces the plain dot; a card that mounts with its reason already read stays still.
  const [sawDot] = useState(!held);
  return <span className={'inline-flex items-center gap-1 text-secondary ' + (held || detail || shownWord ? 'min-w-0 max-w-full' : 'shrink-0')} data-project-look-state={state}
    title={held?.full ?? detail}>
    {finished ? <ProjectRunDoneGlyph /> : held
      ? <ProjectHoldGlyph family={held.family} className={LOOK_STATE_GLYPH_CLASS['needs-check']} enter={sawDot} />
      : detail ? <ProjectHoldGlyph family="changed" className={LOOK_STATE_GLYPH_CLASS['needs-check']} />
        : <ProjectLookGlyph state={state} leftOut={settled === 'left-out'} />}
    {held ? <><span className="sr-only">{PROJECT_GRID_COPY.heldPrefix(word)}</span>
      <span className="min-w-0 truncate" data-project-look-reason="">{held.short}</span></>
      : shownWord ? <span className="min-w-0 truncate">{word}</span> : word}
  </span>;
}

export function ProjectGridTileFooter({ photo, hideVersion, showProductSlot, lookState = 'none', lookStateWord, lookStateDetail, fixKind, usualChoice = false, holdReason = null, runState = 'none', landing = false, finished = false, compact = false, tabIndex, onRename, children }: {
  photo: LibraryDocumentRef;
  lookState?: ProjectPhotoResolvedLookState;
  /** The state word in place of the plain one. */
  lookStateWord?: string;
  /** Full refusal sentence for hover when the caption is shortened. */
  lookStateDetail?: string;
  fixKind?: ProjectMethodFixKind;
  /** "Your usual choice" after the state word. */
  usualChoice?: boolean;
  /** Why a held photo needs a check, once read; the caption says "Needs a check" until then. */
  holdReason?: ProjectGridHoldReason | null;
  /** Waiting and working while a look run is live, then measuring until the draft's full-size check, replace the look label. */
  runState?: ProjectTileProgressState;
  /** True while a photo that is made still waits for its state to be read: the line stays empty for that moment. */
  landing?: boolean;
  /** True briefly after this photo's run result lands: the look glyph is a drawn check meanwhile. */
  finished?: boolean;
  /** The first row's small tile: tighter insets, and the trailing control lies over the name's end and takes its room only while it shows. */
  compact?: boolean;
  hideVersion: boolean;
  showProductSlot: boolean;
  tabIndex?: number;
  onRename?: () => void;
  children: ReactNode;
}) {
  const productLabel = projectPhotoProductLabel(photo);
  const cardMeta = projectPhotoCardMetaLine(photo, { hideVersion });
  const identity = projectPhotoCardTooltip(photo);
  const progress = runState !== 'none' && runState !== 'settled' ? runState : null;
  const stateShown = progress !== null || landing || lookState !== 'none' || lookStateWord !== undefined;

  return <div className={`relative flex min-w-0 items-center ${compact ? COMPACT_FOOTER_CLASS : 'mb-1 mt-2 gap-1.5 px-1.5'} ${showProductSlot ? 'h-10' : 'h-7'}`}
    data-project-doc-footer={photo.id}>
    <div className="min-w-0 flex-1">
      <button className="focus-ring peer block w-full rounded text-left text-[12px] font-medium leading-[15px] text-primary"
        aria-label={PROJECT_GRID_COPY.renameNamed(productLabel ? PROJECT_GRID_COPY.photoIdentity(photo.title, productLabel) : photo.title)}
        data-project-doc-title={photo.id} tabIndex={tabIndex} title={identity} type="button" onDoubleClick={onRename}
        onClick={event => { if (event.detail === 0) onRename?.(); }}
        onKeyDown={event => { if (event.key === 'F2' && onRename) { event.preventDefault(); onRename(); } }}>
        <ProjectGridName name={productLabel ?? photo.title} skuOf={productLabel ? photo.id : undefined} />
      </button>
      <span aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-full z-10 hidden break-words rounded-floating border border-hairline bg-elevated px-2 py-1 text-[11px] text-primary shadow-floating peer-focus-visible:block">
        {identity}
      </span>
      <div className="flex h-3 min-w-0 flex-nowrap items-center gap-x-1.5 overflow-hidden text-[11px] leading-3 text-muted">
        {progress ? <span className="inline-flex shrink-0 items-center gap-1 text-secondary" data-project-run-state={progress}>
          {/* The old dot's classes stay as the hooks; the glyph inside replaces its look. */}
          <span aria-hidden="true" className={'project-tile-run-dot ' + (progress === 'working' ? 'project-tile-run-dot-working' : 'project-tile-run-dot-waiting')} data-project-run-dot={progress}
            style={{ width: 12, height: 12, border: 0, background: 'transparent', position: 'relative' }}>
            {/* The caption line is 12px tall; the 14px ring and the 16px moon are scaled into it so nothing clips. */}
            <span style={{ position: 'absolute', left: '50%', top: '50%', display: 'flex', transform: `translate(-50%, -50%) scale(${progress === 'working' ? '0.75' : '0.857'})` }}>
              {progress === 'working' ? <EnergyMark view={TILE_WORKING_ENERGY} ask={false} /> : <ProjectRunWaitingGlyph />}
            </span>
          </span>
          {PROJECT_GRID_COPY.runStates[progress]}
        </span> : lookState !== 'none' ? <ProjectGridLookState state={lookState} reason={holdReason} finished={finished} word={lookStateWord} detail={lookStateDetail} fixKind={fixKind} />
          : lookStateWord ? <span className="min-w-0 truncate text-secondary" data-project-set-note="" title={lookStateDetail}>{lookStateWord}</span> : null}
        {usualChoice ? <span className="min-w-0 truncate text-secondary" data-usual-choice="">{PROJECT_GRID_COPY.usualChoice}</span> : null}
        {productLabel ? <ProjectGridName className="flex-1 text-secondary" name={photo.title} /> : null}
        {/* One fact per line: a tile that shows a state drops the size, so neighbours never differ by a wrapped, hidden span. */}
        {cardMeta && !stateShown ? <span className="numeric min-w-0 truncate" data-project-doc-meta={photo.id}>{cardMeta}</span> : null}
      </div>
    </div>
    {compact ? <span className="absolute right-0.5 top-1/2 flex -translate-y-1/2">{children}</span> : children}
  </div>;
}

/**
 * The compact footer gives the name the tile's whole width. Its trailing control shows on hover, on focus inside the
 * tile and while its popover is open (its own classes); the same three moments make room for it on the right.
 */
const COMPACT_FOOTER_CLASS = 'mt-1 px-0.5 group-hover:pr-6 group-focus-within:pr-6 has-[[aria-expanded=true]]:pr-6 [@media(hover:none)]:pr-6';

const TILE_WORKING_ENERGY = energyView('working');

/**
 * What the corner says while the original is held up under a run's prepared result. A Ready card shows no corner word
 * otherwise: its caption already says Ready, and one card carries one state.
 */
export const TILE_DRAFT_COPY = {
  original: 'Before',
  holdHint: 'Hold to see Before',
} as const;

/** A press held this long shows the original under a draft; a shorter one is an ordinary click. */
const PEEK_HOLD_MS = 220;

/**
 * The light around a photo while a Look run makes it. Mounted only on working tiles, so a grid of hundreds
 * animates only the few being made; it sits beside the thumbnail box (which clips) and covers no pixel of it.
 * The run reports no per-photo fraction, so the light travels (unknown progress).
 */
function ProjectTileWorkingEdge({ photoId, square, thumbnailHeight }: { photoId: string; square: boolean; thumbnailHeight: number }) {
  const frame = useRef<HTMLSpanElement>(null);
  const [tints, setTints] = useState<EnergyTints | null>(null);
  useLayoutEffect(() => {
    // One thumbnail per tile, so the tile's own picture needs no id in the selector.
    const image = frame.current?.closest('[data-project-doc-tile]')?.querySelector<HTMLImageElement>('img[data-project-doc-thumbnail]') ?? null;
    setTints(projectTileEnergyTints(image, document.documentElement.dataset.theme === 'light'));
  }, [photoId]);
  return <span ref={frame} aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 rounded-lg" data-project-run-edge={photoId}
    style={{ height: square ? undefined : thumbnailHeight, aspectRatio: square ? '1 / 1' : undefined }}>
    <EnergyEdge view={TILE_WORKING_ENERGY} tints={tints} size="small" ask={false} />
  </span>;
}

function ProjectGridTileView({
  host, photo: ref, nameNumber, projectId, pane, selected, searchHit, tabStop, working, selectionMode, square, thumbnailHeight,
  triageReason, preview, edited, edits, lookState = 'none', detailsOpen, showProductSlot = false, details, showOriginal = false,
  measuring = false, corner, offerSetAside = false, offerRetry = false, offerProduct = false, compact = false, lookStateWord, lookStateDetail, fixKind, usualChoice = false,
}: ProjectGridTileProps) {
  // Only the roving tabStop tile (or one with its details panel open) participates in Tab order, so Tab enters the
  // grid directly on tabStop without walking earlier rows' footer controls or scrolling into overscan.
  const liveRunState = useProjectRunTileState(projectId, ref.id);
  // While its result is still being read the tile stays lit, so the light hands over to the After without a gap. It no longer
  // says Working: the strip above counts it as done.
  const { landing, finished } = useRunLanding(liveRunState, lookState);
  // The run is over by the time drafts are measured, and the measuring waits while Review is open, so it is neither Working nor lit.
  const runState: ProjectTileProgressState = measuring && liveRunState === 'none' ? 'measuring' : liveRunState;
  // An unsaved editor session is newer than any run result, so its preview wins and no draft is read.
  const draft = useProjectReadyDraft(projectId, ref.id, (lookState === 'ready' || lookState === 'held') && !preview);
  const holdReason = useProjectPhotoHoldReason(projectId, ref.id, lookState === 'needs-check' && lookStateWord === undefined);
  // Only a tile that watched the run make its photo wipes to the draft; one scrolled into view later just shows it.
  const sawRun = useRef(false);
  if (runState === 'waiting' || runState === 'working') sawRun.current = true;
  const [peeking, setPeeking] = useState(false);
  const target = useRef<HTMLButtonElement>(null);
  const reasonId = useId();
  const hold = useRef<{ timer: number | null; engaged: boolean }>({ timer: null, engaged: false });
  // A release over the tile keeps `engaged` so the click it fires is skipped; leaving or a cancel fires no click, so
  // it clears the flag there and a later keyboard activation is not swallowed.
  const endHold = (clicks: boolean) => {
    if (hold.current.timer !== null) window.clearTimeout(hold.current.timer);
    hold.current.timer = null;
    if (!clicks) hold.current.engaged = false;
    setPeeking(false);
  };
  const accessoryTabIndex = tabStop || detailsOpen ? undefined : -1;
  const isPlaceholder = ref.source.kind === 'placeholder';
  const rating = documentRating(ref);
  const flag = documentFlag(ref);
  const flagLabel = flagBadge(ref);
  const showEditedBadge = edited || (edits !== null && edits > 0);
  const call = <T,>(run: (actions: ProjectGridTileHost) => T): T | undefined => (host.current ? run(host.current) : undefined);
  return (
    <ProjectPhotoHostMenu host={host} photo={ref} working={working} opener={() => target.current}>
    <div
      className={
        'group relative flex min-w-0 flex-col rounded-lg border border-transparent transition-[background-color,box-shadow] duration-150 ease-pro hover:bg-panel-raised data-[state=open]:border-secondary data-[state=open]:bg-panel-raised '
        // Selected = the ring plus the accent fill on the whole tile; a search hit is the ring alone, so the two read apart.
        + (selected ? 'bg-accent-surface ring-2 ring-accent hover:bg-accent-surface' : searchHit ? 'ring-2 ring-accent' : '')
      }
      data-doc-search-hit={searchHit ? 'true' : undefined}
      data-project-doc-tile={ref.id}
      data-project-doc-rating={(rating ?? 0).toString()}
      data-project-doc-flag={flag ?? 'none'}
    >
      <div className={'relative w-full overflow-hidden rounded-lg ' + (selected ? 'bg-accent-surface ' : 'bg-panel ') + (square ? '' : 'p-1')} style={{ height: square ? undefined : thumbnailHeight, aspectRatio: square ? '1 / 1' : undefined }}>
        <button ref={target} aria-pressed={selected}
          aria-label={projectTileSpokenName(ref, { nameNumber, runState, lookState, lookStateWord, lookStateDetail, fixKind, holdReason, edited: showEditedBadge })}
          aria-describedby={triageReason !== undefined ? reasonId : undefined}
          className={'focus-ring focus-ring-overlay absolute h-full w-full ' + (square ? 'inset-0' : 'inset-0 p-1')} type="button" data-project-photo-target={ref.id}
          tabIndex={tabStop ? 0 : -1} aria-disabled={working || undefined} title={draft ? TILE_DRAFT_COPY.holdHint : undefined}
          onPointerDown={event => {
            hold.current.engaged = false;
            if (!draft || event.button !== 0) return;
            hold.current.timer = window.setTimeout(() => { hold.current = { timer: null, engaged: true }; setPeeking(true); }, PEEK_HOLD_MS);
          }}
          onPointerUp={() => endHold(true)} onPointerLeave={() => endHold(false)} onPointerCancel={() => endHold(false)}
          onFocus={event => call(actions => actions.focus(ref.id, event.currentTarget))}
          onBlur={event => call(actions => actions.blur(event))}
          onKeyDown={event => call(actions => actions.keyDown(event, ref))}
          onClick={event => {
            // The click that ends a held peek is not a selection.
            // A keyboard click (detail 0) is never the end of a hold.
            const endsPeek = hold.current.engaged && event.detail !== 0;
            hold.current.engaged = false;
            if (endsPeek) return;
            call(actions => actions.activate(ref, event));
          }}
          onDoubleClick={event => {
            const opener = event.currentTarget;
            if (!working && !isPlaceholder) call(actions => actions.open(ref, opener));
          }}>
          <div className={rejectDimClass(flag, selected)}>
            <ProjectGridThumbnail projectId={projectId} photo={ref} square={square} preview={preview} draft={draft} wipe={sawRun.current} peek={peeking || showOriginal} />
          </div>
        </button>
        {selectionMode ? <Checkbox aria-label={PROJECT_DOCUMENT_SELECTION_COPY.checkbox(ref.title)} checked={selected} label=""
          className="on-photo-check absolute left-1.5 top-1.5 z-10" rowClassName="min-h-4" disabled={working} tabIndex={accessoryTabIndex}
          onChange={event => call(actions => actions.check(ref, (event.nativeEvent as globalThis.MouseEvent).shiftKey))} /> : null}
        {draft && (peeking || showOriginal) ? <span className={COMPARE_PILL_CLASS + ' top-1.5 ' + (selectionMode ? 'left-7' : 'left-1.5')} data-project-doc-draft-badge="original">
          {TILE_DRAFT_COPY.original}</span> : null}
        {/* Only unavailable sources need a warning over the photo itself. */}
        {shouldShowSourceBadge(ref) && ref.source.kind === 'placeholder' ? (
          <span
            className="pointer-events-none absolute left-1/2 top-1/2 max-w-[calc(100%-12px)] -translate-x-1/2 -translate-y-1/2 truncate rounded-full bg-panel-raised px-2 py-0.5 text-[11px] font-medium text-primary shadow-sm"
            data-project-doc-badge={ref.source.kind}
          >
            {ref.source.kind === 'placeholder' && ref.source.reason === 'remote-pending' ? PROJECT_SOURCE_RECOVERY_COPY.cloudBadge : documentSourceBadge(ref)}
          </span>
        ) : null}
        {showEditedBadge ? (
          <div className="pointer-events-none absolute bottom-1.5 right-1.5 flex items-center gap-1">
            {showEditedBadge ? (
              <span
                className="rounded-full bg-panel-raised px-2 py-0.5 text-[11px] font-medium text-secondary shadow-sm"
                data-project-edited={edited ? ref.id : undefined}
                data-project-doc-edits-badge={edits !== null && edits > 0 ? ref.id : undefined}
              >
                {PROJECT_LINKED_COPY.edited}
              </span>
            ) : null}
          </div>
        ) : null}
        {/* ARIA 1.2 prohibits aria-label on a roleless span (role=generic),
            so Chromium discarded the "Flagged …" name these badges carried.
            The word itself stays in the accessible tree, and the flag toggle
            below already announces the state as its own name. */}
        {flagLabel ? (
          <ProjectFlagBadge flag={flag} label={flagLabel} />
        ) : null}
        {/* The small door for a new result: the caption and the photo's spoken name say Ready. It arrives with the
            result a tile watched being made, and is simply there on a tile scrolled into view. */}
        {lookState === 'ready' && !lookStateDetail ? <DoorMark onPhoto data-project-doc-new={ref.id}
          className={(sawRun.current ? 'mo-reveal ' : '') + 'pointer-events-none absolute top-1.5 ' + (flagLabel ? 'right-7' : 'right-1.5')} /> : null}
        {/* Same prohibition: the curated "N stars" name never reached the
            tree, while the run of ★ glyphs it was meant to replace did.
            Text content is exposed on any host, so the sentence moves to
            an sr-only sibling and the glyphs become decoration. */}
        {rating !== null ? (
          <span
            className="pointer-events-none numeric absolute bottom-1.5 left-1.5 rounded-full bg-panel-raised px-2 py-0.5 text-[11px] font-medium text-secondary shadow-sm"
            data-project-doc-rating-badge={rating.toString()}
          >
            <span aria-hidden="true">{rating}★</span>
            <span className="sr-only">{ratingLabel(ref)}</span>
          </span>
        ) : null}
      </div>
      {(corner || offerSetAside) && !selectionMode && !(draft && (peeking || showOriginal)) ? <div className="absolute left-2 top-2 z-10 opacity-0 transition-opacity duration-150 ease-pro focus-within:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100"
        data-project-doc-corner={ref.id} style={selected ? { opacity: 1 } : undefined}>
        {corner ?? <NotThisOne tabIndex={tabStop ? 0 : -1} onPress={() => call(actions => actions.setAside?.(ref))} />}
      </div> : null}
      {offerRetry ? <button type="button" className="btn focus-ring mo-press absolute left-1/2 top-2 z-10 flex h-6 -translate-x-1/2 items-center whitespace-nowrap rounded-full border border-hairline bg-elevated px-2.5 text-[11px] font-medium text-primary shadow-floating hover:bg-panel-raised"
        aria-label={ASK_SET_GRID_COPY.tryAgainOn(ref.title)} data-ask-set-tile-retry={ref.id} tabIndex={accessoryTabIndex}
        onClick={() => call(actions => actions.retryDraft?.(ref))}>{ASK_SET_GRID_COPY.tryAgain}</button>
        : offerProduct ? <button type="button" className="btn focus-ring mo-press absolute left-1/2 top-2 z-10 flex h-6 -translate-x-1/2 items-center whitespace-nowrap rounded-full border border-hairline bg-elevated px-2.5 text-[11px] font-medium text-primary opacity-0 shadow-floating transition-opacity duration-150 ease-pro hover:bg-panel-raised focus-visible:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100"
        aria-label={ASK_SET_GRID_COPY.showProductOn(ref.title)} data-ask-set-tile-product={ref.id} tabIndex={accessoryTabIndex}
        onClick={() => call(actions => actions.showProduct?.(ref))}>{ASK_SET_GRID_COPY.showProduct}</button> : null}
      {finished ? <ProjectTileFinishFlash square={square} thumbnailHeight={thumbnailHeight} /> : null}
      {runState === 'working' || landing ? <ProjectTileWorkingEdge photoId={ref.id} square={square} thumbnailHeight={thumbnailHeight} /> : null}
      {/* A fixed two-line box keeps every reasoned row the same height, which the grid's row windowing relies on;
          the full reason stays in the tooltip. A compact tile is outside the windowed grid and its caption is a short
          phrase, so its box is one line and leaves no empty line above the name. */}
      {triageReason !== undefined ? <p id={reasonId} data-project-triage-reason={ref.id} title={triageReason}
        className={(compact ? 'h-6 truncate px-0.5' : 'line-clamp-2 h-10 overflow-hidden px-1.5') + ' py-1 text-[11px] leading-4 text-secondary'}>{triageReason}</p> : null}
      <ProjectGridTileFooter photo={ref} hideVersion={lookState === 'kept'} showProductSlot={showProductSlot} lookState={lookState} lookStateWord={lookStateWord} lookStateDetail={lookStateDetail} fixKind={fixKind} usualChoice={usualChoice} holdReason={holdReason} runState={runState} landing={landing} finished={finished} compact={compact}
        tabIndex={accessoryTabIndex} onRename={working ? undefined : () => call(actions => actions.rename(ref))}>
        <Popover.Root open={detailsOpen} onOpenChange={open => call(actions => actions.detailsChange(ref, open))}>
          <Tooltip content={PROJECT_GRID_COPY.details(ref.title)} open={detailsOpen ? false : undefined} side="top">
            <Popover.Trigger asChild><button aria-label={PROJECT_GRID_COPY.details(ref.title)} tabIndex={accessoryTabIndex} type="button"
              className="btn btn-ghost btn-hit focus-ring inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted opacity-0 transition-[color,background-color,opacity] duration-150 ease-pro hover:bg-button-fill hover:text-primary focus-visible:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100 aria-expanded:opacity-100 [@media(hover:none)]:opacity-100"><MoreHorizontal aria-hidden="true" className="h-4 w-4" /></button></Popover.Trigger>
          </Tooltip>
          {detailsOpen ? <Popover.Portal container={pane.current}><Popover.Content
            onOpenAutoFocus={event => { if (call(actions => actions.versionsOpen(ref))) event.preventDefault(); }}
            onCloseAutoFocus={event => { if (call(actions => actions.otherDetailsOpen(ref))) event.preventDefault(); }}
            data-project-doc-details={ref.id} align="end" sideOffset={6} aria-label={PROJECT_GRID_COPY.details(ref.title)}
            collisionPadding={8}
            className="z-dialog max-h-[min(65vh,var(--radix-popover-content-available-height))] w-72 overflow-y-auto rounded-floating border border-hairline bg-elevated p-3 shadow-floating">
            {details}
          </Popover.Content></Popover.Portal> : null}
        </Popover.Root>
      </ProjectGridTileFooter>
    </div>
    </ProjectPhotoHostMenu>
  );
}

/**
 * One photo in the project grid. Memoized so scrolling, selecting another photo or a busy flip re-renders only the
 * tiles whose own props changed; every callback arrives through `host`, which never changes identity.
 */
export const ProjectGridTile = memo(ProjectGridTileView);
