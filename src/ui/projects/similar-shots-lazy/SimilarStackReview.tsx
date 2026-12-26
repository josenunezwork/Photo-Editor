import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject, type WheelEvent as ReactWheelEvent } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronLeft, ChevronRight, Undo2, X } from 'lucide-react';
import type { PixelBuffer } from '@/lib/export/exportFormats';
import { withCullDecodeSlot } from '@/lib/library/cull-preview-lazy/cullDecodeQueue';
import { isAnyLinkedSource } from '@/lib/library/linkedSource';
import { loadProjectDocumentCompositeRegion, loadProjectDocumentFittedComposite, type CompositeRegionResult } from '@/lib/library/projectDocuments';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { countNoun } from '@/lib/shell/copyFormat';
import { isTextEntryTarget } from '@/lib/shell/keymap';
import { documentHistoryShortcut } from '@/lib/shell/shortcutBoundaries';
import { BUTTON_PRIMARY, BUTTON_SECONDARY, BUTTON_SEGMENT, SEGMENT_TRACK } from '@/ui/primitives/buttonStyles';
import { trapModalTabKey } from '@/ui/primitives/modalFocusTrap';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { TooltipIconButton } from '@/ui/primitives/TooltipIconButton';
import { documentFlag, documentRating } from '@/ui/projects/browserModel';
import type { CullPreviewCache } from '@/ui/projects/cullPreviewCache';
import { ProjectUndoButton } from '@/ui/projects/ProjectUndoButton';
import { CULL_DISPLAY_MAX_EDGE, readPreview, useCullPreviewCache } from '@/ui/projects/useCullPreviewWorkflow';
import { useLibraryThumbnail } from '@/ui/projects/useLibraryThumbnailSource';
import { BEST_SHOT_REASON_LABELS } from './ProjectSimilarShotsGrid';
import type { RankedSimilarShot, RunnerUpNoteCode, SimilarShotStack } from './similarShotGrouping';

type ZoomMode = 'fit' | 1 | 2;
interface Bounds { readonly minX: number; readonly maxX: number; readonly minY: number; readonly maxY: number }

const MAX_PANES = 6;
const DETAIL_MAX = 1600;
const RUNNER_NOTES: Record<Exclude<RunnerUpNoteCode, null>, string> = { softer: 'Softer', 'cut-off': 'Cut off at edge', 'clipped-light': 'Harsh light', tilted: 'Tilted' };
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

function drawCanvas(canvas: HTMLCanvasElement, px: PixelBuffer): void {
  if (canvas.width !== px.width || canvas.height !== px.height) { canvas.width = px.width; canvas.height = px.height; }
  const { buffer, byteOffset, byteLength } = px.data;
  const bytes = buffer instanceof ArrayBuffer ? new Uint8ClampedArray(buffer, byteOffset, byteLength) : new Uint8ClampedArray(px.data);
  canvas.getContext('2d')?.putImageData(new ImageData(bytes, px.width, px.height), 0, 0);
}

function boundsFor(pw: number, ph: number, w: number, h: number, sx: number, sy: number): Bounds {
  const hx = w > pw ? pw / (2 * w) : 0.5, hy = h > ph ? ph / (2 * h) : 0.5;
  const minX = clamp(hx - sx, 0, 1), minY = clamp(hy - sy, 0, 1);
  return { minX, maxX: clamp(1 - hx - sx, minX, 1), minY, maxY: clamp(1 - hy - sy, minY, 1) };
}

