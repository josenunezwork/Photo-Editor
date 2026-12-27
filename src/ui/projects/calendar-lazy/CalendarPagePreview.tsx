/** Proportional live preview of a calendar page rendered directly from `CalendarPageLayout`. */

import { useRef, useState, type CSSProperties, type DragEvent, type KeyboardEvent, type PointerEvent } from 'react';
import { ImagePlus, X } from 'lucide-react';

import type { CalendarPageLayout, CalendarTextSpec } from '@/lib/document/calendar/calendarLayout';
import type { TextRun } from '@/model/Layer';
import type { Point, Size } from '@/model/types';

export interface CalendarPreviewPhoto { readonly key: string; readonly name: string; readonly url: string | null; readonly size?: Size; readonly focus: Point }
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

function renderRuns(content: string, runs: readonly TextRun[] | undefined, scale: number) {
  if (!runs?.length) return content;
  const out: React.ReactNode[] = [];
  let cur = 0;
  for (const r of runs) {
    if (r.start > cur) out.push(<span key={`g${cur}`}>{content.slice(cur, r.start)}</span>);
    out.push(<span key={`r${r.start}`} style={{ ...(r.style.color ? { color: r.style.color } : {}), ...(r.style.fontWeight ? { fontWeight: r.style.fontWeight } : {}), ...(r.style.fontSize ? { fontSize: Math.max(3, r.style.fontSize * scale) } : {}), ...(r.style.letterSpacing !== undefined ? { letterSpacing: r.style.letterSpacing * scale } : {}) }}>{content.slice(r.start, r.end)}</span>);
    cur = r.end;
  }
  if (cur < content.length) out.push(<span key={`t${cur}`}>{content.slice(cur)}</span>);
  return out;
}

function renderText(text: CalendarTextSpec, scale: number) {
  const rot180 = text.rotation !== undefined && Math.abs(Math.abs(text.rotation) - Math.PI) < 1e-3;
  const base: CSSProperties = {
    position: 'absolute', left: text.x * scale, ...(text.boxWidth !== undefined ? { width: text.boxWidth * scale } : {}),
    fontFamily: text.fontFamily, fontSize: Math.max(3, text.fontSize * scale), fontWeight: text.fontWeight, color: text.color,
    textAlign: text.align, letterSpacing: text.letterSpacing * scale, textTransform: text.caps === 'all' ? 'uppercase' : 'none',
    pointerEvents: 'none', fontVariantNumeric: 'tabular-nums', ...(rot180 ? { transform: 'rotate(180deg)', transformOrigin: 'center center' } : {}),
  };
  if (text.content.includes('\n')) {
    const step = text.lineHeight * text.fontSize;
    let off = 0;
    return text.content.split('\n').map((line, r) => {
      const start = off, end = off + line.length; off = end + 1;
      if (!line.trim()) return null;
      const lineRuns = text.runs?.map((run) => ({ start: Math.max(start, run.start) - start, end: Math.min(end, run.end) - start, style: run.style })).filter((run) => run.end > run.start);
      return <div key={`${text.id}-${r}`} style={{ ...base, top: (text.y + r * step) * scale, lineHeight: 1, whiteSpace: 'pre', ...(text.overflow === 'clip' ? { overflowX: 'clip' } : {}) }}>{renderRuns(line, lineRuns, scale)}</div>;
    });
  }
  const wraps = text.boxWidth !== undefined && text.boxHeight !== undefined && text.boxHeight > text.fontSize * text.lineHeight * 1.35;
  return (
    <div key={text.id} style={{ ...base, top: text.y * scale, ...(text.boxHeight !== undefined ? { height: text.boxHeight * scale } : {}), lineHeight: wraps ? text.lineHeight : 1, whiteSpace: wraps ? 'pre-wrap' : 'pre', ...(text.overflow === 'clip' ? (wraps ? { overflow: 'hidden' } : { overflowX: 'clip' }) : { overflow: 'visible' }) }}>
      {renderRuns(text.content, text.runs, scale)}
    </div>
  );
}

