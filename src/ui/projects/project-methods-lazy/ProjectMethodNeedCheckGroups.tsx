/**
 * Collapsible reason-grouped view for look results that need a check.
 *
 * Contract: every card displays either a rendered result draft or the original's thumbnail
 * labelled "Original" (with a text fallback when no thumbnail is readable, never an empty box).
 * Group actions can prepare drafts, open scoped settings or select photos in the project grid.
 *
 * Pointer: grouping and near-miss ordering live in `./projectMethodNeedCheckModel`.
 */
import { countText } from '@/lib/shell/copyFormat';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { ChevronDown, ChevronLeft, ChevronRight, Download } from 'lucide-react';
import { queryOnlyReadPermission } from '@/automationRuntime/AutomationJobCoordinatorProvider';
import type { CapabilitySandboxFactory } from '@/lib/automation/generalImage/capability/capabilityProof';
import {
  buildCapabilitySetRasters,
  openMethodCapabilitySessions,
  resolveBrowserCapabilitySandboxFactory,
} from '@/lib/automation/generalImage/methodCapabilitySessions';
import {
  isMethodCapabilityBindingEnabled,
  KEEP_SIZE_MIN_FILL,
  type GeneralImageMethodApprovedMarginMark,
  type GeneralImageMethodCapabilityBinding,
} from '@/lib/automation/generalImage/methodRecipeTypes';
import { runLocalMethod, type LocalMethodCandidate, type LocalMethodCapabilitySessionHandle } from '@/lib/automation/generalImage/methodLocalRunner';
import { smallerLocalMethodCanvas } from '@/lib/automation/generalImage/methodLocalFraming';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { sameProjectMethodSourceHead } from '@/lib/automation/project/jobs/projectMethodPlan';
import type { ProjectMethodScope } from '@/lib/automation/project/jobs/projectMethodTypes';
import { projectMethodFixHead, type ProjectMethodFix } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import type { AnswerRun } from '@/lib/automation/project/decide';
import { takeBackSaved } from '@/ui/projects/catalogue-flow/deliveryStep';
import type { useDecide } from '@/ui/projects/decide/useDecide';
import { ChoicesFailedLine } from '@/ui/projects/remember/ChoicesFailedLine';
import { loadFixes, subscribeFixes } from '@/ui/projects/projectMethodFixes';
import { recordFix, clearFix } from '@/ui/projects/projectMethodFixRecords';
import { projectMethodPhotos } from '@/lib/automation/project/jobs/projectMethodCoverage';
import { readProjectMethodSource } from '@/lib/automation/project/jobs/projectMethodSourceReader';
import { saveTextFile } from '@/lib/export/exportFormats';
import { readCachedProjectThumbnail } from '@/lib/library/projectThumbnailCache';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useLibraryThumbnail } from '@/ui/projects/useLibraryThumbnailSource';
import { CHIP, GHOST, ICON_GHOST } from '@/ui/projects/projectButtonStyles';
import { shortenCardNames } from './projectMethodCardNames';
import { storedTextForDetails } from '@/ui/automation/jobs/storedRunReason';
import type { ProjectMethodResultRow, ProjectMethodSourceReader } from './projectMethodFlow';
import { projectMethodCheckListName } from './projectMethodCheckListName';
import { ProjectContextWhyLine } from './ProjectContextWhyLine';
import { useProjectContextNotes } from './useProjectContextNotes';
import { NEED_YOU_COPY } from '@/ui/projects/catalogue-flow/needYouCopy';
import { canPointCutoutFix, canShowNeedCheckProduct, canvasEnlargement, formatNeedCheckCsv, groupNeedCheckRows, needCheckCardDetail, needCheckDeliveryChoices, needCheckPlainBackground, needCheckStoredReason, sameLookRetryIds, splitFixedByYou, splitNeedCheckDecisions, type ProjectMethodNeedCheckGroup } from './projectMethodNeedCheckModel';
import { PROJECT_METHOD_STORAGE_RELEASE_COPY as RELEASE_COPY } from './projectMethodStorageFullCopy';
import {
  eligibleMarginTextOrdinals,
  preparePointCutoutInReview,
  scanMarginTextGroupMarks,
  type PreparedPointCutoutReview,
  type ProductCutoutPoint,
  type ScannedMarginTextMarks,
} from './projectMethodReviewResolve';
import { formatMethodResultCardMarks, PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import { PROJECT_METHOD_TEACH_STEP_COPY as TEACH_COPY } from './projectMethodTeachStepCopy';
import { BUTTON, PHOTO_EDGE, marginMarkPreviewStyle } from './projectMethodsStyles';
import { ProjectMethodMaskLegend } from './ProjectMethodMaskLegend';
import { PROJECT_METHOD_REVIEW_COPY as REVIEW_COPY } from './projectMethodReviewCopy';
import {
  buildReviewWindowLayout,
  computeReviewWindowRange,
  findReviewWindowScrollHost,
  isReviewWindowDocumentHost,
  observeReviewWindowResize,
  REVIEW_WINDOW_THRESHOLD,
  reviewRowScrollTarget,
  shouldWindowReviewSection,
  type ReviewWindowViewport,
} from './projectMethodReviewWindow';
import { useRovingResultSection } from './useRovingResultSection';
import { Checkbox } from '@/ui/primitives/Checkbox';
import { ToggleGroup } from '@/ui/primitives/ToggleGroup';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { MenuReasonTip } from '@/ui/primitives/menuParts';
import { MENU_PLACEMENT, MENU_ROW_CLASS, MENU_ROW_DIM_ALL_CLASS, MENU_SEPARATOR_CLASS, MENU_SURFACE_CLASS, REFUSED_ROW_PROPS } from '@/ui/primitives/menuStyles';
import { downscaleRgba, RgbaView, type RgbaPixels } from './RgbaView';

import { ProjectMethodGroupDecision } from './ProjectMethodGroupDecision';
import { captureGroupDecision, groupDecisionRowKey, holdFailureReason, type GroupDecisionRecord, type GroupDecisionSnapshot } from './projectMethodGroupDecisions';
import { PROJECT_METHOD_GROUP_DECISION_COPY as DECISION_COPY } from './projectMethodGroupDecisionCopy';
import { PROJECT_METHOD_CHECK_SELECTION_COPY as SELECT_COPY } from './projectMethodCheckSelectionCopy';
import { ProjectMethodStorageReportDetails } from './ProjectMethodStorageReportDetails';
import { PROJECT_METHOD_KEEP_MY_EDIT_COPY as EDITED_COPY } from './projectMethodKeepMyEditCopy';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Types and Thumbnails      — Decision types, shared classes, and the original thumbnail.
//   2. Point Cutout Picker       — Click the product to cut it out again.
//   3. Group Inputs and Helpers  — The component’s inputs, keep-size eligibility, and card focus.
//   4. Group State and Decisions — Groups, ticks, fixes, undo, stepping, and downloads.
//   5. Masks and Capabilities    — Margin scans, saved capabilities, and card mask previews.
//   6. Cards and Layout          — One photo’s card and the rendered groups.
// Search for "── N." to jump. Readers that parse this file as text: none.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Types and Thumbnails ──────────────────────────────────────────────────────────────────────

interface DecisionContext {
  readonly project: LibraryProject;
  readonly rows: readonly ProjectMethodResultRow[];
}

export interface ProjectMethodCheckDelivery extends Pick<ReturnType<typeof useDecide>, 'store' | 'read' | 'run' | 'decide'> {
  readonly scope: ProjectMethodScope | undefined;
  readonly partition: ReturnType<typeof splitNeedCheckDecisions>;
  readonly readCurrent?: () => Promise<() => DecisionContext | null>;
}

// A card sits directly on the dialog panel: the photo first, square and unframed, then its name, one Meta line and
// one action row. No raised fill, so its buttons take the panel's lifted fill instead of the raised host's inset.
const CARD = 'grid min-w-0 grid-cols-1 content-start gap-2 rounded';
// A card with a prepared result shows the pair, so it takes two columns and each side keeps a single card's width.
const PAIR_CARD = `${CARD} col-span-2`;
const FRAME = `relative flex aspect-square w-full items-center justify-center overflow-hidden rounded ${PHOTO_EDGE}`;
// Cards are about 260 px wide in the 1088 px Review body: four to a row, so a photo can be read without opening it.
const CARD_GRID = 'grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-x-2 gap-y-4';
// The frame's own label (Before, After, Original), as Review's pairs wear it: on the photo, not under it.
const FRAME_LABEL = 'pointer-events-none absolute left-2 top-2 rounded-full bg-[var(--bg-floating)] px-2 py-0.5 text-[11px] leading-4 text-secondary backdrop-blur-sm';
// About what a 260 px card shows at 12 px; names differ at their end, so the middle goes.
const CARD_NAME_MAX = 36;
const MENU_ITEM = `${MENU_ROW_CLASS} ${MENU_ROW_DIM_ALL_CLASS}`;
/** Review pins its own header above this view; this view's step row pins directly under it. */
const REVIEW_STICKY_HEADERS = '[data-project-method-run-banner], [data-project-method-review-header]';
const DRAFT_PREVIEW_EDGE = 360;
/** Bound on cached need-check draft previews so large hold groups never pin gigabytes of RGBA rasters. */
export const MAX_DRAFT_PREVIEW_CACHE = 120;
const MAX_MASK_PREVIEW_CACHE = 12;
/** Matches `CARD_GRID` (`minmax(15rem, 1fr)` with `gap-x-2` / `gap-y-4`). */
const NEED_CHECK_CARD_MIN_WIDTH = 240;
const NEED_CHECK_CARD_GAP_X = 8;
const NEED_CHECK_CARD_GAP_Y = 16;
const NEED_CHECK_CARD_ESTIMATED_HEIGHT = 340;
/** A group's action row: Show the Product where it helps, two named actions, then More. */
const GROUP_ACTIONS_SHOWN = 2;
const ENLARGE_FIXES: ReadonlySet<string> = new Set(['try-smaller-results', 'keep-own-size']);

interface GroupAction {
  readonly key: string;
  readonly label: string;
  /** `data-project-method-group-action`, where callers and tests address the action. */
  readonly action?: string;
  readonly describedBy?: string;
  readonly title?: string;
  readonly disabled: boolean;
  /** Offered but not possible yet (Teach a Step… under six photos): shown dimmed, does nothing. */
  readonly unavailable?: boolean;
  readonly run: (opener: HTMLButtonElement) => void;
}

type MaskPreviewEntry =
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly pixels: RgbaPixels; readonly hasProductOverlap: boolean }
  | { readonly status: 'unavailable' };

const defaultReadSource: ProjectMethodSourceReader = (project, id) =>
  readProjectMethodSource(project, id, { ensureReadPermission: queryOnlyReadPermission });

export function OriginalThumbnail({ photo, title, label }: {
  readonly photo: LibraryDocumentRef | undefined;
  readonly title: string;
  /** The frame's own label, on the photo: Original alone, Before in a pair. Omitted where a view switch names it. */
  readonly label?: string;
}) {
  const value = photo?.thumbnail;
  // Reuse the grid's already-cached thumbnail synchronously instead of gating behind
  // viewport IntersectionObserver inside a scrollable dialog, so cards never sit on "Preparing…".
  const cached = photo ? readCachedProjectThumbnail(photo) : null;
  const { source: stored, pending } = useLibraryThumbnail(cached ? null : value);
  const source = cached ?? stored;
  const waiting = !source && Boolean(value) && pending;
  const shape = photo?.width && photo.height ? photo.width / photo.height : null;
  return (
    <span className={FRAME}>
      {source ? (
        // Sized to the photo itself where its shape is known, so the checkerboard shows through it and never beside it.
        <img alt={title} className={!shape ? 'h-full w-full object-contain' : shape >= 1 ? 'w-full checkerboard' : 'h-full checkerboard'}
          src={source} style={shape ? { aspectRatio: shape } : undefined} />
      ) : (
        <span className="px-2 text-center text-[11px] text-secondary">
          {waiting ? COPY.processing : COPY.samplePreviewUnavailable}
        </span>
      )}
      {label ? <span aria-hidden="true" className={FRAME_LABEL}>{label}</span> : null}
    </span>
  );
}

// ── 2. Point Cutout Picker ───────────────────────────────────────────────────────────────────────

const CENTER_POINT: ProductCutoutPoint = { x: 0.5, y: 0.5 };
const POINT_STEP = 0.05;
const clampPoint = (n: number) => Math.max(0, Math.min(1, n));