function SyncedShotPane({ shot, rank, photo, focused, zoomMode, focusPoint, cacheRef, onFocus, onZoomTo, onPan, onStepZoom }: {
  readonly shot: RankedSimilarShot; readonly rank: number; readonly photo: LibraryDocumentRef;
  readonly focused: boolean; readonly zoomMode: ZoomMode; readonly focusPoint: { readonly normX: number; readonly normY: number };
  readonly cacheRef: RefObject<CullPreviewCache | null>;
  readonly onFocus: () => void; readonly onZoomTo: (x: number, y: number, z: 1 | 2, b: Bounds) => void;
  readonly onPan: (dx: number, dy: number, b: Bounds) => void; readonly onStepZoom: (dir: 1 | -1) => void;
}) {
  const stageRef = useRef<HTMLDivElement>(null), baseRef = useRef<HTMLCanvasElement>(null), detailRef = useRef<HTMLCanvasElement>(null);
  const [stage, setStage] = useState({ width: 0, height: 0 });
  const [displayPx, setDisplayPx] = useState<PixelBuffer | null>(null);
  const [detail, setDetail] = useState<CompositeRegionResult | null>(null);
  const dragRef = useRef<{ id: number; x: number; y: number; moved: boolean } | null>(null);
  const wasFocusedRef = useRef(false);
  const photoRef = useRef(photo);
  photoRef.current = photo;
  const detailValRef = useRef(detail);
  detailValRef.current = detail;

  const { source: thumbUrl } = useLibraryThumbnail(photo.thumbnail);
  const sourceKey = photo.source.kind === 'snapshot' ? `s:${photo.source.tileDocumentId}` : photo.source.kind === 'folder' ? `f:${photo.source.grantId}:${photo.source.path}` : photo.id;
  const linkedFull = zoomMode !== 'fit' && isAnyLinkedSource(photo.source);

  useEffect(() => {
    const cache = cacheRef.current, baseKey = cache?.keyFor(photoRef.current) ?? null;
    if (!cache || !baseKey) { setDisplayPx(null); return; }
    const key = linkedFull ? `${baseKey}:full` : baseKey;
    const hit = cache.get(key) ?? (linkedFull ? cache.get(baseKey) : null);
    if (hit) setDisplayPx(hit); else setDisplayPx(null);
    if (cache.get(key)) return;
    let active = true;
    void cache.load(key, async sig => {
      sig.throwIfAborted();
      const cur = photoRef.current;
      if (cur.source.kind === 'snapshot') {
        const tileId = cur.source.tileDocumentId;
        const fitted = await withCullDecodeSlot(sig, () => loadProjectDocumentFittedComposite(tileId, CULL_DISPLAY_MAX_EDGE));
        sig.throwIfAborted();
        return fitted ? { ...fitted.pixels, previewKind: 'saved-composite' as const } : null;
      }
      return isAnyLinkedSource(cur.source) ? readPreview(cur, linkedFull, sig, false) : null;
    }).then(px => { if (active && px) setDisplayPx(px); }).catch(() => {});
    return () => { active = false; };
  }, [cacheRef, linkedFull, sourceKey]);

  useLayoutEffect(() => {
    const node = stageRef.current;
    if (!node) return;
    const measure = () => { const r = node.getBoundingClientRect(); setStage(p => (Math.abs(p.width - r.width) < 1 && Math.abs(p.height - r.height) < 1 ? p : { width: r.width, height: r.height })); };
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(node);
    return () => ro?.disconnect();
  }, []);

  useLayoutEffect(() => { if (baseRef.current && displayPx) drawCanvas(baseRef.current, displayPx); }, [displayPx]);
  useLayoutEffect(() => { const c = detailRef.current; if (c) { if (detail) drawCanvas(c, detail.pixels); else { c.width = 0; c.height = 0; } } }, [detail]);
  useLayoutEffect(() => () => { if (baseRef.current) { baseRef.current.width = 0; baseRef.current.height = 0; } if (detailRef.current) { detailRef.current.width = 0; detailRef.current.height = 0; } }, []);

  const natW = Math.max(1, photo.width || displayPx?.width || 1), natH = Math.max(1, photo.height || displayPx?.height || 1);
  const geom = useMemo(() => {
    if (stage.width <= 0 || stage.height <= 0) return { left: 0, top: 0, width: stage.width, height: stage.height, scale: 1 };
    if (zoomMode === 'fit') {
      const scale = Math.min(1, stage.width / natW, stage.height / natH);
      return { left: (stage.width - natW * scale) / 2, top: (stage.height - natH * scale) / 2, width: natW * scale, height: natH * scale, scale };
    }
    const width = natW * zoomMode, height = natH * zoomMode;
    return {
      left: clamp(stage.width / 2 - clamp(focusPoint.normX + shot.shiftX, 0, 1) * width, Math.min(0, stage.width - width), width < stage.width ? (stage.width - width) / 2 : 0),
      top: clamp(stage.height / 2 - clamp(focusPoint.normY + shot.shiftY, 0, 1) * height, Math.min(0, stage.height - height), height < stage.height ? (stage.height - height) / 2 : 0),
      width, height, scale: zoomMode,
    };
  }, [focusPoint.normX, focusPoint.normY, natH, natW, shot.shiftX, shot.shiftY, stage.height, stage.width, zoomMode]);

  const panBounds = useMemo(() => (stage.width > 0 && stage.height > 0 && geom.width > 0 && geom.height > 0 ? boundsFor(stage.width, stage.height, geom.width, geom.height, shot.shiftX, shot.shiftY) : { minX: 0, maxX: 1, minY: 0, maxY: 1 }), [geom.height, geom.width, shot.shiftX, shot.shiftY, stage.height, stage.width]);

  // Bounded 1:1 crop for >1600px snapshots when zoomed so 6 x 24 MP panes never allocate 576 MB.
  const needsSnapDetail = photo.source.kind === 'snapshot' && zoomMode !== 'fit' && Math.max(natW, natH) > CULL_DISPLAY_MAX_EDGE;
  const visRect = useMemo(() => (!needsSnapDetail || stage.width <= 0 || stage.height <= 0 ? null : {
    x: clamp(Math.floor(-geom.left / geom.scale), 0, natW - 1), y: clamp(Math.floor(-geom.top / geom.scale), 0, natH - 1),
    width: clamp(Math.ceil(stage.width / geom.scale), 1, natW), height: clamp(Math.ceil(stage.height / geom.scale), 1, natH),
  }), [geom.left, geom.scale, geom.top, natH, natW, needsSnapDetail, stage.height, stage.width]);

  useEffect(() => { setDetail(null); }, [sourceKey]);
  useEffect(() => {
    if (!needsSnapDetail || !visRect || photoRef.current.source.kind !== 'snapshot') { if (detailValRef.current) setDetail(null); return; }
    const ex = detailValRef.current;
    if (ex && ex.sourceWidth === natW && ex.sourceHeight === natH && visRect.x >= ex.x && visRect.y >= ex.y && visRect.x + visRect.width <= ex.x + ex.pixels.width && visRect.y + visRect.height <= ex.y + ex.pixels.height) return;
    const cw = Math.min(natW, DETAIL_MAX, Math.max(visRect.width + 256, 768)), ch = Math.min(natH, DETAIL_MAX, Math.max(visRect.height + 256, 768));
    const crop = { x: clamp(Math.round(visRect.x + visRect.width / 2 - cw / 2), 0, Math.max(0, natW - cw)), y: clamp(Math.round(visRect.y + visRect.height / 2 - ch / 2), 0, Math.max(0, natH - ch)), width: cw, height: ch };
    const tileId = photoRef.current.source.tileDocumentId, ctl = new AbortController();
    const t = window.setTimeout(() => { void withCullDecodeSlot(ctl.signal, () => loadProjectDocumentCompositeRegion(tileId, crop)).then(r => { if (!ctl.signal.aborted && r) setDetail(r); }).catch(() => {}); }, ex ? 120 : 0);
    return () => { window.clearTimeout(t); ctl.abort(); };
  }, [natH, natW, needsSnapDetail, sourceKey, visRect]);

  const zoomAt = (cx: number, cy: number) => {
    if (!stageRef.current || geom.width <= 0 || geom.height <= 0) return;
    const r = stageRef.current.getBoundingClientRect(), z: 1 | 2 = natW <= stage.width && natH <= stage.height ? 2 : 1;
    onZoomTo(clamp(clamp((cx - r.left - geom.left) / geom.width, 0, 1) - shot.shiftX, 0, 1), clamp(clamp((cy - r.top - geom.top) / geom.height, 0, 1) - shot.shiftY, 0, 1), z, boundsFor(stage.width, stage.height, natW * z, natH * z, shot.shiftX, shot.shiftY));
  };

  const flag = documentFlag(photo), rating = documentRating(photo);
  const reason = shot.isBest && shot.bestReason ? BEST_SHOT_REASON_LABELS[shot.bestReason] : null;
  const note = shot.runnerUpNote ? RUNNER_NOTES[shot.runnerUpNote] : null;

  return (
    <section aria-label={`${rank + 1}. ${photo.title}${reason ? `, ${reason}` : ''}`} className={`flex min-h-0 min-w-0 flex-col overflow-hidden rounded-lg border bg-canvas transition-colors duration-150 ease-pro ${focused ? 'border-[var(--door)] ring-1 ring-[var(--door)]' : 'border-hairline'}`} data-similar-pane={photo.id} data-similar-pane-best={shot.isBest ? 'true' : undefined} data-similar-pane-focused={focused ? 'true' : undefined} data-similar-pane-flag={flag ?? 'none'}>
      <header className="flex h-8 shrink-0 cursor-pointer items-center gap-2 border-b border-hairline bg-elevated px-2.5 text-[11px]" onClick={onFocus}>
        <span className="numeric inline-flex h-4 min-w-4 items-center justify-center rounded bg-control-fill px-1 font-medium text-secondary">{rank + 1}</span>
        <span className="min-w-0 flex-1 truncate font-medium text-primary" title={photo.title}>{photo.title}</span>
        {reason ? <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-control-fill px-2 py-0.5 font-medium text-primary" data-similar-best-reason={shot.bestReason ?? undefined}><span aria-hidden="true" className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: 'var(--door)' }} />{reason}</span> : note ? <span className="shrink-0 text-muted" data-similar-runner-note={shot.runnerUpNote ?? undefined}>{note}</span> : null}
        {flag === 'pick' ? <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-action px-2 py-0.5 font-medium text-on-action" data-similar-pane-picked="true"><Check aria-hidden="true" className="h-3 w-3" />Picked</span> : flag === 'reject' ? <span className="inline-flex shrink-0 items-center rounded-full bg-control-fill px-2 py-0.5 text-muted" data-similar-pane-rejected="true">Set aside</span> : null}
        {rating !== null ? <span className="numeric shrink-0 text-secondary">{rating}★</span> : null}
      </header>
      <div className={`relative min-h-0 flex-1 overflow-hidden select-none ${zoomMode === 'fit' ? (focused ? 'cursor-zoom-in' : 'cursor-pointer') : 'cursor-grab active:cursor-grabbing'} ${flag === 'reject' ? 'opacity-55' : ''}`} data-similar-pane-stage={photo.id} data-similar-pane-zoom={String(zoomMode)} ref={stageRef}
        onDoubleClick={e => { if (zoomMode === 'fit') { onFocus(); zoomAt(e.clientX, e.clientY); } }}
        onPointerCancel={() => { dragRef.current = null; }}
        onPointerDown={(e: ReactPointerEvent<HTMLDivElement>) => { if (e.button !== 0) return; wasFocusedRef.current = focused; onFocus(); if (zoomMode === 'fit') return; e.currentTarget.setPointerCapture(e.pointerId); dragRef.current = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false }; }}
        onPointerMove={(e: ReactPointerEvent<HTMLDivElement>) => { const d = dragRef.current; if (!d || d.id !== e.pointerId) return; const dx = e.clientX - d.x, dy = e.clientY - d.y; if (!d.moved && Math.hypot(dx, dy) < 3) return; d.moved = true; d.x = e.clientX; d.y = e.clientY; if (geom.width > 0 && geom.height > 0) onPan(-dx / geom.width, -dy / geom.height, panBounds); }}
        onPointerUp={(e: ReactPointerEvent<HTMLDivElement>) => { if (e.button !== 0) return; const d = dragRef.current; if (d && d.id === e.pointerId) { dragRef.current = null; if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId); if (d.moved) return; } if (zoomMode === 'fit' && wasFocusedRef.current) zoomAt(e.clientX, e.clientY); }}
        onWheel={(e: ReactWheelEvent<HTMLDivElement>) => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); onStepZoom(e.deltaY < 0 ? 1 : -1); } else if (zoomMode !== 'fit' && geom.width > 0 && geom.height > 0) { e.preventDefault(); onPan(e.deltaX / geom.width, e.deltaY / geom.height, panBounds); } }}>
        <div className="pointer-events-none absolute will-change-transform" data-similar-pane-transform={photo.id} style={{ left: 0, top: 0, width: geom.width, height: geom.height, transform: `translate3d(${geom.left}px, ${geom.top}px, 0)` }}>
          {displayPx ? <canvas className="block h-full w-full" data-similar-pane-canvas={photo.id} ref={baseRef} /> : thumbUrl ? <img alt="" className="block h-full w-full object-contain" draggable={false} src={thumbUrl} /> : <div className="h-full w-full bg-panel" />}
          {detail && zoomMode !== 'fit' ? <canvas className="pointer-events-none absolute block" data-similar-pane-detail={photo.id} ref={detailRef} style={{ left: `${(detail.x / detail.sourceWidth) * 100}%`, top: `${(detail.y / detail.sourceHeight) * 100}%`, width: `${(detail.pixels.width / detail.sourceWidth) * 100}%`, height: `${(detail.pixels.height / detail.sourceHeight) * 100}%` }} /> : null}
        </div>
      </div>
    </section>
  );
}

