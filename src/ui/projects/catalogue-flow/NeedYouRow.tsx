import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { AskMark } from '@/ui/primitives/AskMark';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { LibraryThumbnailImage } from '@/ui/projects/LibraryThumbnailImage';
import { ASK, GHOST, ICON_GHOST, RESERVE_LABEL, SECONDARY_LIFTED } from '@/ui/projects/projectButtonStyles';
import { ProjectHoldGlyph, ProjectLineGlyph } from '@/ui/projects/projectHoldGlyphs';
import {
  buildReviewWindowLayout,
  computeReviewWindowRange,
  REVIEW_CARD_GAP,
  REVIEW_STOREFRONT_ESTIMATED_HEIGHT,
  REVIEW_WINDOW_THRESHOLD,
  shouldWindowReviewSection,
  type ReviewWindowViewport,
} from '@/ui/projects/project-methods-lazy/projectMethodReviewWindow';
import { refusedProjectControlName } from '@/ui/projects/refusedProjectControlCopy';
import { NEED_YOU_COPY as COPY, type NeedYouReasonKind } from './needYouCopy';
import {
  groupNeedYouPhotos, NEED_YOU_SHOWN_REASONS, needYouShownGroups, needYouThumbs, needYouUsesLines,
  type NeedYouGroup, type NeedYouHeldPhoto, type NeedYouPhotoRef,
} from './needYouGroups';

export interface NeedYouRowProps<T extends NeedYouPhotoRef = LibraryDocumentRef> {
  /** Held photos to group by reason; groups appear as photos become held during or after a run. */
  readonly held: readonly NeedYouHeldPhoto<T>[];
  /** Opens the first photo of a group in the editor with the group's reason as Ask's opening line. */
  readonly onFixWithAsk: (firstPhoto: T, reason: NeedYouReasonKind) => void;
  /** Applies "Use Originals" to every photo in the group. */
  readonly onUseOriginals: (refs: readonly T[]) => void;
  /** Applies "Leave Out" to every photo in the group. */
  readonly onLeaveOut: (refs: readonly T[]) => void;
  /** Renders one full photo tile; keeps this view decoupled from the grid tile. */
  readonly renderTile: (ref: T) => ReactNode;
  /** True while a group decision is being applied; decision buttons stay focusable with `aria-disabled`. */
  readonly applying?: boolean;
  /** Refusal reason for Use Originals and Leave Out while a run is live or paused; keeps Fix with Ask and tiles usable. */
  readonly decisionsDisabledReason?: string | null;
  /** Optional class for a wrapping tile row so callers can align with their grid's card sizing. */
  readonly tileRowClassName?: string;
  /** A 40 px thumbnail for a line. Absent: the line shows label, count and buttons only. */
  readonly renderThumb?: (ref: T) => ReactNode;
  /** How many the band's Keep keeps now, for the closing sentence. 0 or absent: no sentence. */
  readonly readyCount?: number;
  /** Results the person set aside, in run order. They are NOT also in `held`. */
  readonly setAside?: readonly T[];
  readonly onPutBack?: (refs: readonly T[]) => void;
  readonly onFixSetAsideWithAsk?: (firstPhoto: T) => void;
  /** Drawn as "Leave Out" on the set-aside line only when given. */
  readonly onLeaveOutSetAside?: (refs: readonly T[]) => void;
  /** A seat for other surfaces: extra buttons before a reason's own (before Fix with Ask), and a block under its line. */
  readonly renderGroupExtras?: (group: NeedYouGroup<T>) => { readonly actions?: ReactNode; readonly below?: ReactNode } | null;
}

const SEAT_PX = 40;
const SEAT_GAP_PX = 4;
/** Fallback tile width and gap (`gap-3`) before an expanded line's first tile measures. */
const DEFAULT_NEED_YOU_TILE_WIDTH = 200;
const NEED_YOU_TILE_GAP_PX = REVIEW_CARD_GAP;
const GROUP = 'border-t border-hairline first:border-t-0';
const TILE_ROW = 'flex flex-wrap items-start gap-3';
/** A line's 12 px glyph and its 6 px gap: what sits under a line starts under its words, not under its glyph. */
const UNDER_WORDS = 'pl-[18px]';

