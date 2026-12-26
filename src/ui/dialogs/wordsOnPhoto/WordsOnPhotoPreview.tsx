import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';
import { clsx } from 'clsx';

import { readableTextFilter } from '@/lib/text/readableText';
import { paintText } from '@/lib/text/text';
import type { WordsLayoutItem, WordsOnPhotoLayout } from '@/lib/text/wordsOnPhoto/arrangements';
import type { TextAlign } from '@/model/Layer';

/** Draws one or more text items scaled from document space into a crisp DPR canvas. */
function TextOverlayCanvas({
  className,
  displayHeight,
  displayWidth,
  items,
  photoHeight,
  photoWidth,
}: {
  className?: string;
  displayHeight: number;
  displayWidth: number;
  items: readonly WordsLayoutItem[];
  photoHeight: number;
  photoWidth: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const scale = displayWidth / Math.max(1, photoWidth);
  const titleLike = items.find((item) => item.role === 'title') ?? items[0];
  const sharedReadable = items.reduce<WordsLayoutItem['readable']>((strongest, item) => {
    if (!item.readable) return strongest;
    return !strongest || item.readable.strength > strongest.strength ? item.readable : strongest;
  }, null);

  useLayoutEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || displayWidth <= 0 || displayHeight <= 0) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const pxW = Math.max(1, Math.round(displayWidth * dpr));
    const pxH = Math.max(1, Math.round(displayHeight * dpr));
    if (canvas.width !== pxW || canvas.height !== pxH) {
      canvas.width = pxW;
      canvas.height = pxH;
    }
    ctx.clearRect(0, 0, pxW, pxH);
    ctx.save();
    ctx.scale(pxW / Math.max(1, photoWidth), pxH / Math.max(1, photoHeight));
    for (const item of items) {
      paintText(ctx, item.text);
    }
    ctx.restore();
  }, [displayHeight, displayWidth, items, photoHeight, photoWidth]);

  const filter = titleLike ? readableTextFilter(titleLike.text, sharedReadable, scale) : undefined;
  return (
    <canvas
      aria-hidden="true"
      className={clsx('pointer-events-none absolute inset-0 h-full w-full', className)}
      ref={ref}
      style={filter ? { filter } : undefined}
    />
  );
}

/** One text layer rendered with its own exact per-layer Readable soft shade in the large preview. */
function SingleItemCanvas({
  displayHeight,
  displayWidth,
  item,
  photoHeight,
  photoWidth,
}: {
  displayHeight: number;
  displayWidth: number;
  item: WordsLayoutItem;
  photoHeight: number;
  photoWidth: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const scale = displayWidth / Math.max(1, photoWidth);

  useLayoutEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || displayWidth <= 0 || displayHeight <= 0) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const pxW = Math.max(1, Math.round(displayWidth * dpr));
    const pxH = Math.max(1, Math.round(displayHeight * dpr));
    if (canvas.width !== pxW || canvas.height !== pxH) {
      canvas.width = pxW;
      canvas.height = pxH;
    }
    ctx.clearRect(0, 0, pxW, pxH);
    ctx.save();
    ctx.scale(pxW / Math.max(1, photoWidth), pxH / Math.max(1, photoHeight));
    paintText(ctx, item.text);
    ctx.restore();
  }, [displayHeight, displayWidth, item, photoHeight, photoWidth]);

  const filter = readableTextFilter(item.text, item.readable, scale);
  return (
    <canvas
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 h-full w-full"
      ref={ref}
      style={filter ? { filter } : undefined}
    />
  );
}

/** Measures a container's inner content box so photo previews fit any window width without clipping. */
function useMeasuredBox(
  ref: RefObject<HTMLElement | null>,
  fallbackWidth: number,
  fallbackHeight: number,
): { readonly width: number; readonly height: number } {
  const [size, setSize] = useState({ width: fallbackWidth, height: fallbackHeight });

  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return undefined;
    const read = () => {
      const style = window.getComputedStyle(node);
      const padX = (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0);
      const padY = (Number.parseFloat(style.paddingTop) || 0) + (Number.parseFloat(style.paddingBottom) || 0);
      const width = Math.max(0, Math.floor(node.clientWidth - padX));
      const height = Math.max(0, Math.floor(node.clientHeight - padY));
      if (width > 0 && height > 0) {
        setSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
      }
    };
    read();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(read);
    observer.observe(node);
    return () => observer.disconnect();
  }, [ref]);

  return size;
}