export function CalendarPagePreview({ layout, photo, maxWidth, maxHeight, onFocusChange, onChoosePhoto, onRemovePhoto, onDropFiles }: {
  readonly layout: CalendarPageLayout; readonly photo: CalendarPreviewPhoto | null; readonly maxWidth: number; readonly maxHeight: number;
  readonly onFocusChange?: (focus: Point) => void; readonly onChoosePhoto?: () => void; readonly onRemovePhoto?: () => void; readonly onDropFiles?: (files: readonly File[]) => void;
}) {
  const scale = Math.min(maxWidth / layout.width, maxHeight / layout.height);
  const [fileOver, setFileOver] = useState(false);
  const dragRef = useRef<{ x: number; y: number; f: Point; sx: number; sy: number } | null>(null);
  const frameStyle: CSSProperties = { left: layout.photoFrame.x * scale, top: layout.photoFrame.y * scale, width: layout.photoFrame.w * scale, height: layout.photoFrame.h * scale };

  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!photo || !onFocusChange || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const img = e.currentTarget.querySelector('img');
    const nat = photo.size ?? (img?.naturalWidth ? { w: img.naturalWidth, h: img.naturalHeight } : { w: 1, h: 1 });
    const cw = e.currentTarget.clientWidth, ch = e.currentTarget.clientHeight, s = Math.max(cw / nat.w, ch / nat.h);
    dragRef.current = { x: e.clientX, y: e.clientY, f: photo.focus, sx: nat.w * s - cw, sy: nat.h * s - ch };
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || !onFocusChange) return;
    onFocusChange({ x: d.sx > 0.5 ? clamp01(d.f.x - (e.clientX - d.x) / d.sx) : d.f.x, y: d.sy > 0.5 ? clamp01(d.f.y - (e.clientY - d.y) / d.sy) : d.f.y });
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!photo || !onFocusChange) return;
    const dirs: Record<string, readonly [number, number]> = { ArrowLeft: [0.08, 0], ArrowRight: [-0.08, 0], ArrowUp: [0, 0.08], ArrowDown: [0, -0.08] };
    const delta = dirs[e.key];
    if (delta) { e.preventDefault(); onFocusChange({ x: clamp01(photo.focus.x + delta[0]), y: clamp01(photo.focus.y + delta[1]) }); }
  };

  return (
    <div
      className="grid w-full place-items-center rounded-floating bg-canvas p-3 select-none"
      data-calendar-preview-stage="true"
      onDragLeave={onDropFiles ? () => setFileOver(false) : undefined}
      onDragOver={onDropFiles ? (e: DragEvent) => { e.preventDefault(); setFileOver(true); } : undefined}
      onDrop={onDropFiles ? (e: DragEvent) => { e.preventDefault(); setFileOver(false); if (e.dataTransfer.files.length) onDropFiles(Array.from(e.dataTransfer.files)); } : undefined}
      style={{ height: maxHeight + 24 }}
    >
      <div className={'relative overflow-hidden shadow-[0_6px_28px_rgba(0,0,0,0.34),0_0_0_1px_var(--hairline)] ' + (fileOver ? 'outline outline-2 outline-offset-2 outline-[var(--door)]' : '')} data-calendar-sheet="true" style={{ width: Math.round(layout.width * scale), height: Math.round(layout.height * scale), backgroundColor: layout.paperColor }}>
        {photo ? (
          <div className="group/photo absolute overflow-hidden" style={frameStyle}>
            <div aria-label={`Frame ${photo.name}. Use arrow keys or drag to reframe.`} className="focus-ring h-full w-full touch-none cursor-grab active:cursor-grabbing" data-calendar-photo-frame="true" onKeyDown={onKey} onPointerCancel={() => { dragRef.current = null; }} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={() => { dragRef.current = null; }} role="button" tabIndex={0}>
              {photo.url ? <img alt="" className="pointer-events-none block h-full w-full object-cover" draggable={false} src={photo.url} style={{ objectPosition: `${(photo.focus.x * 100).toFixed(2)}% ${(photo.focus.y * 100).toFixed(2)}%` }} /> : <span className="grid h-full w-full place-items-center bg-control-fill px-2 text-center text-[10px] text-secondary">{photo.name}</span>}
            </div>
            {onRemovePhoto ? <button aria-label={`Remove ${photo.name}`} className="focus-ring absolute right-1.5 top-1.5 grid h-5 w-5 place-items-center rounded-full bg-elevated text-primary opacity-0 shadow-floating transition-opacity duration-[var(--motion-fast)] group-hover/photo:opacity-100 focus-visible:opacity-100" data-calendar-remove-active-photo="true" onClick={(e) => { e.stopPropagation(); onRemovePhoto(); }} type="button"><X aria-hidden="true" size={11} /></button> : null}
          </div>
        ) : (
          <button aria-label="Choose photo for this page" className="focus-ring absolute grid place-items-center transition-colors duration-[var(--motion-fast)] hover:opacity-85" data-calendar-photo-frame="empty" disabled={!onChoosePhoto} onClick={onChoosePhoto} style={{ ...frameStyle, backgroundColor: 'rgba(128,128,128,0.12)', color: 'rgba(128,128,128,0.72)' }} type="button">
            <ImagePlus aria-hidden="true" size={20} />
          </button>
        )}
        <svg aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full" viewBox={`0 0 ${layout.width} ${layout.height}`}>
          {layout.rules.map((r) => <line key={r.id} stroke={r.color} strokeDasharray={r.dash?.join(' ')} strokeWidth={Math.max(r.width, 1 / Math.max(0.01, scale))} x1={r.x1} x2={r.x2} y1={r.y1} y2={r.y2} />)}
          {layout.dots.map((d) => <circle cx={d.cx} cy={d.cy} fill={d.color} key={d.id} r={Math.max(d.radius, 1.15 / Math.max(0.01, scale))} />)}
        </svg>
        {layout.texts.map((t) => renderText(t, scale))}
      </div>
    </div>
  );
}