// Shared ResizeObserver across NeedYouRow's windowed tile list; released when the last watch unmounts.
const needYouResizeWatches = new Map<Element, Set<(entry: ResizeObserverEntry) => void>>();
let sharedNeedYouResizeObserver: ResizeObserver | null = null;

function observeNeedYouResize(element: Element, onResize: (entry: ResizeObserverEntry) => void): () => void {
  if (typeof ResizeObserver === 'undefined') return () => undefined;
  sharedNeedYouResizeObserver ??= new ResizeObserver(entries => {
    for (const entry of entries) {
      const listeners = needYouResizeWatches.get(entry.target);
      if (!listeners) continue;
      for (const listener of [...listeners]) listener(entry);
    }
  });
  let listeners = needYouResizeWatches.get(element);
  if (!listeners) {
    listeners = new Set();
    needYouResizeWatches.set(element, listeners);
    sharedNeedYouResizeObserver.observe(element);
  }
  listeners.add(onResize);
  return () => {
    const current = needYouResizeWatches.get(element);
    if (!current) return;
    current.delete(onResize);
    if (current.size === 0) {
      needYouResizeWatches.delete(element);
      sharedNeedYouResizeObserver?.unobserve?.(element);
      if (needYouResizeWatches.size === 0) {
        sharedNeedYouResizeObserver?.disconnect();
        sharedNeedYouResizeObserver = null;
      }
    }
  };
}

function findNeedYouScrollHost(start: HTMLElement | null): HTMLElement | null {
  let scrollHost: HTMLElement | null = start;
  while (scrollHost?.parentElement && !/(auto|scroll)/u.test(getComputedStyle(scrollHost).overflowY)) {
    scrollHost = scrollHost.parentElement;
  }
  return scrollHost;
}

function isNeedYouDocumentScrollHost(element: HTMLElement): boolean {
  return element === document.documentElement || element === document.body;
}

type NeedYouWindowViewportState = 'unmeasured' | 'unwindowed' | ReviewWindowViewport;