function PointCutoutPicker({ title, jobId, ordinal, documentRefId, project, readSource, openCapabilitySandbox, busy, tabIndex }: {
  readonly tabIndex?: number;
  readonly title: string;
  readonly jobId: string;
  readonly ordinal: number;
  readonly documentRefId: string;
  readonly project: LibraryProject;
  readonly readSource: ProjectMethodSourceReader;
  readonly openCapabilitySandbox?: CapabilitySandboxFactory;
  readonly busy: boolean;
}) {
  const helpId = useId();
  const [point, setPoint] = useState(CENTER_POINT);
  const [state, setState] = useState<'loading' | 'unavailable' | 'pick' | 'checking' | 'held' | 'ready'>('loading');
  const [preview, setPreview] = useState<RgbaPixels | null>(null);
  const review = useRef<PreparedPointCutoutReview['retry'] | null>(null);
  const controller = useRef<AbortController | null>(null);
  const retryRunning = useRef(false);
  useEffect(() => {
    const active = new AbortController();
    controller.current = active;
    setPreview(null);
    setState('loading');
    void preparePointCutoutInReview({
      jobId, ordinal, documentRefId, project, readSource, openCapabilitySandbox,
      database: automationJobsDatabase, signal: active.signal,
    }).then(prepared => {
      if (active.signal.aborted) return;
      if (prepared) {
        setPreview(downscaleRgba(prepared.source, DRAFT_PREVIEW_EDGE));
        review.current = prepared.retry;
        setState('pick');
      } else {
        setState('unavailable');
      }
    }).catch(() => {
      if (!active.signal.aborted) setState('unavailable');
    });
    return () => {
      active.abort();
      review.current = null;
      retryRunning.current = false;
    };
  }, [documentRefId, jobId, openCapabilitySandbox, ordinal, project, readSource]);

  const canPick = !busy && (state === 'pick' || state === 'held');
  const retry = async (nextPoint: ProductCutoutPoint) => {
    const active = controller.current;
    if (!canPick || !active || !review.current || retryRunning.current) return;
    retryRunning.current = true;
    setPoint(nextPoint);
    setState('checking');
    try {
      const ready = await review.current(nextPoint, active.signal);
      if (!active.signal.aborted) setState(ready ? 'ready' : 'held');
    } catch {
      if (!active.signal.aborted) setState('held');
    } finally {
      if (!active.signal.aborted) retryRunning.current = false;
    }
  };

  return <>
    <div className={FRAME}>
      {preview ? (
        <button aria-describedby={helpId} aria-disabled={!canPick} aria-label={REVIEW_COPY.pointCutoutPicker(title)}
          className={`focus-ring group/point relative flex max-h-full max-w-full items-center justify-center ${canPick ? 'cursor-crosshair' : 'cursor-default'}`}
          onClick={event => {
            if (event.detail === 0) {
              void retry(point);
              return;
            }
            const image = event.currentTarget.querySelector('canvas')?.getBoundingClientRect();
            if (!image || !image.width || !image.height || event.clientX < image.left || event.clientX > image.right
              || event.clientY < image.top || event.clientY > image.bottom) return;
            void retry({ x: (event.clientX - image.left) / image.width, y: (event.clientY - image.top) / image.height });
          }}
          onKeyDown={event => {
            if (!canPick || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
            const dx = event.key === 'ArrowLeft' ? -POINT_STEP : event.key === 'ArrowRight' ? POINT_STEP : 0;
            const dy = event.key === 'ArrowUp' ? -POINT_STEP : event.key === 'ArrowDown' ? POINT_STEP : 0;
            if (!dx && !dy) return;
            event.preventDefault();
            setPoint(current => ({ x: clampPoint(current.x + dx), y: clampPoint(current.y + dy) }));
          }}
          tabIndex={tabIndex}
          type="button"
        >
          <span className="relative flex max-h-full max-w-full">
            <RgbaView className="max-h-full max-w-full" label={title} pixels={preview} />
            <span aria-hidden="true" className="pointer-events-none absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-black opacity-0 group-focus-visible/point:opacity-100"
              style={{ left: `${point.x * 100}%`, top: `${point.y * 100}%` }} />
          </span>
        </button>
      ) : <span className="px-2 text-center text-[11px] text-secondary" role="status">
        {state === 'loading' ? REVIEW_COPY.pointCutoutLoading : REVIEW_COPY.pointCutoutUnavailable}
      </span>}
    </div>
    {preview ? <p className="text-[11px] text-secondary" id={helpId} role="status">
      {state === 'checking' ? REVIEW_COPY.pointCutoutWorking
        : state === 'held' ? REVIEW_COPY.pointCutoutHeld
          : state === 'ready' ? REVIEW_COPY.pointCutoutReady : REVIEW_COPY.pointCutoutHelp}
    </p> : null}
  </>;
}

// ── 3. Group Inputs and Helpers ──────────────────────────────────────────────────────────────────

export interface ProjectMethodNeedCheckGroupsProps {
  readonly jobId: string;
  readonly project: LibraryProject;
  readonly rows: readonly ProjectMethodResultRow[];
  readonly terminal: boolean;
  readonly busy: boolean;
  readonly connected: boolean;
  readonly delivery?: ProjectMethodCheckDelivery;
  readonly resolvedId?: string;
  readonly lookDefinition?: GeneralImageMethodDefinition | null;
  readonly parameters?: Readonly<Record<string, number | boolean | string>>;
  readonly readCandidate?: (jobId: string, ordinal: number) => Promise<{ readonly candidate: Pick<LocalMethodCandidate, 'preview'> } | null>;
  readonly readDraftSource?: ProjectMethodSourceReader;
  readonly openCapabilitySandbox?: CapabilitySandboxFactory;
  readonly onOpenInEditor?: (documentRefId: string, opener: HTMLButtonElement) => void;
  readonly onOpenInAsk?: (documentRefId: string) => void;
  /** The card's `Fix this photo…` menu, owned by Review; it shares the card's tab stop. */
  readonly renderFixMenu?: (row: ProjectMethodResultRow, tabIndex: number) => ReactNode;
  readonly onTryGroupAgain?: (photoIds: readonly string[]) => void;
  readonly onRetryGroupSameLook?: (photoIds: readonly string[]) => void;
  readonly onRetryChangedPhoto?: (photoId: string) => void;
  readonly onSelectInProject?: (photoIds: readonly string[]) => void;
  readonly scanMarginMarks?: (project: LibraryProject, ordinals: readonly number[], signal: AbortSignal) => Promise<ScannedMarginTextMarks>;
  readonly marginMarkSetDigest?: string | null;
  readonly onLeaveOutMarginText?: (ordinals: readonly number[], marks: readonly GeneralImageMethodApprovedMarginMark[]) => void;
  readonly onFindLargerOriginals?: (rows: readonly ProjectMethodResultRow[]) => void;
  /** Opens the window where the person shows the product, on the first photo of the group and on through the rest. */
  readonly onShowProduct?: (row: ProjectMethodResultRow, among: readonly ProjectMethodResultRow[]) => void;
  readonly onKeepOwnSize?: (ordinals: readonly number[]) => void;
  readonly onTrySmallerResults?: (ordinals: readonly number[]) => void;
  readonly onTeachStep?: (group: ProjectMethodNeedCheckGroup, opener: HTMLButtonElement) => void;
  readonly onTurnOffStep?: (capabilityId: string, stepName: string) => void;
  readonly enabledCapabilityIds?: ReadonlySet<string>;
  readonly turningOffCapabilityId?: string | null;
  /** What this project's stopped runs hold and could free; the storage-full group offers it first. */
  readonly storageRelease?: ProjectMethodStorageReleaseOffer;
  /** Bumped after storage changes (such as freeing stopped runs) so an open storage report refreshes. */
  readonly storageReportRefreshKey?: string | number;
  /** Hands Review a way to focus any check card by photo id, opening its group and scrolling it into the window. */
  readonly registerReveal?: (reveal: ((documentRefId: string) => boolean) | null) => void;
}

/** A sized Free… offer. Freeing deletes stored results, so it is only ever a person's click on this exact size. */
export interface ProjectMethodStorageReleaseOffer {
  readonly bytes: number;
  readonly runs: number;
  readonly pending: boolean;
  readonly onFree: () => void;
}

function isRowKeepSizeEligible(
  row: ProjectMethodResultRow,
  lookDefinition: GeneralImageMethodDefinition | null | undefined,
  parameters: Readonly<Record<string, number | boolean | string>> | undefined,
  photoSizes: ReadonlyMap<string, { readonly width: number; readonly height: number }>,
): boolean {
  if (typeof row.failure?.keepSizeEligible === 'boolean') return row.failure.keepSizeEligible;
  if (!lookDefinition || lookDefinition.schema !== 'general-image-method-v6') return false;
  const source = row.failure?.sourceSize ?? photoSizes.get(row.documentRefId);
  if (!source || source.width < 1 || source.height < 1) return false;
  const target = lookDefinition.artifact.targetProfile;
  const frame = lookDefinition.artifact.helpers.find(h => h.op === 'frame-subject');
  let margin = 0;
  if (frame) {
    if (typeof frame.margin === 'number') {
      margin = frame.margin;
    } else {
      const paramName = frame.margin.parameter;
      const param = parameters?.[paramName]
        ?? lookDefinition.parameters.find(p => p.name === paramName)?.default;
      if (typeof param === 'number' && Number.isFinite(param)) margin = param;
    }
  }
  const bandW = Math.max(1, target.width * (1 - 2 * margin));
  const bandH = Math.max(1, target.height * (1 - 2 * margin));
  const minFill = lookDefinition.artifact.keepSizeMinFill ?? KEEP_SIZE_MIN_FILL;
  return Math.max(source.width / bandW, source.height / bandH) >= minFill;
}

export function focusProjectMethodResultCard(card: HTMLElement): void {
  const details = card.closest<HTMLDetailsElement>('details');
  if (details) details.open = true;
  card.focus({ preventScroll: true });
  card.scrollIntoView?.({ block: 'nearest' });
  keepCardInViewWhileItLoads(card);
}

const CARD_SETTLE_MS = 1000;
/** A card scrolled to before its preview is read grows once it is, past the bottom edge; follow it until the person acts. */
function keepCardInViewWhileItLoads(card: HTMLElement): void {
  if (typeof ResizeObserver === 'undefined') return;
  const view = card.ownerDocument;
  let height = card.offsetHeight;
  const observer = new ResizeObserver(() => {
    if (card.offsetHeight === height) return;
    height = card.offsetHeight;
    if (card.contains(view.activeElement)) card.scrollIntoView?.({ block: 'nearest' });
  });
  const events = ['wheel', 'pointerdown', 'keydown'] as const;
  const stop = () => {
    clearTimeout(timer);
    observer.disconnect();
    for (const name of events) view.removeEventListener(name, stop, true);
  };
  const timer = setTimeout(stop, CARD_SETTLE_MS);
  observer.observe(card);
  for (const name of events) view.addEventListener(name, stop, { capture: true, passive: true });
}

function needCheckGridColumns(containerWidth: number, pairCards: boolean): number {
  if (containerWidth <= 0) return 1;
  const tracks = Math.max(
    1,
    Math.floor((containerWidth + NEED_CHECK_CARD_GAP_X) / (NEED_CHECK_CARD_MIN_WIDTH + NEED_CHECK_CARD_GAP_X)),
  );
  return pairCards && tracks >= 2 ? Math.max(1, Math.floor(tracks / 2)) : tracks;
}

/** Pure LRU insertion for the need-check draft preview cache, bounded to `maxSize` entries. */
export interface DraftPreviewCacheState {
  readonly entries: ReadonlyMap<number, RgbaPixels | null>;
  /** Ordinals evicted while still mounted (only possible when > `maxSize` rows mount unwindowed). */
  readonly evictedWhileMounted: ReadonlySet<number>;
}

export function insertDraftPreviewCacheEntry(
  current: DraftPreviewCacheState,
  ordinal: number,
  pixels: RgbaPixels | null,
  lastTouched: ReadonlyMap<number, number>,
  mountedOrdinals: ReadonlySet<number>,
  maxSize = MAX_DRAFT_PREVIEW_CACHE,
): DraftPreviewCacheState {
  if (current.entries.has(ordinal)) return current;
  const entries = new Map(current.entries);
  entries.set(ordinal, pixels);
  let nextEvicted: Set<number> | null = null;
  while (entries.size > maxSize) {
    let victim: number | undefined;
    let victimTouch = Number.POSITIVE_INFINITY;
    // Evict least-recently-used unmounted drafts first so visible cards stay warm.
    for (const key of entries.keys()) {
      if (mountedOrdinals.has(key)) continue;
      const touched = lastTouched.get(key) ?? 0;
      if (touched < victimTouch) {
        victim = key;
        victimTouch = touched;
      }
    }
    if (victim === undefined) {
      for (const key of entries.keys()) {
        const touched = lastTouched.get(key) ?? 0;
        if (touched < victimTouch) {
          victim = key;
          victimTouch = touched;
        }
      }
    }
    if (victim === undefined) break;
    entries.delete(victim);
    if (mountedOrdinals.has(victim)) {
      nextEvicted ??= new Set(current.evictedWhileMounted);
      nextEvicted.add(victim);
    }
  }
  return { entries, evictedWhileMounted: nextEvicted ?? current.evictedWhileMounted };
}

export function pruneDraftCacheEvictedWhileMounted(
  current: DraftPreviewCacheState,
  mountedOrdinals: ReadonlySet<number>,
): DraftPreviewCacheState {
  if (current.evictedWhileMounted.size === 0) return current;
  let changed = false;
  const nextEvicted = new Set<number>();
  for (const ordinal of current.evictedWhileMounted) {
    if (mountedOrdinals.has(ordinal)) nextEvicted.add(ordinal);
    else changed = true;
  }
  return changed ? { entries: current.entries, evictedWhileMounted: nextEvicted } : current;
}

type CheckWindowViewportState = 'unmeasured' | 'unwindowed' | ReviewWindowViewport;

function NeedCheckGroupCardList({
  groupKey,
  rows,
  pairCards,
  stickyClear,
  hasMountedRovingActive,
  firstOpenMountedGroup,
  onMountedRangeChange,
  registerReveal,
  renderRow,
}: {
  readonly groupKey: string;
  readonly rows: readonly ProjectMethodResultRow[];
  readonly pairCards: boolean;
  readonly stickyClear: number;
  readonly hasMountedRovingActive: boolean;
  readonly firstOpenMountedGroup: boolean;
  readonly onMountedRangeChange: (groupKey: string, startIndex: number, endIndex: number) => void;
  readonly registerReveal: (groupKey: string, reveal: ((ordinal: number) => boolean) | null) => void;
  readonly renderRow: (
    row: ProjectMethodResultRow,
    rowIndex: number,
    position: { readonly posInSet: number; readonly setSize: number } | undefined,
    fallbackTabbable: boolean,
  ) => ReactNode;
}) {
  const ulRef = useRef<HTMLUListElement>(null);
  const [viewportState, setViewportState] = useState<CheckWindowViewportState>(() =>
    rows.length > REVIEW_WINDOW_THRESHOLD ? 'unmeasured' : 'unwindowed',
  );
  const measuredHeights = useRef(new Map<number, number>());
  const [heightRevision, setHeightRevision] = useState(0);
  const focusedRefId = useRef<string | null>(null);
  const prevPairCards = useRef(pairCards);
  if (prevPairCards.current !== pairCards) {
    prevPairCards.current = pairCards;
    measuredHeights.current.clear();
  }

  const waitingInitialMeasure = rows.length > REVIEW_WINDOW_THRESHOLD && viewportState === 'unmeasured';
  const viewport = typeof viewportState === 'object' ? viewportState : null;
  const windowed = shouldWindowReviewSection(rows.length, viewport);
  const ordinals = useMemo(() => rows.map(row => row.ordinal), [rows]);
  const layout = useMemo(
    () => (windowed && viewport
      ? buildReviewWindowLayout(ordinals, viewport.columns, NEED_CHECK_CARD_ESTIMATED_HEIGHT, NEED_CHECK_CARD_GAP_Y, measuredHeights.current)
      : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- heightRevision triggers layout recompute when card heights measure.
    [windowed, viewport?.columns, ordinals, heightRevision],
  );
  const range = useMemo(
    () => (layout && viewport ? computeReviewWindowRange(layout, rows.length, viewport.top, viewport.height) : null),
    [layout, viewport, rows.length],
  );
  const latest = useRef({ rows, pairCards, viewportState, viewport, layout, range, stickyClear });
  latest.current = { rows, pairCards, viewportState, viewport, layout, range, stickyClear };

  const readViewport = useCallback((): ReviewWindowViewport | null => {
    const ul = ulRef.current;
    if (!ul) return null;
    const scrollHost = findReviewWindowScrollHost(ul);
    if (!scrollHost) return null;
    const width = ul.clientWidth;
    const height = isReviewWindowDocumentHost(scrollHost) ? window.innerHeight : scrollHost.clientHeight;
    if (width <= 0 || height <= 0) return null;
    const hostTop = isReviewWindowDocumentHost(scrollHost) ? 0 : scrollHost.getBoundingClientRect().top + scrollHost.clientTop;
    const top = Math.round(hostTop - ul.getBoundingClientRect().top);
    const columns = needCheckGridColumns(width, latest.current.pairCards);
    return { width, top, height, columns };
  }, []);

  const syncViewport = useCallback((): boolean => {
    const next = readViewport();
    const { viewportState: currentState, viewport: current, layout: currentLayout, range: currentRange, rows: currentRows } = latest.current;
    if (!next) {
      if (currentState !== 'unwindowed') setViewportState('unwindowed');
      return false;
    }
    if (current && currentLayout && currentRange && current.width === next.width && current.height === next.height && current.columns === next.columns) {
      const nextRange = computeReviewWindowRange(currentLayout, currentRows.length, next.top, next.height);
      if (nextRange.startRow === currentRange.startRow && nextRange.endRow === currentRange.endRow) return false;
    }
    setViewportState(next);
    return true;
  }, [readViewport]);

  useLayoutEffect(() => {
    const ul = ulRef.current;
    if (!ul) return;
    const scrollHost = findReviewWindowScrollHost(ul);
    if (!scrollHost) return;
    syncViewport();
    const scrollTarget: EventTarget = isReviewWindowDocumentHost(scrollHost) ? window : scrollHost;
    const onScroll = () => { syncViewport(); };
    scrollTarget.addEventListener('scroll', onScroll, { passive: true });
    const unobserveUl = observeReviewWindowResize(ul, () => { syncViewport(); });
    const unobserveHost = scrollHost !== ul && !isReviewWindowDocumentHost(scrollHost)
      ? observeReviewWindowResize(scrollHost, () => { syncViewport(); })
      : () => undefined;
    return () => {
      scrollTarget.removeEventListener('scroll', onScroll);
      unobserveUl();
      unobserveHost();
    };
  }, [syncViewport]);

  useLayoutEffect(() => {
    syncViewport();
  }, [pairCards, rows.length, syncViewport]);

  const startIndex = waitingInitialMeasure ? 0 : (range ? range.startIndex : 0);
  const endIndex = waitingInitialMeasure ? 0 : (range ? range.endIndex : rows.length);

  const reportRange = rows.length > REVIEW_WINDOW_THRESHOLD && !waitingInitialMeasure;
  useLayoutEffect(() => {
    if (!reportRange) return;
    onMountedRangeChange(groupKey, startIndex, endIndex);
  }, [endIndex, groupKey, onMountedRangeChange, reportRange, startIndex]);

  useEffect(() => () => {
    onMountedRangeChange(groupKey, 0, 0);
  }, [groupKey, onMountedRangeChange]);

  const revealOrdinal = useCallback((ordinal: number): boolean => {
    const { rows: currentRows, layout: currentLayout, stickyClear: insetTop } = latest.current;
    const index = currentRows.findIndex(row => row.ordinal === ordinal);
    if (index < 0) return false;
    const ul = ulRef.current;
    if (!ul || !currentLayout) return false;
    const scrollHost = findReviewWindowScrollHost(ul);
    if (!scrollHost) return false;
    const docHost = isReviewWindowDocumentHost(scrollHost);
    const currentScrollTop = docHost ? window.scrollY : scrollHost.scrollTop;
    const hostTop = docHost ? 0 : scrollHost.getBoundingClientRect().top + scrollHost.clientTop;
    const viewportHeight = docHost ? window.innerHeight : scrollHost.clientHeight;
    const listTop = Math.round(ul.getBoundingClientRect().top - hostTop + currentScrollTop);
    const targetTop = reviewRowScrollTarget(currentLayout, index, listTop, viewportHeight, currentScrollTop, 'nearest', insetTop);
    if (targetTop !== null) {
      if (docHost) window.scrollTo({ top: targetTop });
      else scrollHost.scrollTop = targetTop;
    }
    syncViewport();
    return true;
  }, [syncViewport]);

  useEffect(() => {
    registerReveal(groupKey, revealOrdinal);
    return () => registerReveal(groupKey, null);
  }, [groupKey, registerReveal, revealOrdinal]);

  // Observe mounted cards when windowed so taller cards (notes, expanded details, pairs) keep scroll positions accurate.
  useEffect(() => {
    const ul = ulRef.current;
    if (!windowed || !ul) return;
    const cleanups: (() => void)[] = [];
    for (const child of Array.from(ul.children)) {
      if (!(child instanceof HTMLElement)) continue;
      const ordinalAttr = child.dataset.projectMethodCheckOrdinal;
      if (!ordinalAttr) continue;
      const ordinal = Number(ordinalAttr);
      if (!Number.isFinite(ordinal)) continue;
      cleanups.push(observeReviewWindowResize(child, entry => {
        const height = entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height;
        if (!Number.isFinite(height) || height <= 0) return;
        const previous = measuredHeights.current.get(ordinal);
        if (previous !== undefined && Math.abs(previous - height) < 1) return;
        const { rows: currentRows, layout: currentLayout, range: currentRange } = latest.current;
        const index = currentRows.findIndex(row => row.ordinal === ordinal);
        let delta = 0;
        let aboveViewport = false;
        if (currentLayout && currentRange && index >= 0) {
          const row = Math.floor(index / currentLayout.columns);
          if (row < currentRange.firstVisibleRow) {
            aboveViewport = true;
            const oldRowHeight = currentLayout.offsets[row + 1]! - currentLayout.offsets[row]! - currentLayout.gap;
            measuredHeights.current.set(ordinal, height);
            const rowStart = row * currentLayout.columns;
            const rowEnd = Math.min(currentRows.length, rowStart + currentLayout.columns);
            let maxRow = 0;
            for (let i = rowStart; i < rowEnd; i += 1) {
              const h = measuredHeights.current.get(currentRows[i]!.ordinal);
              if (h !== undefined && h > maxRow) maxRow = h;
            }
            delta = (maxRow > 0 ? maxRow : NEED_CHECK_CARD_ESTIMATED_HEIGHT) - oldRowHeight;
          } else {
            measuredHeights.current.set(ordinal, height);
          }
        } else {
          measuredHeights.current.set(ordinal, height);
        }
        if (aboveViewport && delta !== 0 && ulRef.current) {
          const scrollHost = findReviewWindowScrollHost(ulRef.current);
          if (scrollHost) {
            if (isReviewWindowDocumentHost(scrollHost)) window.scrollBy(0, delta);
            else scrollHost.scrollTop += delta;
          }
        }
        setHeightRevision(revision => revision + 1);
      }, { box: 'border-box' }));
    }
    return () => {
      for (const cleanup of cleanups) cleanup();
    };
  }, [endIndex, startIndex, windowed]);

  const mountedRows = startIndex === 0 && endIndex === rows.length ? rows : rows.slice(startIndex, endIndex);
  // The first card in view: it takes the tab stop when the roving card is not mounted, and focus when a focused card unmounts.
  const localVisibleFallbackId = range && mountedRows.length > 0
    ? (rows[Math.min(rows.length - 1, range.firstVisibleRow * (layout?.columns ?? 1))]?.documentRefId ?? mountedRows[0]!.documentRefId)
    : null;
  const visibleFallbackId = !hasMountedRovingActive && firstOpenMountedGroup && mountedRows.length > 0
    ? localVisibleFallbackId ?? mountedRows[0]!.documentRefId
    : null;

  // Hand focus to a visible card in this group if the focused card unmounted while scrolling.
  useLayoutEffect(() => {
    const lost = focusedRefId.current;
    const ul = ulRef.current;
    if (!lost || !ul || !localVisibleFallbackId) return;
    const active = ul.ownerDocument.activeElement;
    if (active && active !== ul.ownerDocument.body) return;
    if (mountedRows.some(row => row.documentRefId === lost)) return;
    Array.from(ul.querySelectorAll<HTMLElement>(':scope > [data-project-method-result]'))
      .find(element => element.dataset.projectMethodResult === localVisibleFallbackId)?.focus({ preventScroll: true });
  });

  const listStyle: CSSProperties | undefined = range && (range.paddingTop > 0 || range.paddingBottom > 0)
    ? { paddingTop: range.paddingTop || undefined, paddingBottom: range.paddingBottom || undefined, overflowAnchor: 'none' }
    : windowed ? { overflowAnchor: 'none' } : undefined;

  return (
    <ul
      className={CARD_GRID}
      data-project-method-check-grid={groupKey}
      onBlur={event => {
        const left = event.target;
        queueMicrotask(() => { if (left.isConnected && !ulRef.current?.contains(left.ownerDocument.activeElement)) focusedRefId.current = null; });
      }}
      onFocus={event => {
        focusedRefId.current = event.target.closest<HTMLElement>('[data-project-method-result]')?.dataset.projectMethodResult ?? null;
      }}
      ref={ulRef}
      style={listStyle}
    >
      {mountedRows.map((row, localIndex) => {
        const rowIndex = startIndex + localIndex;
        return renderRow(
          row,
          rowIndex,
          windowed ? { posInSet: rowIndex + 1, setSize: rows.length } : undefined,
          visibleFallbackId === row.documentRefId,
        );
      })}
    </ul>
  );
}

// ── 4. Group State and Decisions ─────────────────────────────────────────────────────────────────

export function ProjectMethodNeedCheckGroups({
  jobId,
  project,
  rows,
  terminal,
  busy,
  connected,
  delivery,
  resolvedId,
  lookDefinition,
  parameters,
  readCandidate,
  readDraftSource = defaultReadSource,
  openCapabilitySandbox,
  onOpenInEditor,
  onOpenInAsk,
  renderFixMenu,
  onTryGroupAgain,
  onRetryGroupSameLook,
  onRetryChangedPhoto,
  onSelectInProject,
  scanMarginMarks,
  marginMarkSetDigest,
  onLeaveOutMarginText,
  onFindLargerOriginals,
  onShowProduct,
  onKeepOwnSize,
  onTrySmallerResults,
  onTeachStep,
  onTurnOffStep,
  enabledCapabilityIds,
  turningOffCapabilityId = null,
  storageRelease,
  registerReveal,
  storageReportRefreshKey,
}: ProjectMethodNeedCheckGroupsProps) {
  const groupId = useId();
  const contextNotes = useProjectContextNotes(project.id, jobId);
  const [activeOrdinal, setActiveOrdinal] = useState<number | null>(null);
  // The group in view: its chip in the control row is the current one.
  const [viewGroupKey, setViewGroupKey] = useState<string | null>(null);
  const [pointCutoutOrdinal, setPointCutoutOrdinal] = useState<number | null>(null);
  const previousCheckIndex = useRef(-1);
  const [draftCache, setDraftCache] = useState<DraftPreviewCacheState>(() => ({ entries: new Map(), evictedWhileMounted: new Set() }));
  const drafts = draftCache.entries;
  const draftLastTouchedRef = useRef(new Map<number, number>());
  const draftTouchSeqRef = useRef(0);
  const [groupOpenOverrides, setGroupOpenOverrides] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const [mountedRanges, setMountedRanges] = useState<ReadonlyMap<string, readonly [number, number]>>(() => new Map());
  const handleMountedRangeChange = useCallback((key: string, startIndex: number, endIndex: number) => {
    setMountedRanges(current => {
      const existing = current.get(key);
      if (startIndex === 0 && endIndex === 0) {
        if (!existing) return current;
        const next = new Map(current);
        next.delete(key);
        return next;
      }
      if (existing && existing[0] === startIndex && existing[1] === endIndex) return current;
      return new Map(current).set(key, [startIndex, endIndex] as const);
    });
  }, []);
  const pendingFocusRef = useRef<{ readonly groupKey: string; readonly ordinal: number } | null>(null);
  const groupRevealRef = useRef(new Map<string, (ordinal: number) => boolean>());
  const registerGroupReveal = useCallback((key: string, reveal: ((ordinal: number) => boolean) | null) => {
    if (reveal) groupRevealRef.current.set(key, reveal);
    else groupRevealRef.current.delete(key);
  }, []);
  const [cardViewMode, setCardViewMode] = useState<ReadonlyMap<number, 'original' | 'draft' | 'mask'>>(() => new Map());
  const [maskPreviews, setMaskPreviews] = useState<ReadonlyMap<string, MaskPreviewEntry>>(() => new Map());
  const maskPreviewOrderRef = useRef<string[]>([]);
  const mountedRef = useRef(true);
  useEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false; }; }, []);
  const [marginScan, setMarginScan] = useState<{
    readonly key: string;
    readonly result: ScannedMarginTextMarks | null;
    readonly loading: boolean; readonly failed?: boolean;
  }>({ key: '', result: null, loading: false });
  const [marginScanRetry, setMarginScanRetry] = useState(0);
  const [tickedMarginMarks, setTickedMarginMarks] = useState<ReadonlySet<string>>(() => new Set());
  // Delivery ticks are stored as the rows a person unticked, so an untouched group decides every eligible row.
  const [untickedRows, setUntickedRows] = useState<ReadonlySet<string>>(() => new Set());
  const toggleRowTick = useCallback((key: string) => setUntickedRows(current => {
    const next = new Set(current); if (!next.delete(key)) next.add(key); return next;
  }), []);
  const completedMarginScan = useRef<{
    readonly key: string;
    readonly project: LibraryProject;
    readonly definition: typeof lookDefinition;
    readonly readSource: typeof readDraftSource;
    readonly scan: typeof scanMarginMarks;
    readonly snapshotMarkSetDigest?: string;
  }>();

  const refs = useMemo(() => new Map(project.documents.map(ref => [ref.id, ref])), [project.documents]);
  const photoSizes = useMemo(
    () => new Map(project.documents.flatMap(ref => ref.width > 0 && ref.height > 0 ? [[ref.id, { width: ref.width, height: ref.height }]] : [])),
    [project.documents],
  );
  const eligiblePhotoIds = useMemo(() => new Set(projectMethodPhotos(project).map(photo => photo.id)), [project]);

  const unresolved = delivery?.partition.unresolved ?? rows;
  const { id: projectId, createdAt: projectCreatedAt } = project;
  const [fixRead, setFixRead] = useState(() => loadFixes({ id: projectId, createdAt: projectCreatedAt }));
  const [keepFailedOrdinal, setKeepFailedOrdinal] = useState<number | null>(null);
  // A Take back failure names one fix (project, run, ordinal and when it was kept), so it never shows on a later
  // keep of the same photo or on the same ordinal of another run.
  const [takeBackFailedKey, setTakeBackFailedKey] = useState<string | null>(null);
  useEffect(() => {
    setFixRead(loadFixes({ id: projectId, createdAt: projectCreatedAt }));
    return subscribeFixes(() => setFixRead(loadFixes({ id: projectId, createdAt: projectCreatedAt })));
  }, [projectId, projectCreatedAt]);
  const fixesList = useMemo<readonly ProjectMethodFix[]>(() => fixRead.ok ? fixRead.fixes : [], [fixRead]);
  const { rest: unresolvedChecks, fixed: fixedByYou } = useMemo(
    () => splitFixedByYou(unresolved, fixesList, project, jobId), [unresolved, fixesList, project, jobId]);
  const fixKey = (ordinal: number) => {
    const fix = fixesList.find(item => item.jobId === jobId && item.ordinal === ordinal);
    return JSON.stringify([projectId, projectCreatedAt, jobId, ordinal, fix?.decidedAt ?? null]);
  };
  const keepMyEdit = (row: ProjectMethodResultRow) => {
    const photo = refs.get(row.documentRefId);
    const head = row.recordedHead;
    const ok = Boolean(photo && head && recordFix({ id: projectId, createdAt: projectCreatedAt }, {
      jobId, ordinal: row.ordinal, kind: 'by-hand',
      recordedHead: { tileDocumentId: head.headTileDocumentId, revisionAtAdd: head.revisionAtAdd, versionCount: head.versionCount },
    }, photo));
    setKeepFailedOrdinal(ok ? null : row.ordinal);
    if (ok) setTakeBackFailedKey(null);
  };
  const groupOptions = useMemo(() => ({ lookDefinition, parameters, photoSizes }), [lookDefinition, parameters, photoSizes]);
  const groups = useMemo(() => groupNeedCheckRows(unresolvedChecks, groupOptions), [unresolvedChecks, groupOptions]);
  const isGroupOpen = useCallback((group: ProjectMethodNeedCheckGroup, index: number): boolean => {
    if (group.rows.length <= REVIEW_WINDOW_THRESHOLD) return true;
    return groupOpenOverrides.get(group.groupKey) ?? index === 0;
  }, [groupOpenOverrides]);
  const mountedRows = useMemo(() => {
    const list: ProjectMethodResultRow[] = [];
    for (let index = 0; index < groups.length; index += 1) {
      const group = groups[index]!;
      if (group.rows.length <= REVIEW_WINDOW_THRESHOLD) {
        list.push(...group.rows);
        continue;
      }
      if (!isGroupOpen(group, index)) continue;
      const slice = mountedRanges.get(group.groupKey);
      if (!slice) continue;
      const [start, end] = slice;
      for (let i = start; i < Math.min(end, group.rows.length); i += 1) {
        list.push(group.rows[i]!);
      }
    }
    return list;
  }, [groups, isGroupOpen, mountedRanges]);
  const mountedOrdinalsSet = useMemo(() => new Set(mountedRows.map(row => row.ordinal)), [mountedRows]);
  const mountedOrdinalsRef = useRef(mountedOrdinalsSet);
  mountedOrdinalsRef.current = mountedOrdinalsSet;
  useEffect(() => {
    for (const ordinal of mountedOrdinalsSet) {
      draftTouchSeqRef.current += 1;
      draftLastTouchedRef.current.set(ordinal, draftTouchSeqRef.current);
    }
    setDraftCache(current => pruneDraftCacheEvictedWhileMounted(current, mountedOrdinalsSet));
  }, [mountedOrdinalsSet]);
  const [confirmation, setConfirmation] = useState<{
    snapshot: GroupDecisionSnapshot;
    opener: HTMLButtonElement;
    /** The run as the person read it when the question opened. */
    run: AnswerRun | null;
    position: number;
  } | null>(null);
  const [undoError, setUndoError] = useState<'stale' | 'storage' | null>(null);
  const [undoFocusOrdinal, setUndoFocusOrdinal] = useState<number | null>(null);
  const confirmationSucceeded = useRef(false);
  const resolvedSummary = useRef<HTMLElement>(null);
  const queue = useRef<HTMLDivElement>(null);
  const stepRow = useRef<HTMLElement>(null);
  const [sticky, setSticky] = useState<{ readonly top: number; readonly clear: number } | null>(null);
  const current = useRef({ jobId, project, rows, terminal, busy, delivery, groupOptions });
  useLayoutEffect(() => {
    current.current = { jobId, project, rows, terminal, busy, delivery, groupOptions };
  }, [busy, delivery, groupOptions, jobId, project, rows, terminal]);
  const resolved = delivery ? [...delivery.partition.original, ...delivery.partition.omit] : [];
  const undoBatches = new Map<number, GroupDecisionRecord[]>();
  if (delivery?.read.ok && resolved.length) {
    for (const { record } of resolved) undoBatches.set(record.decidedAt, []);
    for (const entry of delivery.read.records.values()) undoBatches.get(entry.decidedAt)?.push(entry);
  }

  const confirmDecision = async (snapshot: GroupDecisionSnapshot) => {
    if (!confirmation) return 'stale';
    let readCurrent: (() => DecisionContext | null) | undefined;
    try {
      readCurrent = await current.current.delivery?.readCurrent?.();
    } catch {
      return 'storage';
    }
    const fresh = readCurrent?.();
    const latest = current.current;
    const { scope, store, decide } = latest.delivery ?? {};
    if (!mountedRef.current || latest.jobId !== snapshot.jobId || !latest.terminal || latest.busy || !scope || !store || !decide || fresh === null) return 'stale';
    const read = store.load(snapshot.jobId);
    if (!read.ok) return 'storage';
    const liveRows = fresh?.rows ?? latest.rows;
    const liveProject = fresh?.project ?? latest.project;
    const partition = splitNeedCheckDecisions(liveRows, read, { project: liveProject, scope, terminal: latest.terminal });
    const group = groupNeedCheckRows(partition.unresolved, latest.groupOptions).find(group => group.groupKey === snapshot.reason);
    const members = new Map(group?.rows.filter(row => partition.eligible.has(row)).map(row => [groupDecisionRowKey(row), row]));
    const answered = snapshot.rows.flatMap(row => {
      const member = members.get(groupDecisionRowKey(row));
      return member?.recordedHead && sameProjectMethodSourceHead(member.recordedHead, row.recordedHead) ? [member] : [];
    });
    if (answered.length < snapshot.rows.length) return 'stale';
    const result = decide(answered, snapshot.kind === 'original' ? 'original' : 'left-out', confirmation.run);
    if (result.ok) {
      confirmationSucceeded.current = true;
      // A fresh decision supersedes an earlier failed Undo, so its alert no longer describes what is on screen.
      setUndoError(null);
      // The photos left undecided become the whole group again for the next decision.
      setUntickedRows(previous => new Set([...previous].filter(key => !members.has(key))));
    }
    return result.ok ? null : result.reason;
  };
  const orderedChecks = useMemo(() => groups.flatMap(group => group.rows), [groups]);
  const hasStepRow = orderedChecks.length > 0;
  // The step row pins flush under Review's pinned header, overlapping its hairline by 1 px, so the two read as one
  // opaque block and nothing shows between them. Both offsets are measured, so a taller header never leaves a gap.
  useLayoutEffect(() => {
    const row = hasStepRow ? stepRow.current : null;
    const host = queue.current;
    if (!host) return;
    const header = [...host.closest('[data-project-method-review]')?.querySelectorAll<HTMLElement>(REVIEW_STICKY_HEADERS) ?? []]
      .find(element => getComputedStyle(element).position === 'sticky');
    const measure = () => {
      const top = header ? (Number.parseFloat(getComputedStyle(header).top) || 0) + header.offsetHeight - 1 : 0;
      // Scroll targets clear both rows plus the dialog body's top padding and an 8 px breath.
      const clear = Math.max(0, top) + (row?.offsetHeight ?? 0) + 24;
      setSticky(current => current?.top === top && current.clear === clear ? current : { top, clear });
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    if (row) observer.observe(row);
    if (header) observer.observe(header);
    return () => observer.disconnect();
  }, [hasStepRow]);
  const groupKeys = useMemo(() => groups.map(group => group.groupKey), [groups]);
  // The current chip follows the group in view: the last group whose header has reached the pinned control row, or
  // the last group once the scroller can go no further.
  useEffect(() => {
    const host = queue.current;
    if (!host || groupKeys.length < 2) return;
    let frame = 0;
    let scroller: Element | null = null;
    const update = () => {
      frame = 0;
      const line = (stepRow.current?.getBoundingClientRect().bottom ?? 0) + 8;
      const sections = [...host.querySelectorAll<HTMLElement>('[data-project-method-check-group-key]')];
      const atEnd = scroller ? scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2 : false;
      let key: string | null = null;
      for (const section of sections) {
        if (section.getBoundingClientRect().top > line) break;
        key = section.dataset.projectMethodCheckGroupKey ?? null;
      }
      if (atEnd) key = sections.at(-1)?.dataset.projectMethodCheckGroupKey ?? key;
      setViewGroupKey(key);
    };
    const onScroll = (event: Event) => {
      if (frame || !(event.target instanceof Node) || !event.target.contains(host)) return;
      scroller = event.target instanceof Element ? event.target : document.scrollingElement;
      frame = requestAnimationFrame(update);
    };
    document.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('scroll', onScroll, true);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [groupKeys]);
  const currentGroupKey = viewGroupKey && groupKeys.includes(viewGroupKey) ? viewGroupKey : groupKeys[0];
  const activeIndex = orderedChecks.findIndex(row => row.ordinal === activeOrdinal);
  // Need a check is one tab stop across all of its groups; J/K and Home/End move between its cards.
  const roving = useRovingResultSection(useMemo(() => orderedChecks.map(row => row.documentRefId), [orderedChecks]));
  const hasMountedRovingActive = roving.active !== null && mountedRows.some(row => row.documentRefId === roving.active);
  const firstOpenMountedGroupKey = useMemo(() => {
    for (let index = 0; index < groups.length; index += 1) {
      const group = groups[index]!;
      if (!isGroupOpen(group, index)) continue;
      if (group.rows.length <= REVIEW_WINDOW_THRESHOLD) {
        if (group.rows.length > 0) return group.groupKey;
        continue;
      }
      const slice = mountedRanges.get(group.groupKey);
      if (slice && slice[1] > slice[0]) return group.groupKey;
    }
    return null;
  }, [groups, isGroupOpen, mountedRanges]);
  const focusCheck = useCallback((index: number) => {
    const row = orderedChecks[index];
    if (!row) return;
    const card = document.getElementById(`${groupId}-photo-${row.ordinal}`);
    if (card) {
      pendingFocusRef.current = null;
      focusProjectMethodResultCard(card);
      return;
    }
    const groupIndex = groups.findIndex(entry => entry.rows.some(item => item.ordinal === row.ordinal));
    if (groupIndex < 0) return;
    const targetGroup = groups[groupIndex]!;
    pendingFocusRef.current = { groupKey: targetGroup.groupKey, ordinal: row.ordinal };
    if (!isGroupOpen(targetGroup, groupIndex)) {
      setGroupOpenOverrides(current => new Map(current).set(targetGroup.groupKey, true));
      return;
    }
    groupRevealRef.current.get(targetGroup.groupKey)?.(row.ordinal);
  }, [groupId, groups, isGroupOpen, orderedChecks]);
  const latestFocusCheck = useRef({ focusCheck, count: orderedChecks.length });
  latestFocusCheck.current = { focusCheck, count: orderedChecks.length };
  useEffect(() => {
    if (!registerReveal) return undefined;
    registerReveal(documentRefId => {
      const index = orderedChecks.findIndex(row => row.documentRefId === documentRefId);
      if (index < 0) return false;
      focusCheck(index);
      return true;
    });
    return () => registerReveal(null);
  }, [focusCheck, orderedChecks, registerReveal]);
  useLayoutEffect(() => {
    const pending = pendingFocusRef.current;
    if (!pending) return;
    if (!orderedChecks.some(row => row.ordinal === pending.ordinal)) {
      pendingFocusRef.current = null;
      return;
    }
    const card = document.getElementById(`${groupId}-photo-${pending.ordinal}`);
    if (card) {
      pendingFocusRef.current = null;
      focusProjectMethodResultCard(card);
      return;
    }
    groupRevealRef.current.get(pending.groupKey)?.(pending.ordinal);
  });
  useLayoutEffect(() => {
    if (activeIndex < 0 && activeOrdinal === pointCutoutOrdinal && pointCutoutOrdinal !== null
      && previousCheckIndex.current >= 0) {
      setPointCutoutOrdinal(null);
      if (document.activeElement === document.body) {
        focusCheck(Math.min(previousCheckIndex.current, orderedChecks.length - 1));
      }
    }
    previousCheckIndex.current = activeIndex;
  }, [activeIndex, activeOrdinal, focusCheck, orderedChecks.length, pointCutoutOrdinal]);
  useLayoutEffect(() => {
    if (undoFocusOrdinal === null) return;
    const restored = orderedChecks.findIndex(row => row.ordinal === undoFocusOrdinal);
    if (orderedChecks.length) focusCheck(Math.max(0, restored));
    else resolvedSummary.current?.focus();
    setUndoFocusOrdinal(null);
  }, [focusCheck, orderedChecks, undoFocusOrdinal]);
  const stepCheck = (direction: -1 | 1) => {
    focusCheck(activeIndex < 0 ? (direction === 1 ? 0 : orderedChecks.length - 1) : activeIndex + direction);
  };
  const downloadChecks = (selection: readonly ProjectMethodNeedCheckGroup[], onlyGroup?: ProjectMethodNeedCheckGroup) => {
    saveTextFile(projectMethodCheckListName(project.name, onlyGroup), formatNeedCheckCsv(selection, refs, terminal, { lookDefinition, eligiblePhotoIds }), 'text/csv;charset=utf-8');
  };
  const teachStepHasEnoughPhotos = eligiblePhotoIds.size >= 6;
  const canOfferTeachStep = __AGENTIC_PROVIDERS__ && terminal && Boolean(onTeachStep);

  const hasLeaveOutMarginText = Boolean(onLeaveOutMarginText);

  // ── 5. Masks and Capabilities ──────────────────────────────────────────────────────────────────

  const marginTextGroupRows = useMemo(() => {
    const group = groups.find(entry => entry.kind === 'margin-text');
    if (!group || !terminal || !hasLeaveOutMarginText) return [];
    return group.rows.filter(row => eligiblePhotoIds.has(row.documentRefId));
  }, [eligiblePhotoIds, groups, hasLeaveOutMarginText, terminal]);
  const marginOrdinalsKey = marginTextGroupRows.map(row => row.ordinal).join(',');
  const marginTextGroupOrdinals = useMemo(
    () => marginOrdinalsKey ? marginOrdinalsKey.split(',').map(Number) : [],
    [marginOrdinalsKey],
  );
  const marginScanKey = useMemo(() => {
    if (!marginTextGroupRows.length) return '';
    const photoIds = new Set(marginTextGroupRows.map(row => row.documentRefId));
    const heads = project.documents.filter(ref => photoIds.has(ref.id)).map(ref => [
      ref.id, ref.source.kind, ref.source.kind === 'snapshot' ? ref.source.tileDocumentId : null,
      ref.revisionAtAdd ?? null, ref.versions?.length ?? 0,
    ]);
    return JSON.stringify([jobId, project.id, project.createdAt, marginMarkSetDigest,
      marginTextGroupRows.map(row => [row.ordinal, row.documentRefId]), heads]);
  }, [jobId, marginMarkSetDigest, marginTextGroupRows, project]);

  useEffect(() => {
    // A bulk action can publish many unrelated heads; wait for its settled project before scanning pixels.
    if (busy) return;
    if (!marginScanKey) {
      completedMarginScan.current = undefined;
      setMarginScan({ key: '', result: null, loading: false });
      setTickedMarginMarks(new Set());
      return;
    }
    const previous = completedMarginScan.current;
    if (previous?.key === marginScanKey && previous.definition === lookDefinition
      && previous.readSource === readDraftSource && previous.scan === scanMarginMarks
      && (previous.project === project || (marginMarkSetDigest && previous.snapshotMarkSetDigest === marginMarkSetDigest))) return;
    completedMarginScan.current = undefined;
    const controller = new AbortController();
    setMarginScan({ key: marginScanKey, result: null, loading: true });
    setTickedMarginMarks(new Set());
    const runScan = scanMarginMarks
      ? scanMarginMarks(project, marginTextGroupOrdinals, controller.signal)
      : scanMarginTextGroupMarks({
          jobId,
          ordinals: marginTextGroupOrdinals,
          project,
          database: automationJobsDatabase,
          readSource: readDraftSource,
          signal: controller.signal,
        });
    void runScan
      .then(result => {
        if (!controller.signal.aborted) {
          completedMarginScan.current = { key: marginScanKey, project, definition: lookDefinition,
            readSource: readDraftSource, scan: scanMarginMarks, snapshotMarkSetDigest: result.snapshotMarkSetDigest };
          setMarginScan({ key: marginScanKey, result, loading: false });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          // A failed scan is not "no marks": leave completedMarginScan empty so Try Again scans afresh.
          setMarginScan({ key: marginScanKey, result: null, loading: false, failed: true });
        }
      });
    return () => controller.abort();
  }, [busy, jobId, lookDefinition, marginMarkSetDigest, marginScanKey, marginTextGroupOrdinals, project, readDraftSource, scanMarginMarks, marginScanRetry]);

  const capabilitySessionsRef = useRef<{
    readonly key: string;
    readonly promise: Promise<{ readonly sessions: Map<string, LocalMethodCapabilitySessionHandle>; close(): Promise<void> } | null>;
  } | null>(null);
  const boundCapabilities = useMemo(
    () => (lookDefinition?.schema === 'general-image-method-v6' ? (lookDefinition.artifact.capabilities ?? []) : []),
    [lookDefinition],
  );
  const activeCapabilities = useMemo(
    () => boundCapabilities.filter(isMethodCapabilityBindingEnabled),
    [boundCapabilities],
  );
  const preSubjectExclusionCap = useMemo(
    () => activeCapabilities.find(cap => cap.stage === 'pre-subject' && cap.outputKind === 'exclusion-mask') ?? null,
    [activeCapabilities],
  );
  const capabilitySessionKey = activeCapabilities.length > 0 ? `${jobId}:${project.id}:${project.updatedAt}` : '';
  useEffect(() => () => {
    const current = capabilitySessionsRef.current;
    capabilitySessionsRef.current = null;
    if (current) void current.promise.then(opened => opened?.close()).catch(() => undefined);
  }, [capabilitySessionKey, lookDefinition, openCapabilitySandbox, readDraftSource]);

  const ensureCapabilitySessions = useCallback(async (): Promise<ReadonlyMap<string, LocalMethodCapabilitySessionHandle> | null> => {
    if (activeCapabilities.length === 0 || !capabilitySessionKey) return null;
    let entry = capabilitySessionsRef.current;
    if (!entry || entry.key !== capabilitySessionKey) {
      const previous = entry;
      const promise = (async () => {
        const openSandbox = await resolveBrowserCapabilitySandboxFactory(openCapabilitySandbox);
        if (!openSandbox) return null;
        let setRasters: Awaited<ReturnType<typeof buildCapabilitySetRasters>> = null;
        if (activeCapabilities.some(binding => binding.inputKind === 'photo-and-set-summary')) {
          setRasters = await buildCapabilitySetRasters(
            projectMethodPhotos(project),
            doc => readDraftSource(project, doc.id),
          );
        }
        return openMethodCapabilitySessions(activeCapabilities, { openSandbox, setRasters });
      })();
      entry = { key: capabilitySessionKey, promise };
      capabilitySessionsRef.current = entry;
      if (previous) void previous.promise.then(opened => opened?.close()).catch(() => undefined);
    }
    const opened = await entry.promise;
    return opened && opened.sessions.size > 0 ? opened.sessions : null;
  }, [activeCapabilities, capabilitySessionKey, openCapabilitySandbox, project, readDraftSource]);

  const inspectableMaskForRow = (
    row: ProjectMethodResultRow,
  ): { readonly binding: GeneralImageMethodCapabilityBinding; readonly toggleLabel: string; readonly includeProductOverlap: boolean } | null => {
    const failed = row.failure?.failedCapability;
    if (failed && (failed.outputKind === 'exclusion-mask' || failed.outputKind === 'subject-mask')) {
      const binding = activeCapabilities.find(cap => cap.capabilityId === failed.capabilityId);
      if (binding) {
        return {
          binding,
          toggleLabel: COPY.cardMaskViewStep,
          includeProductOverlap: failed.code === 'capability-mask-touched-product',
        };
      }
    }
    if (preSubjectExclusionCap && (failed || row.failure?.capabilityVerdicts?.some(v => !v.pass))) {
      return {
        binding: preSubjectExclusionCap,
        toggleLabel: COPY.cardMaskViewMargin,
        includeProductOverlap: false,
      };
    }
    return null;
  };

  const requestCardMaskPreview = (
    row: ProjectMethodResultRow,
    binding: GeneralImageMethodCapabilityBinding,
    includeProductOverlap: boolean,
  ) => {
    const cacheKey = `${row.ordinal}:${binding.capabilityId}`;
    setCardViewMode(current => new Map(current).set(row.ordinal, 'mask'));
    const existing = maskPreviews.get(cacheKey);
    if (existing && (existing.status === 'ready' || existing.status === 'loading')) return;
    setMaskPreviews(current => new Map(current).set(cacheKey, { status: 'loading' }));
    void (async () => {
      try {
        const [sessions, { computeCapabilityMaskPreviewForPhoto }] = await Promise.all([
          ensureCapabilitySessions(),
          import('./projectMethodCapabilityMaskPreview'),
        ]);
        const session = sessions?.get(binding.capabilityId);
        if (!session) {
          if (mountedRef.current) setMaskPreviews(current => new Map(current).set(cacheKey, { status: 'unavailable' }));
          return;
        }
        const source = await readDraftSource(project, row.documentRefId);
        if (!mountedRef.current) return;
        const result = await computeCapabilityMaskPreviewForPhoto({
          source,
          session,
          includeProductOverlap,
        });
        if (!mountedRef.current) return;
        if (!result) {
          setMaskPreviews(current => new Map(current).set(cacheKey, { status: 'unavailable' }));
          return;
        }
        const order = maskPreviewOrderRef.current.filter(key => key !== cacheKey);
        order.push(cacheKey);
        let evictedKey: string | undefined;
        if (order.length > MAX_MASK_PREVIEW_CACHE) {
          evictedKey = order.shift();
        }
        maskPreviewOrderRef.current = order;
        setMaskPreviews(current => {
          const next = new Map(current);
          if (evictedKey) next.delete(evictedKey);
          next.set(cacheKey, { status: 'ready', pixels: result.pixels, hasProductOverlap: result.hasProductOverlap });
          return next;
        });
      } catch {
        if (mountedRef.current) setMaskPreviews(current => new Map(current).set(cacheKey, { status: 'unavailable' }));
      }
    })();
  };

  const awaitingInitialWindow = groups.some((group, index) => (
    isGroupOpen(group, index)
    && group.rows.length > REVIEW_WINDOW_THRESHOLD
    && !mountedRanges.has(group.groupKey)
  ));
  const nextDraftRow = awaitingInitialWindow ? null : (mountedRows.find(row => !drafts.has(row.ordinal)
    && !draftCache.evictedWhileMounted.has(row.ordinal)
    && (row.hasCandidate || Boolean(readCandidate) || Boolean(terminal && row.failure?.hasDraft && lookDefinition))) ?? null);
  const nextDraftOrdinal = nextDraftRow?.ordinal ?? null;
  const nextDraftDocId = nextDraftRow?.documentRefId ?? null;
  const nextDraftHasCandidate = Boolean(nextDraftRow?.hasCandidate);
  const nextDraftHasFailureDraft = Boolean(nextDraftRow?.failure?.hasDraft);

  useEffect(() => {
    if (nextDraftOrdinal === null || nextDraftDocId === null) return;
    let active = true;
    void (async () => {
      let pixels: RgbaPixels | null = null;
      if (nextDraftHasCandidate || readCandidate) {
        const reader = readCandidate ?? ((id: string, ordinal: number) => automationJobsDatabase.readMethodCandidate(id, ordinal));
        const stored = await reader(jobId, nextDraftOrdinal).catch(() => null);
        if (stored?.candidate?.preview) {
          try { pixels = downscaleRgba(stored.candidate.preview, DRAFT_PREVIEW_EDGE); }
          catch { pixels = null; }
        }
      }
      if (!pixels && active && terminal && nextDraftHasFailureDraft && lookDefinition) {
        try {
          const source = await readDraftSource(project, nextDraftDocId);
          if (!active) return;
          let capabilityRunOptions: { readonly capabilitySessions: ReadonlyMap<string, LocalMethodCapabilitySessionHandle> } | undefined;
          if (activeCapabilities.length > 0 && capabilitySessionKey) {
            const sessions = await ensureCapabilitySessions();
            if (!active) return;
            if (sessions && sessions.size > 0) {
              capabilityRunOptions = { capabilitySessions: sessions };
            }
          }
          const rendered = await runLocalMethod(lookDefinition, source, parameters ?? {}, undefined, capabilityRunOptions);
          const candidate = rendered.status === 'checks-passed' ? rendered.candidate : rendered.draft;
          if (candidate?.preview) pixels = downscaleRgba(candidate.preview, DRAFT_PREVIEW_EDGE);
        } catch {
          pixels = null;
        }
      }
      if (active) {
        draftTouchSeqRef.current += 1;
        draftLastTouchedRef.current.set(nextDraftOrdinal, draftTouchSeqRef.current);
        setDraftCache(current => insertDraftPreviewCacheEntry(
          current,
          nextDraftOrdinal,
          pixels,
          draftLastTouchedRef.current,
          mountedOrdinalsRef.current,
          MAX_DRAFT_PREVIEW_CACHE,
        ));
      }
    })();
    return () => { active = false; };
  }, [activeCapabilities, boundCapabilities, capabilitySessionKey, ensureCapabilitySessions, jobId, lookDefinition, nextDraftDocId, nextDraftHasCandidate, nextDraftHasFailureDraft, nextDraftOrdinal, openCapabilitySandbox, parameters, project, readCandidate, readDraftSource, terminal]);

  // ── 6. Cards and Layout ────────────────────────────────────────────────────────────────────────

  const renderCard = (
    row: ProjectMethodResultRow,
    group: ProjectMethodNeedCheckGroup,
    marginMarksHeld: boolean,
    tickable: boolean,
    shortTitle: string,
    position?: { readonly posInSet: number; readonly setSize: number },
    fallbackTabbable = false,
  ) => {
    const ref = refs.get(row.documentRefId);
    const title = ref?.title ?? row.documentRefId;
    const tab = fallbackTabbable ? 0 : roving.tabIndex(row.documentRefId);
    const tickKey = groupDecisionRowKey(row);
    const ticked = tickable && !untickedRows.has(tickKey);
    // Shortened once to what a card shows, keeping what tells it from its group's other names; the full name stays
    // the heading's name and title.
    const heading = <h4 aria-label={title} className="min-w-0 truncate text-[12px] font-medium text-primary" title={title}>{shortTitle}</h4>;
    const draft = drafts.get(row.ordinal) ?? null;
    const detail = needCheckCardDetail(row, group, terminal);
    const canRetryChangedPhoto = group.kind === 'source-changed' && onRetryChangedPhoto && eligiblePhotoIds.has(row.documentRefId);
    const canKeepMyEdit = group.kind === 'source-changed' && terminal && fixRead.ok && Boolean(row.recordedHead)
      && Boolean(ref && ref.source.kind !== 'placeholder' && projectMethodFixHead(ref));
    const canPointCutout = canPointCutoutFix(row, needCheckPlainBackground(ref), terminal, lookDefinition, eligiblePhotoIds.has(row.documentRefId));
    const pointCutoutOpen = canPointCutout && pointCutoutOrdinal === row.ordinal;
    const originalSize = (row.state === 'needs-check' ? row.failure?.sourceSize : undefined) ?? photoSizes.get(row.documentRefId);
    const target = lookDefinition?.schema === 'general-image-method-v6' ? lookDefinition.artifact.targetProfile : undefined;
    const scale = group.kind === 'would-enlarge' ? canvasEnlargement(originalSize, target) : null;
    // One Meta line: why this photo is here when the card differs from its group, otherwise its size.
    const metaDetail = detail ?? (originalSize ? COPY.checkPhotoSize(originalSize.width, originalSize.height) : null);
    const inspectableMask = terminal ? inspectableMaskForRow(row) : null;
    const preferredView = cardViewMode.get(row.ordinal);
    // A prepared result shows as Review's pair: Before on the left, After (or the step's mask) on the right.
    const pair = !pointCutoutOpen && Boolean(draft);
    const activeView = inspectableMask && preferredView === 'mask' ? 'mask' : draft ? 'draft' : 'original';
    // The view switch names the original where a mask can be shown, and the cutout picker shows its own source.
    const showsOriginal = !pointCutoutOpen && !pair && activeView === 'original' && !inspectableMask;
    const maskCacheKey = inspectableMask ? `${row.ordinal}:${inspectableMask.binding.capabilityId}` : '';
    const maskEntry = maskCacheKey ? maskPreviews.get(maskCacheKey) : undefined;
    const markNotFound = Boolean(row.failure?.failures.includes('mark-not-found'));
    const cardMarks = markNotFound || row.markNotCheckedReason
      ? formatMethodResultCardMarks({
          markNotFound,
          markNotCheckedReason: row.markNotCheckedReason ?? null,
        })
      : null;
    const cardNotes = cardMarks && cardMarks.visible.length ? cardMarks.visible.join(' · ') : null;
    const storedReason = needCheckStoredReason(row, group);
    const extraCardDetails = [...(cardMarks ? [...cardMarks.overflow, ...cardMarks.details] : []), ...(storedReason === null ? [] : [storedTextForDetails(storedReason)])];

    const maskFrame = inspectableMask ? (
      <div className={FRAME} data-project-method-mask-frame={row.documentRefId}>
        {maskEntry?.status === 'ready' ? (
          <RgbaView
            className="max-h-full max-w-full object-contain"
            label={`${title} ${inspectableMask.toggleLabel}`}
            pixels={maskEntry.pixels}
          />
        ) : (
          <span className="px-2 text-center text-[11px] text-secondary" role="status">
            {maskEntry?.status === 'unavailable' ? COPY.cardMaskUnavailable : COPY.cardMaskLoading}
          </span>
        )}
      </div>
    ) : null;

    return (
      <li
        aria-posinset={position?.posInSet}
        aria-setsize={position?.setSize}
        className={`${pair ? PAIR_CARD : CARD} focus-ring scroll-mb-2 scroll-mt-[var(--check-sticky-clear,6rem)]`}
        data-project-method-check-ordinal={row.ordinal}
        data-project-method-result={row.documentRefId}
        data-project-method-result-state={row.state}
        id={`${groupId}-photo-${row.ordinal}`}
        key={row.ordinal}
        onFocus={() => {
          setActiveOrdinal(row.ordinal);
          setViewGroupKey(group.groupKey);
        }}
        onKeyDown={tickable ? event => {
          // Space on the card itself ticks it; on a control inside the card Space keeps its own meaning.
          if (event.target !== event.currentTarget || event.key !== ' ' || event.ctrlKey || event.metaKey
            || event.altKey || event.shiftKey) return;
          event.preventDefault();
          toggleRowTick(tickKey);
        } : undefined}
        tabIndex={tab}
      >
        <figure className="grid min-w-0 grid-cols-1 gap-2">
          {pointCutoutOpen ? (
            <PointCutoutPicker title={title} jobId={jobId} ordinal={row.ordinal} documentRefId={row.documentRefId}
              project={project} readSource={readDraftSource} openCapabilitySandbox={openCapabilitySandbox} busy={busy} tabIndex={tab} />
          ) : pair && draft ? (
            <div className="grid min-w-0 grid-cols-2 gap-2">
              <OriginalThumbnail label={COPY.before} photo={ref} title={`${title} ${COPY.before}`} />
              {activeView === 'mask' && maskFrame ? maskFrame : (
                <div className={FRAME}>
                  <RgbaView className="max-h-full max-w-full checkerboard object-contain" label={`${title} ${REVIEW_COPY.draft}`} pixels={draft} />
                  {inspectableMask ? null : <span aria-hidden="true" className={FRAME_LABEL}>{COPY.after}</span>}
                </div>
              )}
            </div>
          ) : activeView === 'mask' && maskFrame ? maskFrame : (
            // An original says so in its Meta line, so no label covers a corner where marks and logos sit.
            <OriginalThumbnail photo={ref} title={title} />
          )}
          {!pointCutoutOpen && activeView === 'mask' && inspectableMask && maskEntry?.status === 'ready' ? (
            <ProjectMethodMaskLegend
              photoId={row.documentRefId}
              showOverlap={inspectableMask.includeProductOverlap || maskEntry.hasProductOverlap}
            />
          ) : null}
          <div className="grid min-w-0 gap-0.5">
            {tickable ? (
              <div className="flex min-w-0 items-center gap-1.5">
                <Checkbox
                  aria-label={SELECT_COPY.include(title)}
                  checked={ticked}
                  className="shrink-0"
                  data-project-method-check-tick={row.documentRefId}
                  label=""
                  onChange={() => toggleRowTick(tickKey)}
                  rowClassName="min-h-4"
                  tabIndex={tab}
                />
                {heading}
              </div>
            ) : heading}
            {showsOriginal || metaDetail ? <p className={`numeric text-[11px] text-secondary${tickable ? ' pl-[1.875rem]' : ''}`}
              data-project-method-card-meta="true" role={detail && row.peerBusy ? 'status' : undefined}>
              {showsOriginal ? <span>{COPY.original}</span> : null}
              {showsOriginal && metaDetail ? ' · ' : null}
              {metaDetail ? <span>{metaDetail}</span> : null}
            </p> : null}
            <ProjectContextWhyLine note={contextNotes.get(row.ordinal)} holdReason={holdFailureReason(row.failure)} needsCheck={row.state === 'needs-check'}
              documentRefId={row.documentRefId} id={`${groupId}-why-${row.ordinal}`} indented={tickable} />
          </div>
        </figure>
        {!pointCutoutOpen && inspectableMask ? (
          <div className="flex min-w-0" data-project-method-mask-toggle={row.documentRefId}>
            <ToggleGroup
              items={[
                { value: draft ? 'draft' : 'original', label: draft ? COPY.after : COPY.cardMaskViewOriginal },
                { value: 'mask', label: inspectableMask.toggleLabel },
              ]}
              label={COPY.viewLabel(title)}
              onValueChange={next => {
                if (next === 'mask') requestCardMaskPreview(row, inspectableMask.binding, inspectableMask.includeProductOverlap);
                else setCardViewMode(current => new Map(current).set(row.ordinal, next as 'original' | 'draft'));
              }}
              tabIndex={tab}
              value={activeView}
            />
          </div>
        ) : null}
        {canPointCutout ? <button data-project-method-point-cutout="true"
          tabIndex={tab}
          aria-expanded={pointCutoutOpen}
          className={`${BUTTON} justify-self-start`}
          disabled={busy}
          onClick={() => setPointCutoutOrdinal(pointCutoutOpen ? null : row.ordinal)}
          type="button"
        >
          {pointCutoutOpen ? REVIEW_COPY.closePointCutout : REVIEW_COPY.pointCutout}
        </button> : null}
        {scale !== null && target ? <p className={`text-[11px] text-secondary${tickable ? ' pl-[1.875rem]' : ''}`}>
          {COPY.checkCanvasEnlargement(target.width, target.height, COPY.enlargementValue(scale))}
        </p> : null}
        {cardNotes ? (
          <p className={`text-[11px] text-secondary${tickable ? ' pl-[1.875rem]' : ''}`} data-project-method-card-notes="true">{cardNotes}</p>
        ) : null}
        {extraCardDetails.length ? (
          <details className="text-[11px] text-secondary" data-project-method-card-details="true">
            <summary className="focus-ring w-fit cursor-pointer" tabIndex={tab}>{COPY.cardDetails}</summary>
            <ul className="mt-1 grid gap-1 pl-3">
              {extraCardDetails.map(entry => <li key={entry}>{entry}</li>)}
            </ul>
          </details>
        ) : null}
        {marginMarksHeld ? <p className="text-[12px] text-secondary">{COPY.marginMarksUnavailable}</p> : null}
        {keepFailedOrdinal === row.ordinal ? <p className="text-[12px] text-primary" role="status">{EDITED_COPY.keepFailed}</p> : null}
        {terminal ? (
          <div className="flex flex-wrap items-center gap-2">
            {canRetryChangedPhoto ? <button
                tabIndex={tab}
              className={BUTTON}
              disabled={busy}
              onClick={() => onRetryChangedPhoto(row.documentRefId)}
              type="button"
            >
              {COPY.applyAgain}
            </button> : null}
            {canKeepMyEdit ? <button
              tabIndex={tab}
              className={BUTTON}
              disabled={busy}
              onClick={() => keepMyEdit(row)}
              title={EDITED_COPY.keepMyEditHelp}
              type="button"
            >
              {EDITED_COPY.keepMyEdit}
            </button> : null}
            <button
                tabIndex={tab}
              className={GHOST}
              data-project-method-open-editor="true"
              disabled={busy || !onOpenInEditor || !ref || ref.source.kind === 'placeholder'}
              onClick={event => onOpenInEditor?.(row.documentRefId, event.currentTarget)}
              type="button"
            >
              {COPY.openInEditor}
            </button>
            {/* With a Fix menu, Ask is one of its items; the card keeps one named action beside the "…". */}
            {!renderFixMenu && connected && row.state === 'needs-check' && onOpenInAsk && ref && ref.source.kind !== 'placeholder' ? (
              <button
                tabIndex={tab}
                className={BUTTON}
                disabled={busy}
                onClick={() => onOpenInAsk(row.documentRefId)}
                title={COPY.openInAskHelp}
                type="button"
              >
                {COPY.openInAsk}
              </button>
            ) : null}
            {renderFixMenu?.(row, tab)}
          </div>
        ) : null}
      </li>
    );
  };

  return (
    <div
      className="grid gap-6"
      data-project-method-check-groups="true"
      ref={queue}
      style={sticky ? { '--check-sticky-clear': `${sticky.clear}px` } as CSSProperties : undefined}
      onFocus={roving.onFocus}
      onKeyDown={event => {
        if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey
          || event.nativeEvent.isComposing
          || !(event.target instanceof Element)
          || event.target.closest('input:not([type="checkbox"]), textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="alertdialog"], [data-project-method-resolved]')) return;
        // Home, End and the arrows keep their usual meaning outside a card, where they scroll the dialog or move in a menu.
        const inCard = event.target.closest('[data-project-method-result]');
        const key = inCard && event.key === 'ArrowRight' ? 'j' : inCard && event.key === 'ArrowLeft' ? 'k' : event.key.toLowerCase();
        const edge = (key === 'home' || key === 'end') && inCard;
        if (key !== 'j' && key !== 'k' && !edge) return;
        event.preventDefault();
        event.stopPropagation();
        if (edge) focusCheck(key === 'home' ? 0 : orderedChecks.length - 1);
        else stepCheck(key === 'j' ? 1 : -1);
      }}
    >
      {delivery && !delivery.read.ok ? <p role="status" className="text-[12px] text-primary">{DECISION_COPY.unreadable}</p> : null}
      {delivery && delivery.partition.notCurrentCount > 0
        ? <p role="status" className="text-[12px] text-secondary">{DECISION_COPY.notCurrent(delivery.partition.notCurrentCount)}</p> : null}
      {hasStepRow ? (
        // One pinned control row: step through the photos, then jump to a group. No hairline under it; the pinned
        // header above already ends in one.
        <nav aria-label={REVIEW_COPY.stepThroughChecks}
          className="sticky z-10 -mb-4 flex items-center gap-2 overflow-x-auto bg-elevated py-2"
          data-project-method-check-steps="true"
          ref={stepRow}
          style={{ top: sticky?.top ?? 0 }}>
          {orderedChecks.length > 1 ? <span className="flex shrink-0 items-center">
            <Tooltip content={REVIEW_COPY.previousCheck} shortcut="K" side="bottom">
              <button aria-keyshortcuts="K" aria-label={REVIEW_COPY.previousCheck} className={ICON_GHOST} disabled={activeIndex === 0}
                onClick={() => stepCheck(-1)} type="button">
                <ChevronLeft aria-hidden="true" size={16} />
              </button>
            </Tooltip>
            <Tooltip content={REVIEW_COPY.nextCheck} shortcut="J" side="bottom">
              <button aria-keyshortcuts="J" aria-label={REVIEW_COPY.nextCheck} className={ICON_GHOST} disabled={activeIndex === orderedChecks.length - 1}
                onClick={() => stepCheck(1)} type="button">
                <ChevronRight aria-hidden="true" size={16} />
              </button>
            </Tooltip>
          </span> : null}
          {activeIndex >= 0 && orderedChecks.length > 1 ? <span className="numeric shrink-0 whitespace-nowrap text-[11px] text-secondary">
            {REVIEW_COPY.checkPosition(activeIndex + 1, orderedChecks.length)}
          </span> : null}
          {groups.length > 1 ? <div aria-label={REVIEW_COPY.reasons} className="flex min-w-0 items-center gap-1 overflow-x-auto pr-6 [mask-image:linear-gradient(to_right,#000_calc(100%-24px),transparent)]" data-project-method-reason-chips="true" role="group">
            {groups.map((group, index) => <button aria-current={group.groupKey === currentGroupKey ? 'true' : undefined}
              aria-label={REVIEW_COPY.reason(COPY.needCheckGroupHeading(group.title, group.rows.length))}
              className={CHIP} key={group.groupKey} onClick={() => {
                const summary = document.getElementById(`${groupId}-${index}`);
                setViewGroupKey(group.groupKey);
                summary?.focus({ preventScroll: true });
                summary?.scrollIntoView?.({ block: 'start' });
              }} type="button">
              <span>{group.title}</span>
              <span className="numeric text-secondary">{countText(group.rows.length)}</span>
            </button>)}
          </div> : null}
          <button aria-label={REVIEW_COPY.downloadAllCheckLists} className={`${GHOST} ml-auto shrink-0 gap-1.5`}
            onClick={() => downloadChecks(groups)} title={REVIEW_COPY.downloadAllCheckLists} type="button">
            <Download aria-hidden="true" className="h-3.5 w-3.5" />
            {REVIEW_COPY.checkListShort}
          </button>
        </nav>
      ) : null}
      {groups.map((group, index) => {
        const groupPhotoIds = [...new Set(
          group.rows.map(row => row.documentRefId).filter(id => eligiblePhotoIds.has(id)),
        )];
        const deliveryRows = delivery && terminal && group.kind !== 'source-changed'
          ? group.rows.flatMap(row => row.recordedHead && delivery.partition.eligible.has(row)
            ? [{ ordinal: row.ordinal, documentRefId: row.documentRefId, recordedHead: row.recordedHead }] : []) : [];
        const offersDelivery = Boolean(delivery?.scope) && deliveryRows.length > 0;
        const tickableKeys = new Set(offersDelivery ? deliveryRows.map(groupDecisionRowKey) : []);
        const tickedRows = deliveryRows.filter(entry => !untickedRows.has(groupDecisionRowKey(entry)));
        const tickHelpId = `${groupId}-${index}-ticks`;
        const open = isGroupOpen(group, index);
        // A small group keeps its cards in the page while closed, as before windowing, so a reveal can still find them.
        const bodyMounted = group.rows.length <= REVIEW_WINDOW_THRESHOLD || open;
        const shortTitles = bodyMounted
          ? shortenCardNames(group.rows.map(row => refs.get(row.documentRefId)?.title ?? row.documentRefId), CARD_NAME_MAX)
          : null;
        const fetchedGroupDrafts = bodyMounted ? group.rows.filter(row => drafts.has(row.ordinal)) : [];
        const pairCards = bodyMounted && (
          fetchedGroupDrafts.some(row => Boolean(drafts.get(row.ordinal)))
          || (fetchedGroupDrafts.length === 0 && group.rows.length > 0 && group.rows.every(row => Boolean(row.hasCandidate)))
        );
        const v6Artifact = lookDefinition?.schema === 'general-image-method-v6' ? lookDefinition.artifact : null;
        const isMarginTextGroup = group.kind === 'margin-text' && terminal && Boolean(onLeaveOutMarginText) && marginTextGroupOrdinals.length > 0;
        const currentMarginScan = isMarginTextGroup && marginScan.key === marginScanKey ? marginScan : null;
        const scannedMarginMarks = currentMarginScan?.result ?? null;
        const heldMarginOrdinals = scannedMarginMarks?.marks.length
          ? new Set([...scannedMarginMarks.markIdsByOrdinal].filter(([, ids]) => !ids?.length).map(([ordinal]) => ordinal))
          : null;
        const eligibleMarginOrdinals = scannedMarginMarks
          ? eligibleMarginTextOrdinals(scannedMarginMarks, tickedMarginMarks)
          : [];
        const selectableMarginMarkIds = scannedMarginMarks
          ? scannedMarginMarks.marks.filter(option => !option.ambiguous).map(option => option.id)
          : [];
        const selectedMarginMarks = scannedMarginMarks
          ? scannedMarginMarks.marks.filter(option => !option.ambiguous && tickedMarginMarks.has(option.id)).map(option => option.mark)
          : [];
        const canFindLargerOriginals = terminal && Boolean(onFindLargerOriginals)
          && group.kind === 'would-enlarge' && group.rows.length > 0;
        const keepSizeEligibleOrdinals = group.kind === 'would-enlarge' && v6Artifact?.whenTooSmall !== 'keep-size'
          ? group.rows
            .filter(row => eligiblePhotoIds.has(row.documentRefId) && isRowKeepSizeEligible(row, lookDefinition, parameters, photoSizes))
            .map(row => row.ordinal)
          : [];
        const canKeepOwnSize = terminal && Boolean(onKeepOwnSize) && keepSizeEligibleOrdinals.length > 0;
        const smallerResultOrdinals = group.kind === 'would-enlarge' && v6Artifact && terminal && onTrySmallerResults
          ? group.rows.filter(row => {
            const source = row.failure?.sourceSize ?? photoSizes.get(row.documentRefId);
            return eligiblePhotoIds.has(row.documentRefId) && row.failure?.failures.length === 1
              && row.failure.failures[0] === 'source-enlargement-required'
              && source && smallerLocalMethodCanvas(v6Artifact.targetProfile, source);
          }).map(row => row.ordinal)
          : [];
        const sameLookIds = terminal && onRetryGroupSameLook ? sameLookRetryIds(group, eligiblePhotoIds) : [];
        // One changed photo already has its card's own Apply Look Again, which also checks for unsaved editor edits.
        const retrySameLookIds = group.kind === 'source-changed' && onRetryChangedPhoto && sameLookIds.length < 2 ? [] : sameLookIds;
        const canTrySettings = terminal && Boolean(onTryGroupAgain) && group.canRetryWithSettings && groupPhotoIds.length >= 3;
        const showTooFewNote = terminal && Boolean(onTryGroupAgain) && group.canRetryWithSettings
          && group.kind !== 'capability-held' && !(group.kind === 'source-changed' && onRetryChangedPhoto)
          && retrySameLookIds.length === 0
          && groupPhotoIds.length > 0 && groupPhotoIds.length < 3
          // Beside a button that does fix the group, a line about the one that cannot is noise.
          && smallerResultOrdinals.length === 0 && !canKeepOwnSize;
        const canSelectInProject = terminal && Boolean(onSelectInProject) && groupPhotoIds.length > 0 && group.kind !== 'peer-busy';
        const heldCapability = group.kind === 'capability-held' ? group.capability : undefined;
        const canTurnOffStep = Boolean(
          terminal
          && heldCapability
          && onTurnOffStep
          && (enabledCapabilityIds === undefined || enabledCapabilityIds.has(heldCapability.capabilityId)),
        );
        const isTurningOffThisStep = Boolean(heldCapability && turningOffCapabilityId === heldCapability.capabilityId);
        const turnOffEffectId = `project-method-step-effect-${group.groupKey}`;
        const canTeachStep = canOfferTeachStep && groupPhotoIds.length > 0 && group.kind !== 'peer-busy';
        // Every named group action in its usual order. The first two show as buttons; the rest wait in More.
        const offersStorageRelease = group.kind === 'storage-full' && !!storageRelease && storageRelease.bytes > 0 && storageRelease.runs > 0;
        // A product cut off by the photo's edge stays cut off however it is shown.
        const showable = terminal && onShowProduct && group.kind !== 'cropped-at-edge' ? group.rows.filter(canShowNeedCheckProduct) : [];
        const firstShown = showable[0];
        const actions: GroupAction[] = [
          ...(firstShown ? [{
            key: 'show-product', action: 'show-product', label: NEED_YOU_COPY.showProduct, title: NEED_YOU_COPY.showProductTitle(showable.length), disabled: busy,
            run: () => { onShowProduct?.(firstShown, showable); },
          }] : []),
          // Freeing room is the fix for this group, so it comes before Leave Out and Use the Originals.
          ...(offersStorageRelease ? [{
            key: 'free-stopped-runs', action: 'free-stopped-runs', title: RELEASE_COPY.freeHelp,
            label: storageRelease.pending ? RELEASE_COPY.freeing : RELEASE_COPY.free(storageRelease.bytes, storageRelease.runs),
            disabled: busy || storageRelease.pending,
            run: () => { if (!storageRelease.pending) storageRelease.onFree(); },
          }] : []),
          ...(retrySameLookIds.length > 0 ? [{
            key: 'retry-same-look', action: 'retry-same-look',
            label: COPY.retryGroupSameLook(retrySameLookIds.length), disabled: busy,
            run: () => onRetryGroupSameLook?.(retrySameLookIds),
          }] : []),
          ...(delivery?.scope && offersDelivery ? needCheckDeliveryChoices(group.kind).map((kind): GroupAction => ({
            key: `delivery-${kind}`,
            label: SELECT_COPY.delivery(kind, tickedRows.length, deliveryRows.length),
            describedBy: `${groupId}-${index} ${tickHelpId}`,
            disabled: busy || tickedRows.length === 0,
            run: opener => {
              if (!delivery.scope || tickedRows.length === 0) return;
              confirmationSucceeded.current = false;
              setConfirmation({
                opener, run: delivery.run,
                position: orderedChecks.findIndex(row => row.ordinal === tickedRows[0]?.ordinal),
                snapshot: captureGroupDecision(jobId, group.groupKey, kind, tickedRows),
              });
            },
          })) : []),
          ...(canTurnOffStep && heldCapability ? [{
            key: 'turn-off-step', action: 'turn-off-step', describedBy: turnOffEffectId,
            label: isTurningOffThisStep ? COPY.turningOffStep : COPY.turnOffStepForLook(heldCapability.name),
            disabled: busy || Boolean(turningOffCapabilityId),
            run: () => onTurnOffStep?.(heldCapability.capabilityId, heldCapability.name),
          }] : []),
          ...(smallerResultOrdinals.length > 0 ? [{
            key: 'try-smaller-results', action: 'try-smaller-results', title: COPY.trySmallerResultsHelp,
            label: COPY.trySmallerResults(smallerResultOrdinals.length), disabled: busy,
            run: () => onTrySmallerResults?.(smallerResultOrdinals),
          }] : []),
          ...(canKeepOwnSize ? [{
            key: 'keep-own-size', action: 'keep-own-size', label: COPY.keepOwnSize(keepSizeEligibleOrdinals.length), disabled: busy,
            run: () => onKeepOwnSize?.(keepSizeEligibleOrdinals),
          }] : []),
          ...(canFindLargerOriginals ? [{
            key: 'find-larger-originals', action: 'find-larger-originals', label: COPY.findLargerOriginals, disabled: busy,
            run: () => onFindLargerOriginals?.(group.rows),
          }] : []),
          ...(canTrySettings ? [{
            key: 'try-group-again', label: COPY.tryGroupAgain(groupPhotoIds.length), disabled: busy,
            run: () => onTryGroupAgain?.(groupPhotoIds),
          }] : []),
          ...(canTeachStep ? [{
            key: 'teach-step', action: 'teach-step', label: TEACH_COPY.teachStepAction, disabled: busy,
            unavailable: !teachStepHasEnoughPhotos,
            title: teachStepHasEnoughPhotos ? undefined : TEACH_COPY.teachStepNeedsPhotosHint,
            run: (opener: HTMLButtonElement) => {
              if (!busy && teachStepHasEnoughPhotos) onTeachStep?.(group, opener);
            },
          }] : []),
        ];
        // A photo too small for the look is fixed by a smaller or own-size draft, so those come before leaving it out.
        if (group.kind === 'would-enlarge') {
          actions.sort((a, b) => Number(ENLARGE_FIXES.has(b.key)) - Number(ENLARGE_FIXES.has(a.key)));
        }
        const shownCount = GROUP_ACTIONS_SHOWN + Number(firstShown !== undefined);
        const shownActions = actions.slice(0, shownCount);
        const moreActions = actions.slice(shownCount);
        const moreTrigger = () => [...queue.current?.querySelectorAll<HTMLButtonElement>('[data-project-method-group-more]') ?? []]
          .find(trigger => trigger.dataset.projectMethodGroupMore === group.groupKey) ?? null;

        return (
          // No box around a group: a one-line header, the reason, one action row, then the photos. Groups are 24 px apart.
          <details
            className="group"
            data-project-method-check-group={group.kind}
            data-project-method-check-group-capability={heldCapability?.capabilityId}
            data-project-method-check-group-key={group.groupKey}
            key={group.groupKey}
            // A small group is the plain open <details> it always was; only a large group's fold is tracked, so its cards
            // mount when it opens.
            onToggle={group.rows.length > REVIEW_WINDOW_THRESHOLD ? event => {
              const nextOpen = event.currentTarget.open;
              setGroupOpenOverrides(current => current.get(group.groupKey) === nextOpen ? current : new Map(current).set(group.groupKey, nextOpen));
            } : undefined}
            open={group.rows.length > REVIEW_WINDOW_THRESHOLD ? open : true}
          >
            <summary id={`${groupId}-${index}`}
              className={`focus-ring scroll-mt-[var(--check-sticky-clear,6rem)] -mx-1.5 flex min-h-7 cursor-pointer list-none items-center gap-1.5 rounded px-1.5 text-[13px] font-semibold text-primary select-none transition-colors duration-150 ease-pro hover:bg-control-fill-hover [&::-webkit-details-marker]:hidden`}
              role={group.kind === 'peer-busy' ? 'status' : undefined}>
              <ChevronRight aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted transition-transform group-open:rotate-90" />
              <span aria-hidden="true" className="min-w-0 truncate">{group.title}</span>
              <span aria-hidden="true" className="numeric font-normal text-secondary">{countText(group.rows.length)}</span>
              <span className="sr-only">{COPY.needCheckGroupHeading(group.title, group.rows.length)}</span>
            </summary>
            {bodyMounted ? <div className="grid gap-2 pt-1">
              <p className="pl-5 text-[13px] text-secondary">{group.fix}</p>
              {group.kind === 'storage-full' ? <ProjectMethodStorageReportDetails refreshKey={storageReportRefreshKey} /> : null}
              {isMarginTextGroup ? (
                <div className="grid gap-2" data-project-method-margin-marks-review="true">
                  {currentMarginScan?.failed ? (
                    <div className="flex flex-wrap items-center gap-2" data-project-method-margin-marks-failed="true" role="status">
                      <p className="text-[12px] text-secondary">{COPY.marginMarksScanFailed}</p>
                      <button className={BUTTON} disabled={busy} onClick={() => setMarginScanRetry(count => count + 1)} type="button">{COPY.marginMarksTryAgain}</button>
                    </div>
                  ) : currentMarginScan?.loading || !scannedMarginMarks ? (
                    <p className="text-[12px] text-secondary" role="status">{COPY.scanningMarginMarks}</p>
                  ) : scannedMarginMarks.overflow ? (
                    <p className="text-[12px] text-secondary" data-project-method-margin-marks-overflow="true" role="status">
                      {COPY.tooManyMarginMarks}
                    </p>
                  ) : scannedMarginMarks.marks.length === 0 ? (
                    <p className="text-[12px] text-secondary" role="status">{COPY.noReviewableMarginMarks}</p>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h4 className="text-[12px] font-medium text-primary">{COPY.marginMarksHeading}</h4>
                        {selectableMarginMarkIds.length >= 4 ? (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              className={BUTTON}
                              disabled={busy || selectableMarginMarkIds.every(id => tickedMarginMarks.has(id))}
                              onClick={() => setTickedMarginMarks(new Set(selectableMarginMarkIds))}
                              type="button"
                            >
                              {COPY.tickAllMarginMarks}
                            </button>
                            <button
                              className={BUTTON}
                              disabled={busy || tickedMarginMarks.size === 0}
                              onClick={() => setTickedMarginMarks(new Set())}
                              type="button"
                            >
                              {COPY.clearMarginMarks}
                            </button>
                          </div>
                        ) : null}
                      </div>
                      {heldMarginOrdinals?.size ? <p className="text-[12px] text-secondary">{COPY.marginMarksHeld(heldMarginOrdinals.size)}</p> : null}
                      <ul className="flex flex-wrap gap-2" data-project-method-margin-marks-list="true">
                        {scannedMarginMarks.marks.map((option, index) => {
                          if (option.ambiguous) {
                            return (
                              <li
                                className="flex items-center gap-2 rounded bg-panel-raised px-2 py-1.5"
                                data-project-method-margin-mark={option.id}
                                data-project-method-margin-mark-ambiguous="true"
                                key={option.id}
                              >
                                <span className="flex h-16 max-w-52 min-w-16 items-center justify-center overflow-hidden rounded bg-inset p-1">
                                  <img
                                    alt={COPY.marginMarkCropAlt(index, option.photoCount)}
                                    className="max-h-full max-w-full object-contain"
                                    src={`data:image/png;base64,${option.mark.pngBase64}`}
                                    style={marginMarkPreviewStyle(option.mark.width, option.mark.height, 200, 56)}
                                  />
                                </span>
                                <span className="grid gap-0.5 text-[11px] text-secondary">
                                  <span className="font-medium text-primary">{COPY.cantSeparateMarginMark}</span>
                                  <span className="whitespace-nowrap">{COPY.marginMarkOnPhotos(option.photoCount)}</span>
                                </span>
                              </li>
                            );
                          }
                          const checked = tickedMarginMarks.has(option.id);
                          return (
                            <li
                              className="flex items-center gap-2 rounded bg-panel-raised px-2 py-1.5"
                              data-project-method-margin-mark={option.id}
                              key={option.id}
                            >
                              <Checkbox
                                aria-label={COPY.marginMarkCheckboxLabel(index, option.photoCount)}
                                checked={checked}
                                disabled={busy}
                                label={
                                  <span className="flex items-center gap-2">
                                    <span className="flex h-16 max-w-52 min-w-16 items-center justify-center overflow-hidden rounded bg-inset p-1">
                                      <img
                                        alt={COPY.marginMarkCropAlt(index, option.photoCount)}
                                        className="max-h-full max-w-full object-contain"
                                        src={`data:image/png;base64,${option.mark.pngBase64}`}
                                        style={marginMarkPreviewStyle(option.mark.width, option.mark.height, 200, 56)}
                                      />
                                    </span>
                                    <span className="whitespace-nowrap text-[11px] text-secondary">
                                      {COPY.marginMarkOnPhotos(option.photoCount)}
                                    </span>
                                  </span>
                                }
                                onChange={event => {
                                  const isChecked = event.currentTarget.checked;
                                  setTickedMarginMarks(current => {
                                    const next = new Set(current);
                                    if (isChecked) next.add(option.id);
                                    else next.delete(option.id);
                                    return next;
                                  });
                                }}
                              />
                            </li>
                          );
                        })}
                      </ul>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          className={BUTTON}
                          data-project-method-group-action="leave-out-margin-text"
                          disabled={busy || eligibleMarginOrdinals.length === 0}
                          onClick={() => onLeaveOutMarginText?.(eligibleMarginOrdinals, selectedMarginMarks)}
                          type="button"
                        >
                          {COPY.leaveOutTickedMarks(eligibleMarginOrdinals.length)}
                        </button>
                      </div>
                    </>
                  )}
                </div>
              ) : null}
              <div className="flex flex-wrap items-center gap-2" data-project-method-group-actions={group.groupKey}>
                {shownActions.map(action => <button aria-describedby={action.describedBy}
                  aria-disabled={action.unavailable || undefined}
                  className={`${BUTTON}${action.unavailable ? ' cursor-not-allowed opacity-dim' : ''}`}
                  data-project-method-group-action={action.action} disabled={action.disabled} key={action.key}
                  onClick={event => action.run(event.currentTarget)} title={action.title} type="button">
                  {action.label}
                </button>)}
                <DropdownMenu.Root modal={false}>
                  <DropdownMenu.Trigger asChild>
                    <button aria-label={`${SELECT_COPY.more}: ${group.title}`} className={`${BUTTON} gap-1`}
                      data-project-method-group-more={group.groupKey} type="button">
                      {SELECT_COPY.more}
                      <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 text-secondary" />
                    </button>
                  </DropdownMenu.Trigger>
                  <DropdownMenu.Portal>
                    <DropdownMenu.Content align="start" {...MENU_PLACEMENT} className={'min-w-[220px] ' + MENU_SURFACE_CLASS} side="bottom" sideOffset={4}>
                      {moreActions.map(action => <MenuReasonTip key={action.key} reason={action.unavailable ? action.title : null}><DropdownMenu.Item
                        aria-describedby={action.describedBy} aria-label={action.unavailable && action.title ? `${action.label}, unavailable: ${action.title}` : undefined}
                        className={MENU_ITEM} data-project-method-group-action={action.action} disabled={action.disabled}
                        {...(action.unavailable ? REFUSED_ROW_PROPS : {})}
                        onSelect={event => {
                          if (action.unavailable) { event.preventDefault(); return; }
                          // The menu closes on select; a dialog this opens returns focus to More.
                          const opener = moreTrigger();
                          if (opener) action.run(opener);
                        }} title={action.unavailable ? undefined : action.title}>
                        {action.label}
                      </DropdownMenu.Item></MenuReasonTip>)}
                      {moreActions.length ? <DropdownMenu.Separator className={MENU_SEPARATOR_CLASS} /> : null}
                      {canSelectInProject ? <DropdownMenu.Item className={MENU_ITEM} disabled={busy}
                        onSelect={() => onSelectInProject?.(groupPhotoIds)}>
                        {COPY.selectGroupInProject(groupPhotoIds.length)}
                      </DropdownMenu.Item> : null}
                      <DropdownMenu.Item aria-label={REVIEW_COPY.downloadGroupCheckList(group.title)} className={MENU_ITEM}
                        onSelect={() => downloadChecks([group], group)}>
                        {REVIEW_COPY.downloadCheckList}
                      </DropdownMenu.Item>
                    </DropdownMenu.Content>
                  </DropdownMenu.Portal>
                </DropdownMenu.Root>
                {offersDelivery ? (
                  // Beside the delivery buttons it qualifies, so what a choice covers is read where it is made.
                  <div className="flex items-center gap-1" data-project-method-check-ticks={group.groupKey}>
                    <span className="numeric pl-1 text-[11px] text-secondary" id={tickHelpId} title={SELECT_COPY.help}>
                      <span>{SELECT_COPY.ticked(tickedRows.length, deliveryRows.length)}</span>
                      <span className="sr-only"> {SELECT_COPY.help}</span>
                    </span>
                    {deliveryRows.length > 1 ? <button className={GHOST} type="button"
                      onClick={() => setUntickedRows(current => tickedRows.length === deliveryRows.length
                        ? new Set([...current, ...tickableKeys])
                        : new Set([...current].filter(key => !tickableKeys.has(key))))}>
                      {tickedRows.length === deliveryRows.length ? SELECT_COPY.tickNone : SELECT_COPY.tickAll}
                    </button> : null}
                  </div>
                ) : null}
                {showTooFewNote ? (
                  <p className="text-[11px] text-secondary">{COPY.tryGroupTooFew}</p>
                ) : null}
              </div>
              {canTurnOffStep && heldCapability ? (
                <p className="text-[11px] text-secondary" id={turnOffEffectId}>
                  {TEACH_COPY.turnOffStepVersionEffect}
                </p>
              ) : null}
              <NeedCheckGroupCardList
                firstOpenMountedGroup={firstOpenMountedGroupKey === group.groupKey}
                groupKey={group.groupKey}
                hasMountedRovingActive={hasMountedRovingActive}
                onMountedRangeChange={handleMountedRangeChange}
                pairCards={pairCards}
                registerReveal={registerGroupReveal}
                renderRow={(row, rowIndex, position, fallbackTabbable) => renderCard(
                  row,
                  group,
                  heldMarginOrdinals?.has(row.ordinal) ?? false,
                  tickableKeys.has(groupDecisionRowKey(row)),
                  shortTitles?.[rowIndex] ?? refs.get(row.documentRefId)?.title ?? row.documentRefId,
                  position,
                  fallbackTabbable,
                )}
                rows={group.rows}
                stickyClear={sticky?.clear ?? 96}
              />
            </div> : null}
          </details>
        );
      })}
      {resolved.length > 0 ? <details className="group rounded bg-panel-raised p-3" data-project-method-resolved="true">
        <summary className="focus-ring scroll-mt-16 -mx-1.5 flex cursor-pointer list-none items-center gap-1.5 rounded px-1.5 py-0.5 text-[13px] font-semibold text-primary select-none transition-colors duration-150 ease-pro hover:bg-control-fill-hover [&::-webkit-details-marker]:hidden"
          id={resolvedId} ref={resolvedSummary}>
          <ChevronRight aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted transition-transform group-open:rotate-90" />
          <span>{DECISION_COPY.resolved(resolved.length)}</span>
        </summary>
        {Array.from(undoBatches, ([decidedAt, entries]) => <div className="flex flex-wrap items-start gap-2 border-t border-border py-2" key={decidedAt}>
          <ul className="min-w-0 flex-1 space-y-1 text-[12px]" id={`${groupId}-decision-${decidedAt}`}>
            {resolved.filter(({ record }) => record.decidedAt === decidedAt).map(({ row, record }) => <li className="break-words" key={row.ordinal}>
              <span className="text-primary">{refs.get(row.documentRefId)?.title ?? row.documentRefId}</span>
              <span className="ml-2 text-secondary">{record.kind === 'original' ? DECISION_COPY.unedited : DECISION_COPY.leftOut}</span>
            </li>)}
          </ul>
          <button aria-describedby={`${groupId}-decision-${decidedAt}`} className={BUTTON} disabled={busy} type="button" onClick={() => {
            const result = delivery && takeBackSaved({ project, jobId, store: delivery.store }, entries);
            setUndoError(result?.ok ? null : result?.reason ?? 'stale');
            if (result?.ok) setUndoFocusOrdinal(entries[0]?.ordinal ?? null);
          }}>{DECISION_COPY.undo}</button>
        </div>)}
      </details> : null}
      {fixedByYou.length ? <details className="group rounded bg-panel-raised p-3" data-project-method-fixed-by-you="true" open>
        <summary className="focus-ring -mx-1.5 flex cursor-pointer list-none flex-wrap items-baseline justify-between gap-x-3 gap-y-1 rounded px-1.5 py-0.5 select-none transition-colors duration-150 ease-pro hover:bg-control-fill-hover [&::-webkit-details-marker]:hidden">
          <span className="flex items-center gap-1.5 text-[12px] font-semibold text-primary">
            <ChevronRight aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted transition-transform group-open:rotate-90" />
            <span>{EDITED_COPY.fixedSection(fixedByYou.length)}</span>
          </span>
          <span className="text-[12px] text-secondary">{EDITED_COPY.fixedNote}</span>
        </summary>
        <ul className="grid gap-1.5 pt-2.5">
          {fixedByYou.map(row => {
            const title = refs.get(row.documentRefId)?.title ?? row.documentRefId;
            return <li className="flex flex-wrap items-center gap-2 text-[12px]" data-project-method-fixed-photo={row.documentRefId} key={row.ordinal}>
              <span className="min-w-0 truncate text-primary" title={title}>{title}</span>
              <span className="font-medium text-primary">{EDITED_COPY.fixedPill}</span>
              {terminal ? <button
                className={BUTTON}
                disabled={busy}
                onClick={() => {
                  const ok = clearFix({ id: projectId, createdAt: projectCreatedAt }, jobId, row.ordinal);
                  setTakeBackFailedKey(ok ? null : fixKey(row.ordinal));
                }}
                type="button"
              >
                {EDITED_COPY.takeBack}
              </button> : null}
              {terminal && takeBackFailedKey !== null && takeBackFailedKey === fixKey(row.ordinal) ? <p className="w-full text-[12px] text-primary" role="status">{EDITED_COPY.takeBackFailed}</p> : null}
            </li>;
          })}
        </ul>
      </details> : null}
      <ChoicesFailedLine project={project} />
      {undoError ? <p role="alert" className="text-[12px] text-primary">{undoError === 'stale' ? DECISION_COPY.undoChanged : DECISION_COPY.storage}</p> : null}
      {confirmation ? <ProjectMethodGroupDecision busy={busy} snapshot={confirmation.snapshot}
        onClose={() => setConfirmation(null)}
        onConfirm={confirmDecision}
        returnFocus={() => {
          // The card now at the decided group's first position, by list order: with windowed or folded groups it may
          // not be in the page yet, and focusCheck brings it in.
          const { focusCheck: focusAt, count } = latestFocusCheck.current;
          if (!confirmationSucceeded.current && confirmation.opener.isConnected) focusProjectMethodResultCard(confirmation.opener);
          else if (count > 0) focusAt(Math.max(0, Math.min(confirmation.position, count - 1)));
          else resolvedSummary.current?.focus();
        }} /> : null}
    </div>
  );
}