/**
 * Large interactive live preview of the selected arrangement on the person's photo.
 * Dragging the word block repositions it smoothly anywhere inside the photo and re-evaluates
 * ink contrast and soft shade live.
 */
export function WordsOnPhotoStage({
  isPlaceholder,
  isSampling = false,
  isSlowSampling = false,
  layout,
  onMoveBlock,
  photoHeight,
  photoUrl,
  photoWidth,
}: {
  isPlaceholder: boolean;
  isSampling?: boolean;
  isSlowSampling?: boolean;
  layout: WordsOnPhotoLayout;
  onMoveBlock: (origin: { readonly x: number; readonly y: number }, align: TextAlign) => void;
  photoHeight: number;
  photoUrl: string | null;
  photoWidth: number;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const boxSize = useMeasuredBox(containerRef, 480, 240);
  const scale = Math.min(boxSize.width / Math.max(1, photoWidth), boxSize.height / Math.max(1, photoHeight));
  const displayW = Math.max(1, Math.round(photoWidth * scale));
  const displayH = Math.max(1, Math.round(photoHeight * scale));
  const [dragging, setDragging] = useState(false);
  const [hovered, setHovered] = useState(false);
  const dragRef = useRef<{
    readonly pointerId: number;
    readonly startClientX: number;
    readonly startClientY: number;
    readonly startX: number;
    readonly startY: number;
    readonly align: TextAlign;
  } | null>(null);

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startX: layout.blockBox.x,
      startY: layout.blockBox.y,
      align: layout.align,
    };
    setDragging(true);
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = (event.clientX - drag.startClientX) / scale;
    const dy = (event.clientY - drag.startClientY) / scale;
    onMoveBlock({ x: Math.round(drag.startX + dx), y: Math.round(drag.startY + dy) }, drag.align);
  };

  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId === event.pointerId) {
      dragRef.current = null;
      setDragging(false);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = Math.round(Math.min(photoWidth, photoHeight) * (event.shiftKey ? 0.04 : 0.015));
    let dx = 0;
    let dy = 0;
    if (event.key === 'ArrowLeft') dx = -step;
    else if (event.key === 'ArrowRight') dx = step;
    else if (event.key === 'ArrowUp') dy = -step;
    else if (event.key === 'ArrowDown') dy = step;
    else return;
    event.preventDefault();
    onMoveBlock({ x: layout.blockBox.x + dx, y: layout.blockBox.y + dy }, layout.align);
  };

  const box = layout.blockBox;
  const hitPad = 8;
  const hitLeft = Math.max(0, box.x * scale - hitPad);
  const hitTop = Math.max(0, box.y * scale - hitPad);
  const hitWidth = Math.min(displayW - hitLeft, Math.max(32, box.w * scale + hitPad * 2));
  const hitHeight = Math.min(displayH - hitTop, Math.max(24, box.h * scale + hitPad * 2));

  return (
    <div
      className="grid h-[clamp(216px,31vh,284px)] w-full place-items-center overflow-hidden rounded-floating p-2"
      data-words-stage=""
      ref={containerRef}
      style={{ backgroundColor: 'var(--bg-inset-on-raised)' }}
    >
      {!photoUrl && isSlowSampling ? (
        <div
          aria-live="polite"
          className="flex flex-col items-center gap-2 px-4 text-center"
          data-words-sampling-progress=""
          role="status"
        >
          <span className="text-[12px] leading-4 text-secondary">Reading photo…</span>
          <span className="h-1 w-28 overflow-hidden rounded-full bg-[var(--hairline)]">
            <span className="block h-full w-1/2 rounded-full bg-secondary motion-safe:animate-pulse" />
          </span>
        </div>
      ) : (
        <div
          className="relative select-none overflow-hidden shadow-[0_0_0_1px_var(--hairline)]"
          style={{ width: displayW, height: displayH, backgroundColor: 'var(--bg-inset-on-raised)' }}
        >
          {photoUrl ? (
            <img
              alt=""
              aria-hidden="true"
              className="pointer-events-none block h-full w-full select-none object-fill"
              draggable={false}
              src={photoUrl}
            />
          ) : null}

          {!photoUrl && isSampling ? null : (
            <div className={clsx('pointer-events-none absolute inset-0', isPlaceholder && 'opacity-85')}>
              {layout.items.map((item) => (
                <SingleItemCanvas
                  displayHeight={displayH}
                  displayWidth={displayW}
                  item={item}
                  key={item.role}
                  photoHeight={photoHeight}
                  photoWidth={photoWidth}
                />
              ))}
            </div>
          )}

          {/* Frameless drag target over the word block — invisible at rest, whisper hairline only while dragging or hovering. */}
          <div
            aria-label="Word block position. Drag or use arrow keys to move."
            className={clsx(
              'focus-ring absolute rounded-[2px] transition-shadow duration-[var(--mo-hover)] ease-pro',
              dragging ? 'cursor-grabbing' : 'cursor-grab',
              dragging
                ? 'shadow-[0_0_0_1px_rgba(255,255,255,0.85),0_0_0_2px_rgba(0,0,0,0.4)]'
                : hovered
                  ? 'shadow-[0_0_0_1px_rgba(255,255,255,0.42)]'
                  : 'shadow-none',
            )}
            data-words-drag-handle=""
            onKeyDown={handleKeyDown}
            onPointerCancel={endDrag}
            onPointerDown={handlePointerDown}
            onPointerEnter={() => setHovered(true)}
            onPointerLeave={() => setHovered(false)}
            onPointerMove={handlePointerMove}
            onPointerUp={endDrag}
            role="slider"
            aria-valuetext={`${Math.round((box.x / Math.max(1, photoWidth)) * 100)}% across, ${Math.round((box.y / Math.max(1, photoHeight)) * 100)}% down`}
            style={{ left: hitLeft, top: hitTop, width: hitWidth, height: hitHeight }}
            tabIndex={0}
          />
        </div>
      )}
    </div>
  );
}

