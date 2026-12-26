/**
 * Exact proportional live preview of any calendar page, rendered directly from
 * `CalendarPageLayout` so every margin, rule, dot, text run, and photo frame
 * matches the generated 300 DPI layered Document.
 *
 * Multi-line `\n`-separated text stacks (day columns, week numbers, strip day
 * headers) render each row individually at `top = (y + row * lineHeight * fontSize) * scale`
 * with `lineHeight: 1` (zero CSS half-leading) so the preview aligns pixel-for-pixel
 * with `renderTextToPixels`.
 */

import {
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import { ImagePlus, X } from 'lucide-react';

import type { CalendarPageLayout, CalendarTextSpec } from '@/lib/document/calendar/calendarLayout';
import type { TextRun } from '@/model/Layer';
import type { Point, Size } from '@/model/types';

export interface CalendarPreviewPhoto {
  readonly key: string;
  readonly name: string;
  readonly url: string | null;
  readonly size?: Size;
  readonly focus: Point;
}

interface CalendarPagePreviewProps {
  readonly layout: CalendarPageLayout;
  readonly photo: CalendarPreviewPhoto | null;
  readonly maxWidth: number;
  readonly maxHeight: number;
  readonly onFocusChange?: (focus: Point) => void;
  readonly onChoosePhoto?: () => void;
  readonly onRemovePhoto?: () => void;
  readonly onDropFiles?: (files: readonly File[]) => void;
}

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

function spareOutside(natural: Size, frame: Size): Point {
  if (natural.w <= 0 || natural.h <= 0 || frame.w <= 0 || frame.h <= 0) return { x: 0, y: 0 };
  const scale = Math.max(frame.w / natural.w, frame.h / natural.h);
  return { x: natural.w * scale - frame.w, y: natural.h * scale - frame.h };
}

function sliceRunsForLine(
  runs: readonly TextRun[] | undefined,
  lineStart: number,
  lineEnd: number,
): readonly TextRun[] | undefined {
  if (!runs || runs.length === 0) return undefined;
  const sliced: TextRun[] = [];
  for (const run of runs) {
    const start = Math.max(lineStart, run.start);
    const end = Math.min(lineEnd, run.end);
    if (end > start) {
      sliced.push({ start: start - lineStart, end: end - lineStart, style: run.style });
    }
  }
  return sliced.length > 0 ? sliced : undefined;
}

function renderStyledContent(content: string, runs: readonly TextRun[] | undefined, scale: number) {
  if (!runs || runs.length === 0) return content;

  const nodes: React.ReactNode[] = [];
  let cursor = 0;
  for (let i = 0; i < runs.length; i += 1) {
    const run = runs[i]!;
    if (run.start > cursor) {
      nodes.push(<span key={`g-${cursor.toString()}`}>{content.slice(cursor, run.start)}</span>);
    }
    const style: CSSProperties = {
      ...(run.style.color ? { color: run.style.color } : {}),
      ...(run.style.fontWeight ? { fontWeight: run.style.fontWeight } : {}),
      ...(run.style.fontSize ? { fontSize: Math.max(3, run.style.fontSize * scale) } : {}),
      ...(run.style.italic ? { fontStyle: 'italic' } : {}),
    };
    nodes.push(
      <span key={`r-${run.start.toString()}`} style={style}>
        {content.slice(run.start, run.end)}
      </span>,
    );
    cursor = run.end;
  }
  if (cursor < content.length) {
    nodes.push(<span key={`t-${cursor.toString()}`}>{content.slice(cursor)}</span>);
  }
  return nodes;
}

function renderPreviewText(text: CalendarTextSpec, scale: number) {
  const isRotated180 = text.rotation !== undefined && Math.abs(Math.abs(text.rotation) - Math.PI) < 1e-3;
  const baseStyle: CSSProperties = {
    position: 'absolute',
    left: text.x * scale,
    ...(text.boxWidth !== undefined ? { width: text.boxWidth * scale } : {}),
    fontFamily: text.fontFamily,
    fontSize: Math.max(3, text.fontSize * scale),
    fontWeight: text.fontWeight,
    fontStyle: text.italic ? 'italic' : 'normal',
    color: text.color,
    textAlign: text.align,
    letterSpacing: text.letterSpacing * scale,
    textTransform: text.caps === 'all' ? 'uppercase' : 'none',
    pointerEvents: 'none',
    fontVariantNumeric: 'tabular-nums',
    ...(isRotated180 ? { transform: 'rotate(180deg)', transformOrigin: 'center center' } : {}),
  };

  // Render explicit `\n`-separated lines individually at top-aligned canvas cadence
  // with `lineHeight: 1` (zero CSS half-leading) so day numerals match `renderTextToPixels`.
  if (text.content.includes('\n')) {
    const lines = text.content.split('\n');
    const step = text.lineHeight * text.fontSize;
    const nodes: React.ReactNode[] = [];
    let offset = 0;
    for (let r = 0; r < lines.length; r += 1) {
      const line = lines[r]!;
      const lineStart = offset;
      const lineEnd = offset + line.length;
      offset = lineEnd + 1; // +1 for '\n'
      if (line.trim().length === 0) continue;
      const lineRuns = sliceRunsForLine(text.runs, lineStart, lineEnd);
      nodes.push(
        <div
          key={`${text.id}-l-${r.toString()}`}
          style={{
            ...baseStyle,
            top: (text.y + r * step) * scale,
            lineHeight: 1,
            whiteSpace: 'pre',
          }}
        >
          {renderStyledContent(line, lineRuns, scale)}
        </div>,
      );
    }
    return nodes;
  }

  const wrapsInBox = text.boxWidth !== undefined && text.boxHeight !== undefined;
  return (
    <div
      key={text.id}
      style={{
        ...baseStyle,
        top: text.y * scale,
        ...(text.boxHeight !== undefined ? { height: text.boxHeight * scale } : {}),
        lineHeight: wrapsInBox ? text.lineHeight : 1,
        whiteSpace: wrapsInBox ? 'pre-wrap' : 'pre',
        overflow: text.overflow === 'clip' ? 'hidden' : 'visible',
      }}
    >
      {renderStyledContent(text.content, text.runs, scale)}
    </div>
  );
}

export function CalendarPagePreview({
  layout,
  photo,
  maxWidth,
  maxHeight,
  onFocusChange,
  onChoosePhoto,
  onRemovePhoto,
  onDropFiles,
}: CalendarPagePreviewProps) {
  const scale = Math.min(maxWidth / layout.width, maxHeight / layout.height);
  const sheetW = Math.round(layout.width * scale);
  const sheetH = Math.round(layout.height * scale);

  const [fileOver, setFileOver] = useState(false);
  const dragRef = useRef<{ startX: number; startY: number; startFocus: Point; spare: Point } | null>(null);

  const frame = layout.photoFrame;
  const frameStyle: CSSProperties = {
    left: frame.x * scale,
    top: frame.y * scale,
    width: frame.w * scale,
    height: frame.h * scale,
  };

  const handlePhotoPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!photo || !onFocusChange || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const img = event.currentTarget.querySelector('img');
    const natural = photo.size ?? (img && img.naturalWidth > 0 ? { w: img.naturalWidth, h: img.naturalHeight } : { w: 1, h: 1 });
    const spare = spareOutside(natural, { w: event.currentTarget.clientWidth, h: event.currentTarget.clientHeight });
    dragRef.current = { startX: event.clientX, startY: event.clientY, startFocus: photo.focus, spare };
  };

  const handlePhotoPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const held = dragRef.current;
    if (!held || !onFocusChange) return;
    const dx = event.clientX - held.startX;
    const dy = event.clientY - held.startY;
    onFocusChange({
      x: held.spare.x > 0.5 ? clamp01(held.startFocus.x - dx / held.spare.x) : held.startFocus.x,
      y: held.spare.y > 0.5 ? clamp01(held.startFocus.y - dy / held.spare.y) : held.startFocus.y,
    });
  };

  const handlePhotoPointerUp = () => {
    dragRef.current = null;
  };

  const handlePhotoKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!photo || !onFocusChange) return;
    const step = 0.08;
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      onFocusChange({ ...photo.focus, x: clamp01(photo.focus.x + step) });
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      onFocusChange({ ...photo.focus, x: clamp01(photo.focus.x - step) });
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      onFocusChange({ ...photo.focus, y: clamp01(photo.focus.y + step) });
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      onFocusChange({ ...photo.focus, y: clamp01(photo.focus.y - step) });
    }
  };

  const dropHandlers = onDropFiles
    ? {
        onDragOver: (event: DragEvent) => {
          event.preventDefault();
          setFileOver(true);
        },
        onDragLeave: () => setFileOver(false),
        onDrop: (event: DragEvent) => {
          event.preventDefault();
          setFileOver(false);
          const files = Array.from(event.dataTransfer.files);
          if (files.length > 0) onDropFiles(files);
        },
      }
    : {};

  return (
    <div
      className="grid w-full place-items-center rounded-floating bg-canvas p-3 select-none"
      data-calendar-preview-stage="true"
      style={{ height: maxHeight + 24 }}
      {...dropHandlers}
    >
      <div
        className={'relative overflow-hidden shadow-[0_6px_28px_rgba(0,0,0,0.34),0_0_0_1px_var(--hairline)] ' + (fileOver ? 'outline outline-2 outline-offset-2 outline-[var(--door)]' : '')}
        data-calendar-sheet="true"
        style={{
          width: sheetW,
          height: sheetH,
          backgroundColor: layout.paperColor,
        }}
      >
        {/* Photo frame */}
        {photo ? (
          <div className="group/photo absolute overflow-hidden" style={frameStyle}>
            <div
              aria-label={`Frame ${photo.name}. Use arrow keys or drag to reframe.`}
              className="focus-ring h-full w-full touch-none cursor-grab active:cursor-grabbing"
              data-calendar-photo-frame="true"
              onKeyDown={handlePhotoKeyDown}
              onPointerCancel={handlePhotoPointerUp}
              onPointerDown={handlePhotoPointerDown}
              onPointerMove={handlePhotoPointerMove}
              onPointerUp={handlePhotoPointerUp}
              role="button"
              tabIndex={0}
            >
              {photo.url ? (
                <img
                  alt=""
                  className="pointer-events-none block h-full w-full object-cover"
                  draggable={false}
                  src={photo.url}
                  style={{
                    objectPosition: `${(photo.focus.x * 100).toFixed(2)}% ${(photo.focus.y * 100).toFixed(2)}%`,
                  }}
                />
              ) : (
                <span className="grid h-full w-full place-items-center bg-control-fill px-2 text-center text-[10px] leading-3.5 text-secondary">
                  {photo.name}
                </span>
              )}
            </div>
            {onRemovePhoto ? (
              <button
                aria-label={`Remove ${photo.name}`}
                className="focus-ring absolute right-1.5 top-1.5 grid h-5 w-5 place-items-center rounded-full bg-elevated text-primary opacity-0 shadow-floating transition-opacity duration-[var(--motion-fast)] group-focus-within/photo:opacity-100 group-hover/photo:opacity-100 focus-visible:opacity-100"
                data-calendar-remove-active-photo="true"
                onClick={(event) => {
                  event.stopPropagation();
                  onRemovePhoto();
                }}
                type="button"
              >
                <X aria-hidden="true" size={11} />
              </button>
            ) : null}
          </div>
        ) : (
          <button
            aria-label="Choose photo for this page"
            className="focus-ring absolute grid place-items-center transition-colors duration-[var(--motion-fast)] hover:opacity-85"
            data-calendar-photo-frame="empty"
            disabled={!onChoosePhoto}
            onClick={onChoosePhoto}
            style={{
              ...frameStyle,
              backgroundColor: 'rgba(128,128,128,0.12)',
              color: 'rgba(128,128,128,0.72)',
            }}
            type="button"
          >
            <ImagePlus aria-hidden="true" size={20} />
          </button>
        )}

        {/* Vector rules, hairlines, fold guide, and own-day coral dots */}
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full"
          viewBox={`0 0 ${layout.width.toString()} ${layout.height.toString()}`}
        >
          {layout.rules.map((rule) => (
            <line
              key={rule.id}
              stroke={rule.color}
              strokeDasharray={rule.dash ? rule.dash.join(' ') : undefined}
              strokeWidth={Math.max(rule.width, 1 / Math.max(0.01, scale))}
              x1={rule.x1}
              x2={rule.x2}
              y1={rule.y1}
              y2={rule.y2}
            />
          ))}
          {layout.dots.map((dot) => (
            <circle
              cx={dot.cx}
              cy={dot.cy}
              fill={dot.color}
              key={dot.id}
              r={Math.max(dot.radius, 1.4 / Math.max(0.01, scale))}
            />
          ))}
        </svg>

        {/* Live typographic layers */}
        {layout.texts.map((text) => renderPreviewText(text, scale))}
      </div>
    </div>
  );
}