function NeedYouTileList<T extends NeedYouPhotoRef>({
  id,
  tilesKey,
  refs,
  renderTile,
  tileRowClassName,
}: {
  readonly id: string;
  readonly tilesKey: string;
  readonly refs: readonly T[];
  readonly renderTile: (ref: T) => ReactNode;
  readonly tileRowClassName?: string;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [viewportState, setViewportState] = useState<NeedYouWindowViewportState>(() =>
    refs.length > REVIEW_WINDOW_THRESHOLD ? 'unmeasured' : 'unwindowed',
  );
  const [tileMetrics, setTileMetrics] = useState<{ readonly width: number; readonly height: number } | null>(null);

  const waitingInitialMeasure = refs.length > REVIEW_WINDOW_THRESHOLD && viewportState === 'unmeasured';
  const viewport = typeof viewportState === 'object' ? viewportState : null;
  const windowed = shouldWindowReviewSection(refs.length, viewport);
  const ordinals = useMemo(() => Array.from({ length: refs.length }, (_, index) => index), [refs.length]);
  const rowHeight = tileMetrics?.height ?? REVIEW_STOREFRONT_ESTIMATED_HEIGHT;
  const layoutColumns = viewport?.columns ?? 0;
  const layout = useMemo(
    () => (windowed && layoutColumns > 0 ? buildReviewWindowLayout(ordinals, layoutColumns, rowHeight, NEED_YOU_TILE_GAP_PX) : null),
    [windowed, layoutColumns, ordinals, rowHeight],
  );
  const range = useMemo(
    () => (layout && viewport ? computeReviewWindowRange(layout, refs.length, viewport.top, viewport.height) : null),
    [layout, viewport, refs.length],
  );
  const latest = useRef({ refsLength: refs.length, tileMetrics, viewportState, viewport, layout, range });
  latest.current = { refsLength: refs.length, tileMetrics, viewportState, viewport, layout, range };

  const readViewport = useCallback((): ReviewWindowViewport | null => {
    const host = hostRef.current;
    if (!host) return null;
    const scrollHost = findNeedYouScrollHost(host);
    if (!scrollHost) return null;
    const width = host.clientWidth;
    const height = isNeedYouDocumentScrollHost(scrollHost) ? window.innerHeight : scrollHost.clientHeight;
    if (width <= 0 || height <= 0) return null;
    const hostTop = isNeedYouDocumentScrollHost(scrollHost) ? 0 : scrollHost.getBoundingClientRect().top + scrollHost.clientTop;
    const top = Math.round(hostTop - host.getBoundingClientRect().top);
    const tileWidth = latest.current.tileMetrics?.width ?? DEFAULT_NEED_YOU_TILE_WIDTH;
    const columns = Math.max(1, Math.floor((width + NEED_YOU_TILE_GAP_PX) / (tileWidth + NEED_YOU_TILE_GAP_PX)));
    return { width, top, height, columns };
  }, []);

  const syncViewport = useCallback((): boolean => {
    const next = readViewport();
    const { viewportState: currentState, viewport: current, layout: currentLayout, range: currentRange, refsLength } = latest.current;
    if (!next) {
      if (currentState !== 'unwindowed') setViewportState('unwindowed');
      return false;
    }
    if (current && currentLayout && currentRange && current.width === next.width && current.height === next.height && current.columns === next.columns) {
      const nextRange = computeReviewWindowRange(currentLayout, refsLength, next.top, next.height);
      if (nextRange.startRow === currentRange.startRow && nextRange.endRow === currentRange.endRow) return false;
    }
    setViewportState(next);
    return true;
  }, [readViewport]);

  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const scrollHost = findNeedYouScrollHost(host);
    if (!scrollHost) return;
    syncViewport();
    const scrollTarget: EventTarget = isNeedYouDocumentScrollHost(scrollHost) ? window : scrollHost;
    const onScroll = () => { syncViewport(); };
    scrollTarget.addEventListener('scroll', onScroll, { passive: true });
    const unobserveHost = observeNeedYouResize(host, () => { syncViewport(); });
    const unobserveScrollHost = scrollHost !== host && !isNeedYouDocumentScrollHost(scrollHost)
      ? observeNeedYouResize(scrollHost, () => { syncViewport(); })
      : () => undefined;
    return () => {
      scrollTarget.removeEventListener('scroll', onScroll);
      unobserveHost();
      unobserveScrollHost();
    };
  }, [syncViewport]);

  useLayoutEffect(() => {
    syncViewport();
  }, [refs.length, tileMetrics, syncViewport]);

  const startIndex = waitingInitialMeasure ? 0 : (range ? range.startIndex : 0);
  const endIndex = waitingInitialMeasure ? 0 : (range ? range.endIndex : refs.length);
  const mountedRefs = startIndex === 0 && endIndex === refs.length ? refs : refs.slice(startIndex, endIndex);

  // Measure the first rendered tile once mounted so column count and row height match the grid's current tile size.
  useLayoutEffect(() => {
    if (!windowed) return;
    const firstTile = hostRef.current?.querySelector<HTMLElement>('[data-need-you-tile]');
    if (!firstTile) return;
    const measure = () => {
      const rect = firstTile.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const width = Math.round(rect.width);
      const height = Math.round(rect.height);
      setTileMetrics(current => (
        current && Math.abs(current.width - width) < 1 && Math.abs(current.height - height) < 1
          ? current
          : { width, height }
      ));
    };
    measure();
    return observeNeedYouResize(firstTile, measure);
  }, [endIndex, startIndex, windowed]);

  const listStyle: CSSProperties | undefined = range && (range.paddingTop > 0 || range.paddingBottom > 0)
    ? { paddingTop: range.paddingTop || undefined, paddingBottom: range.paddingBottom || undefined, overflowAnchor: 'none' }
    : windowed ? { overflowAnchor: 'none' } : undefined;

  return (
    <div className="mo-reveal pb-3 pt-1">
      <div
        ref={hostRef}
        id={id}
        className={tileRowClassName ?? TILE_ROW}
        data-need-you-tiles={tilesKey}
        style={listStyle}
      >
        {/* The tiles rise in one after another; the stylesheet stops counting at five, so a long line does not keep the person waiting. */}
        {mountedRefs.map((ref, localIndex) => (
          <div key={ref.id} className="mo-reveal min-w-0" style={{ '--mo-i': localIndex } as CSSProperties} data-need-you-tile={ref.id}>{renderTile(ref)}</div>
        ))}
      </div>
    </div>
  );
}

