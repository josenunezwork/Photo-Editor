import { ASK_SET_DOUBT_COPY } from '@/ui/projects/askSetDoubts';
import { AlignVerticalJustifyCenter, ArrowDownToLine, ArrowUpToLine, ChevronLeft, ChevronRight, LayoutGrid, X } from 'lucide-react';
import * as Popover from '@radix-ui/react-popover';
import { lazy, memo, Suspense, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode, type RefObject } from 'react';
import { ProgressFill } from '@/ui/primitives/ProgressFill';
import { useBeforePress } from '@/ui/hooks/useBeforePress';
import { useScrollViewportPan } from '@/ui/hooks/useScrollViewportPan';
import { BEFORE_COPY, BeforePill } from '@/ui/primitives/beforeCompare';
import { createPortal } from 'react-dom';
import { focusUnlessTyping } from '@/lib/shell/automaticFocus';
import type { ObjectModelDownload } from '@/lib/segmentation/objectModelDownload';
import type { SnapshotFidelity } from '@/lib/library/types';
import { PROJECT_PHOTO_TAB_COPY } from '@/lib/library/projectPhotoTabCopy';
import { ASK_ARIA_KEYS, askKeyAction, askKeyEndsBefore, askKeyTitle } from '@/lib/shell/askKeys';
import { shortenName } from '@/lib/shell/copyFormat';
import { GeneralImageConnectionStatus } from '@/ui/automation/agentRun/generalImage/GeneralImageConnectionStatus';
import { generalImageConnection } from '@/ui/automation/agentRun/generalImage/generalImageConnection';
import { ignoreHeldKeyUntilRelease } from '@/ui/automation/agentRun/generalImage/generalImageSendCardKeys';
import { ENGINE_CONNECTION_COPY, ENGINE_CONNECTION_STATES, engineProviderNames, type EngineConnectionState } from '@/ui/automation/agentRun/generalImage/generalImageConnectionCopy';
import { generalImageMoney } from '@/ui/automation/agentRun/generalImage/generalImageMoney';
import { AskSetEngineBlocked } from './AskSetEngineBlocked';
import { AskSetTileCorrection } from './group-engine/GroupEngineCard';
import { askSetEngineBlock, type AskSetEngineContinue } from './askSetEngineAllowance';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { busyRefusal, BUSY_REFUSED_CLASS } from '@/ui/primitives/busyRefusal';
import { useHeldAfterSwap } from '@/ui/primitives/startHeldAfterStop';
import { Checkbox } from '@/ui/primitives/Checkbox';
import { Dialog } from '@/ui/primitives/Dialog';
import { trapModalTabKey } from '@/ui/primitives/modalFocusTrap';
import { Select } from '@/ui/primitives/Select';
import { ASK_BARE_TICK_PATH, askGlyphStrokeWidth } from '@/ui/primitives/askSpark';
import { energyView } from '@/ui/primitives/energy';
import { EnergyEdge } from '@/ui/primitives/energyEdge';
import { SkeletonSheen } from '@/ui/primitives/SkeletonSheen';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';
import { useObjectModelDownload } from '@/ui/projects/catalogue-flow/useObjectModelDownload';
import { ASK_SET_GRID_COPY } from '@/ui/projects/askSetGridCopy';
import { askSetProgress, askSetTileRuns, canKeepSetTile, countAskSetOutcomes, isReadySetDraft, needsSetProductChoice, type AskSetTileRun } from './askSetProgress';
import { ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS } from './askCopy';
import { BUTTON_DANGER, BUTTON_GHOST, BUTTON_GHOST_WRAPPING, BUTTON_ICON, BUTTON_SEGMENT, SEGMENT_TRACK } from '@/ui/primitives/buttonStyles';
import { FIELD_CLASS } from '@/ui/primitives/textFieldClass';
import { ASK_HEADER_ICON_CLASS } from './AskHeader';
import { AskTip } from './AskTip';
import { AskSetEnginePhotoChoice, type AskSetEnginePhoto } from './AskSetEnginePhotoChoice';
import { ASK_SET_COMPARE_COPY, ASK_SET_COPY, ASK_SET_HEADER_COPY } from './askSetCopy';
import { ASK_SET_UNDO_ALL_COPY as UNDO_ALL_COPY } from './askSetKeepAllBatch';
import { AskSetFirstThree, AskSetFirstThreeActions } from './AskSetFirstThree';
import { photoPointFromClick, type PhotoPoint } from './photoPointFromClick';
import { FIRST_THREE_COPY } from './pickFirstThree';
import { ASK_SET_REVIEW_COPY as COPY, POINT_FIX_MISS_COPY, askSetEngineWords, isSendableToEngine, wayWithoutEngine } from './askSetReviewCopy';
import { ASK_SET_PROJECT_LOOK_COPY as LOOK_COPY } from './askSetProjectLookCopy';
import type { AskSetProjectLookOffer } from './askSetToProjectLook';
import { ASK_SET_TILE_CONTROL_SELECTOR } from './askSetTileKeys';
import {
  ASK_SET_GRID_ESTIMATED_HEIGHT,
  ASK_SET_GRID_GAP,
  ASK_SET_GRID_INLINE_GAP,
  askSetGridColumns,
  askSetRowScrollTarget,
  askSetGridRowHeight,
  buildAskSetGridLayout,
  computeAskSetGridRange,
  observeAskSetResize,
  shouldWindowAskSetGrid,
  type AskSetGridViewport,
} from './askSetGridWindow';
import { useAskSetReviewLeave } from './useAskSetReviewLeave';
import type {
  AskSetInspectionView,
  AskSetResolvedScope,
  AskSetSessionView,
  AskSetTileView,
} from './useAskSetController';
import { DialogEmptyState } from '@/ui/primitives/dialogParts';

/** In Ask's column the cost strip is capped and scrolls; a send card opening in it would hide its own Send and Cancel. */
const scrollStripToEnd = (card: HTMLElement | null) => {
  const strip = card?.closest<HTMLElement>('[data-ask-set-engine-cost]');
  if (strip) strip.scrollTop = strip.scrollHeight;
};

export interface AskSetEngineCostSummary {
  readonly connectionState: EngineConnectionState;
  readonly perPhotoCostMicros: number | null;
  readonly spendingLimitMicros: number | null;
  /** `photoId` is the project photo the person chose here for the request; without it the opener settles which one. */
  readonly onOpenEngine: (words: string, photoId?: string) => void;
  /** Read on the press: true when the opener cannot tell which one of several photos the request is for. */
  readonly needsPhotoChoice?: () => boolean;
  readonly recipients?: string;
  readonly sharePreviews?: boolean;
  readonly imageServiceEnabled?: boolean;
  readonly consentKey?: string;
}

export interface AskSetReviewSurfaceProps {
  readonly view: AskSetSessionView;
  readonly engineCost?: AskSetEngineCostSummary | null;
  /** Renders inside the active Ask sheet instead of portalling into the inert canvas behind it. */
  readonly inline?: boolean;
  /** Given where the person took this set off the project's grid to go through it here: puts it back there. */
  readonly onShowOnGrid?: (() => void) | null;
  readonly onToggleChecked: (tileId: string, checked: boolean) => void;
  readonly onKeepTile: (tileId: string) => void;
  readonly onKeepAll: () => void;
  /** The answers to the first three of a large set; the review shows those photos while `view.sample.three` is set. */
  readonly onGoOn?: () => void;
  readonly onChangeWish?: () => void;
  readonly onStopFirstThree?: () => void;
  readonly onUndoAll?: () => void;
  readonly onToggleSkipTile: (tileId: string) => void;
  /** Sends a photo the engine stopped on back to the engine queue. */
  readonly onRetryTile?: (tileId: string) => void;
  /** Queues a scene photo, which pointing cannot fix, for the image engine. */
  readonly onSendTileToEngine?: (tileId: string) => void;
  readonly onUndoTile: (tileId: string) => void;
  readonly onInspectTile100: (tileId: string) => void;
  /** Redo a needs-check tile's cutout from a point in its source photo, normalized 0–1. */
  readonly onFixTileAtPoint?: (tileId: string, point: { readonly x: number; readonly y: number }) => void;
  readonly onCloseInspection: () => void;
  readonly onChangeScope: (scope: AskSetResolvedScope) => void;
  readonly onChangeFidelity: (fidelity: SnapshotFidelity) => void;
  readonly onStop: () => void;
  /** `press`: the person's Continue on a stopped spending limit, for what is left of it. */
  readonly onStartEngine?: (consentKey: string, press?: AskSetEngineContinue) => void;
  readonly onAuthorizeEngineWholePhoto?: (tileId: string, question: NonNullable<AskSetTileView['engineWholePhotoQuestion']>) => void;
  readonly onAnswerEngineQuestion?: (tileId: string, question: NonNullable<AskSetTileView['engineQuestion']>, answer: string) => void;
  readonly onEnginePreviewPresented?: (tileId: string, url: string, candidateId: string) => void;
  readonly onClose: () => void;
  /** A group sent to the image engine: while set, it is the set's only engine approval and its own prompt is not drawn. */
  readonly groupCard?: ReactNode;
  /** Queued tiles held back by a running group while waiting their turn (shown as Waiting without Skip / Include). */
  readonly waitingTurnTileIds?: ReadonlySet<string>;
  /** Dispatched tiles of a stopped group run that ended without a result or failure. */
  readonly stoppedWithEngineTileIds?: ReadonlySet<string>;
  /** Un-dispatched tiles of a stopped group run that were never sent to the image engine. */
  readonly notSentTileIds?: ReadonlySet<string>;
  /** True while the governing group run is locked, even when no queued tiles are waiting their turn. */
  readonly groupLocked?: boolean;
  /** Opens the project's Looks dialog; the line shown after Save as Look offers it as "Looks…". */
  readonly onOpenProjectLooks?: (projectId: string) => void;
}

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Stopped status and 100% inspection — Group status copy, photo point helpers, and modal 100% InspectionOverlay.
//   2. Tile card                          — Memoized SetTileCard with preview, engine questions, and tile actions.
//   3. Virtualized tile grid              — Windowed AskSetTileGrid with row measurement and scroll focus recovery.
//   4. Review surface                     — AskSetReviewSurface portal host, engine bar, compare view, and inspection restore.
// Search for "── N." to jump. Readers that parse this file as text: src/ui/automation/agentRun/generalImage/GeneralImageTaskHost.wholePhoto.test.tsx, src/ui/automation/portalKeymapBoundary.contract.test.ts.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Stopped status and 100% inspection ────────────────────────────────────

/**
 * Header status line shared by the review surface and AskSetRuntime. After a group run stops, active queued tiles
 * belonging to the stopped run read as stopped / not sent instead of waiting for the image engine; in every other
 * state this delegates unchanged to `askSetProgress`.
 */
export function askSetStoppedGroupStatus(
  view: StatusView,
  modelDownload: ObjectModelDownload | null = null,
  stoppedWithEngineTileIds?: ReadonlySet<string>,
  notSentTileIds?: ReadonlySet<string>,
): string {
  return stoppedGroupStatus(view, modelDownload, stoppedWithEngineTileIds, notSentTileIds).line;
}

type StatusView = Pick<AskSetSessionView, 'preparing' | 'keepingAll' | 'keepProgress' | 'undoingAll' | 'undoProgress' | 'engineRunning' | 'engineStarted' | 'tiles'>;

/**
 * The review header's line: the counts form shortened to its three most urgent parts, with the full line kept as
 * `full` for the tip and for screen readers. Any other line (preparing, keeping, waiting) shows whole.
 */
export function askSetHeaderStatus(view: StatusView, modelDownload: ObjectModelDownload | null,
  stoppedWithEngineTileIds?: ReadonlySet<string>, notSentTileIds?: ReadonlySet<string>): { readonly line: string; readonly full: string } {
  const { line, stopped, notSent } = stoppedGroupStatus(view, modelDownload, stoppedWithEngineTileIds, notSentTileIds);
  const counts = countAskSetOutcomes(view.tiles);
  return COPY.isOutcomeCounts(line, counts) ? { line: COPY.headerCounts(counts, stopped, notSent), full: line } : { line, full: line };
}

/** The status line, and how many photos it counts as still with the image engine (stopped and not-sent ones excluded). */
function stoppedGroupStatus(
  view: StatusView,
  modelDownload: ObjectModelDownload | null,
  stoppedWithEngineTileIds?: ReadonlySet<string>,
  notSentTileIds?: ReadonlySet<string>,
): { readonly line: string; readonly withEngine: number; readonly stopped: number; readonly notSent: number } {
  const counts = countAskSetOutcomes(view.tiles);
  const delegated = () => ({ line: askSetProgress(view, modelDownload), withEngine: counts.withEngine, stopped: 0, notSent: 0 });
  const hasStoppedOrNotSent = Boolean(stoppedWithEngineTileIds?.size || notSentTileIds?.size);
  if (!hasStoppedOrNotSent || view.preparing || view.keepingAll || view.undoingAll || view.engineRunning) {
    return delegated();
  }
  if (counts.drafts === 0) return delegated();
  let stoppedWithEngine = 0;
  let notSent = 0;
  for (const tile of view.tiles) {
    if (tile.status !== 'needs-engine' || tile.skipped || tile.engineTaskOpen) continue;
    if (stoppedWithEngineTileIds?.has(tile.id)) stoppedWithEngine += 1;
    else if (notSentTileIds?.has(tile.id)) notSent += 1;
  }
  if (stoppedWithEngine === 0 && notSent === 0) return delegated();
  const remainingEngine = Math.max(0, counts.withEngine - stoppedWithEngine - notSent);
  const engineBusy = Boolean(view.engineStarted)
    && view.tiles.some(tile => tile.status === 'needs-engine' && !tile.skipped && tile.engineTaskOpen);
  return { line: COPY.stoppedEngineCounts(counts, stoppedWithEngine, notSent, remainingEngine, engineBusy), withEngine: remainingEngine, stopped: stoppedWithEngine, notSent };
}

/** The project grid's working light (`ProjectGridTile`); the run reports no per-photo fraction, so it travels. */
const SET_TILE_WORKING_ENERGY = energyView('working');

/**
 * Matches `GENERAL_IMAGE_LAYER_PROGRAM_COPY.stoppedDraftRetained` (`src/lib/automation/generalImage/layerProgramCopy.ts`)
 * by value so `agent-ask-set` does not add a cross-chunk runtime import into `agent-pixel-math`.
 */
const STOPPED_DRAFT_RETAINED_NOTE = 'The task stopped. The previous draft is ready to keep.';

function CompareUnavailable() {
  return <p role="status" className="p-4 text-[12px] text-secondary">{ASK_SET_COMPARE_COPY.loadFailed}</p>;
}

// Compare and its set measurements download on the first switch to Compare, not with the review.
const AskSetCompareView = lazy(() => import('./AskSetCompareView').catch(() => ({ default: CompareUnavailable })));
const AskSetProjectLookSave = retryableSurface(() => import('./AskSetProjectLookSave'), LOOK_COPY.title, 'dialog', { widthClass: 'w-[min(920px,calc(100vw-32px))]', rows: 6 });

type ReviewMode = 'results' | 'compare';

/** Kept, with a tick that draws itself once when `draw` is set. The word carries the state. */
function KeptBadge({ draw }: Readonly<{ draw: boolean }>) {
  return <span data-ask-set-kept={draw ? 'drawn' : 'settled'} className="inline-flex shrink-0 items-center gap-1 rounded bg-ask-muted px-1.5 py-0.5 text-[11px] font-medium leading-4 text-primary">
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={askGlyphStrokeWidth(12)} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d={ASK_BARE_TICK_PATH} pathLength={1} className={draw ? 'mo-tick' : undefined} />
    </svg>
    {COPY.keptBadge}
  </span>;
}

/** A needs-check draft on a plain backdrop whose cutout a point can redo: ready, not skipped, and not busy. */
function canPointFix(tile: AskSetTileView | undefined): boolean {
  return Boolean(
    tile && tile.pointRepairable && tile.status === 'ready' && tile.matteConfidence === 'low' && !tile.skipped && tile.busyAction === null,
  );
}

