import {
  forwardRef,
  memo,
  useCallback,
  useImperativeHandle,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { ImagePlus, X } from 'lucide-react';

import {
  clampPhotoDuration,
  MAX_FILM_PHOTOS,
  MAX_PHOTO_DURATION_SEC,
  MIN_FILM_PHOTOS,
  MIN_PHOTO_DURATION_SEC,
  type FilmTimeline,
} from '@/lib/movingPicture/photoFilmPlan';
import { shortName } from '@/ui/dialogs/multiPhotoDocument';

import { PHOTO_FILM_COPY as COPY } from './photoFilmCopy';
import type { FilmPhotoItem } from './photoFilmSources';

const PX_PER_SEC = 29;
const TITLE_CHIP_PX = 42;
const CLOSING_CHIP_PX = 42;
const GAP_PX = 4;
const PLAYHEAD_MARGIN_PX = 48;

export interface PhotoFilmTimelineHandle {
  setPlayheadTime(timeSec: number): void;
}

interface PhotoFilmTimelineProps {
  readonly photos: readonly FilmPhotoItem[];
  readonly timeline: FilmTimeline;
  readonly disabled: boolean;
  readonly onReorder: (fromIndex: number, toIndex: number) => void;
  readonly onDurationChange: (id: string, durationSec: number) => void;
  readonly onSeek: (timeSec: number) => void;
  readonly onRemove: (id: string) => void;
  readonly onAddMore?: () => void;
}

/**
 * Horizontal filmstrip under the preview: drag any photo to reorder, pull its
 * right edge to change its duration (2 to 4 s), click any photo to seek there.
 * The playhead hairline updates imperatively with zero React re-renders.
 */
export const PhotoFilmTimeline = memo(forwardRef<PhotoFilmTimelineHandle, PhotoFilmTimelineProps>(function PhotoFilmTimeline(
  { disabled, onAddMore, onDurationChange, onRemove, onReorder, onSeek, photos, timeline },
  ref,
) {
  const trackRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const playheadRef = useRef<HTMLDivElement>(null);
  const timelineRef = useRef(timeline);
  timelineRef.current = timeline;

  const [dragState, setDragState] = useState<{ readonly from: number; readonly over: number } | null>(null);
  const [resizing, setResizing] = useState<{ readonly id: string; readonly durationSec: number } | null>(null);

  const dragOriginRef = useRef<{
    readonly fromIndex: number;
    readonly startX: number;
    moved: boolean;
    overIndex: number;
  } | null>(null);

  const resizeOriginRef = useRef<{
    readonly id: string;
    readonly startX: number;
    readonly startDuration: number;
  } | null>(null);
  const lastXRef = useRef(0);

  // Maps timeline seconds cleanly to horizontal pixel position along the strip.
  const timeToTrackX = useCallback((timeSec: number): number => {
    const tl = timelineRef.current;
    const hasTitleChip = tl.hasTitle;
    let x = hasTitleChip ? TITLE_CHIP_PX + GAP_PX : 0;

    if (tl.segments.length === 0) return x;
    if (hasTitleChip && tl.titleStyle === 'card' && timeSec < tl.segments[0]!.startSec) {
      const frac = tl.segments[0]!.startSec > 0 ? timeSec / tl.segments[0]!.startSec : 0;
      return Math.max(0, frac * TITLE_CHIP_PX);
    }

    for (let i = 0; i < tl.segments.length; i += 1) {
      const seg = tl.segments[i]!;
      const tileW = Math.round(seg.durationSec * PX_PER_SEC);
      const segSpanEnd = i < tl.segments.length - 1 ? tl.segments[i + 1]!.startSec : seg.endSec;
      if (timeSec <= segSpanEnd || i === tl.segments.length - 1) {
        if (timeSec <= seg.endSec) {
          const frac = Math.min(1, Math.max(0, (timeSec - seg.startSec) / Math.max(0.01, segSpanEnd - seg.startSec)));
          return x + frac * tileW;
        }
        x += tileW + GAP_PX;
        break;
      }
      x += tileW + GAP_PX;
    }

    if (tl.hasClosing && timeSec >= tl.closingStartSec) {
      const closingFrac = Math.min(1, Math.max(0, (timeSec - tl.closingStartSec) / Math.max(0.01, tl.closingEndSec - tl.closingStartSec)));
      return x + closingFrac * CLOSING_CHIP_PX;
    }
    return x;
  }, []);

  useImperativeHandle(ref, () => ({
    setPlayheadTime(timeSec: number) {
      const marker = playheadRef.current;
      if (!marker) return;
      const x = Math.round(timeToTrackX(timeSec));
      marker.style.transform = `translate3d(${x.toString()}px, 0, 0)`;
      // A long strip turns its page when the playhead crosses an edge, never under a person's hand.
      const scroller = scrollerRef.current;
      const crossed = lastXRef.current !== x;
      lastXRef.current = x;
      if (!scroller || !crossed || dragOriginRef.current || resizeOriginRef.current || scroller.matches(':hover')) return;
      if (x < scroller.scrollLeft || x > scroller.scrollLeft + scroller.clientWidth - PLAYHEAD_MARGIN_PX) {
        scroller.scrollLeft = Math.max(0, x - PLAYHEAD_MARGIN_PX);
      }
    },
  }), [timeToTrackX]);

  const computeDropIndex = useCallback((clientX: number): number => {
    const track = trackRef.current;
    if (!track) return 0;
    const tiles = track.querySelectorAll<HTMLElement>('[data-film-tile-index]');
    let target = tiles.length - 1;
    for (let i = 0; i < tiles.length; i += 1) {
      const rect = tiles[i]!.getBoundingClientRect();
      if (clientX < rect.left + rect.width / 2) {
        target = i;
        break;
      }
    }
    return Math.max(0, Math.min(photos.length - 1, target));
  }, [photos.length]);

  const handleTilePointerDown = (event: ReactPointerEvent<HTMLDivElement>, index: number) => {
    if (disabled || event.button !== 0) return;
    const target = event.target as HTMLElement;
    if (target.closest('[data-film-resize-handle]') || target.closest('[data-film-remove-btn]')) return;

    event.currentTarget.setPointerCapture(event.pointerId);
    dragOriginRef.current = { fromIndex: index, startX: event.clientX, moved: false, overIndex: index };
  };

  const handleTilePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const origin = dragOriginRef.current;
    if (!origin) return;
    if (!origin.moved && Math.abs(event.clientX - origin.startX) > 6) {
      origin.moved = true;
    }
    if (!origin.moved) return;
    const over = computeDropIndex(event.clientX);
    if (over !== origin.overIndex || dragState === null) {
      origin.overIndex = over;
      setDragState({ from: origin.fromIndex, over });
    }
  };

  const handleTilePointerUp = (event: ReactPointerEvent<HTMLDivElement>, index: number) => {
    const origin = dragOriginRef.current;
    dragOriginRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setDragState(null);
    if (!origin) return;
    if (origin.moved) {
      if (origin.overIndex !== origin.fromIndex) {
        onReorder(origin.fromIndex, origin.overIndex);
      }
      return;
    }
    const seg = timeline.segments[index];
    if (seg) onSeek(seg.startSec + seg.fadeInSec);
  };

  const handleTilePointerCancel = (event: ReactPointerEvent<HTMLDivElement>) => {
    dragOriginRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setDragState(null);
  };

  const handleResizePointerDown = (event: ReactPointerEvent<HTMLButtonElement>, photo: FilmPhotoItem) => {
    if (disabled || event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    resizeOriginRef.current = { id: photo.id, startX: event.clientX, startDuration: photo.durationSec };
    setResizing({ id: photo.id, durationSec: photo.durationSec });
  };

  const handleResizePointerMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const origin = resizeOriginRef.current;
    if (!origin) return;
    const deltaSec = (event.clientX - origin.startX) / PX_PER_SEC;
    const nextDuration = clampPhotoDuration(origin.startDuration + deltaSec);
    setResizing({ id: origin.id, durationSec: nextDuration });
    onDurationChange(origin.id, nextDuration);
  };

  const handleResizePointerUp = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (!resizeOriginRef.current) return;
    resizeOriginRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setResizing(null);
  };

  const handleResizePointerCancel = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (!resizeOriginRef.current) return;
    resizeOriginRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setResizing(null);
  };

  const handleTileKeyDown = (event: KeyboardEvent<HTMLDivElement>, index: number) => {
    if (disabled) return;
    if (event.altKey && event.key === 'ArrowLeft' && index > 0) {
      event.preventDefault();
      onReorder(index, index - 1);
    } else if (event.altKey && event.key === 'ArrowRight' && index < photos.length - 1) {
      event.preventDefault();
      onReorder(index, index + 1);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      const seg = timeline.segments[index];
      if (seg) onSeek(seg.startSec + seg.fadeInSec);
    }
  };

  const handleResizeKeyDown = (event: KeyboardEvent<HTMLButtonElement>, photo: FilmPhotoItem) => {
    if (disabled) return;
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      onDurationChange(photo.id, clampPhotoDuration(photo.durationSec - 0.2));
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      onDurationChange(photo.id, clampPhotoDuration(photo.durationSec + 0.2));
    }
  };

  return (
    <div
      aria-label={COPY.timelineLabel}
      className="relative overflow-x-auto rounded-floating bg-control-fill px-2.5 py-2 shadow-[inset_0_0_0_1px_var(--control-hairline)]"
      data-photo-film-timeline=""
      ref={scrollerRef}
      role="region"
    >
      <div className="relative flex w-max items-stretch gap-1" ref={trackRef}>
        {/* Imperative coral playhead line */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-1 bottom-0 left-0 z-20 w-[2px] rounded-full bg-accent"
          ref={playheadRef}
          style={{ transform: 'translate3d(0px, 0, 0)' }}
        />

        {timeline.hasTitle ? (
          <button
            className="focus-ring flex h-14 shrink-0 flex-col items-center justify-center rounded bg-elevated px-1.5 text-[10px] font-medium text-secondary shadow-[inset_0_0_0_1px_var(--control-hairline)] transition-colors duration-[var(--mo-hover)] hover:text-primary"
            disabled={disabled}
            onClick={() => onSeek(0)}
            style={{ width: TITLE_CHIP_PX }}
            type="button"
          >
            {COPY.titleChip}
          </button>
        ) : null}

        {photos.map((photo, index) => {
          const widthPx = Math.round(photo.durationSec * PX_PER_SEC);
          const isDragged = dragState?.from === index;
          const isDropTarget = dragState !== null && dragState.over === index && dragState.from !== index;
          const isResizingThis = resizing?.id === photo.id;
          return (
            <div
              aria-label={`${shortName(photo.name)}, ${COPY.secondsShort(photo.durationSec)}`}
              className={
                'group relative flex h-14 shrink-0 select-none overflow-hidden rounded bg-elevated shadow-[inset_0_0_0_1px_var(--control-hairline)] transition-opacity duration-[var(--mo-hover)] '
                + (isDragged ? 'opacity-45 ' : '')
                + (isDropTarget ? 'ring-2 ring-accent ' : '')
                + (disabled ? 'cursor-default' : 'cursor-grab active:cursor-grabbing')
              }
              data-film-photo-id={photo.id}
              data-film-tile-index={index}
              key={photo.id}
              onKeyDown={(event) => handleTileKeyDown(event, index)}
              onPointerCancel={handleTilePointerCancel}
              onPointerDown={(event) => handleTilePointerDown(event, index)}
              onPointerMove={handleTilePointerMove}
              onPointerUp={(event) => handleTilePointerUp(event, index)}
              role="button"
              style={{ width: widthPx }}
              tabIndex={disabled ? -1 : 0}
              title={`${shortName(photo.name)} · ${COPY.secondsShort(photo.durationSec)}`}
            >
              {photo.thumbUrl ? (
                <img
                  alt=""
                  className="pointer-events-none block h-full w-full object-cover"
                  draggable={false}
                  src={photo.thumbUrl}
                />
              ) : (
                <span className="grid h-full w-full place-items-center px-1 text-[10px] text-muted">
                  {index + 1}
                </span>
              )}

              {/* Subtle bottom scrim with photo index + duration */}
              <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-black/75 via-black/35 to-transparent px-1.5 pb-1 pt-3 text-[10px] leading-none text-white">
                <span className="numeric opacity-85">{index + 1}</span>
                <span className={'numeric ' + (isResizingThis ? 'font-semibold' : 'opacity-90')}>
                  {COPY.secondsShort(photo.durationSec)}
                </span>
              </div>

              {/* Remove photo button when above minimum */}
              {!disabled && photos.length > MIN_FILM_PHOTOS ? (
                <button
                  aria-label={COPY.removePhoto(photo.name)}
                  className="focus-ring absolute left-1 top-1 grid h-4 w-4 place-items-center rounded-full bg-black/65 text-white opacity-0 transition-opacity duration-[var(--mo-hover)] group-hover:opacity-100 focus:opacity-100"
                  data-film-remove-btn=""
                  onClick={(event) => {
                    event.stopPropagation();
                    onRemove(photo.id);
                  }}
                  type="button"
                >
                  <X aria-hidden size={10} />
                </button>
              ) : null}

              {/* Right-edge duration pull handle (2.0 s to 4.0 s) */}
              {!disabled ? (
                <button
                  aria-label={COPY.dragHandleHint(photo.name)}
                  aria-valuemax={MAX_PHOTO_DURATION_SEC}
                  aria-valuemin={MIN_PHOTO_DURATION_SEC}
                  aria-valuenow={photo.durationSec}
                  className="focus-ring absolute inset-y-0 right-0 z-10 flex w-2.5 cursor-ew-resize items-center justify-center bg-transparent transition-colors hover:bg-black/30"
                  data-film-resize-handle={photo.id}
                  onKeyDown={(event) => handleResizeKeyDown(event, photo)}
                  onPointerCancel={handleResizePointerCancel}
                  onPointerDown={(event) => handleResizePointerDown(event, photo)}
                  onPointerMove={handleResizePointerMove}
                  onPointerUp={handleResizePointerUp}
                  role="slider"
                  title={COPY.dragHandleHint(photo.name)}
                  type="button"
                >
                  <span className="h-5 w-[2px] rounded-full bg-white/80 shadow-sm" />
                </button>
              ) : null}
            </div>
          );
        })}

        {timeline.hasClosing ? (
          <button
            className="focus-ring flex h-14 shrink-0 flex-col items-center justify-center rounded bg-elevated px-1.5 text-[10px] font-medium text-secondary shadow-[inset_0_0_0_1px_var(--control-hairline)] transition-colors duration-[var(--mo-hover)] hover:text-primary"
            disabled={disabled}
            onClick={() => onSeek(timeline.closingStartSec + 0.05)}
            style={{ width: CLOSING_CHIP_PX }}
            type="button"
          >
            {COPY.closingChip}
          </button>
        ) : null}

        {onAddMore && !disabled && photos.length < MAX_FILM_PHOTOS ? (
          <button
            aria-label={COPY.addMore}
            className="focus-ring flex h-14 w-12 shrink-0 flex-col items-center justify-center gap-0.5 rounded bg-elevated text-secondary shadow-[inset_0_0_0_1px_var(--control-hairline)] transition-colors duration-[var(--mo-hover)] hover:bg-control-fill-hover hover:text-primary"
            data-film-add-more=""
            onClick={onAddMore}
            type="button"
          >
            <ImagePlus aria-hidden size={14} />
            <span className="text-[10px]">{COPY.addPhotosShort}</span>
          </button>
        ) : null}
      </div>
    </div>
  );
}));