/**
 * The page's thumbnail for a line's seat. It reads the stored thumbnail and nothing else: the grid's own thumbnail
 * decodes a photo that has none and stores what it drew, which from a 40 px seat would be a 40 px stored thumbnail.
 */
export function NeedYouThumb({ photo }: { readonly photo: Pick<LibraryDocumentRef, 'thumbnail'> }) {
  return <LibraryThumbnailImage value={photo.thumbnail} fallback={null} className="h-full w-full object-cover" decoding="async" />;
}

/** One decision button. While refused it keeps focus, refuses the click and says why. */
function Act({ kind, label, className, busy, reason, onClick, children }: {
  kind: string; label: string; className: string; busy: boolean; reason?: string | null; onClick: () => void; children?: ReactNode;
}) {
  const refused = busy || Boolean(reason);
  const refusalReason = busy ? COPY.busyRefusal : reason ?? null;
  return (
    <button type="button" className={className} data-need-you-action={kind}
      aria-label={refusalReason === null ? undefined : refusedProjectControlName(label, refusalReason)}
      {...busyRefusal(refused, onClick, refusalReason ?? undefined)}>
      {children}{label}
    </button>
  );
}

/**
 * A line's thumbnails. The box takes only the width the label and buttons leave (its own content never widens the
 * line), so on a narrow line thumbnails go first and the buttons stay; the `+n` counts every photo not drawn.
 */