/** One of the eight live arrangement previews, drawn with the person's own photo and words. */
export function WordsOnPhotoTile({
  isPlaceholder,
  isSampling = false,
  layout,
  onSelect,
  photoHeight,
  photoUrl,
  photoWidth,
  selected,
}: {
  isPlaceholder: boolean;
  isSampling?: boolean;
  layout: WordsOnPhotoLayout;
  onSelect: () => void;
  photoHeight: number;
  photoUrl: string | null;
  photoWidth: number;
  selected: boolean;
}) {
  const frameRef = useRef<HTMLSpanElement>(null);
  const frameSize = useMeasuredBox(frameRef, 196, 118);
  const scale = Math.min(frameSize.width / Math.max(1, photoWidth), frameSize.height / Math.max(1, photoHeight));
  const displayW = Math.max(1, Math.round(photoWidth * scale));
  const displayH = Math.max(1, Math.round(photoHeight * scale));

  return (
    <button
      aria-label={`${layout.spec.name}, ${layout.fontLabels.join(' and ')}`}
      aria-pressed={selected}
      className={clsx(
        'group/tile focus-ring mo-press flex min-w-0 flex-col rounded text-left transition-colors duration-[var(--mo-hover)] ease-pro',
      )}
      data-words-arrangement={layout.spec.id}
      onClick={onSelect}
      type="button"
    >
      <span
        className={clsx(
          'relative grid h-[clamp(96px,13.5vh,126px)] w-full place-items-center overflow-hidden rounded',
          selected
            ? 'ring-2 ring-inset ring-accent'
            : 'ring-1 ring-inset ring-[var(--hairline)] group-hover/tile:ring-[var(--border-control)]',
        )}
        ref={frameRef}
        style={{ backgroundColor: 'var(--bg-inset-on-raised)' }}
      >
        <span className="relative block overflow-hidden" style={{ width: displayW, height: displayH }}>
          {photoUrl ? (
            <img
              alt=""
              aria-hidden="true"
              className="pointer-events-none block h-full w-full select-none object-fill"
              draggable={false}
              src={photoUrl}
            />
          ) : null}
          {!photoUrl && isSampling ? null : (
            <TextOverlayCanvas
              className={isPlaceholder ? 'opacity-85' : undefined}
              displayHeight={displayH}
              displayWidth={displayW}
              items={layout.items}
              photoHeight={photoHeight}
              photoWidth={photoWidth}
            />
          )}
        </span>
      </span>
      <span className="flex items-baseline justify-between gap-1 px-0.5 pt-1">
        <span className={clsx('truncate text-[11px] leading-4', selected ? 'font-medium text-primary' : 'text-secondary group-hover/tile:text-primary')}>
          {layout.spec.name}
        </span>
        <span className="truncate text-[10px] leading-4 text-muted">
          {layout.fontLabels[0]}
        </span>
      </span>
    </button>
  );
}