function subjectReviewLabel(tile: AskSetTileView): string | null {
  if (tile.subjectReview === 'scene-photo') return COPY.scenePhotoBadge;
  if (tile.subjectReview === 'choose-product') return COPY.chooseProductBadge;
  if (tile.subjectReview === 'check-edges' || tile.matteConfidence === 'low') return COPY.needsCheckBadge;
  return null;
}

/** A failed Keep or Undo leaves one of these notes; the row has no note line, so such a photo keeps the full tile. */
const COMPACT_ROW_FAILURE_NOTES: ReadonlySet<string> = new Set([
  COPY.noteSaveFailed, COPY.noteUndoFailed, COPY.noteCapacityFull, ...Object.values(POINT_FIX_MISS_COPY), COPY.engineBatchUnavailable,
  COPY.noteLayersLeftOut, ASK_SET_COPY.changed, ...Object.values(PROJECT_PHOTO_TAB_COPY),
]);
/** Every refused Undo ("Not undone: …", including the project revert's link-changed note) starts with this. */
const UNDO_REFUSED_PREFIX = 'Not undone:';

/**
 * True for a photo the hub's one-column review draws as a 56 px row: a plain ready draft or a kept photo. Every row
 * that needs the person (a badge, a question, an error, the engine), an image engine result (kept only by its own
 * Keep) and a smaller-version draft (never in the header's bulk Keep) keeps the full tile and its own controls.
 */
function isCompactSetRow(tile: AskSetTileView): boolean {
  if (tile.engineDraft || tile.skipped || tile.isReferenceSource || tile.noChange || tile.smallerVersionAvailable) return false;
  if ((tile.keepNote && tile.keepNote === tile.note) || COMPACT_ROW_FAILURE_NOTES.has(tile.note) || tile.note.startsWith(UNDO_REFUSED_PREFIX)) return false;
  if (tile.engineQuestion || tile.engineWholePhotoQuestion || !tile.afterUrl) return false;
  if (tile.status === 'kept') return true;
  return tile.status === 'ready' && !needsSetProductChoice(tile) && subjectReviewLabel(tile) === null;
}

/** The 100% view's 28 px icon controls; a refused browse step goes flat and muted via `.btn` while keeping focus. */
const INSPECT_ICON_CLASS = `${ASK_HEADER_ICON_CLASS}`;
/** Segments of the Top/Center/Bottom jump strip: 24 px buttons in a 2 px track match the header's 28 px height. */
const INSPECT_SEGMENT_CLASS = `${BUTTON_SEGMENT} w-6 !px-0`;
/** Matches the draft bar's Before toggle: ghost at rest, tinted while pressed. */
const INSPECT_BEFORE_CLASS = `${BUTTON_GHOST_WRAPPING} aria-pressed:bg-accent-surface-strong aria-pressed:text-primary aria-pressed:hover:bg-accent-surface-strong`;

/** The photo after `index` (wrapping, never `index` itself) that the 100% view can open and still offers Keep. */
function nextToKeep(tiles: readonly AskSetTileView[], index: number): AskSetTileView | undefined {
  const ordered = [...tiles.slice(index + 1), ...tiles.slice(0, Math.max(0, index))];
  return ordered.find(tile => Boolean(tile.beforeUrl) && isReadySetDraft(tile));
}