function Thumbs<T extends NeedYouPhotoRef>({ refs, renderThumb }: { refs: readonly T[]; renderThumb: (ref: T) => ReactNode }) {
  const host = useRef<HTMLDivElement>(null);
  const [seats, setSeats] = useState<number | null>(null);
  useLayoutEffect(() => {
    const node = host.current;
    if (!node || typeof ResizeObserver === 'undefined') return;
    // No width means not laid out (a hidden pane, a test): keep the full count and let the box clip.
    const measure = () => setSeats(node.clientWidth > 0 ? Math.floor((node.clientWidth + SEAT_GAP_PX) / (SEAT_PX + SEAT_GAP_PX)) : null);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const { thumbs, more } = needYouThumbs(refs.length, seats);
  return (
    <div ref={host} aria-hidden="true" className="flex h-10 min-w-0 flex-1 items-center gap-1 overflow-hidden" data-need-you-thumbs="true">
      {refs.slice(0, thumbs).map(ref => (
        <span key={ref.id} className="block size-10 shrink-0 overflow-hidden rounded bg-inset" data-need-you-thumb={ref.id}>{renderThumb(ref)}</span>
      ))}
      {more > 0 ? <span className="numeric grid size-10 shrink-0 place-items-center rounded bg-inset text-[12px] text-secondary" data-need-you-more-thumbs="true">{COPY.moreThumbs(more)}</span> : null}
    </div>
  );
}

/**
 * One 44 px line: glyph and words, thumbnails, the buttons at the right edge, and a chevron that opens the full
 * tiles under it. When the line is too narrow the buttons wrap under the words; none is ever hidden.
 */
function NeedYouLine<T extends NeedYouPhotoRef>({ id, reason, glyph, text, name, refs, open, onToggle, actions, below, renderThumb, renderTile, tileRowClassName }: {
  id: string; reason?: NeedYouReasonKind; glyph: ReactNode; text: string; name: string; refs: readonly T[]; open: boolean; onToggle: () => void;
  actions: ReactNode; below?: ReactNode; renderThumb?: (ref: T) => ReactNode; renderTile: (ref: T) => ReactNode; tileRowClassName?: string;
}) {
  const tilesId = `${id}-tiles`;
  const toggleName = open ? COPY.hidePhotos(name) : COPY.showPhotos(name);
  return <>
    <div className="flex min-h-11 flex-wrap items-center gap-x-2 gap-y-1" data-need-you-line={reason} data-need-you-group-header={reason}>
      <h3 id={id} className="numeric inline-flex min-w-0 max-w-full items-center gap-1.5 text-[12px] font-medium text-primary">
        {glyph}<span className="truncate">{text}</span>
      </h3>
      {renderThumb ? <Thumbs refs={refs} renderThumb={renderThumb} /> : null}
      <div role="group" aria-label={COPY.groupActionsLabel(name)} className="ml-auto flex flex-wrap items-center gap-1.5">
        {actions}
        <Tooltip content={toggleName} side="top">
          <button type="button" className={ICON_GHOST} aria-expanded={open} aria-controls={open ? tilesId : undefined}
            aria-label={toggleName} data-need-you-toggle="true" onClick={onToggle}>
            <ChevronDown aria-hidden="true" className={`size-4 transition-transform duration-150 ease-pro motion-reduce:transition-none ${open ? 'rotate-180' : ''}`.trimEnd()} />
          </button>
        </Tooltip>
      </div>
    </div>
    {below === undefined || below === null || below === false ? null : <div className={UNDER_WORDS} data-need-you-below="true">{below}</div>}
    {open ? (
      <NeedYouTileList id={tilesId} tilesKey={reason ?? 'set-aside'} refs={refs} renderTile={renderTile} tileRowClassName={tileRowClassName} />
    ) : null}
  </>;
}

/**
 * The "need you" section above the project grid: one line per reason (largest first, run order inside), at most
 * three before "more reasons", then the results the person set aside, then a sentence saying Keep need not wait.
 * When every reason has one photo there is nothing to group, so each photo is a full tile with its buttons under it.
 * Presentation and grouping only: every decision is a callback and nothing here is stored.
 */
export function NeedYouRow<T extends NeedYouPhotoRef = LibraryDocumentRef>({
  held, onFixWithAsk, onUseOriginals, onLeaveOut, renderTile, applying = false, decisionsDisabledReason = null, tileRowClassName,
  renderThumb, readyCount = 0, setAside = [], onPutBack, onFixSetAsideWithAsk, onLeaveOutSetAside, renderGroupExtras,
}: NeedYouRowProps<T>) {
  const baseId = useId();
  const groups = useMemo(() => groupNeedYouPhotos(held), [held]);
  // One set of tiles open at a time: a reason's key, or `set-aside`.
  const [open, setOpen] = useState<string | null>(null);
  const [all, setAll] = useState(false);

  if (groups.length === 0 && setAside.length === 0) return null;

  const headingId = `${baseId}-heading`;
  const setAsideId = `${baseId}-set-aside`;
  const lines = needYouUsesLines(groups);
  const { shown, more } = needYouShownGroups(groups, all);
  const toggle = (key: string) => setOpen(current => (current === key ? null : key));
  // Another surface's buttons for this reason come first: they settle the reason outright, Fix with Ask opens work.
  const reasonActions = (group: NeedYouGroup<T>, extra: ReactNode) => <>
    {extra}
    <Act kind="fix-with-ask" label={COPY.fixWithAsk} className={ASK} busy={applying} onClick={() => onFixWithAsk(group.refs[0]!, group.reason)}>
      <AskMark size={14} tone="current" className="text-ask" />
    </Act>
    <Act kind="use-originals" label={COPY.originals(group.refs.length)} className={SECONDARY_LIFTED} busy={applying} reason={decisionsDisabledReason} onClick={() => onUseOriginals(group.refs)} />
    <Act kind="leave-out" label={COPY.leaveOut(group.refs.length)} className={GHOST} busy={applying} reason={decisionsDisabledReason} onClick={() => onLeaveOut(group.refs)} />
  </>;

  return (
    <section aria-labelledby={held.length > 0 ? headingId : setAsideId} className="mt-3 rounded-panel bg-panel px-3 py-2" data-need-you-row="true">
      {held.length > 0 ? (
        <h2 id={headingId} className="numeric text-[11px] font-semibold uppercase leading-5 tracking-wide text-primary" data-need-you-heading="true">
          {COPY.heading(held.length)}
        </h2>
      ) : null}

      <div className={held.length > 0 ? 'mt-1' : undefined}>
        {lines || groups.length === 0 ? null : (
          <div className={`pb-2 ${tileRowClassName ?? TILE_ROW}`} data-need-you-tiles="plain">
            {groups.map(group => {
              const extras = renderGroupExtras?.(group) ?? null;
              const ref = group.refs[0]!;
              return (
                <div key={group.reason} role="group" aria-label={group.label} className="flex min-w-0 flex-col gap-1.5" data-need-you-group={group.reason}>
                  <div className="min-w-0" data-need-you-tile={ref.id}>{renderTile(ref)}</div>
                  {/* Zero width with a full-width floor: the buttons wrap to the tile's width instead of widening it. */}
                  <div role="group" aria-label={COPY.groupActionsLabel(group.label)} className="flex w-0 min-w-full flex-wrap items-center gap-1.5">
                    {reasonActions(group, extras?.actions)}
                  </div>
                  {/* No glyph stands over a plain tile, so what sits under its buttons takes no indent. */}
                  {extras?.below}
                </div>
              );
            })}
          </div>
        )}

        {lines ? shown.map(group => {
          const extras = renderGroupExtras?.(group) ?? null;
          const lineId = `${baseId}-line-${group.reason}`;
          return (
            <div key={group.reason} role="group" aria-labelledby={lineId} className={GROUP} data-need-you-group={group.reason}>
              <NeedYouLine id={lineId} reason={group.reason} glyph={<ProjectHoldGlyph family={group.glyph} className="text-warn" />}
                text={COPY.reasonLine(group.label, group.refs.length)} name={group.label} refs={group.refs}
                open={open === group.reason} onToggle={() => toggle(group.reason)} actions={reasonActions(group, extras?.actions)}
                below={extras?.below} renderThumb={renderThumb} renderTile={renderTile} tileRowClassName={tileRowClassName} />
            </div>
          );
        }) : null}

        {lines && groups.length > NEED_YOU_SHOWN_REASONS ? (
          <div className={`flex min-h-9 items-center ${GROUP}`}>
            <button type="button" className={GHOST} aria-expanded={all} data-need-you-more="true" onClick={() => setAll(value => !value)}>
              <span className={RESERVE_LABEL} data-reserve={more > 0 ? COPY.showFewer : COPY.moreReasons(groups.length - NEED_YOU_SHOWN_REASONS)}>
                {more > 0 ? COPY.moreReasons(more) : COPY.showFewer}
              </span>
            </button>
          </div>
        ) : null}

        {setAside.length > 0 ? (
          <div role="group" aria-labelledby={setAsideId} className={GROUP} data-need-you-set-aside="true">
            <NeedYouLine id={setAsideId} glyph={<ProjectLineGlyph kind="aside" className="text-secondary" />}
              text={COPY.setAside(setAside.length)} name={COPY.setAsideLabel} refs={setAside}
              open={open === 'set-aside'} onToggle={() => toggle('set-aside')}
              renderThumb={renderThumb} renderTile={renderTile} tileRowClassName={tileRowClassName}
              actions={<>
                {onPutBack ? <Act kind="put-back" label={COPY.putBack} className={SECONDARY_LIFTED} busy={applying} onClick={() => onPutBack(setAside)} /> : null}
                {onFixSetAsideWithAsk ? (
                  <Act kind="fix-set-aside-with-ask" label={COPY.fixWithAsk} className={ASK} busy={applying} onClick={() => onFixSetAsideWithAsk(setAside[0]!)}>
                    <AskMark size={14} tone="current" className="text-ask" />
                  </Act>
                ) : null}
                {onLeaveOutSetAside ? <Act kind="leave-out-set-aside" label={COPY.leaveOut(setAside.length)} className={GHOST} busy={applying} onClick={() => onLeaveOutSetAside(setAside)} /> : null}
              </>} />
          </div>
        ) : null}
      </div>

      {readyCount > 0 ? <p className="mt-1 text-[12px] leading-5 text-secondary" data-need-you-waits="true">{COPY.theyWait(readyCount)}</p> : null}
    </section>
  );
}