export interface SimilarStackReviewProps {
  readonly stacks: readonly SimilarShotStack[]; readonly stackIndex: number; readonly documentsById: ReadonlyMap<string, LibraryDocumentRef>;
  readonly busy: boolean; readonly canUndo: boolean; readonly canRedo: boolean; readonly statusMessage: string | null;
  readonly onChangeStackIndex: (index: number) => void; readonly onClose: () => void;
  readonly onKeepOne: (stack: SimilarShotStack, keepId: string) => Promise<void>;
  readonly onSingleFlag: (photo: LibraryDocumentRef, flag: 'pick' | 'reject' | null) => Promise<void>;
  readonly onUndo: () => Promise<void>; readonly onRedo: () => Promise<void>;
}

export function SimilarStackReview({ stacks, stackIndex, documentsById, busy, canUndo, canRedo, statusMessage, onChangeStackIndex, onClose, onKeepOne, onSingleFlag, onUndo, onRedo }: SimilarStackReviewProps) {
  const safeIdx = clamp(stackIndex, 0, Math.max(0, stacks.length - 1)), stack = stacks[safeIdx];
  const rootRef = useRef<HTMLDivElement>(null), cacheRef = useCullPreviewCache();
  const [focusedId, setFocusedId] = useState(() => stack?.bestId ?? ''), [zoomMode, setZoomMode] = useState<ZoomMode>('fit'), [winOffset, setWinOffset] = useState(0);
  const [focusPoint, setFocusPoint] = useState(() => ({ normX: stack?.shots[0]?.subjectX ?? 0.5, normY: stack?.shots[0]?.subjectY ?? 0.5 }));

  useEffect(() => {
    if (!stack) return;
    setFocusedId(stack.bestId); setZoomMode('fit'); setWinOffset(0);
    setFocusPoint({ normX: stack.shots[0]?.subjectX ?? 0.5, normY: stack.shots[0]?.subjectY ?? 0.5 });
  }, [stack?.id]); // eslint-disable-line react-hooks/exhaustive-deps -- reset only when stack identity changes
  useEffect(() => { rootRef.current?.focus(); }, []);

  const valid = useMemo(() => (stack?.shots ?? []).map((shot, rank) => { const photo = documentsById.get(shot.id); return photo ? { shot, rank, photo } : null; }).filter((e): e is { shot: RankedSimilarShot; rank: number; photo: LibraryDocumentRef } => Boolean(e)), [documentsById, stack]);
  const focusedIdx = Math.max(0, valid.findIndex(e => e.shot.id === focusedId)), focused = valid[focusedIdx] ?? valid[0];
  const winStart = clamp(winOffset, 0, Math.max(0, valid.length - MAX_PANES));
  const visible = useMemo(() => (valid.length <= MAX_PANES ? valid : valid.slice(winStart, winStart + MAX_PANES)), [valid, winStart]);

  useEffect(() => {
    const cache = cacheRef.current;
    if (!cache) return;
    const keys = new Set<string>();
    for (const { photo } of visible) { const k = cache.keyFor(photo); if (k) { keys.add(k); if (zoomMode !== 'fit') keys.add(`${k}:full`); } }
    cache.cancelOutside(keys);
  }, [cacheRef, visible, zoomMode]);

  const focusAt = useCallback((i: number) => {
    const t = valid[clamp(i, 0, valid.length - 1)];
    if (!t) return;
    setFocusedId(t.shot.id);
    if (valid.length > MAX_PANES) setWinOffset(p => (i < p ? i : i >= p + MAX_PANES ? i - MAX_PANES + 1 : p));
  }, [valid]);

  const stepZoom = useCallback((d: 1 | -1) => setZoomMode(p => (d > 0 ? (p === 'fit' ? 1 : 2) : p === 2 ? 1 : 'fit')), []);
  const columns = visible.length <= 2 || visible.length === 4 ? 2 : 3, rows = visible.length <= 3 ? 1 : 2;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!rootRef.current) return;
      if (e.key === 'Tab') { trapModalTabKey(e, rootRef.current); return; }
      if (isTextEntryTarget(e.target)) return;
      const hist = documentHistoryShortcut(e);
      if (hist === 'undo' || hist === 'redo') {
        e.preventDefault();
        e.stopPropagation();
        if (!busy && (hist === 'undo' ? canUndo : canRedo)) void (hist === 'undo' ? onUndo() : onRedo());
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); focusAt(focusedIdx + 1); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); focusAt(focusedIdx - 1); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); focusAt(focusedIdx + columns); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); focusAt(focusedIdx - columns); }
      else if (k === 'z') { e.preventDefault(); const p = focused?.photo; setZoomMode(prev => (prev === 'fit' ? (p && p.width <= 500 && p.height <= 500 ? 2 : 1) : 'fit')); }
      else if (e.key === '+' || e.key === '=' || e.key === '-') { e.preventDefault(); stepZoom(e.key === '-' ? -1 : 1); }
      else if (e.key === '[' && safeIdx > 0) { e.preventDefault(); onChangeStackIndex(safeIdx - 1); }
      else if (e.key === ']' && safeIdx < stacks.length - 1) { e.preventDefault(); onChangeStackIndex(safeIdx + 1); }
      else if (k === 'k' && !busy && stack && focused) { e.preventDefault(); void onKeepOne(stack, focused.shot.id); }
      else if ((k === 'p' || k === 'x' || k === 'u') && !busy && focused) { e.preventDefault(); void onSingleFlag(focused.photo, k === 'p' ? 'pick' : k === 'x' ? 'reject' : null); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [busy, canRedo, canUndo, columns, focusAt, focused, focusedIdx, onChangeStackIndex, onClose, onKeepOne, onRedo, onSingleFlag, onUndo, safeIdx, stack, stacks.length, stepZoom]);

  if (!stack || !valid.length) return null;
  const overlay = (
    <div aria-label="Compare similar shots" aria-modal="true" className="fixed inset-0 z-over-studio flex flex-col bg-canvas text-primary outline-none" data-similar-stack-review="true" onPointerDown={e => e.stopPropagation()} ref={rootRef} role="dialog" tabIndex={-1}>
      <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-hairline bg-panel px-4">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex items-center gap-1">
            <TooltipIconButton data-similar-prev-stack="true" disabled={safeIdx <= 0} label="Previous stack" onClick={() => onChangeStackIndex(safeIdx - 1)} shortcut="[" side="bottom" size="sm" tooltip="Previous stack"><ChevronLeft aria-hidden="true" className="h-4 w-4" /></TooltipIconButton>
            <TooltipIconButton data-similar-next-stack="true" disabled={safeIdx >= stacks.length - 1} label="Next stack" onClick={() => onChangeStackIndex(safeIdx + 1)} shortcut="]" side="bottom" size="sm" tooltip="Next stack"><ChevronRight aria-hidden="true" className="h-4 w-4" /></TooltipIconButton>
          </div>
          <span className="numeric truncate text-[12px] font-medium text-primary" data-similar-stack-position="true">Stack {safeIdx + 1} of {stacks.length} · {countNoun(valid.length, 'shot')}</span>
          <span className="hidden text-[11px] text-muted md:inline">· All shots move and zoom together</span>
        </div>
        <div aria-label="Zoom" className={SEGMENT_TRACK} role="group">
          {([['fit', 'Fit', 'data-similar-zoom-fit'], [1, '100%', 'data-similar-zoom-100'], [2, '200%', 'data-similar-zoom-200']] as const).map(([mode, label, attr]) => (
            <button aria-pressed={zoomMode === mode} className={BUTTON_SEGMENT} key={label} onClick={() => setZoomMode(mode)} type="button" {...{ [attr]: 'true' }}>{label}</button>
          ))}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {canUndo ? <ProjectUndoButton busy={busy} className={BUTTON_SECONDARY} data-similar-review-undo="true" onFocusLost={() => rootRef.current?.focus({ preventScroll: true })} onUndo={() => { void onUndo(); }}><Undo2 aria-hidden="true" className="h-3.5 w-3.5" />Undo</ProjectUndoButton> : null}
          <Tooltip content="Pick the outlined shot and set the others aside (K). Photos already picked or rated stay unchanged." side="bottom">
            <button aria-disabled={busy || !focused || undefined} className={BUTTON_PRIMARY} data-similar-keep-one="true" onClick={() => { if (!busy && focused) void onKeepOne(stack, focused.shot.id); }} type="button">
              <Check aria-hidden="true" className="h-3.5 w-3.5" />Keep this one<kbd className="ml-0.5 rounded px-1 text-[10px] font-semibold" style={{ backgroundColor: 'color-mix(in srgb, currentColor 18%, transparent)' }}>K</kbd>
            </button>
          </Tooltip>
          <span aria-hidden="true" className="h-4 w-px shrink-0 bg-hairline" />
          <TooltipIconButton className="hover:bg-control-fill-hover" data-similar-review-close="true" label="Close" onClick={onClose} shortcut="Esc" side="bottom" size="sm" tooltip="Close"><X aria-hidden="true" className="h-4 w-4" /></TooltipIconButton>
        </div>
      </header>
      <div className="grid min-h-0 flex-1 gap-2 p-2.5" data-similar-panes-grid="true" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))` }}>
        {visible.map(({ shot, rank, photo }) => (
          <SyncedShotPane cacheRef={cacheRef} focusPoint={focusPoint} focused={focused?.shot.id === shot.id} key={shot.id} onFocus={() => setFocusedId(shot.id)}
            onPan={(dx, dy, b) => setFocusPoint(p => ({ normX: clamp(p.normX + dx, b.minX, b.maxX), normY: clamp(p.normY + dy, b.minY, b.maxY) }))}
            onStepZoom={stepZoom} onZoomTo={(x, y, z, b) => { setFocusPoint({ normX: clamp(x, b.minX, b.maxX), normY: clamp(y, b.minY, b.maxY) }); setZoomMode(z); }}
            photo={photo} rank={rank} shot={shot} zoomMode={zoomMode} />
        ))}
      </div>
      <footer className="flex shrink-0 flex-col border-t border-hairline bg-panel px-4 py-2">
        {valid.length > MAX_PANES ? (
          <div aria-label="All shots in this stack" className="mb-2 flex items-center gap-1.5 overflow-x-auto pb-1" role="group">
            {valid.map(({ shot, rank, photo }) => (
              <button className={`focus-ring numeric flex h-7 shrink-0 items-center gap-1.5 rounded px-2 text-[11px] font-medium ${focused?.shot.id === shot.id ? 'bg-action text-on-action' : 'bg-control-fill text-secondary hover:bg-control-fill-hover hover:text-primary'}`} key={shot.id} onClick={() => focusAt(rank)} type="button">
                <span>{rank + 1}</span><span className="max-w-[90px] truncate">{photo.title}</span>
                {shot.isBest && shot.bestReason ? <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: 'var(--door)' }} /> : null}
                {documentRating(photo) !== null ? <span>{documentRating(photo)}★</span> : null}
                {documentFlag(photo) === 'pick' ? <Check aria-hidden="true" className="h-3 w-3" /> : null}
              </button>
            ))}
          </div>
        ) : null}
        <div className="flex items-center justify-between gap-4 text-[11px] text-secondary">
          <span aria-live="polite" className="truncate" data-similar-review-status="true" role="status">{statusMessage ?? focused?.photo.title ?? ''}</span>
          <span className="shrink-0 text-muted">← → Select · Z Zoom · K Keep · P/X/U Mark · [ ] Stacks · ⌘Z Undo · Esc Close</span>
        </div>
      </footer>
    </div>
  );
  return typeof document === 'undefined' ? overlay : createPortal(overlay, document.body);
}