function InspectionOverlay({
  inspection,
  disabled,
  onClose,
  tiles,
  onInspect,
  onKeepTile,
  onPointFix,
}: {
  readonly tiles: readonly AskSetTileView[];
  readonly disabled: boolean;
  readonly onInspect: (tileId: string) => void;
  readonly onKeepTile: (tileId: string) => void;
  readonly onPointFix?: (tileId: string, point: PhotoPoint) => void;
  readonly inspection: AskSetInspectionView;
  readonly onClose: () => void;
}) {
  const headingId = useId();
  const overlayRef = useRef<HTMLElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const [beforeSelected, setShowingBefore] = useState(false);
  const [beforeHeld, setBeforeHeld] = useState(false);
  const beforePress = useBeforePress({ showing: beforeSelected, onChange: setShowingBefore });
  const [loadedImageKey, setLoadedImageKey] = useState<string | null>(null);
  const pan = useScrollViewportPan(scrollRef, !inspection.loading);
  const index = tiles.findIndex(tile => tile.id === inspection.tileId);
  const tile = index >= 0 ? tiles[index] : undefined;
  const showingBefore = !inspection.afterUrl || beforeSelected || beforeHeld;
  useEffect(() => {
    if (!beforeHeld) return undefined;
    const onKeyUp = (event: globalThis.KeyboardEvent) => {
      if (!askKeyEndsBefore(event.key)) return;
      setBeforeHeld(false);
    };
    const onBlur = () => setBeforeHeld(false);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('blur', onBlur);
    };
  }, [beforeHeld]);
  const reviewLabel = tile ? subjectReviewLabel(tile) : null;
  const activeUrl = showingBefore ? inspection.beforeUrl : inspection.afterUrl;
  const activeImageKey = activeUrl ? `${inspection.tileId}:${showingBefore ? 'before' : 'after'}:${activeUrl}` : null;
  useEffect(() => {
    const img = imageRef.current;
    if (activeImageKey && img?.complete && img.naturalWidth > 0) setLoadedImageKey(activeImageKey);
  }, [activeImageKey]);
  const beforeLoaded = Boolean(showingBefore && activeImageKey && loadedImageKey === activeImageKey);
  const needsCheck = Boolean(!disabled && onPointFix && tile?.pointRepairable && tile.status === 'ready' && tile.matteConfidence === 'low' && !tile.skipped);
  const pointable = !disabled && Boolean(onPointFix) && canPointFix(tile) && beforeLoaded && !inspection.loading;
  // Once a point fixes this tile's cutout, show the new After rather than leaving the person on Before.
  const checkRef = useRef({ tileId: inspection.tileId, needsCheck });
  const fixed = tile?.matteConfidence === 'high';
  useEffect(() => {
    const previous = checkRef.current;
    if (previous.tileId === inspection.tileId && previous.needsCheck && fixed) setShowingBefore(false);
    checkRef.current = { tileId: inspection.tileId, needsCheck };
  }, [fixed, inspection.tileId, needsCheck]);
  const previous = tiles.slice(0, index).reverse().find(tile => Boolean(tile.beforeUrl && (tile.status === 'ready' || tile.status === 'kept')));
  const next = tiles.slice(index + 1).find(tile => Boolean(tile.beforeUrl && (tile.status === 'ready' || tile.status === 'kept')));
  useEffect(() => { focusUnlessTyping(scrollRef.current, {}); }, []);
  // A transient photo opening behind the view, or a Keep button that leaves once it has run, can drop focus to
  // <body>; the section's K, H, arrow and Escape keys then go nowhere. Take focus back only from <body>, never from
  // a control the person moved to.
  const reclaimDroppedFocus = useCallback(() => {
    const overlay = overlayRef.current;
    const active = overlay?.ownerDocument.activeElement ?? null;
    if (overlay?.isConnected && (active === null || active === overlay.ownerDocument.body)) overlay.focus({ preventScroll: true });
  }, []);
  useEffect(() => { reclaimDroppedFocus(); }, [reclaimDroppedFocus, inspection.tileId, inspection.loading, tile?.busyAction, tile?.status]);
  // Keep runs on the tile: its outcome note is also said here, or a failed Keep from this view only greys the button.
  const keepWatchRef = useRef({ tileId: inspection.tileId, keeping: false, fromView: false });
  // The photo whose Keep this view's button or K started; Keep All or a grid Keep of the same photo never moves the view.
  const keepPressedRef = useRef<string | null>(null);
  const keepFromView = useCallback((tileId: string) => { keepPressedRef.current = tileId; onKeepTile(tileId); }, [onKeepTile]);
  const [keepFailedTileId, setKeepFailedTileId] = useState<string | null>(null);
  /** How many times Keep has moved this view on to the next photo. */
  const [movedOn, setMovedOn] = useState(0);
  useEffect(() => {
    const watched = keepWatchRef.current;
    const keeping = tile?.busyAction === 'keeping';
    const started = keeping && !(watched.tileId === inspection.tileId && watched.keeping);
    const fromView = started ? !disabled && keepPressedRef.current === inspection.tileId
      : keeping && watched.tileId === inspection.tileId && watched.fromView;
    if (started || watched.tileId !== inspection.tileId) keepPressedRef.current = null;
    keepWatchRef.current = { tileId: inspection.tileId, keeping, fromView };
    if (keeping || tile?.status === 'kept') setKeepFailedTileId(null);
    else if (watched.tileId === inspection.tileId && watched.keeping && tile?.note) setKeepFailedTileId(inspection.tileId);
    // Only a Keep seen running on this photo moves on: a photo opened already kept stays put, and a failed Keep
    // stays on the photo with its note. The step opens the next photo still to keep (wrapping) or closes the view.
    if (watched.tileId === inspection.tileId && watched.keeping && watched.fromView && !keeping && tile?.status === 'kept') {
      const target = nextToKeep(tiles, index);
      if (target) { setMovedOn(count => count + 1); onInspect(target.id); } else onClose();
    }
  }, [inspection.tileId, tile?.busyAction, tile?.status, tile?.note, tiles, index, onInspect, onClose, disabled]);
  // The review row below already says the tile's note for an edge or subject check; never say it twice.
  const reviewRowSaysNote = Boolean(reviewLabel && !tile?.skipped && (!needsCheck || tile?.busyAction === 'fixing'));
  const keepNote = keepFailedTileId === inspection.tileId && tile?.status !== 'kept' && !reviewRowSaysNote ? tile?.note ?? null : null;
  // Framing can change the canvas, so Before and After are inspected at their own dimensions.
  const imageWidth = showingBefore ? inspection.beforeWidth ?? inspection.width : inspection.width;
  const imageHeight = showingBefore ? inspection.beforeHeight ?? inspection.height : inspection.height;

  const jumpToRegion = useCallback((vertical: 'top' | 'center' | 'bottom') => {
    const el = scrollRef.current;
    if (!el || imageWidth <= 0 || imageHeight <= 0) return;
    const region = (showingBefore ? inspection.beforeRegion : inspection.afterRegion) ?? { x: 0.5, top: 0.05, bottom: 0.95 };
    const targetX = Math.max(0, imageWidth * region.x - el.clientWidth / 2);
    const targetY =
      vertical === 'top'
        ? Math.max(0, imageHeight * region.top - el.clientHeight / 2)
        : vertical === 'bottom'
          ? Math.max(0, imageHeight * region.bottom - el.clientHeight / 2)
          : Math.max(0, imageHeight * ((region.top + region.bottom) / 2) - el.clientHeight / 2);
    el.scrollTo({ left: targetX, top: targetY });
  }, [imageWidth, imageHeight, inspection.beforeRegion, inspection.afterRegion, showingBefore]);

  const jumpRef = useRef(jumpToRegion);
  jumpRef.current = jumpToRegion;
  useEffect(() => {
    if (!inspection.loading && imageWidth > 0) {
      jumpRef.current('center');
    }
  }, [inspection.loading, imageWidth, inspection.tileId, showingBefore]);

  const previousRefused = inspection.loading || !previous;
  const nextRefused = inspection.loading || !next;
  const keepLabel = tile?.smallerVersionAvailable ? COPY.keepSmallerVersion : COPY.keepOne;
  const showKeep = Boolean(
    tile
    && !inspection.loading
    && !inspection.error
    && inspection.afterUrl
    && inspection.draftUrl === tile.afterUrl
    && !tile.noChange
    && isReadySetDraft(tile)
    && (tile.busyAction === null || tile.busyAction === 'keeping'),
  );

  // Keep moves on to the next photo by itself, so its Keep arrives under the same press: the second click of a double
  // click, or a second K, must not keep a photo nobody has looked at. Browsing with the arrows holds nothing.
  const keepHeld = useHeldAfterSwap(showKeep ? `keep-after-${movedOn}` : null);
  const keepRefused = disabled || !tile || !canKeepSetTile(tile) || showingBefore || keepHeld;
  const heading = (
    <h3 id={headingId} data-ask-set-inspection-heading="true" className="min-w-0 truncate text-[13px] font-semibold text-primary">
      {COPY.inspectHeading(inspection.ordinal, tiles.length, inspection.name)}
    </h3>
  );

  return (
    <section
      ref={overlayRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={headingId}
      data-gimpshop-focus-layer="true"
      data-ask-set-inspection="true"
      data-ask-set-inspection-ordinal={inspection.ordinal}
      tabIndex={-1}
      onBlur={event => { if (event.relatedTarget === null) requestAnimationFrame(reclaimDroppedFocus); }}
      onKeyDown={event => {
        if (trapModalTabKey(event, overlayRef.current)) return;
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault(); event.stopPropagation();
          const adjacent = event.key === 'ArrowLeft' ? previous : next;
          if (!inspection.loading && adjacent) onInspect(adjacent.id);
          return;
        }
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); return; }
        if (event.defaultPrevented) return;
        const action = askKeyAction({ key: event.key, metaKey: event.metaKey, ctrlKey: event.ctrlKey, altKey: event.altKey,
          target: event.target, isComposing: event.nativeEvent.isComposing, keyCode: event.nativeEvent.keyCode }, event.currentTarget);
        if (action === 'keep') {
          if (!showKeep || !tile) return;
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat && !keepRefused) keepFromView(tile.id);
        } else if (action === 'before') {
          if (!inspection.afterUrl) return;
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat) setBeforeHeld(true);
        }
      }}
      className="absolute inset-0 z-cover flex flex-col bg-app"
    >
      <header className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-panel px-3 py-2.5">
        {/* The photo's size lives in the heading's tip, not a chip, so the header keeps room for its controls. */}
        {inspection.width > 0 ? <AskTip content={COPY.inspectDimensions(imageWidth, imageHeight)}>{heading}</AskTip> : heading}
        <div
          role="group"
          aria-label={COPY.inspectRegions}
          className={SEGMENT_TRACK}
        >
          <AskTip content={COPY.inspectTop}><button type="button" className={INSPECT_SEGMENT_CLASS} aria-label={COPY.inspectTop}
            onClick={() => jumpToRegion('top')}><ArrowUpToLine size={16} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" /></button></AskTip>
          <AskTip content={COPY.inspectCenter}><button type="button" className={INSPECT_SEGMENT_CLASS} aria-label={COPY.inspectCenter}
            onClick={() => jumpToRegion('center')}><AlignVerticalJustifyCenter size={16} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" /></button></AskTip>
          <AskTip content={COPY.inspectBottom}><button type="button" className={INSPECT_SEGMENT_CLASS} aria-label={COPY.inspectBottom}
            onClick={() => jumpToRegion('bottom')}><ArrowDownToLine size={16} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" /></button></AskTip>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          {/* aria-disabled, not disabled: a natively disabled button drops focus to <body> while the next photo
              renders, and the section's arrow and Escape keys go with it. */}
          <AskTip content={askKeyTitle(COPY.inspectPrevious, '←')}><button type="button" className={INSPECT_ICON_CLASS}
            aria-label={COPY.inspectPrevious} aria-keyshortcuts="ArrowLeft" aria-disabled={previousRefused || undefined}
            onClick={() => { if (!previousRefused && previous) onInspect(previous.id); }}><ChevronLeft size={16} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" /></button></AskTip>
          <AskTip content={askKeyTitle(COPY.inspectNext, '→')}><button type="button" className={INSPECT_ICON_CLASS}
            aria-label={COPY.inspectNext} aria-keyshortcuts="ArrowRight" aria-disabled={nextRefused || undefined}
            onClick={() => { if (!nextRefused && next) onInspect(next.id); }}><ChevronRight size={16} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" /></button></AskTip>
          {inspection.afterUrl ? <AskTip content={askKeyTitle(beforeSelected ? BEFORE_COPY.backTip : BEFORE_COPY.tip, ASK_ARIA_KEYS.before)}><button
            type="button"
            className={INSPECT_BEFORE_CLASS}
            aria-pressed={showingBefore}
            aria-keyshortcuts={ASK_ARIA_KEYS.before}
            {...beforePress}
          >
            {COPY.beforeTag}
          </button></AskTip> : null}
          {showKeep && tile ? (
            <AskTip content={showingBefore ? COPY.inspectKeepNeedsAfter : askKeyTitle(keepLabel, 'K')}><button
              type="button"
              data-ask-set-inspection-keep="true"
              aria-keyshortcuts={ASK_ARIA_KEYS.keep}
              className={keepRefused === 'held' ? ASK_PRIMARY_CLASS : `${ASK_PRIMARY_CLASS} ${BUSY_REFUSED_CLASS}`}
              {...busyRefusal(keepRefused, () => keepFromView(tile.id))}
            >
              <SteadyLabel busy={tile.busyAction === 'keeping'} rest={keepLabel} working={COPY.keepingOne} />
            </button></AskTip>
          ) : tile && !inspection.loading && (tile.status === 'kept' || tile.skipped) ? (
            <span data-ask-set-inspection-state="true"
              className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium leading-4 ${tile.status === 'kept' ? 'bg-ask-muted text-primary' : 'bg-control-fill text-secondary'}`}>
              {tile.status === 'kept' ? COPY.keptBadge : COPY.skippedBadge}
            </span>
          ) : null}
          <AskTip content={askKeyTitle(COPY.inspectClose, 'Esc')}><button
            type="button"
            data-ask-set-inspection-close="true"
            className={ASK_CONTROL_CLASS}
            onClick={onClose}
          >
            {COPY.inspectClose}
          </button></AskTip>
        </div>
        <p aria-live="polite" data-ask-set-inspection-note="true" className="basis-full text-[11px] leading-4 text-secondary empty:hidden">
          {keepNote}
        </p>
      </header>
      {reviewLabel && !tile?.skipped && tile?.status !== 'kept' ? (
        <div role="status" data-ask-set-point-hint={needsCheck ? 'true' : undefined} className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-panel px-3 py-1.5 text-[11px] leading-4 text-secondary">
          <strong>{reviewLabel}</strong>
          <span>{!needsCheck || tile?.busyAction === 'fixing' ? tile?.note : COPY.inspectPointHint(showingBefore)}</span>
          {needsCheck && !showingBefore && tile?.busyAction !== 'fixing' ? (
            <button type="button" className={ASK_CONTROL_CLASS} onClick={() => setShowingBefore(true)}>
              {COPY.inspectShowBefore}
            </button>
          ) : null}
        </div>
      ) : null}
      <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scrollRef}
        className={`focus-ring grid min-h-0 flex-1 touch-none select-none overflow-auto bg-canvas p-4 [scrollbar-gutter:stable_both-edges] ${pointable ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'}`}
        tabIndex={0}
        role="group"
        aria-label={COPY.inspectViewport}
        onPointerDown={pan.onPointerDown} onPointerMove={pan.onPointerMove}
        onPointerUp={pan.onPointerUp} onPointerCancel={pan.onPointerCancel}
        onClick={event => {
          // A drag pans; only a still click on the Before photo points at the product.
          if (pan.consumeClick() || !pointable || !tile) return;
          const point = photoPointFromClick(imageRef.current, event.clientX, event.clientY);
          if (point) onPointFix?.(tile.id, point);
        }}
        data-ask-set-inspection-viewport="true"
      >
        {inspection.loading ? (
          <p role="status" className="place-self-center p-6 text-center text-[12px] text-on-canvas">
            {COPY.inspectLoading}
          </p>
        ) : inspection.error ? (
          <p role="status" className="place-self-center p-6 text-center text-[12px] text-on-canvas">
            {inspection.error}
          </p>
        ) : activeUrl ? (
          <img
            key={activeImageKey ?? undefined}
            ref={imageRef}
            draggable={false}
            src={activeUrl}
            onLoad={() => setLoadedImageKey(activeImageKey)}
            onError={() => setLoadedImageKey(null)}
            alt={`#${inspection.ordinal} ${inspection.name} (${showingBefore ? COPY.beforeTag : COPY.afterTag})`}
            width={imageWidth}
            height={imageHeight}
            style={{ width: `${imageWidth}px`, height: `${imageHeight}px` }}
            className="m-auto max-w-none rounded bg-white shadow"
          />
        ) : null}
      </div>
      {/* Outside the scroller, so it stays in view while the photo pans. */}
      {inspection.afterUrl && showingBefore && activeUrl && !inspection.loading && !inspection.error ? <BeforePill className="left-2 top-2" /> : null}
      </div>
    </section>
  );
}

interface SetTileCardProps {
  readonly tile: AskSetTileView;
  readonly disabled: boolean;
  /** True while the set is still preparing: its tone target can still redraw this draft. */
  readonly keepLocked: boolean;
  /** True while an engine run is dispatching: a photo queued for it can no longer leave the queue. */
  readonly queueLocked: boolean;
  /** True while a group run is holding photos back: Skip / Include are unavailable until the group stops. */
  readonly groupLocked?: boolean;
  /** True when the set's own Run with Image Engine button is rendered above the grid. */
  readonly hasRunEngineAbove?: boolean;
  /** True while a group run is holding this queued photo until a later batch (not skipped by the person). */
  readonly waitingTurn?: boolean;
  /** True when a stopped group run had already sent this photo and stopped before a result came back. */
  readonly stoppedWithEngine?: boolean;
  /** True when a stopped group run never sent this photo to the image engine. */
  readonly notSent?: boolean;
  readonly canRetry?: boolean;
  readonly canSendToEngine?: boolean;
  readonly canPointFixAction?: boolean;
  readonly canAuthorizeEngineWholePhoto?: boolean;
  readonly canAnswerEngineQuestion?: boolean;
  readonly canReportEnginePreview?: boolean;
  readonly onToggleChecked: (tileId: string, checked: boolean) => void;
  readonly onKeep: (tileId: string) => void;
  readonly onToggleSkip: (tileId: string) => void;
  readonly onRetry?: (tileId: string) => void;
  readonly onSendToEngine?: (tileId: string) => void;
  readonly onUndo: (tileId: string) => void;
  readonly onInspect100: (tileId: string) => void;
  readonly onPointFix?: (tileId: string, point: PhotoPoint) => void;
  readonly onAuthorizeEngineWholePhoto?: (tileId: string, question: NonNullable<AskSetTileView['engineWholePhotoQuestion']>) => void;
  readonly onAnswerEngineQuestion?: (tileId: string, question: NonNullable<AskSetTileView['engineQuestion']>, answer: string) => void;
  readonly onEnginePreviewPresented?: (tileId: string, url: string, candidateId: string) => void;
  readonly onHeightMeasured?: (tileId: string, height: number) => void;
  /** The hub's one-column review: a plain draft or kept photo draws as a 56 px row (`isCompactSetRow`). */
  readonly compact?: boolean;
  /** Set only while the grid is windowed, so a screen reader still hears "212 of 500". */
  readonly posInSet?: number;
  readonly setSize?: number;
}

// ── 2. Tile card ─────────────────────────────────────────────────────────────

const SetTileCard = memo(function SetTileCard({
  tile,
  disabled,
  keepLocked,
  queueLocked,
  groupLocked,
  hasRunEngineAbove,
  waitingTurn,
  stoppedWithEngine,
  notSent,
  canRetry,
  canSendToEngine,
  canPointFixAction,
  canAuthorizeEngineWholePhoto,
  canAnswerEngineQuestion,
  canReportEnginePreview,
  onToggleChecked,
  onKeep,
  onToggleSkip,
  onRetry,
  onSendToEngine,
  onUndo,
  onInspect100,
  onPointFix,
  onAuthorizeEngineWholePhoto,
  onAnswerEngineQuestion,
  onEnginePreviewPresented,
  onHeightMeasured,
  compact,
  posInSet,
  setSize,
}: SetTileCardProps) {
  const articleRef = useRef<HTMLElement>(null);
  const beforeImageRef = useRef<HTMLImageElement>(null);
  const skipLockReasonId = useId();
  // Undo arrives where Keep (or the row's tick) was, and Keep where Undo was: the second click must not reverse the first.
  const choiceHeld = useHeldAfterSwap(tile.status === 'kept' ? 'undo' : tile.status === 'ready' ? 'keep' : null);
  // A photo already kept when its tile appears shows a settled tick; only one kept while on screen draws it.
  const [openWhenShown] = useState(tile.status !== 'kept');
  const [loadedBeforeUrl, setLoadedBeforeUrl] = useState<string | null>(null);
  useEffect(() => {
    const img = beforeImageRef.current;
    if (tile.beforeUrl && img?.complete && img.naturalWidth > 0) setLoadedBeforeUrl(tile.beforeUrl);
  }, [tile.beforeUrl]);
  useEffect(() => {
    const element = articleRef.current;
    if (!element || !onHeightMeasured) return;
    return observeAskSetResize(element, entry => {
      const height = entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height;
      if (Number.isFinite(height) && height > 0) onHeightMeasured(tile.id, height);
    });
  }, [onHeightMeasured, tile.id]);
  const beforeLoaded = Boolean(tile.beforeUrl && loadedBeforeUrl === tile.beforeUrl);
  const wholePhotoQuestion = tile.engineWholePhotoQuestion;
  const engineQuestion = tile.engineQuestion;
  const engineQuestionDetail = engineQuestion?.detail?.trim() || null;
  const engineQuestionOptions = engineQuestion?.options?.filter(option => option.trim().length > 0) ?? [];
  const needsEngine = tile.status === 'needs-engine' && !tile.afterUrl;
  // The engine is making this photo now: its Before box carries the moving light until a result arrives.
  const engineWorking = needsEngine && Boolean(tile.engineTaskOpen) && !tile.skipped;
  // Pointing cannot pick a product here; the engine can try the whole request on this photo.
  const sendableToEngine = isSendableToEngine(tile) && !tile.skipped && tile.busyAction === null;
  const isWaitingTurn = Boolean(waitingTurn) && needsEngine && !tile.engineTaskOpen && !tile.skipped;
  const isStoppedWithEngine = Boolean(stoppedWithEngine) && needsEngine && !tile.engineTaskOpen && !tile.skipped;
  const isNotSent = Boolean(notSent) && needsEngine && !tile.engineTaskOpen && !tile.skipped;
  const isReadyEngineDraft = Boolean(tile.engineDraft) && tile.status === 'ready' && Boolean(tile.afterUrl)
    && !tile.skipped && !tile.engineQuestion && !tile.engineWholePhotoQuestion;
  // A photo waiting for the engine with no task open yet can be skipped before the run, and included again.
  const queuedSkippable = needsEngine && !tile.engineTaskOpen && !tile.isReferenceSource && !isWaitingTurn;
  const displayNote = isWaitingTurn
    ? COPY.noteWaitingTurn
    : isStoppedWithEngine
      ? COPY.noteStoppedWithEngine
      : isNotSent
        ? COPY.noteGroupNotSent
        : isReadyEngineDraft && tile.note === STOPPED_DRAFT_RETAINED_NOTE
          ? COPY.noteEngineDraftReady
          : needsEngine && !tile.engineTaskOpen && tile.note === COPY.noteWaitingForEngine && !hasRunEngineAbove
            ? COPY.noteNotSentYet
            : tile.note;
  const skipLockedByGroup = Boolean(groupLocked);
  const groupSkipReason = skipLockedByGroup ? (tile.skipped ? COPY.groupIncludeLocked : COPY.groupSkipLocked) : null;
  const queuedSkipReason = groupSkipReason ?? (queueLocked && tile.skipped ? COPY.engineIncludeLocked : null);
  const skipUnavailable = disabled || skipLockedByGroup || (tile.status !== 'ready' && tile.status !== 'error') || tile.busyAction !== null;
  const queuedSkipUnavailable = disabled || queueLocked || skipLockedByGroup || tile.busyAction !== null;
  const reviewLabel = !tile.skipped && tile.status !== 'kept' ? subjectReviewLabel(tile) : null;
  const originalOnly = tile.noChange || needsSetProductChoice(tile) || (tile.matteConfidence === 'low' && !tile.afterUrl);
  const keepLabel = tile.smallerVersionAvailable ? COPY.keepSmallerVersion : COPY.keepOne;
  // Ready and kept tiles show After alone at full width; Before covers it only while pointed at or while the tile
  // holds keyboard focus (not focus-within: a mouse tick would leave Before covering After; and not from the words a
  // person writes about After). Check Edges and Choose the Product stay side by side: the person clicks their Before picture.
  const onePicture = (tile.status === 'ready' || tile.status === 'kept') && !needsEngine && !originalOnly
    && reviewLabel !== COPY.needsCheckBadge && reviewLabel !== COPY.chooseProductBadge;
  const inspectButton = tile.status === 'ready' || tile.status === 'kept' ? (
    <button
      type="button"
      data-ask-set-inspect={tile.ordinal}
      aria-label={COPY.inspectPhoto(tile.ordinal, tile.name)}
      disabled={disabled}
      onClick={() => onInspect100(tile.id)}
      className="btn btn-quiet focus-ring mo-press absolute right-1 top-1 min-h-6 rounded border border-transparent bg-panel px-2 py-0.5 text-[11px] font-medium leading-4 text-primary shadow-sm transition-colors duration-150 ease-pro hover:bg-hover"
    >
      {COPY.inspect100}
    </button>
  ) : null;
  // An After picture is its own way in to the 100% view, as a compact row's thumbnail is. An original keeps the small
  // button above instead, because a click on that picture points at the product.
  const inspectPicture = inspectButton ? (
    <button
      type="button"
      data-ask-set-inspect={tile.ordinal}
      aria-label={COPY.inspectPhoto(tile.ordinal, tile.name)}
      disabled={disabled}
      onClick={() => onInspect100(tile.id)}
      className="group/inspect focus-ring absolute inset-0 cursor-zoom-in rounded disabled:cursor-default"
    >
      <span className="absolute right-1 top-1 rounded bg-panel px-2 py-0.5 text-[11px] font-medium leading-4 text-primary opacity-0 shadow-sm transition-opacity duration-150 ease-pro motion-reduce:transition-none group-hover/inspect:opacity-100 group-focus-visible/inspect:opacity-100 [@media(pointer:coarse)]:opacity-100">
        {COPY.inspect100}
      </span>
    </button>
  ) : null;
  const pointable = Boolean(canPointFixAction && onPointFix && beforeLoaded) && canPointFix(tile) && !disabled && !keepLocked;
  const cardBorder = reviewLabel ? 'border-warn-border' : 'border-transparent';

  if (compact && isCompactSetRow(tile)) {
    const ready = tile.status === 'ready';
    return (
      <article
        ref={articleRef}
        aria-posinset={posInSet}
        aria-setsize={setSize}
        data-ask-set-tile={tile.ordinal}
        data-ask-set-tile-status={tile.status}
        data-ask-set-row="compact"
        className={`group/tile flex h-14 min-w-0 items-center gap-2 rounded border ${cardBorder} bg-panel px-2 text-[12px]`}
      >
        <button
          type="button"
          data-ask-set-inspect={tile.ordinal}
          aria-label={COPY.inspectPhoto(tile.ordinal, tile.name)}
          title={COPY.inspectPhoto(tile.ordinal, tile.name)}
          disabled={disabled}
          onClick={() => onInspect100(tile.id)}
          className="focus-ring relative h-[42px] w-14 shrink-0 cursor-zoom-in overflow-hidden rounded bg-panel-raised"
        >
          <img
            key={tile.enginePreviewCandidateId}
            src={tile.afterUrl ?? undefined}
            alt=""
            decoding="async"
            onLoad={() => {
              if (canReportEnginePreview && tile.enginePreviewCandidateId && tile.afterUrl) {
                onEnginePreviewPresented?.(tile.id, tile.afterUrl, tile.enginePreviewCandidateId);
              }
            }}
            className="h-full w-full object-contain"
          />
        </button>
        <span
          data-ask-set-ordinal={tile.ordinal}
          className="inline-flex h-5 min-w-6 shrink-0 items-center justify-center rounded bg-panel-raised px-1.5 text-[11px] font-semibold tabular-nums text-primary"
        >
          #{tile.ordinal}
        </span>
        {/* The tile's note has no line here; it rides in the name's tip. */}
        <span className="min-w-0 flex-1 truncate font-medium text-primary" title={displayNote ? `${tile.name}\n${displayNote}` : tile.name}>
          {tile.name}
        </span>
        {tile.status === 'kept' ? (
          <KeptBadge draw={openWhenShown} />
        ) : null}
        {ready ? (
          <Checkbox
            label={<span className="sr-only">{COPY.includeCheckboxLabel(tile.ordinal, tile.name)}</span>}
            aria-label={COPY.includeCheckboxLabel(tile.ordinal, tile.name)}
            checked={tile.checked}
            disabled={disabled || !canKeepSetTile({ ...tile, skipped: false })}
            onChange={event => onToggleChecked(tile.id, event.currentTarget.checked)}
            rowClassName="min-h-7 shrink-0"
          />
        ) : (
          <button
            type="button"
            data-ask-set-undo={tile.ordinal}
            aria-label={`${COPY.undoOne} #${tile.ordinal} ${tile.name}`}
            disabled={disabled || !tile.canUndo || tile.busyAction !== null}
            {...busyRefusal(choiceHeld, () => onUndo(tile.id))}
            className={`${BUTTON_GHOST_WRAPPING} shrink-0`}
          >
            <SteadyLabel busy={tile.busyAction === 'undoing'} rest={COPY.undoOne} working={COPY.undoingOne} />
          </button>
        )}
        {/* No visible Keep on a row (the header keeps ticked ones), but K on a focused row still keeps it: the
            surface's key handler clicks this. `hidden` keeps it out of Tab order and out of tile stepping's focus. */}
        {ready ? (
          <button
            type="button"
            hidden
            data-ask-set-keep={tile.ordinal}
            aria-keyshortcuts={ASK_ARIA_KEYS.keep}
            aria-label={`${keepLabel} #${tile.ordinal} ${tile.name}`}
            disabled={disabled || keepLocked || !canKeepSetTile(tile)}
            {...busyRefusal(choiceHeld, () => onKeep(tile.id))}
          >
            {keepLabel}
          </button>
        ) : null}
      </article>
    );
  }

  return (
    <article
      ref={articleRef}
      aria-posinset={posInSet}
      aria-setsize={setSize}
      data-ask-set-tile={tile.ordinal}
      data-ask-set-tile-status={tile.status}
      data-ask-set-needs-check={reviewLabel ? 'true' : undefined}
      data-ask-set-subject-review={tile.subjectReview ?? undefined}
      className={`group/tile flex min-w-0 flex-col gap-2 rounded border ${cardBorder} bg-panel p-3 text-[12px]`}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        {/* One in/out control per tile: the checkbox while included, the Include button once skipped; an undone tile has none. */}
        {/* An image engine result is kept only by its own Keep, so it draws no tick that bulk Keep would ignore. */}
        {!needsEngine && !tile.isReferenceSource && tile.status !== 'kept' && tile.status !== 'undone' && !tile.skipped && !tile.engineDraft ? (
          <Checkbox
            label={<><span className="sr-only">{COPY.includeCheckboxLabel(tile.ordinal, tile.name)}</span><span aria-hidden="true" className="text-[11px] leading-4 text-secondary">{COPY.includeOne}</span></>}
            aria-label={COPY.includeCheckboxLabel(tile.ordinal, tile.name)}
            checked={tile.checked}
            disabled={disabled || !canKeepSetTile({ ...tile, skipped: false })}
            onChange={event => onToggleChecked(tile.id, event.currentTarget.checked)}
            rowClassName="min-h-7 [@media(pointer:coarse)]:min-h-11"
          />
        ) : null}
        <span
          data-ask-set-ordinal={tile.ordinal}
          className="inline-flex h-5 min-w-6 shrink-0 items-center justify-center rounded bg-panel-raised px-1.5 text-[11px] font-semibold tabular-nums text-primary"
        >
          #{tile.ordinal}
        </span>
        <span className="min-w-0 flex-1 truncate font-medium text-primary" title={tile.name}>
          {shortenName(tile.name, 24)}
        </span>
        {reviewLabel ? (
          <span className="shrink-0 rounded border border-warn-border bg-warn-surface px-1.5 py-0.5 text-[11px] font-medium leading-4 text-primary">
            {reviewLabel}
          </span>
        ) : tile.status === 'kept' ? (
          <KeptBadge draw={openWhenShown} />
        ) : tile.status === 'undone' ? (
          <span className="shrink-0 rounded bg-control-fill px-1.5 py-0.5 text-[11px] leading-4 text-secondary">
            {COPY.undoneBadge}
          </span>
        ) : tile.isReferenceSource ? (
          <span className="shrink-0 rounded bg-control-fill px-1.5 py-0.5 text-[11px] leading-4 text-secondary">
            {COPY.referenceBadge}
          </span>
        ) : isWaitingTurn ? (
          <span
            data-ask-set-waiting-turn={tile.ordinal}
            className="shrink-0 rounded bg-control-fill px-1.5 py-0.5 text-[11px] leading-4 text-secondary"
          >
            {COPY.waitingTurnBadge}
          </span>
        ) : tile.skipped ? (
          <span className="shrink-0 rounded bg-control-fill px-1.5 py-0.5 text-[11px] leading-4 text-secondary">
            {COPY.skippedBadge}
          </span>
        ) : tile.noChange ? (
          <span className="shrink-0 rounded bg-control-fill px-1.5 py-0.5 text-[11px] leading-4 text-secondary">{COPY.unchangedBadge}</span>
        ) : null}
      </div>

      {onePicture ? (
        <div className={`group/pic relative aspect-[4/3] overflow-hidden rounded bg-panel-raised ${tile.skipped ? 'opacity-60' : ''}`}>
          {tile.afterUrl ? (
            <img
              key={tile.enginePreviewCandidateId}
              src={tile.afterUrl}
              alt=""
              decoding="async"
              onLoad={() => {
                if (canReportEnginePreview && tile.enginePreviewCandidateId && tile.afterUrl) {
                  onEnginePreviewPresented?.(tile.id, tile.afterUrl, tile.enginePreviewCandidateId);
                }
              }}
              className="mo-reveal h-full w-full object-contain"
            />
          ) : tile.engineTaskOpen ? <SkeletonSheen /> : null}
          {tile.beforeUrl ? (
            <div className="pointer-events-none absolute inset-0 bg-panel-raised opacity-0 transition-opacity duration-150 ease-pro motion-reduce:transition-none group-hover/pic:opacity-100 group-has-[:focus-visible:not([data-ask-set-correction]_*)]/tile:opacity-100">
              <img
                ref={beforeImageRef}
                src={tile.beforeUrl}
                alt=""
                decoding="async"
                onLoad={() => setLoadedBeforeUrl(tile.beforeUrl)}
                onError={() => setLoadedBeforeUrl(null)}
                className="h-full w-full object-contain"
              />
              <span className="absolute bottom-1 left-1 rounded bg-panel px-1.5 py-0.5 text-[11px] font-medium leading-4 text-primary shadow-sm">
                {COPY.beforeTag}
              </span>
            </div>
          ) : null}
          {inspectPicture}
        </div>
      ) : (
      <div className={`${engineWorking ? 'relative grid grid-cols-1' : needsEngine || originalOnly ? 'grid grid-cols-1' : 'grid grid-cols-2 gap-1.5'} ${tile.skipped ? 'opacity-60' : ''}`}>
        {/* The light sits outside the picture box (which clips) and is out of grid flow, so the box neither moves nor
            loses a pixel; the grid holds only this one box while the engine works, so the two outlines match. */}
        {engineWorking ? <span aria-hidden="true" data-ask-set-working-edge={tile.ordinal} className="pointer-events-none absolute inset-0 rounded">
          <EnergyEdge view={SET_TILE_WORKING_ENERGY} size="small" ask={false} />
        </span> : null}
        <div className={`relative ${originalOnly ? 'aspect-[8/3]' : 'aspect-[4/3]'} overflow-hidden rounded bg-panel-raised`}>
          {tile.beforeUrl ? (
            <img
              ref={beforeImageRef}
              src={tile.beforeUrl}
              alt=""
              decoding="async"
              onLoad={() => setLoadedBeforeUrl(tile.beforeUrl)}
              onError={() => setLoadedBeforeUrl(null)}
              className="h-full w-full object-contain"
            />
          ) : engineWorking ? <SkeletonSheen /> : null}
          <span className="pointer-events-none absolute bottom-1 left-1 rounded bg-panel px-1.5 py-0.5 text-[11px] font-medium leading-4 text-primary shadow-sm">
            {originalOnly ? COPY.originalTag : COPY.beforeTag}
          </span>
          {pointable ? (
            <button
              type="button"
              data-ask-set-point={tile.ordinal}
              aria-label={COPY.pointFixLabel(tile.ordinal, tile.name)}
              title={COPY.pointFixLabel(tile.ordinal, tile.name)}
              onClick={event => {
                // Keyboard activation has no pointer position; the middle of the photo is the usual product spot.
                const point = event.detail === 0
                  ? { x: 0.5, y: 0.5 }
                  : photoPointFromClick(beforeImageRef.current, event.clientX, event.clientY);
                if (point) onPointFix?.(tile.id, point);
              }}
              className="focus-ring absolute inset-0 cursor-crosshair rounded"
            >
              <span className="pointer-events-none absolute left-1 top-1 rounded border border-warn-border bg-warn-surface px-1.5 py-0.5 text-[11px] font-medium leading-4 text-primary shadow-sm">
                {COPY.pointHint}
              </span>
            </button>
          ) : null}
          {originalOnly ? inspectButton : null}
        </div>
        {!needsEngine && !originalOnly ? <div className="relative aspect-[4/3] overflow-hidden rounded bg-panel-raised">
          {tile.afterUrl ? (
            <img
              key={tile.enginePreviewCandidateId}
              src={tile.afterUrl}
              alt=""
              decoding="async"
              onLoad={() => {
                if (canReportEnginePreview && tile.enginePreviewCandidateId && tile.afterUrl) {
                  onEnginePreviewPresented?.(tile.id, tile.afterUrl, tile.enginePreviewCandidateId);
                }
              }}
              className="mo-reveal h-full w-full object-contain"
            />
          ) : null}
          <span className="pointer-events-none absolute bottom-1 left-1 rounded bg-panel px-1.5 py-0.5 text-[11px] font-medium leading-4 text-primary shadow-sm">
            {COPY.afterTag}
          </span>
          {inspectPicture}
        </div> : null}
      </div>
      )}

      {displayNote ? <p
        data-ask-set-note={tile.ordinal}
        className="whitespace-normal break-words text-[11px] leading-4 text-secondary"
        title={displayNote}
      >
        {displayNote}
      </p> : null}

      {wholePhotoQuestion && canAuthorizeEngineWholePhoto && onAuthorizeEngineWholePhoto ? (
        <button type="button" className={ASK_CONTROL_CLASS} disabled={disabled || keepLocked}
          onClick={() => onAuthorizeEngineWholePhoto(tile.id, wholePhotoQuestion)}>{COPY.engineAuthorizeWhole}</button>
      ) : null}
      {engineQuestionDetail ? (
        <p
          data-ask-set-question-detail={tile.ordinal}
          className="whitespace-normal break-words text-[11px] leading-4 text-secondary"
        >
          {engineQuestionDetail}
        </p>
      ) : null}
      {engineQuestion && canAnswerEngineQuestion && onAnswerEngineQuestion ? (
        <div key={engineQuestion.intentRevision} className="grid gap-1.5">
          {engineQuestionOptions.length > 0 ? (
            <div data-ask-set-question-options={tile.ordinal} className="flex flex-wrap gap-1.5">
              {engineQuestionOptions.map((option, index) => (
                <button
                  key={`${index}:${option}`}
                  type="button"
                  disabled={disabled || keepLocked}
                  onClick={() => onAnswerEngineQuestion(tile.id, engineQuestion, option.trim())}
                  className={ASK_CONTROL_CLASS}
                >
                  {option}
                </button>
              ))}
            </div>
          ) : null}
          <form className="flex flex-wrap gap-1.5" onSubmit={event => {
            event.preventDefault();
            const answer = new FormData(event.currentTarget).get('answer');
            if (typeof answer === 'string' && answer.trim()) onAnswerEngineQuestion(tile.id, engineQuestion, answer.trim());
          }}>
            <input name="answer" aria-label={COPY.engineAnswerLabel} required maxLength={4000}
              className={FIELD_CLASS.panel + ' flex-1'} />
            <button type="submit" className={ASK_CONTROL_CLASS}>{COPY.engineSendAnswer}</button>
          </form>
        </div>
      ) : null}
      {!needsEngine ? <div className="mt-auto flex flex-wrap items-center gap-1.5 pt-0.5">
        {tile.status === 'kept' ? (
          <button
            type="button"
            data-ask-set-undo={tile.ordinal}
            aria-label={`${COPY.undoOne} #${tile.ordinal} ${tile.name}`}
            disabled={disabled || !tile.canUndo || tile.busyAction !== null}
            {...busyRefusal(choiceHeld, () => onUndo(tile.id))}
            className={BUTTON_GHOST_WRAPPING}
          >
            <SteadyLabel busy={tile.busyAction === 'undoing'} rest={COPY.undoOne} working={COPY.undoingOne} />
          </button>
        ) : tile.status === 'undone' ? null : !tile.isReferenceSource ? (
          <>
            {tile.status === 'error' ? (tile.engineRetry || tile.prepRetry) && canRetry && onRetry ? <button
              type="button"
              data-ask-set-retry={tile.ordinal}
              aria-label={tile.engineRetry ? COPY.retryLabel(tile.ordinal, tile.name) : COPY.retryPrepLabel(tile.ordinal, tile.name)}
              disabled={disabled || tile.skipped || tile.busyAction !== null}
              onClick={() => onRetry(tile.id)}
              className={ASK_CONTROL_CLASS}
            >
              {COPY.retryOne}
            </button> : null : !originalOnly && !tile.skipped ? <span
              // The header Keep keeps ticked photos, so a plain draft's own Keep shows only on hover or focus. It stays
              // mounted and enabled for K. The span carries the fade: a disabled .btn forces opacity 1.
              className={tile.engineDraft || reviewLabel || tile.busyAction !== null ? 'inline-flex' : 'inline-flex opacity-0 transition-opacity duration-150 ease-pro motion-reduce:transition-none group-hover/tile:opacity-100 group-focus-within/tile:opacity-100'}
            ><button
              type="button"
              data-ask-set-keep={tile.ordinal}
              aria-keyshortcuts={ASK_ARIA_KEYS.keep}
              aria-label={`${keepLabel} #${tile.ordinal} ${tile.name}`}
              disabled={disabled || keepLocked || !canKeepSetTile(tile)}
              {...busyRefusal(choiceHeld, () => onKeep(tile.id))}
              className={tile.engineDraft ? ASK_PRIMARY_CLASS : ASK_CONTROL_CLASS}
            >
              <SteadyLabel busy={tile.busyAction === 'keeping'} rest={keepLabel} working={COPY.keepingOne} />
            </button></span> : null}
            {sendableToEngine && canSendToEngine && onSendToEngine ? <button
              type="button"
              data-ask-set-send-engine={tile.ordinal}
              aria-label={COPY.sendToEngineLabel(tile.ordinal, tile.name)}
              disabled={disabled || keepLocked}
              onClick={() => onSendToEngine(tile.id)}
              className={BUTTON_GHOST_WRAPPING}
            >
              {COPY.sendToEngine}
            </button> : null}
            {tile.skipped ? <button
              type="button"
              data-ask-set-skip={tile.ordinal}
              aria-label={`${COPY.includeOne} #${tile.ordinal} ${tile.name}`}
              aria-describedby={groupSkipReason ? skipLockReasonId : undefined}
              // aria-disabled, not disabled: native disabled drops focus when the group locks mid-run.
              aria-disabled={skipUnavailable || undefined}
              onClick={() => { if (!skipUnavailable) onToggleSkip(tile.id); }}
              className={BUTTON_GHOST_WRAPPING}
            >
              {COPY.includeOne}
            </button> : null}
            {tile.skipped && groupSkipReason ? <span id={skipLockReasonId} className="whitespace-normal text-[11px] leading-4 text-secondary">{groupSkipReason}</span> : null}
            <AskSetTileCorrection tile={tile} />
          </>
        ) : null}
      </div> : queuedSkippable ? <div className="mt-auto flex flex-wrap items-center gap-1.5 pt-0.5">
        <button
          type="button"
          data-ask-set-skip={tile.ordinal}
          aria-label={`${tile.skipped ? COPY.includeOne : COPY.skipOne} #${tile.ordinal} ${tile.name}`}
          aria-describedby={queuedSkipReason ? skipLockReasonId : undefined}
          aria-disabled={queuedSkipUnavailable || undefined}
          onClick={() => { if (!queuedSkipUnavailable) onToggleSkip(tile.id); }}
          className={BUTTON_GHOST_WRAPPING}
        >
          {tile.skipped ? COPY.includeOne : COPY.skipOne}
        </button>
        {queuedSkipReason ? <span id={skipLockReasonId} className="whitespace-normal text-[11px] leading-4 text-secondary">{queuedSkipReason}</span> : null}
        <AskSetTileCorrection tile={tile} />
      </div> : null}
    </article>
  );
});

// ── 3. Virtualized tile grid ─────────────────────────────────────────────────

interface AskSetRunHeading { readonly run: AskSetTileRun; readonly count: number; readonly waiting: number }

/** A run's heading: its own full-width grid row, `ASK_SET_GRID_HEADING_HEIGHT` tall, which windowing counts as a row. */
function runHeading({ run, count, waiting }: AskSetRunHeading) {
  return (
    <h3 key={`run:${run}`} data-ask-set-run={run} className={`col-span-full flex h-6 min-w-0 items-end truncate text-[11px] font-semibold leading-4 ${run === 'need' ? 'text-primary' : 'text-secondary'}`}>
      {run === 'need' ? <span aria-hidden="true" className="mb-[5px] mr-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-warn" /> : null}
      {run === 'ready' ? COPY.runHeading.ready(count, waiting) : COPY.runHeading[run](count)}
    </h3>
  );
}

function AskSetTileGrid({
  scrollContainerRef,
  stepTileRef,
  tiles: photoTiles,
  inline,
  inspectedTileId,
  disabled,
  keepLocked,
  queueLocked,
  groupLocked,
  hasRunEngineAbove,
  waitingTurnTileIds,
  stoppedWithEngineTileIds,
  notSentTileIds,
  canRetry,
  canSendToEngine,
  canPointFixAction,
  canAuthorizeEngineWholePhoto,
  canAnswerEngineQuestion,
  canReportEnginePreview,
  onToggleChecked,
  onKeep,
  onToggleSkip,
  onRetry,
  onSendToEngine,
  onUndo,
  onInspect100,
  onPointFix,
  onAuthorizeEngineWholePhoto,
  onAnswerEngineQuestion,
  onEnginePreviewPresented,
}: Omit<SetTileCardProps, 'tile' | 'waitingTurn' | 'stoppedWithEngine' | 'notSent' | 'onHeightMeasured' | 'posInSet' | 'setSize'> & {
  readonly scrollContainerRef: RefObject<HTMLDivElement>;
  readonly stepTileRef?: MutableRefObject<((step: 1 | -1, target: Element) => boolean) | null>;
  readonly tiles: readonly AskSetTileView[];
  readonly inline: boolean;
  readonly inspectedTileId: string | null;
  readonly waitingTurnTileIds?: ReadonlySet<string>;
  readonly stoppedWithEngineTileIds?: ReadonlySet<string>;
  readonly notSentTileIds?: ReadonlySet<string>;
}) {
  const gridRef = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState<AskSetGridViewport | null>(null);
  const measuredHeights = useRef(new Map<string, number>());
  const [heightRevision, setHeightRevision] = useState(0);
  const prevInline = useRef(inline);
  if (prevInline.current !== inline) {
    prevInline.current = inline;
    measuredHeights.current.clear();
  }

  // Drawn in runs (need you, ready, done) with photo order kept inside each; from here on `tiles` is drawing order,
  // which windowing, `]`/`[` stepping and aria-posinset read. `#N` and the 100% view keep photo order.
  const runs = useMemo(
    () => askSetTileRuns(photoTiles, stoppedWithEngineTileIds, notSentTileIds),
    [photoTiles, stoppedWithEngineTileIds, notSentTileIds],
  );
  const tiles = useMemo(() => runs.flatMap(run => run.tiles), [runs]);
  const runLengths = useMemo(() => runs.map(run => run.tiles.length), [runs]);
  const runAt = useMemo(() => {
    const starts = new Map<number, AskSetRunHeading>();
    let start = 0;
    for (const run of runs) {
      starts.set(start, { run: run.run, count: run.tiles.length, waiting: run.tiles.filter(tile => !isReadySetDraft(tile)).length });
      start += run.tiles.length;
    }
    return starts;
  }, [runs]);
  const windowed = shouldWindowAskSetGrid(tiles.length, viewport);
  const tileIds = useMemo(() => tiles.map(tile => tile.id), [tiles]);
  const tallTileIds = useMemo(() => {
    const tall = new Set<string>();
    for (const tile of tiles) {
      if (tile.engineQuestion || tile.engineWholePhotoQuestion) tall.add(tile.id);
    }
    return tall;
  }, [tiles]);
  // Compact hub rows are estimated at their own 56 px before they measure, so a 500-photo hub list is not laid out
  // at full-tile height and scrolled past its end.
  const compactTileIds = useMemo(
    () => new Set(inline ? tiles.filter(isCompactSetRow).map(tile => tile.id) : []),
    [inline, tiles],
  );
  const layout = useMemo(
    () => (windowed && viewport
      ? buildAskSetGridLayout(tileIds, viewport.columns, ASK_SET_GRID_ESTIMATED_HEIGHT, inline ? ASK_SET_GRID_INLINE_GAP : ASK_SET_GRID_GAP, measuredHeights.current, tallTileIds, runLengths, compactTileIds)
      : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- heightRevision triggers layout recompute when tile heights measure.
    [windowed, viewport?.columns, tileIds, tallTileIds, runLengths, compactTileIds, heightRevision, inline],
  );
  const range = useMemo(
    () => (layout && viewport ? computeAskSetGridRange(layout, tiles.length, viewport.top, viewport.height) : null),
    [layout, viewport, tiles.length],
  );
  const latest = useRef({ tiles, tileIds, tallTileIds, compactTileIds, inline, viewport, layout, range });
  latest.current = { tiles, tileIds, tallTileIds, compactTileIds, inline, viewport, layout, range };

  const resolveScrollPane = useCallback((): HTMLDivElement | null => {
    return scrollContainerRef.current ?? gridRef.current?.closest<HTMLDivElement>('[data-ask-set-grid]') ?? null;
  }, [scrollContainerRef]);

  const readViewport = useCallback((): AskSetGridViewport | null => {
    const pane = resolveScrollPane();
    const grid = gridRef.current;
    if (!pane || !grid) return null;
    const width = grid.clientWidth;
    const height = pane.clientHeight;
    if (width <= 0 || height <= 0) return null;
    const paneTop = pane.getBoundingClientRect().top + pane.clientTop;
    const top = Math.round(paneTop - grid.getBoundingClientRect().top);
    const columns = askSetGridColumns(width, latest.current.inline);
    return { width, top, height, columns };
  }, [resolveScrollPane]);

  const syncViewport = useCallback((): boolean => {
    const next = readViewport();
    if (!next) {
      if (latest.current.viewport !== null) setViewport(null);
      return false;
    }
    const { viewport: current, layout: currentLayout, range: currentRange, tiles: currentTiles } = latest.current;
    if (current && currentLayout && currentRange && current.width === next.width && current.height === next.height && current.columns === next.columns) {
      const nextRange = computeAskSetGridRange(currentLayout, currentTiles.length, next.top, next.height);
      if (nextRange.startRow === currentRange.startRow && nextRange.endRow === currentRange.endRow) return false;
    }
    setViewport(next);
    return true;
  }, [readViewport]);

  useLayoutEffect(() => {
    const pane = resolveScrollPane();
    const grid = gridRef.current;
    if (!pane || !grid) return;
    syncViewport();
    const onScroll = () => { syncViewport(); };
    pane.addEventListener('scroll', onScroll, { passive: true });
    const unobserveGrid = observeAskSetResize(grid, () => { syncViewport(); });
    const unobservePane = pane !== grid ? observeAskSetResize(pane, () => { syncViewport(); }) : () => undefined;
    return () => {
      pane.removeEventListener('scroll', onScroll);
      unobserveGrid();
      unobservePane();
    };
  }, [resolveScrollPane, syncViewport]);

  useLayoutEffect(() => {
    syncViewport();
  }, [inline, syncViewport]);

  const bringTileIntoView = useCallback((id: string) => {
    const pane = resolveScrollPane();
    const grid = gridRef.current;
    const { layout: currentLayout, tiles: currentTiles } = latest.current;
    if (!pane || !grid || !currentLayout) return;
    const index = currentTiles.findIndex(tile => tile.id === id);
    if (index < 0) return;
    const paneTop = pane.getBoundingClientRect().top + pane.clientTop;
    const gridOffsetTop = Math.round(grid.getBoundingClientRect().top - paneTop + pane.scrollTop);
    const targetTop = askSetRowScrollTarget(currentLayout, index, gridOffsetTop, pane.clientHeight, pane.scrollTop, 'nearest');
    if (targetTop !== null) {
      pane.scrollTop = targetTop;
      syncViewport();
    }
  }, [resolveScrollPane, syncViewport]);

  // When 100% inspection closes after stepping to a tile outside the current window, bring that tile's row into view
  // without altering scrollTop if it is already visible.
  const prevInspectedId = useRef<string | null>(inspectedTileId);
  const pendingFocusTileId = useRef<
    | { readonly id: string; readonly mode: 'restore' }
    | { readonly id: string; readonly mode: 'step'; readonly step: 1 | -1; readonly remaining: number }
    | null
  >(null);
  const focusedTileId = useRef<string | null>(null);
  /** The focused photo while its Keep runs, with the photos that followed it then: the kept one moves to the end. */
  const keepingFocus = useRef<{ readonly id: string; readonly next: readonly string[] } | null>(null);
  useLayoutEffect(() => {
    const previous = prevInspectedId.current;
    prevInspectedId.current = inspectedTileId;
    if (!previous || inspectedTileId !== null) return;
    const doc = gridRef.current?.ownerDocument;
    if (doc && (!doc.activeElement || doc.activeElement === doc.body)) pendingFocusTileId.current = { id: previous, mode: 'restore' };
    bringTileIntoView(previous);
  }, [inspectedTileId, bringTileIntoView]);

  const handleHeightMeasured = useCallback((tileId: string, height: number) => {
    if (!Number.isFinite(height) || height <= 0) return;
    const previous = measuredHeights.current.get(tileId);
    if (previous !== undefined && Math.abs(previous - height) < 1) return;
    const { tiles: currentTiles, tileIds: currentIds, tallTileIds: currentTall, compactTileIds: currentCompact, layout: currentLayout, range: currentRange } = latest.current;
    const index = currentTiles.findIndex(tile => tile.id === tileId);
    let delta = 0;
    let aboveViewport = false;
    if (currentLayout && currentRange && index >= 0) {
      const row = currentLayout.tileRow[index]!;
      if (row < currentRange.firstVisibleRow) {
        aboveViewport = true;
        const oldRowHeight = currentLayout.offsets[row + 1]! - currentLayout.offsets[row]! - currentLayout.gap;
        measuredHeights.current.set(tileId, height);
        // The layout's own row height, so the scroll moves exactly as far as the row will.
        delta = askSetGridRowHeight(
          currentIds, currentLayout.rowStart[row]!, currentLayout.rowStart[row + 1]!, ASK_SET_GRID_ESTIMATED_HEIGHT, measuredHeights.current, currentTall, currentCompact,
        ) - oldRowHeight;
      } else {
        measuredHeights.current.set(tileId, height);
      }
    } else {
      measuredHeights.current.set(tileId, height);
    }
    if (aboveViewport && delta !== 0 && scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop += delta;
    }
    setHeightRevision(revision => revision + 1);
  }, [scrollContainerRef]);

  const stepFocus = useCallback((step: 1 | -1, target: Element, maxHops?: number): boolean => {
    const pane = resolveScrollPane();
    const grid = gridRef.current;
    const { tiles: currentTiles, layout: currentLayout } = latest.current;
    if (!pane || !grid || !currentLayout || currentTiles.length === 0) return false;
    const currentOrdinal = target.closest<HTMLElement>('[data-ask-set-tile]')?.dataset.askSetTile;
    const at = currentOrdinal !== undefined
      ? currentTiles.findIndex(tile => String(tile.ordinal) === currentOrdinal)
      : -1;
    const mountedArticles = new Map<string, HTMLElement>();
    for (const article of grid.querySelectorAll<HTMLElement>(':scope > [data-ask-set-tile]')) {
      if (article.dataset.askSetTile) mountedArticles.set(article.dataset.askSetTile, article);
    }
    const limit = maxHops ?? currentTiles.length;
    for (let offset = 1; offset <= limit; offset += 1) {
      const index = at < 0
        ? (step > 0 ? offset - 1 : currentTiles.length - offset)
        : (at + step * offset + currentTiles.length * offset) % currentTiles.length;
      const candidate = currentTiles[index];
      if (!candidate) continue;
      const article = mountedArticles.get(String(candidate.ordinal));
      const paneTop = pane.getBoundingClientRect().top + pane.clientTop;
      const gridOffsetTop = Math.round(grid.getBoundingClientRect().top - paneTop + pane.scrollTop);
      const targetTop = askSetRowScrollTarget(currentLayout, index, gridOffsetTop, pane.clientHeight, pane.scrollTop, 'nearest');
      if (article) {
        const control = article.querySelector<HTMLElement>(ASK_SET_TILE_CONTROL_SELECTOR);
        if (!control) continue;
        pendingFocusTileId.current = null;
        if (targetTop !== null) {
          pane.scrollTop = targetTop;
          syncViewport();
        }
        control.focus({ preventScroll: targetTop !== null });
        if (targetTop === null) control.scrollIntoView?.({ block: 'nearest' });
        return true;
      }
      pendingFocusTileId.current = { id: candidate.id, mode: 'step', step, remaining: limit - offset };
      if (targetTop !== null) {
        pane.scrollTop = targetTop;
        syncViewport();
      }
      return true;
    }
    return false;
  }, [resolveScrollPane, syncViewport]);

  useLayoutEffect(() => {
    if (!stepTileRef) return;
    stepTileRef.current = (step, target) => stepFocus(step, target);
    return () => {
      stepTileRef.current = null;
    };
  }, [stepTileRef, stepFocus]);

  const mountedTiles = range ? tiles.slice(range.startIndex, range.endIndex) : tiles;
  const mountedIds = new Set(mountedTiles.map(tile => tile.id));
  const firstVisibleId = range && layout ? tiles[Math.min(tiles.length - 1, layout.rowStart[range.firstVisibleRow]!)]?.id ?? null : null;
  // Focus lands on a tile's own controls: after `]`/`[` scrolls an unmounted photo into the window, after the 100%
  // view closes (on the photo it ended on), once the focused photo is kept (on the next draft), or when the focused
  // tile scrolls out of the window and unmounts (on the first visible tile), so the keyboard never drops to <body>.
  useLayoutEffect(() => {
    const grid = gridRef.current;
    if (!grid) return;
    const doc = grid.ownerDocument;
    const pending = pendingFocusTileId.current;
    if (pending?.mode === 'step') {
      const ordinal = tiles.find(tile => tile.id === pending.id)?.ordinal;
      if (ordinal === undefined) {
        pendingFocusTileId.current = null;
        return;
      }
      const article = Array.from(grid.querySelectorAll<HTMLElement>(':scope > [data-ask-set-tile]'))
        .find(element => element.dataset.askSetTile === String(ordinal));
      if (!article) return;
      pendingFocusTileId.current = null;
      const control = article.querySelector<HTMLElement>(ASK_SET_TILE_CONTROL_SELECTOR);
      if (control) {
        control.focus({ preventScroll: true });
      } else if (pending.remaining > 0) {
        stepFocus(pending.step, article, pending.remaining);
      }
      return;
    }
    if (doc.activeElement && doc.activeElement !== doc.body) {
      pendingFocusTileId.current = null;
      keepingFocus.current = null;
      return;
    }
    const held = focusedTileId.current;
    const heldAt = held === null ? -1 : tiles.findIndex(tile => tile.id === held);
    // Its Keep greyed while it runs; focus waits for the outcome rather than land on a control Enter would press.
    if (heldAt >= 0 && tiles[heldAt]!.busyAction === 'keeping') {
      keepingFocus.current ??= { id: held!, next: [...tiles.slice(heldAt + 1), ...tiles.slice(0, heldAt)].map(tile => tile.id) };
      return;
    }
    const keeping = keepingFocus.current;
    keepingFocus.current = null;
    if (keeping && heldAt >= 0 && keeping.id === held && tiles[heldAt]!.status === 'kept') {
      const nextId = keeping.next.find(id => tiles.some(tile => tile.id === id && canKeepSetTile(tile)));
      if (nextId !== undefined) {
        focusedTileId.current = nextId;
        ignoreHeldKeyUntilRelease();
        bringTileIntoView(nextId);
      }
    }
    // A tile that changed run (a Keep moves it to "done") is moved in the DOM, which drops its focus: it gets it back.
    const focused = focusedTileId.current;
    const lost = focused !== null ? (mountedIds.has(focused) ? focused : firstVisibleId) : null;
    const targetId = pending?.id ?? lost;
    if (!targetId) return;
    const ordinal = tiles.find(tile => tile.id === targetId)?.ordinal;
    const article = Array.from(grid.querySelectorAll<HTMLElement>(':scope > [data-ask-set-tile]'))
      .find(element => element.dataset.askSetTile === String(ordinal));
    if (!article) return;
    pendingFocusTileId.current = null;
    const control = article.querySelector<HTMLElement>('[data-ask-set-inspect]:not(:disabled)')
      ?? article.querySelector<HTMLElement>('button:not(:disabled), input:not(:disabled)');
    control?.focus({ preventScroll: true });
  });
  // An engine draft becomes keepable only once its preview has loaded on the page (Keep stores the candidate that was
  // presented). Unmounted engine tiles still load theirs here, exactly as every tile did before the grid was windowed.
  const presenters = range && canReportEnginePreview
    ? tiles.filter(tile => !mountedIds.has(tile.id) && tile.status === 'needs-engine' && tile.afterUrl && tile.enginePreviewCandidateId)
    : [];
  // A heading row mounted as the window's last row, with its run's tiles still below the window.
  const trailingRun = range && layout && range.endRow > range.startRow && layout.headingRow[range.endRow - 1] === 1
    ? runAt.get(layout.rowStart[range.endRow - 1]!)
    : undefined;
  const gridStyle = range && (range.paddingTop > 0 || range.paddingBottom > 0)
    ? { paddingTop: range.paddingTop || undefined, paddingBottom: range.paddingBottom || undefined }
    : undefined;

  return (<>
    <div
      ref={gridRef}
      style={gridStyle}
      className={inline ? 'grid grid-cols-1 gap-1' : 'grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-3'}
      onFocus={event => {
        const ordinal = event.target.closest<HTMLElement>('[data-ask-set-tile]')?.dataset.askSetTile;
        focusedTileId.current = latest.current.tiles.find(tile => String(tile.ordinal) === ordinal)?.id ?? null;
      }}
      onBlur={event => {
        // A tile removed while focused is disconnected by now, and a Keep that runs is greyed; only a real move away clears the memory.
        const left = event.target;
        queueMicrotask(() => { if (left.isConnected && !left.matches(':disabled') && !gridRef.current?.contains(left.ownerDocument.activeElement)) focusedTileId.current = null; });
      }}
    >
      {mountedTiles.flatMap((tile, offset) => {
        const index = (range?.startIndex ?? 0) + offset;
        // A heading draws when its own row is mounted: always unwindowed, and windowed only when the row above this
        // run's first tile row is inside the mounted range (the padding above already holds its height otherwise).
        const run = runAt.get(index);
        const heading = run && (!range || !layout || layout.tileRow[index]! - 1 >= range.startRow)
          ? runHeading(run)
          : null;
        const card = (
        <SetTileCard
          key={tile.id}
          tile={tile}
          disabled={disabled}
          keepLocked={keepLocked}
          queueLocked={queueLocked}
          groupLocked={groupLocked}
          hasRunEngineAbove={hasRunEngineAbove}
          waitingTurn={Boolean(waitingTurnTileIds?.has(tile.id))}
          stoppedWithEngine={Boolean(stoppedWithEngineTileIds?.has(tile.id))}
          notSent={Boolean(notSentTileIds?.has(tile.id))}
          canRetry={canRetry}
          canSendToEngine={canSendToEngine}
          canPointFixAction={canPointFixAction}
          canAuthorizeEngineWholePhoto={canAuthorizeEngineWholePhoto}
          canAnswerEngineQuestion={canAnswerEngineQuestion}
          canReportEnginePreview={canReportEnginePreview}
          onToggleChecked={onToggleChecked}
          onKeep={onKeep}
          onToggleSkip={onToggleSkip}
          onRetry={onRetry}
          onSendToEngine={onSendToEngine}
          onUndo={onUndo}
          onInspect100={onInspect100}
          onPointFix={onPointFix}
          onAuthorizeEngineWholePhoto={onAuthorizeEngineWholePhoto}
          onAnswerEngineQuestion={onAnswerEngineQuestion}
          onEnginePreviewPresented={onEnginePreviewPresented}
          onHeightMeasured={windowed ? handleHeightMeasured : undefined}
          compact={inline}
          posInSet={range ? range.startIndex + offset + 1 : undefined}
          setSize={range ? tiles.length : undefined}
        />
        );
        return heading ? [heading, card] : [card];
      })}
      {trailingRun ? runHeading(trailingRun) : null}
    </div>
    {presenters.length > 0 ? <div hidden aria-hidden="true" data-ask-set-preview-presenters="true">
      {presenters.map(tile => <img key={`${tile.id}:${tile.enginePreviewCandidateId}`} src={tile.afterUrl!} alt="" decoding="async"
        onLoad={() => onEnginePreviewPresented?.(tile.id, tile.afterUrl!, tile.enginePreviewCandidateId!)} />)}
    </div> : null}
  </>);
}

// ── 4. Review surface ────────────────────────────────────────────────────────

export function AskSetReviewSurface(props: AskSetReviewSurfaceProps) {
  const {
    view,
    engineCost = null,
    inline = false,
    onToggleChecked,
    onKeepTile,
    onKeepAll, onUndoAll,
    onToggleSkipTile,
    onRetryTile,
    onSendTileToEngine,
    onUndoTile,
    onInspectTile100,
    onFixTileAtPoint,
    onCloseInspection,
    onChangeScope,
    onChangeFidelity,
    onStop,
    onStartEngine,
    onAuthorizeEngineWholePhoto,
    onAnswerEngineQuestion,
    onEnginePreviewPresented,
    onClose,
    groupCard,
    waitingTurnTileIds,
    stoppedWithEngineTileIds,
    notSentTileIds,
    groupLocked: groupLockedProp,
    onOpenProjectLooks,
  } = props;
  const headingId = useId();
  const [portalHost, setPortalHost] = useState<HTMLElement | null>(null);
  const [mode, setMode] = useState<ReviewMode>('results');
  const [setupOpen, setSetupOpen] = useState(false);
  const [confirmEngine, setConfirmEngine] = useState(false);
  const [choosingPhoto, setChoosingPhoto] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [lookOffer, setLookOffer] = useState<AskSetProjectLookOffer | null>(null);
  const [savedLook, setSavedLook] = useState<{ readonly intent: AskSetSessionView['intent']; readonly name: string; readonly projectId: string } | null>(null);
  const reviewEngineButton = useRef<HTMLButtonElement>(null);
  const runEngineButton = useRef<HTMLButtonElement>(null);
  const closeCancelRef = useRef<HTMLButtonElement>(null);
  const surfaceRef = useRef<HTMLElement>(null);
  const inspectionOpenerRef = useRef<HTMLElement | null>(null);
  const wasInspectionOpenRef = useRef(false);
  const gridScrollRef = useRef<HTMLDivElement>(null);
  const stepTileRef = useRef<((step: 1 | -1, target: Element) => boolean) | null>(null);
  const savedResultsScrollTop = useRef(0);
  const toolbarFocused = useRef(false);
  // Stable tile-card dispatchers keep memo(SetTileCard) effective even when callers recreate callbacks on progress ticks.
  const tileHandlersRef = useRef({
    onToggleChecked,
    onKeepTile,
    onToggleSkipTile,
    onRetryTile,
    onSendTileToEngine,
    onUndoTile,
    onInspectTile100,
    onFixTileAtPoint,
    onAuthorizeEngineWholePhoto,
    onAnswerEngineQuestion,
    onEnginePreviewPresented,
  });
  tileHandlersRef.current = {
    onToggleChecked,
    onKeepTile,
    onToggleSkipTile,
    onRetryTile,
    onSendTileToEngine,
    onUndoTile,
    onInspectTile100,
    onFixTileAtPoint,
    onAuthorizeEngineWholePhoto,
    onAnswerEngineQuestion,
    onEnginePreviewPresented,
  };
  const handleToggleChecked = useCallback((tileId: string, checked: boolean) => tileHandlersRef.current.onToggleChecked(tileId, checked), []);
  const handleKeepTile = useCallback((tileId: string) => tileHandlersRef.current.onKeepTile(tileId), []);
  const handleToggleSkipTile = useCallback((tileId: string) => tileHandlersRef.current.onToggleSkipTile(tileId), []);
  const handleRetryTile = useCallback((tileId: string) => tileHandlersRef.current.onRetryTile?.(tileId), []);
  const handleSendTileToEngine = useCallback((tileId: string) => tileHandlersRef.current.onSendTileToEngine?.(tileId), []);
  const handleUndoTile = useCallback((tileId: string) => tileHandlersRef.current.onUndoTile(tileId), []);
  const handleInspectTile100 = useCallback((tileId: string) => {
    const active = document.activeElement;
    if (
      active instanceof HTMLElement
      && active !== document.body
      && active !== document.documentElement
      && !active.closest('[data-ask-set-inspection="true"]')
    ) {
      inspectionOpenerRef.current = active;
    }
    tileHandlersRef.current.onInspectTile100(tileId);
  }, []);
  const handleFixTileAtPoint = useCallback((tileId: string, point: PhotoPoint) => tileHandlersRef.current.onFixTileAtPoint?.(tileId, point), []);
  const handleAuthorizeEngineWholePhoto = useCallback((tileId: string, question: NonNullable<AskSetTileView['engineWholePhotoQuestion']>) => {
    tileHandlersRef.current.onAuthorizeEngineWholePhoto?.(tileId, question);
  }, []);
  const handleAnswerEngineQuestion = useCallback((tileId: string, question: NonNullable<AskSetTileView['engineQuestion']>, answer: string) => {
    tileHandlersRef.current.onAnswerEngineQuestion?.(tileId, question, answer);
  }, []);
  const handleEnginePreviewPresented = useCallback((tileId: string, url: string, candidateId: string) => {
    tileHandlersRef.current.onEnginePreviewPresented?.(tileId, url, candidateId);
  }, []);
  const modelDownload = useObjectModelDownload();
  const engineState = engineCost?.connectionState;
  const engineWords = view.intent ? askSetEngineWords(view.intent, view.tiles) : null;
  const canReviewEngine = engineState === 'connected' || engineState === 'working' || engineState === 'replay';
  // A set painted on the project grid is still live (`view.open`); only this review stands aside for the grid.
  const shown = view.open && view.onGrid !== true;
  const inspectionOpen = shown && Boolean(view.inspection);
  const checkEngine = shown && Boolean(engineWords) && engineState === 'checking';

  // Capture the opener synchronously before InspectionOverlay's child useEffect focuses the viewport.
  useLayoutEffect(() => {
    if (inspectionOpen && !wasInspectionOpenRef.current && !inspectionOpenerRef.current?.isConnected) {
      const active = document.activeElement;
      inspectionOpenerRef.current = active instanceof HTMLElement
        && active !== document.body
        && active !== document.documentElement
        && !active.closest('[data-ask-set-inspection="true"]')
        ? active
        : null;
    }
  }, [inspectionOpen]);

  // Restore in useEffect so AskSetTileGrid's layout scroll-and-focus pass finishes first when a
  // virtualized row mounts on close; otherwise focus falls back to the captured opener or surface.
  useEffect(() => {
    if (!inspectionOpen && wasInspectionOpenRef.current) {
      const opener = inspectionOpenerRef.current;
      inspectionOpenerRef.current = null;
      const active = document.activeElement;
      const focusLost = active === null || active === document.body || active === document.documentElement;
      if (shown && focusLost) {
        const canRestore = opener !== null
          && opener.isConnected
          && !opener.matches(':disabled')
          && !opener.closest('[hidden], [inert], [aria-hidden="true"]');
        (canRestore ? opener : surfaceRef.current)?.focus({ preventScroll: true });
      }
    }
    wasInspectionOpenRef.current = inspectionOpen;
  }, [inspectionOpen, shown]);

  // Keep, Stop and Done share one seat, so pressing one removes it and drops focus to <body>, where the review's keys
  // do not reach. The review itself takes focus, never the button that replaced it: a second press must not run Stop.
  useLayoutEffect(() => {
    if (!toolbarFocused.current || !shown || inspectionOpen) return;
    const active = document.activeElement;
    if (active !== null && active !== document.body) return;
    toolbarFocused.current = false;
    surfaceRef.current?.focus({ preventScroll: true });
  });

  useEffect(() => {
    if (checkEngine) void generalImageConnection.discover();
  }, [checkEngine]);

  useEffect(() => {
    if (!setupOpen || !canReviewEngine) return;
    if (document.activeElement === document.body) reviewEngineButton.current?.focus();
    setSetupOpen(false);
  }, [setupOpen, canReviewEngine]);

  useEffect(() => {
    if (!shown || inline || typeof document === 'undefined') {
      setPortalHost(null);
      return;
    }
    const host = document.getElementById('canvas-workspace');
    setPortalHost(host && !host.closest('[inert], [hidden], [aria-hidden="true"]') ? host : null);
  }, [inline, shown]);

  useEffect(() => {
    if (lookOffer && (!shown || !lookOffer.isCurrent())) setLookOffer(null);
  }, [lookOffer, shown, view]);

  useEffect(() => {
    if (confirmClose && !shown) setConfirmClose(false);
  }, [confirmClose, shown]);

  useLayoutEffect(() => {
    if (mode === 'results' && gridScrollRef.current && savedResultsScrollTop.current > 0) {
      gridScrollRef.current.scrollTop = savedResultsScrollTop.current;
    }
  }, [mode]);

  const counts = shown && view.intent ? countAskSetOutcomes(view.tiles) : null;
  // The scope menu appears only when there is a real choice. The current scope always counts as one,
  // whatever its flag says, so a person on a scope that has gone away can still leave it.
  const scopeChoices = [view.hasProject || view.scope === 'project', view.hasSelection || view.scope === 'selection',
    view.hasMultipleTabs || view.scope === 'tabs'].filter(Boolean).length;
  const awaitingEngineDrafts = Boolean(counts && counts.drafts === 0 && view.tiles.some(tile => tile.status === 'needs-engine' && !tile.skipped));
  const showScopeSelect = scopeChoices >= 2;
  const showFidelitySelect = !awaitingEngineDrafts && view.scope !== 'tabs';
  const busy = view.keepingAll || Boolean(view.undoingAll);
  const showProjectLook = Boolean(view.projectLook && !view.preparing && !busy);
  const hasReviewOptions = showScopeSelect || showFidelitySelect;
  // In Ask's column the header is one row: Save as Look… moves to the Options popover's last row, so the popover
  // exists whenever that button does, even with no select to show.
  const lookInOptions = inline && showProjectLook;
  const showOptions = hasReviewOptions || lookInOptions;

  useEffect(() => {
    if (optionsOpen && (!shown || inspectionOpen || confirmClose || !showOptions)) setOptionsOpen(false);
  }, [optionsOpen, shown, inspectionOpen, confirmClose, showOptions]);

  const escapeRef = useRef<(() => void) | null>(null);
  const leave = useAskSetReviewLeave({ shown, surface: surfaceRef, escape: escapeRef, onClose });
  const keepAllCount = counts?.eligible ?? 0;
  // Stopped and not-sent photos wait for the engine, so withEngine already counts them. No unkept draft may remain
  // (ticked or not, image engine results included), or Done would read as finished over photos still to keep.
  const allKept = counts !== null && keepAllCount === 0 && counts.drafts === 0 && counts.kept > 0 && counts.waitingOnAnswer + counts.edgeChecks
    + counts.subjectChoices + counts.scenes + counts.unavailable + counts.withEngine === 0;
  const stopShown = view.preparing || busy || view.engineRunning || view.engineStarted && view.tiles.some(tile => tile.status === 'needs-engine' && !tile.skipped && tile.engineTaskOpen);
  // Stop, Done and Keep N share the header's last seat: a late press on Stop or Done must not keep.
  const headerHeld = useHeldAfterSwap(!counts ? null : stopShown ? 'stop' : allKept ? 'done' : 'keep');
  const undoAllHeld = useHeldAfterSwap(!counts ? null : stopShown ? 'stop' : (view.undoAllCount ?? 0) > 0 ? 'undo' : null);
  if (!shown || !view.intent || !counts) return null;

  const headerStatus = askSetHeaderStatus(view, modelDownload, stoppedWithEngineTileIds, notSentTileIds);
  const progressShare = view.undoingAll
    ? view.undoProgress && view.undoProgress.total > 0 ? view.undoProgress.done / view.undoProgress.total : null
    : view.keepingAll ? view.keepProgress && view.keepProgress.total > 0 ? view.keepProgress.done / view.keepProgress.total : null
    : view.preparing && view.tiles.length > 0 ? view.preparedCount / view.tiles.length : null;
  // The strip under the header opens with what these photos need and how, so the header only speaks the same line.
  const engineStripSays = headerStatus.full === COPY.waitingForEngine(counts.withEngine) && !groupCard && Boolean(engineWords) && !view.engineStarted;
  const waitingForTiles = view.preparing && counts.total === 0;
  const target = view.scope === 'tabs' ? ASK_SET_COPY.tabs
    : view.scope === 'selection' ? COPY.selectionTarget(view.projectName) : COPY.projectTarget(view.projectName);
  // Same order and separator as the Ask header ("8 photos · Products"), so the two lines never read in reverse.
  const scopeLine = waitingForTiles ? target
    : allKept ? ASK_SET_HEADER_COPY.kept(view.scope === 'tabs' ? '' : view.projectName ?? '', counts.kept)
    : view.scope === 'tabs' ? ASK_SET_HEADER_COPY.openTabs(counts.total)
      : view.scope === 'selection' ? ASK_SET_HEADER_COPY.selection(view.projectName ?? '', counts.total)
        : ASK_SET_HEADER_COPY.project(view.projectName ?? '', counts.total);

  // Photos queued for the engine one by one (Retry, Send to Image Engine) are the ones the estimate covers.
  // A photo whose task an earlier run left open (asking a question) is not started again, so it is not counted.
  const waitingEnginePhotos = view.tiles.filter(t => t.status === 'needs-engine' && !t.skipped && !t.engineDraft && !t.engineTaskOpen).length;
  // A set step with no photo in the engine queue yet is estimated across the included photos. Once photos are
  // queued, only waiting ones count: withdrawing the last one leaves nothing to run, not the whole set.
  const engineQueueUsed = view.tiles.some(t => t.status === 'needs-engine');
  const activeEnginePhotos = waitingEnginePhotos || (engineQueueUsed ? 0 : Math.max(1, view.tiles.filter(t => !t.skipped).length));
  const nothingToRun = activeEnginePhotos === 0;
  const totalEngineMicros =
    engineWords && !nothingToRun && engineCost?.perPhotoCostMicros !== null && engineCost?.perPhotoCostMicros !== undefined
      ? engineCost.perPhotoCostMicros * activeEnginePhotos
      : null;
  const formattedEngineCost = totalEngineMicros !== null ? generalImageMoney(totalEngineMicros) : null;
  const engineStatus = engineState ? ENGINE_CONNECTION_STATES[engineState] : null;
  const groupLocked = Boolean(groupLockedProp || (waitingTurnTileIds && waitingTurnTileIds.size > 0));
  const unkeptEngineDraftCount = view.tiles.filter(
    tile => tile.engineDraft && (tile.status === 'ready' || tile.status === 'needs-engine'),
  ).length;
  const engineSending = Boolean(
    view.engineRunning
    || groupLocked
    || (view.engineStarted && view.tiles.some(tile => tile.status === 'needs-engine' && !tile.skipped && tile.engineTaskOpen))
    || view.tiles.some(tile => tile.engineQuestion || tile.engineWholePhotoQuestion),
  );
  const engineWorkAtRisk = engineSending || unkeptEngineDraftCount > 0;
  const requestClose = () => {
    if (busy) return;
    if (engineWorkAtRisk) setConfirmClose(true);
    else leave();
  };
  // A stopped spending limit sends nothing: Continue, for what is left of it, stands in for the ordinary send until the
  // person confirms other limits, which is the ordinary send again.
  const engineBlock = askSetEngineBlock(view.engineSpend);
  const blockGoverns = engineBlock !== null && view.engineSpend?.consentKey === engineCost?.consentKey;
  const engineLimitMicros = blockGoverns ? engineBlock.leftMicros
    : view.engineSpend?.earlierMicros && view.engineSpend.consentKey === engineCost?.consentKey ? view.engineSpend.allowanceMicros : engineCost?.spendingLimitMicros ?? null;
  const overEngineBudget = totalEngineMicros !== null && engineLimitMicros !== null && totalEngineMicros > engineLimitMicros;
  const canContinueEngine = blockGoverns && !groupCard && Boolean(engineWords && canReviewEngine && onStartEngine && engineCost?.recipients && engineCost.consentKey);
  const continueShown = canContinueEngine && engineBlock.canContinue && waitingEnginePhotos > 0;
  const hasRunEngineAbove = !groupCard
    && Boolean(engineWords)
    && !view.engineStarted
    && !nothingToRun
    && !blockGoverns
    && Boolean(engineCost && canReviewEngine && onStartEngine && engineCost.spendingLimitMicros !== null && engineCost.recipients && engineCost.consentKey);

  const confirmShown = !groupCard && confirmEngine && Boolean(engineCost?.recipients) && engineCost?.spendingLimitMicros !== null && (!blockGoverns || continueShown)
    && ((Boolean(engineWords) && !view.engineStarted) || Boolean(view.engineSpend) || Boolean(view.engineSpendUnavailable));
  const cancelConfirmEngine = () => {
    setConfirmEngine(false);
    (runEngineButton.current ?? surfaceRef.current)?.focus({ preventScroll: true });
  };

  // What the open button would send for: the queued photos, or the included ones while none is queued.
  const enginePhotos: readonly AskSetEnginePhoto[] = view.tiles
    .filter(t => !t.skipped && (!engineQueueUsed || t.status === 'needs-engine' && !t.engineDraft && !t.engineTaskOpen))
    .flatMap(t => t.projectRefId ? [{ refId: t.projectRefId, name: t.name, ordinal: t.ordinal }] : []);
  const choosingShown = choosingPhoto && !groupCard && Boolean(engineWords) && !view.engineStarted && !nothingToRun
    && canReviewEngine && !hasRunEngineAbove && !view.preparing && !busy && enginePhotos.length > 0;
  const openEngineFor = (words: string, photoId?: string) => { setChoosingPhoto(false); if (photoId === undefined) engineCost?.onOpenEngine(words); else engineCost?.onOpenEngine(words, photoId); };
  const pressOpenEngine = (words: string) => {
    if (choosingShown || !engineCost?.needsPhotoChoice?.() || enginePhotos.length === 0) openEngineFor(words);
    else if (enginePhotos.length === 1) openEngineFor(words, enginePhotos[0]!.refId);
    else setChoosingPhoto(true);
  };
  const cancelChoosingPhoto = () => {
    setChoosingPhoto(false);
    (reviewEngineButton.current ?? surfaceRef.current)?.focus({ preventScroll: true });
  };

  // Esc backs out of an open send confirmation or photo choice first; it never closes the review from under it.
  const escapeReview = () => {
    if (view.inspection || confirmClose || optionsOpen || busy) return;
    // The key may still be down when focus lands on the opener, where its repeats would clear or stop something else.
    ignoreHeldKeyUntilRelease();
    if (confirmShown) cancelConfirmEngine();
    else if (choosingShown) cancelChoosingPhoto();
    // Closing drops the drafts, and Escape is often only a way out of the box: it asks first. Close Review says what it does.
    else if (counts.drafts > 0) setConfirmClose(true);
    else requestClose();
  };
  escapeRef.current = escapeReview;

  const three = view.sample?.three;
  const surface = (
    <section
      ref={surfaceRef}
      tabIndex={-1}
      aria-labelledby={headingId}
      data-automation-workspace-host="true"
      data-ask-set-review="true"
      data-ask-set-first-ms={view.firstPreviewMs !== null ? String(view.firstPreviewMs) : ''}
      data-ask-set-ready-ms={view.allPreviewsMs !== null ? String(view.allPreviewsMs) : ''}
      onKeyDown={event => {
        if (event.defaultPrevented || view.inspection || confirmClose || optionsOpen) return;
        const action = askKeyAction({ key: event.key, metaKey: event.metaKey, ctrlKey: event.ctrlKey, altKey: event.altKey,
          target: event.target, isComposing: event.nativeEvent.isComposing, keyCode: event.nativeEvent.keyCode }, event.currentTarget);
        if ((action === 'next' || action === 'previous') && event.target instanceof Element) {
          if (stepTileRef.current?.(action === 'next' ? 1 : -1, event.target)) {
            event.preventDefault();
            event.stopPropagation();
          }
          return;
        }
        if (busy) return;
        if (action === 'keep' && event.target instanceof Element) {
          const keep = event.target.closest<HTMLButtonElement>('[data-ask-set-keep-all]')
            ?? event.target.closest('[data-ask-set-tile]')?.querySelector<HTMLButtonElement>('[data-ask-set-keep]');
          if (!keep) return;
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat && !keep.disabled) keep.click();
        } else if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          escapeReview();
        }
      }}
      onPointerDown={event => event.stopPropagation()}
      onPointerMove={event => event.stopPropagation()}
      onWheel={event => event.stopPropagation()}
      className={
        portalHost
          ? 'pointer-events-auto absolute inset-0 z-cover flex min-h-0 flex-col overflow-hidden bg-app text-primary'
          : 'flex min-h-0 flex-1 flex-col overflow-hidden rounded border border-border bg-app text-primary'
      }
    >
      <header className="relative flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-border bg-panel px-3 py-2">
        <div className={inline ? 'min-w-0 flex-1' : 'min-w-[min(220px,100%)] flex-1'}>
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <h2 id={headingId} className="text-[13px] font-semibold text-primary">{three ? FIRST_THREE_COPY.title(view.tiles.length, view.sample!.total) : COPY.title}</h2>
            {three ? null : <p className="min-w-0 break-words text-[12px] text-secondary" data-ask-set-target="true"
              data-ask-set-photo-count={waitingForTiles ? undefined : 'true'}>{scopeLine}</p>}
          </div>
          {three ? <p role="status" className="mt-0.5 text-[11px] leading-4 text-secondary">{FIRST_THREE_COPY.chosen}</p> : headerStatus.line === headerStatus.full && !engineStripSays
            ? <p role="status" className="mt-0.5 text-[11px] leading-4 text-secondary">{headerStatus.full}</p>
            : !headerStatus.line || allKept || engineStripSays
              // The scope line above already says "12 kept", and an empty set has nothing to count: spoken only.
              ? <p role="status" className="sr-only">{headerStatus.full}</p>
              : (
              <AskTip content={headerStatus.full} side="bottom">
                <p role="status" data-ask-set-status-short="true" className="mt-0.5 text-[11px] leading-4 text-secondary">
                  <span aria-hidden="true">{headerStatus.line}</span><span className="sr-only">{headerStatus.full}</span>
                </p>
              </AskTip>
            )}
          {view.toneReviewLine ? <p className="text-[11px] leading-4 text-secondary">{view.toneReviewLine}</p> : null}
          {/* Keep flattens while One layer is chosen, so the warning stays in sight with Options closed. */}
          {showFidelitySelect && view.fidelity === 'flattened'
            ? <p data-ask-set-flatten-note="true" className="text-[11px] leading-4 text-secondary">{ASK_SET_COPY.renderedHeaderNote}</p> : null}
        </div>

        {three ? null : <div data-ask-set-toolbar="true"
          onFocus={() => { toolbarFocused.current = true; }}
          onBlur={event => {
            // A button removed or greyed while focused leaves focus on <body>; only a real move away clears the memory.
            const left = event.target;
            queueMicrotask(() => { if (left.isConnected && !left.matches(':disabled')) toolbarFocused.current = false; });
          }}
          className="ml-auto flex min-w-0 max-w-full flex-wrap items-center justify-end gap-1.5">
          {!inline && view.tiles.length > 0 && !awaitingEngineDrafts && !view.tiles.some(tile => tile.engineDraft) ? <div role="group" aria-label={ASK_SET_COMPARE_COPY.modeLabel} data-ask-set-mode={mode} className={SEGMENT_TRACK}>
            {(['results', 'compare'] as const).map(option => (
              <button
                key={option}
                type="button"
                aria-pressed={mode === option}
                onClick={() => {
                  if (mode === 'results' && option !== 'results' && gridScrollRef.current) {
                    savedResultsScrollTop.current = gridScrollRef.current.scrollTop;
                  }
                  setMode(option);
                }}
                className={BUTTON_SEGMENT}
              >
                {ASK_SET_COMPARE_COPY[option]}
              </button>
            ))}
          </div> : null}

          {/* The next step after reviewing a set sits in the header, left of Options, not as the popover's last row. In Ask's column it is the popover's last row instead. */}
          {showProjectLook && !lookInOptions ? (
            <button
              type="button"
              className={BUTTON_GHOST}
              onClick={() => {
                setOptionsOpen(false);
                if (view.projectLook?.isCurrent()) setLookOffer(view.projectLook);
              }}
            >
              {LOOK_COPY.action}
            </button>
          ) : null}

          {props.onShowOnGrid ? <button type="button" data-ask-set-show-on-grid="true" className={BUTTON_ICON} aria-label={ASK_SET_DOUBT_COPY.onGrid} title={ASK_SET_DOUBT_COPY.onGridMeaning} onClick={props.onShowOnGrid}><LayoutGrid aria-hidden="true" className="h-3.5 w-3.5" /></button> : null}
          {showOptions ? (
            <Popover.Root open={optionsOpen} onOpenChange={setOptionsOpen}>
              <Popover.Trigger asChild>
                <button type="button" data-ask-set-options="true" className={BUTTON_GHOST}>
                  {COPY.reviewOptions}
                </button>
              </Popover.Trigger>
              <Popover.Portal>
                <Popover.Content
                  align="end"
                  sideOffset={6}
                  collisionPadding={12}
                  aria-label={COPY.reviewOptions}
                  data-automation-workspace-host="true"
                  data-ask-set-options-popover="true"
                  className="z-dialog grid max-h-[var(--radix-popover-content-available-height)] w-64 max-w-[calc(100vw-24px)] gap-3 overflow-y-auto overscroll-contain rounded-floating border border-hairline bg-elevated p-3 text-[12px] text-primary shadow-floating data-[state=open]:animate-pop-in data-[state=closed]:animate-pop-out"
                >
                  {showScopeSelect ? (
                    <div className="grid gap-1">
                      <span className="text-[11px] font-medium text-secondary">{ASK_SET_COPY.targets}</span>
                      <Select
                        className="w-full [@media(pointer:coarse)]:min-h-11"
                        contentClassName="!z-over-dialog"
                        label={ASK_SET_COPY.targets}
                        value={view.scope}
                        disabled={view.preparing || busy}
                        onChange={value => onChangeScope(value as AskSetResolvedScope)}
                        options={[
                          { value: 'project', label: ASK_SET_COPY.project, disabled: !view.hasProject },
                          { value: 'selection', label: ASK_SET_COPY.selection, disabled: !view.hasSelection },
                          { value: 'tabs', label: ASK_SET_COPY.tabs, disabled: !view.hasMultipleTabs && view.scope !== 'tabs' },
                        ]}
                      />
                    </div>
                  ) : null}

                  {showFidelitySelect ? (
                    <div className="grid gap-1">
                      <span className="text-[11px] font-medium text-secondary">{ASK_SET_COPY.fidelity}</span>
                      <Select
                        className="w-full [@media(pointer:coarse)]:min-h-11"
                        contentClassName="!z-over-dialog"
                        label={ASK_SET_COPY.fidelity}
                        describedBy={`${headingId}-fidelity`}
                        value={view.fidelity}
                        disabled={busy}
                        onChange={value => onChangeFidelity(value as SnapshotFidelity)}
                        options={[{ value: 'editable', label: ASK_SET_COPY.editable }, { value: 'flattened', label: ASK_SET_COPY.rendered }]}
                      />
                      <p id={`${headingId}-fidelity`} className="text-[11px] leading-4 text-secondary">{ASK_SET_COPY.renderedMeaning}</p>
                    </div>
                  ) : null}

                  {lookInOptions ? (
                    <button
                      type="button"
                      className={`${BUTTON_GHOST} w-full`}
                      onClick={() => {
                        setOptionsOpen(false);
                        if (view.projectLook?.isCurrent()) setLookOffer(view.projectLook);
                      }}
                    >
                      {LOOK_COPY.action}
                    </button>
                  ) : null}
                </Popover.Content>
              </Popover.Portal>
            </Popover.Root>
          ) : null}

          {!stopShown && (view.undoAllCount ?? 0) > 0 && onUndoAll ? <button type="button" data-ask-set-undo-all="true" title={UNDO_ALL_COPY.undoAllMeaning(view.undoAllCount!)} {...busyRefusal(undoAllHeld, onUndoAll)} className={BUTTON_GHOST}>{UNDO_ALL_COPY.undoAll}</button> : null}
          {stopShown ? <button type="button" className={ASK_CONTROL_CLASS} onClick={onStop}>{COPY.stopPreparing}</button>
            : allKept ? <button type="button" onClick={requestClose} className={ASK_PRIMARY_CLASS}>{COPY.done}</button>
            : (
            <AskTip content={ASK_SET_GRID_COPY.keepAllMeaning(keepAllCount)}>
              {/* The span carries the tip: a disabled button gets no pointer events, so its reason never showed. */}
              <span className="inline-flex">
                <button
                  type="button"
                  data-ask-set-keep-all="true"
                  aria-keyshortcuts={ASK_ARIA_KEYS.keep}
                  aria-describedby={`${headingId}-keep-meaning`}
                  disabled={keepAllCount === 0}
                  {...busyRefusal(headerHeld, onKeepAll)}
                  className={`${ASK_PRIMARY_CLASS} disabled:pointer-events-none`}
                >
                  {COPY.keepAll(keepAllCount)}
                </button>
                <span id={`${headingId}-keep-meaning`} hidden>{ASK_SET_GRID_COPY.keepAllMeaning(keepAllCount)}</span>
              </span>
            </AskTip>
          )}

          <AskTip content={COPY.closeSurface}>
            <button
              type="button"
              data-ask-set-close="true"
              aria-label={COPY.closeSurface}
              disabled={busy}
              onClick={requestClose}
              className={ASK_HEADER_ICON_CLASS}
            >
              <X size={16} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
            </button>
          </AskTip>
        </div>}
        {progressShare !== null ? (
          <div data-ask-set-progress="true" className="pointer-events-none absolute inset-x-0 -bottom-px h-0.5 overflow-hidden bg-input" aria-hidden="true">
            <ProgressFill percent={progressShare * 100} tone="bg-ask" />
          </div>
        ) : null}
      </header>

      {view.storageNotice ? <p role="status" data-ask-set-storage-notice="true" className="shrink-0 border-b border-border bg-panel px-3 py-2 text-[12px] text-primary">{view.storageNotice}</p> : null}
      {savedLook?.intent === view.intent ? <div data-ask-set-saved-look="true" className="flex shrink-0 items-center gap-2 border-b border-border bg-panel px-3 py-1.5">
        <p role="status" className="min-w-0 flex-1 text-[12px] text-primary">{LOOK_COPY.saved(savedLook.name)}</p>
        {onOpenProjectLooks ? <button type="button" className={`${BUTTON_GHOST} shrink-0`}
          onClick={() => onOpenProjectLooks(savedLook.projectId)}>{LOOK_COPY.openLooks}</button> : null}
      </div> : null}

      {/* The group card draws no frame of its own; this strip gives it the fill, rule and inset the other strips have,
          over the canvas and in Ask's column alike. It is not the cost strip, which doubled them. The first result is
          judged on the card itself, so it may take all the room above the grid, and scrolls in it. */}
      {groupCard ? <div data-ask-set-group-strip="true" className={`shrink-0 border-b border-border bg-panel-raised px-3 py-2 empty:hidden${inline ? ' max-h-[45%] overflow-y-auto' : ''} has-[[data-group-engine-card=first-shown]]:max-h-none has-[[data-group-engine-card=first-shown]]:shrink has-[[data-group-engine-card=first-shown]]:overflow-y-auto`}>{groupCard}</div> : null}
      {/* The live spend line shows whenever there is spend; only the pre-run notice, estimate and Run need engineWords. */}
      {(!groupCard && engineWords && !view.engineStarted) || view.engineSpend || view.engineSpendUnavailable ? (
        <div
          data-ask-set-engine-cost="true"
          className={`flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-panel-raised px-3 py-2 text-[12px]${inline ? ' max-h-[45%] overflow-y-auto' : ''}`}
        >
          {!groupCard && engineWords && !view.engineStarted ? <div className="grid gap-0.5">
            <p className="text-primary">{engineStatus ? <>
              {COPY.engineNotice(engineWords)}{' '}
              {!setupOpen || canReviewEngine ? <>{engineState === 'origin-refused' ? engineStatus.label : engineStatus.sentence}{' '}</> : null}
              {COPY.engineSharing}
            </> : wayWithoutEngine(view.intent!.originalText) ?? COPY.engineUnavailableInBuild}</p>
            {canReviewEngine && !nothingToRun ? <>
              <p className="text-[11px] text-secondary">
                {formattedEngineCost === null
                  ? COPY.engineEstimateUnavailable
                  : COPY.engineCost(activeEnginePhotos, formattedEngineCost)}
              </p>
              {/* Cost and limit sit together before the choice; the open send confirmation says the limit itself, where consent is given. */}
              {engineLimitMicros !== null && !confirmShown && !blockGoverns
                ? <p className="text-[11px] text-secondary">{COPY.engineLimit(generalImageMoney(engineLimitMicros, 'left'))}</p> : null}
              {overEngineBudget ? (
                <p className="text-[11px] font-medium text-primary">{onStartEngine && engineCost?.consentKey ? COPY.engineSetOverBudget : COPY.engineOverBudget}</p>
              ) : null}
            </> : null}
          </div> : null}
          {hasRunEngineAbove ? (
            <button ref={runEngineButton} type="button" aria-expanded={confirmShown} className={ASK_CONTROL_CLASS} disabled={view.engineRunning || busy || view.preparing} onClick={() => setConfirmEngine(true)}>{COPY.runEngine}</button>
          ) : groupCard || !engineWords || view.engineStarted || nothingToRun || blockGoverns ? null : engineCost && canReviewEngine ? (
            <button
              ref={reviewEngineButton}
              type="button"
              data-ask-set-open-engine="true"
              className={ASK_CONTROL_CLASS}
              disabled={busy || view.preparing}
              aria-expanded={choosingShown ? true : undefined}
              onClick={() => { if (choosingShown) cancelChoosingPhoto(); else pressOpenEngine(engineWords); }}
            >
              {COPY.openEngineButton}
            </button>
          ) : engineStatus && engineState !== 'checking' ? (
            <button type="button" className={ASK_CONTROL_CLASS} aria-expanded={setupOpen}
              aria-controls={setupOpen ? `${headingId}-engine-setup` : undefined}
              onClick={() => setSetupOpen(open => !open)}>
              {setupOpen ? ENGINE_CONNECTION_COPY.hideSetup : ENGINE_CONNECTION_COPY.showSetup}
            </button>
          ) : null}
          {choosingShown && engineWords ? <div ref={scrollStripToEnd} className="w-full"><AskSetEnginePhotoChoice photos={enginePhotos}
            onChoose={refId => openEngineFor(engineWords, refId)} onCancel={cancelChoosingPhoto} /></div> : null}
          {engineBlock ? <AskSetEngineBlocked block={engineBlock} photos={canContinueEngine ? waitingEnginePhotos : null} open={confirmShown} buttonRef={runEngineButton}
            disabled={Boolean(view.engineRunning) || busy || view.preparing} onContinue={() => setConfirmEngine(true)} /> : null}
          {!groupCard && confirmEngine && engineCost?.recipients && engineLimitMicros !== null && (!blockGoverns || continueShown) ? <div ref={scrollStripToEnd} className="w-full grid gap-1" role="group" aria-label={COPY.runEngine}>
            <p>{COPY.engineRecipient(engineProviderNames(engineCost.recipients))}</p>
            <p>{engineCost.sharePreviews ? COPY.enginePreviewSharing : COPY.engineNoPreviewSharing}</p>
            {engineCost.imageServiceEnabled ? <p>{COPY.engineImageSharing}</p> : null}
            <p>{COPY.engineLimit(generalImageMoney(engineLimitMicros, 'left'))}</p>
            <p>{COPY.engineConcurrency}</p>
            <div className="flex gap-2"><button type="button" className={ASK_PRIMARY_CLASS} onClick={() => { setConfirmEngine(false);
              if (engineCost.consentKey && continueShown) onStartEngine?.(engineCost.consentKey, { assignmentId: view.engineSpend!.assignmentId, leftMicros: engineBlock!.leftMicros });
              else if (engineCost.consentKey) onStartEngine?.(engineCost.consentKey); }}>{COPY.confirmEngine}</button><button type="button" className={ASK_CONTROL_CLASS} onClick={cancelConfirmEngine}>{COPY.cancelEngine}</button></div>
          </div> : null}
          {view.engineSpend ? <p className="w-full" role="status">{(engineState === 'replay' ? COPY.engineSpendStandIn : COPY.engineSpend)(generalImageMoney(view.engineSpend.heldMicros + view.engineSpend.unconfirmedMicros), generalImageMoney(view.engineSpend.settledMicros + (view.engineSpend.unmatchedMicros ?? 0)), generalImageMoney(view.engineSpend.remainingMicros))}</p> : null}
          {view.engineSpend?.earlierMicros ? <p className="w-full text-[11px] text-secondary">{COPY.engineEarlierSpend(generalImageMoney(view.engineSpend.earlierMicros))}</p> : null}
          {view.engineSpendUnavailable ? <p className="w-full" role="status">{COPY.engineSpendUnavailable}</p> : null}
          {engineStatus && setupOpen && !canReviewEngine ? (
            <div className="w-full" id={`${headingId}-engine-setup`}>
              <GeneralImageConnectionStatus variant="project" setupRequest={1} />
            </div>
          ) : null}
        </div>
      ) : null}

      <div
        ref={gridScrollRef}
        data-ask-set-grid="true"
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3"
      >
        {waitingForTiles ? null : view.tiles.length === 0 ? (
          <div data-ask-set-empty="true" className="grid h-full place-content-center"><DialogEmptyState message={ASK_SET_COPY.empty} spot="photoSet" /></div>
        ) : three ? (
          <AskSetFirstThree tiles={view.tiles} three={three} disabled={busy} onToggleSkip={handleToggleSkipTile} onInspect={handleInspectTile100} />
        ) : !inline && mode === 'compare' && !awaitingEngineDrafts && !view.tiles.some(tile => tile.engineDraft) ? (
          <Suspense fallback={<p role="status" className="p-6 text-center text-[12px] text-secondary">{ASK_SET_COMPARE_COPY.loading}</p>}>
            <AskSetCompareView tiles={view.tiles} disabled={busy} onInspect={handleInspectTile100} />
          </Suspense>
        ) : (
          <AskSetTileGrid
            scrollContainerRef={gridScrollRef}
            stepTileRef={stepTileRef}
            tiles={view.tiles}
            inline={inline}
            inspectedTileId={view.inspection?.tileId ?? null}
            disabled={busy}
            keepLocked={view.preparing}
            queueLocked={Boolean(view.engineRunning)}
            groupLocked={groupLocked}
            hasRunEngineAbove={hasRunEngineAbove}
            waitingTurnTileIds={waitingTurnTileIds}
            stoppedWithEngineTileIds={stoppedWithEngineTileIds}
            notSentTileIds={notSentTileIds}
            canRetry={Boolean(onRetryTile && !view.engineRunning && !view.preparing)}
            canSendToEngine={Boolean(onSendTileToEngine && engineCost && !view.engineRunning)}
            canPointFixAction={Boolean((view.intent?.backgroundFill || view.intent?.photoFills) && onFixTileAtPoint)}
            canAuthorizeEngineWholePhoto={Boolean(onAuthorizeEngineWholePhoto)}
            canAnswerEngineQuestion={Boolean(onAnswerEngineQuestion)}
            canReportEnginePreview={Boolean(onEnginePreviewPresented)}
            onToggleChecked={handleToggleChecked}
            onKeep={handleKeepTile}
            onToggleSkip={handleToggleSkipTile}
            onRetry={handleRetryTile}
            onSendToEngine={handleSendTileToEngine}
            onUndo={handleUndoTile}
            onInspect100={handleInspectTile100}
            onPointFix={handleFixTileAtPoint}
            onAuthorizeEngineWholePhoto={handleAuthorizeEngineWholePhoto}
            onAnswerEngineQuestion={handleAnswerEngineQuestion}
            onEnginePreviewPresented={handleEnginePreviewPresented}
          />
        )}
      </div>

      {three ? <AskSetFirstThreeActions rest={three.rest} ready={view.sample?.ready === true && !busy} onGoOn={() => props.onGoOn?.()} onChangeWish={() => props.onChangeWish?.()} onStop={props.onStopFirstThree ?? onClose} /> : null}

      {view.inspection ? (
        <InspectionOverlay
          inspection={view.inspection}
          disabled={busy || view.preparing}
          tiles={view.tiles}
          onInspect={onInspectTile100}
          onKeepTile={onKeepTile}
          onPointFix={view.intent.backgroundFill || view.intent.photoFills ? onFixTileAtPoint : undefined}
          onClose={onCloseInspection}
        />
      ) : null}
    </section>
  );

  return <>
    {portalHost ? createPortal(surface, portalHost) : surface}
    {lookOffer ? <Suspense fallback={null}>
      <AskSetProjectLookSave offer={lookOffer} onClose={() => setLookOffer(null)} onSaved={name => {
        setSavedLook({ intent: view.intent, name, projectId: lookOffer.project.id });
        setLookOffer(null);
      }} />
    </Suspense> : null}
    <Dialog
      open={confirmClose}
      onOpenChange={setConfirmClose}
      title={COPY.closeGuardTitle}
      description={COPY.closeGuardBody({ sending: engineSending, unkeptCount: unkeptEngineDraftCount, draftCount: counts.drafts, keptCount: counts.kept })}
      initialFocusRef={closeCancelRef}
    >
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <button ref={closeCancelRef} type="button" className={ASK_CONTROL_CLASS}
          onClick={() => setConfirmClose(false)}>{COPY.closeGuardCancel}</button>
        <button type="button" className={BUTTON_DANGER}
          onClick={() => { setConfirmClose(false); leave(); }}>{COPY.closeGuardConfirm}</button>
      </div>
    </Dialog>
  </>;
}
