import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';
import type { Compositor } from '@/engine/Compositor';
import { leastCableScore, USUAL_CABLE_CERTAINTY } from '@/lib/cables/cableCertainty';
import type { CableFind, CablePoint } from '@/lib/cables/findCables';
import type { CableHealPatch } from '@/lib/cables/removeCables';
import { tryDocumentToSourcePoint } from '@/lib/layer/layerTransform';
import type { ShowNotification } from '@/lib/platform/notifications';
import { layerSourceSize, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { closeFindCables, takeInitialCableSearch } from '@/ui/canvas/findSpecksState';
import { hidePointerReadout, placeBesidePointer } from '@/ui/canvas/hooks/pointerReadout';
import { eraseCoverageForTarget } from '@/ui/canvas/pixelOps/coverage';
import { commitFindOverlayPatches, FindOverlayBar, layerPixelsAreEmpty, panOverlayPointIntoView, readLayerPixelsSrgb, shouldPassFindOverlayKey, useFindOverlayEscape, useFindOverlayFocus, useFindOverlayTarget, type FindOverlayTarget } from '@/ui/canvas/pixelOps/findOverlayLayer';
import { healReadableLayer } from '@/ui/canvas/pixelOps/healTurnedLayer';
import type { WholeLayerPixelOpRun } from '@/ui/canvas/pixelOps/wholeLayerPixelOpRun';
import { cableAt, cableMidpoint, cableSvgPath, filterVisibleCables, FIND_CABLES_COPY as COPY, strokeTouchesSelection } from './cablePaths';
import { removeFoundCables, searchForCables, snapManualCableInWorker, type CableSelectionMaskTransfer, type ManualSnapChunkTransfer } from './cableWorkerHost';

const DRAG_THRESHOLD_PX = 6, UNDO_TILE = 128, SNAP_CHUNK_LEN = 600;

export interface FindCablesProps {
  readonly barClassName: string;
  readonly commitLayerTileCommand: WholeLayerPixelOpRun['commitLayerTileCommand'];
  readonly compositorRef: RefObject<Compositor | null>;
  readonly dirtyRef: { current: boolean };
  readonly editIsActive: () => boolean;
  readonly showToast: ShowNotification;
  readonly spacePressedRef: RefObject<boolean>;
}

type Phase = { readonly kind: 'looking' } | { readonly kind: 'found' } | { readonly kind: 'removing'; readonly fraction: number } | { readonly kind: 'stopped'; readonly reason: string };
interface DragState { readonly pointerId: number; readonly startLocal: { readonly x: number; readonly y: number }; readonly dragging: boolean; readonly points: CablePoint[] }

function buildSelectionMask(layer: Layer, selection: FindOverlayTarget['document']['selection']): CableSelectionMaskTransfer | null {
  if (!selection?.bounds) return null;
  const { w, h } = layerSourceSize(layer), cov = eraseCoverageForTarget({ layer, kind: 'layer', width: w, height: h, offset: { x: 0, y: 0 } }, selection);
  if (!cov) return { rect: { x: 0, y: 0, w: 1, h: 1 }, alpha: new Uint8Array(1).buffer };
  return { rect: cov.rect, alpha: (cov.bytes ? new Uint8Array(cov.bytes) : new Uint8Array(cov.rect.w * cov.rect.h).fill(255)).buffer };
}

const countModifiedCables = (cables: readonly CableFind[], patches: readonly CableHealPatch[]) =>
  cables.filter((c) => c.points.some((pt) => patches.some(({ rect, mask }) => {
    const lx = Math.round(pt.x) - rect.x, ly = Math.round(pt.y) - rect.y;
    for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
      if (lx + dx >= 0 && ly + dy >= 0 && lx + dx < rect.w && ly + dy < rect.h && mask[(ly + dy) * rect.w + lx + dx]) return true;
    }
    return false;
  }))).length;

function splitStroke(points: readonly CablePoint[]): readonly (readonly CablePoint[])[] {
  const out: CablePoint[][] = [];
  let cur: CablePoint[] = [points[0]!], acc = 0;
  for (let i = 1; i < points.length; i += 1) {
    acc += Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y); cur.push(points[i]!);
    if (acc >= SNAP_CHUNK_LEN && i < points.length - 1) { out.push(cur); cur = [points[i]!]; acc = 0; }
  }
  if (cur.length >= 2) out.push(cur);
  return out;
}

export function FindCables(props: FindCablesProps) {
  const target = useFindOverlayTarget(props.editIsActive, COPY, closeFindCables);
  return target !== null ? <FindCablesOverlay {...props} target={target} /> : null;
}

function FindCablesOverlay({ barClassName, commitLayerTileCommand, compositorRef, dirtyRef, editIsActive, showToast, spacePressedRef, target }: FindCablesProps & { readonly target: FindOverlayTarget | string }) {
  const viewport = useEditorStore((s) => s.viewport);
  const [phase, setPhase] = useState<Phase>(() => (typeof target === 'string' ? { kind: 'stopped', reason: target } : { kind: 'looking' }));
  const [finds, setFinds] = useState<readonly CableFind[]>([]), [certainty, setCertainty] = useState(USUAL_CABLE_CERTAINTY);
  const [leftOut, setLeftOut] = useState<ReadonlySet<string>>(() => new Set()), [pointed, setPointed] = useState<CableFind | null>(null);
  const [drawingPoints, setDrawingPoints] = useState<readonly CablePoint[] | null>(null);
  const overlayRef = useRef<HTMLDivElement>(null), hintRef = useRef<HTMLDivElement>(null);
  const work = useRef<AbortController | null>(null), snapWork = useRef<AbortController | null>(null), dragRef = useRef<DragState | null>(null), manualSeq = useRef(1);

  useFindOverlayFocus(overlayRef, 'data-find-cables');

  useEffect(() => {
    if (typeof target === 'string') return undefined;
    const { layer } = target, pre = takeInitialCableSearch(), comp = compositorRef.current;
    if (pre && pre.documentId === target.document.id && pre.layerId === layer.id && comp) {
      setFinds(filterVisibleCables(pre.search.finds, comp, layer, target.document)); setPhase({ kind: 'found' }); return undefined;
    }
    const controller = new AbortController(); work.current = controller;
    (async () => {
      const c = compositorRef.current, pixels = c && await readLayerPixelsSrgb(c, layer, controller.signal);
      if (controller.signal.aborted) return;
      if (!c || !pixels) { setPhase({ kind: 'stopped', reason: COPY.unreadable }); return; }
      if (layerPixelsAreEmpty(pixels)) { setPhase({ kind: 'stopped', reason: COPY.empty }); return; }
      const { w, h } = layerSourceSize(layer), search = await searchForCables(w, h, pixels.buffer, controller.signal);
      if (!search || controller.signal.aborted) return;
      setFinds(filterVisibleCables(search.finds, c, layer, target.document)); setPhase({ kind: 'found' });
    })().catch(() => { if (!controller.signal.aborted) setPhase({ kind: 'stopped', reason: COPY.failed }); });
    return () => controller.abort();
  }, [compositorRef, target]);
  useEffect(() => () => { work.current?.abort(); snapWork.current?.abort(); }, []);

  const layer = typeof target === 'string' ? null : target.layer, least = leastCableScore(certainty);
  const shown = useMemo(() => finds.filter((f) => f.manual || f.score >= least), [finds, least]);
  const kept = useMemo(() => shown.filter((f) => !leftOut.has(f.id)), [leftOut, shown]);
  const paths = useMemo(() => (layer ? shown.map((f) => cableSvgPath(f.points, layer)) : []), [layer, shown]);
  const drawingSvg = useMemo(() => (layer && drawingPoints && drawingPoints.length >= 2 ? cableSvgPath(drawingPoints, layer) : ''), [drawingPoints, layer]);
  const hasAutoFinds = useMemo(() => finds.some((f) => !f.manual), [finds]), ready = phase.kind === 'found';

  const toggle = (find: CableFind) => { const next = new Set(leftOut); if (!next.delete(find.id)) next.add(find.id); setLeftOut(next); };
  const point = (find: CableFind | null, at?: { x: number; y: number }) => {
    if (find !== pointed) setPointed(find);
    if (!find || !hintRef.current) { hidePointerReadout(hintRef.current); return; }
    if (at) placeBesidePointer(hintRef.current, at);
  };

  const addDrawnCable = async (strokePoints: readonly CablePoint[]) => {
    const compositor = compositorRef.current;
    if (typeof target === 'string' || !layer || !compositor || strokePoints.length < 2) { setDrawingPoints(null); return; }
    const rawLen = strokePoints.reduce((s, p, i) => (i ? s + Math.hypot(p.x - strokePoints[i - 1]!.x, p.y - strokePoints[i - 1]!.y) : 0), 0);
    if (rawLen < 10) { setDrawingPoints(null); return; }
    if (target.document.selection?.bounds && !strokeTouchesSelection(strokePoints, layer, target.document.selection)) { setDrawingPoints(null); showToast(COPY.outsideSelection, 'info'); return; }
    snapWork.current?.abort();
    const controller = new AbortController(); snapWork.current = controller;
    const { w, h } = layerSourceSize(layer), readable = healReadableLayer(layer), reach = Math.max(8, Math.min(22, Math.round(12 / Math.max(0.25, viewport.zoom)))), pad = reach + 34, id = `manual-${manualSeq.current++}`;
    const fallback = (): CableFind => ({ id, points: [...strokePoints], widths: strokePoints.map(() => 6), width: 6, length: Math.round(rawLen), score: 1, manual: true });
    try {
      const transfers: ManualSnapChunkTransfer[] = [];
      for (const part of splitStroke(strokePoints)) {
        const xs = part.map((p) => p.x), ys = part.map((p) => p.y), rx = Math.max(0, Math.floor(Math.min(...xs)) - pad), ry = Math.max(0, Math.floor(Math.min(...ys)) - pad);
        const rw = Math.min(w, Math.ceil(Math.max(...xs)) + pad) - rx, rh = Math.min(h, Math.ceil(Math.max(...ys)) + pad) - ry;
        if (rw < 8 || rh < 8) continue;
        const crop = await compositor.readLayerRegionPixelsSrgbAsync(readable, { x: rx, y: ry, w: rw, h: rh });
        if (controller.signal.aborted) return;
        if (crop) transfers.push({ rect: { x: rx, y: ry, w: rw, h: rh }, pixels: new Uint8Array(crop.data).buffer, points: part });
      }
      const snapped = transfers.length > 0 ? await snapManualCableInWorker(id, w, h, reach, strokePoints, transfers, controller.signal) : null;
      if (!controller.signal.aborted) setFinds((prev) => [...prev, snapped ?? fallback()]);
    } catch { if (!controller.signal.aborted) setFinds((prev) => [...prev, fallback()]); }
    finally { if (!controller.signal.aborted) setDrawingPoints(null); }
  };

  const remove = async () => {
    const compositor = compositorRef.current;
    if (typeof target === 'string' || !ready || kept.length === 0 || !compositor) return;
    point(null); snapWork.current?.abort(); setDrawingPoints(null); overlayRef.current?.focus({ preventScroll: true });
    const controller = new AbortController(); work.current = controller; setPhase({ kind: 'removing', fraction: 0 });
    const giveUp = (reason: string) => { showToast(reason, 'error'); setPhase({ kind: 'found' }); }, size = layerSourceSize(target.layer);
    try {
      const pixels = await readLayerPixelsSrgb(compositor, target.layer, controller.signal);
      if (controller.signal.aborted) return;
      if (!pixels) { giveUp(COPY.unreadable); return; }
      const patches = await removeFoundCables(size.w, size.h, pixels.buffer, kept, buildSelectionMask(target.layer, target.document.selection), controller.signal, (fraction) => setPhase({ kind: 'removing', fraction }));
      if (!patches || controller.signal.aborted) return;
      if (patches.length === 0) { giveUp(COPY.notRemoved); return; }
      const removedCount = Math.max(1, countModifiedCables(kept, patches));
      commitFindOverlayPatches(patches, {
        target, compositor, compositorRef, dirtyRef, editIsActive, commitLayerTileCommand, showToast,
        tileSize: UNDO_TILE, historyLabel: COPY.history, changedCopy: COPY.changed, doneCopy: COPY.done(removedCount),
        onDone: () => closeFindCables(removedCount), onAbortClose: () => closeFindCables(),
      });
    } catch { dirtyRef.current = true; if (!controller.signal.aborted) giveUp(COPY.notRemoved); }
  };

  const stop = () => { work.current?.abort(); snapWork.current?.abort(); setDrawingPoints(null); if (phase.kind === 'removing') setPhase({ kind: 'found' }); else closeFindCables(); };
  useFindOverlayEscape(stop);
  const localPoint = (e: PointerEvent<HTMLDivElement>) => { const r = e.currentTarget.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const docPoint = ({ x, y }: { x: number; y: number }) => ({ x: (x - viewport.panX) / viewport.zoom, y: (y - viewport.panY) / viewport.zoom });
  const findUnder = (local: { x: number; y: number }) => (layer && ready ? shown[cableAt(shown, docPoint(local), layer, viewport.zoom)] ?? null : null);

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || spacePressedRef.current || !ready || !layer) return;
    e.preventDefault(); e.stopPropagation(); e.currentTarget.focus({ preventScroll: true });
    const local = localPoint(e), src = tryDocumentToSourcePoint(layer, docPoint(local));
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { pointerId: e.pointerId, startLocal: local, dragging: false, points: src ? [src] : [] };
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (drag && drag.pointerId === e.pointerId && layer && ready) {
      e.stopPropagation();
      const local = localPoint(e), src = tryDocumentToSourcePoint(layer, docPoint(local)), pts = drag.points;
      if (src && (!pts.at(-1) || Math.hypot(src.x - pts.at(-1)!.x, src.y - pts.at(-1)!.y) >= 2.5)) pts.push(src);
      if (drag.dragging || Math.hypot(local.x - drag.startLocal.x, local.y - drag.startLocal.y) >= DRAG_THRESHOLD_PX) { dragRef.current = { ...drag, dragging: true, points: pts }; point(null); setDrawingPoints([...pts]); }
      return;
    }
    if (e.buttons !== 0) { point(null); return; }
    e.stopPropagation();
    const local = localPoint(e); point(findUnder(local), local);
  };
  const finishPointer = (e: PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    e.stopPropagation();
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (cancelled || !ready) { setDrawingPoints(null); return; }
    if (drag.dragging) void addDrawnCable(drag.points);
    else { setDrawingPoints(null); const hit = findUnder(localPoint(e)); if (hit) toggle(hit); }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (shouldPassFindOverlayKey(e)) return;
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); stop(); return; }
    if (e.target !== overlayRef.current) return;
    if (e.key === 'Enter') { e.preventDefault(); if (!e.repeat) void remove(); return; }
    if (ready && /^Arrow/u.test(e.key) && layer && shown.length > 0) {
      e.preventDefault();
      const by = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1, find = shown[((pointed ? shown.indexOf(pointed) : by > 0 ? -1 : 0) + by + shown.length) % shown.length]!;
      point(find, panOverlayPointIntoView(layer, cableMidpoint(find), overlayRef.current));
      return;
    }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); if (pointed && ready) toggle(pointed); return; }
    if (e.metaKey || e.ctrlKey) e.preventDefault();
  };

  const out = shown.length - kept.length, busy = phase.kind === 'looking' || phase.kind === 'removing';
  const status = phase.kind === 'looking' ? COPY.looking : phase.kind === 'stopped' ? phase.reason : phase.kind === 'removing' ? COPY.removing
    : shown.length === 0 ? COPY.none(typeof target !== 'string' && Boolean(target.document.selection?.bounds)) : COPY.found(kept.length);

  return (
    <>
      <div aria-label={COPY.instructions} className="absolute inset-0 z-[9] touch-none overflow-hidden outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--accent-hover)]"
        data-find-cables="overlay" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onKeyDown={onKeyDown}
        onPointerCancel={(e) => finishPointer(e, true)} onPointerDown={onPointerDown} onPointerLeave={() => { if (!dragRef.current) point(null); }}
        onPointerMove={onPointerMove} onPointerUp={(e) => finishPointer(e, false)} ref={overlayRef} role="group"
        style={{ cursor: drawingPoints ? 'crosshair' : pointed ? 'pointer' : 'crosshair' }} tabIndex={0}>
        <svg aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full animate-fade-in overflow-visible" fill="none" strokeLinecap="round" strokeLinejoin="round">
          <g transform={`matrix(${viewport.zoom} 0 0 ${viewport.zoom} ${viewport.panX} ${viewport.panY})`}>
            {phase.kind === 'found' || phase.kind === 'removing' ? shown.map((find, i) => {
              const taken = !leftOut.has(find.id), d = paths[i], active = find === pointed;
              return d ? (
                <g data-cable-line={taken ? 'kept' : 'left-out'} key={find.id} opacity={taken ? 1 : 0.65}>
                  <path d={d} stroke="var(--canvas-ink-casing)" strokeWidth={active ? 5 : 3.75} vectorEffect="non-scaling-stroke" />
                  <path d={d} stroke="var(--canvas-ink)" strokeDasharray={taken ? undefined : '4 5'} strokeWidth={active ? 2.75 : 1.75} vectorEffect="non-scaling-stroke" />
                </g>
              ) : null;
            }) : null}
            {drawingSvg ? <g data-cable-drawing="true"><path d={drawingSvg} stroke="var(--canvas-ink-casing)" strokeWidth={4} vectorEffect="non-scaling-stroke" /><path d={drawingSvg} stroke="var(--canvas-ink)" strokeWidth={2} vectorEffect="non-scaling-stroke" /></g> : null}
          </g>
        </svg>
        <div className="pointer-events-none absolute left-0 top-0 z-page rounded-floating border border-hairline bg-panel px-2 py-1 text-[11px] leading-4 text-secondary shadow-floating [&:not([hidden])]:block" data-find-cables-hint="" hidden ref={hintRef}>
          {pointed && leftOut.has(pointed.id) ? COPY.take : COPY.leave}
        </div>
      </div>
      <FindOverlayBar
        actionDisabled={!ready || kept.length === 0}
        actionLabel={(ready && (finds.length > 0 || shown.length > 0)) || phase.kind === 'removing' ? COPY.remove : null}
        busy={busy} cancelLabel={COPY.cancel} className={barClassName} dataAttr="data-find-cables"
        leftOutText={ready && out > 0 ? COPY.leftOut(out) : null} onAction={() => void remove()} onCancel={stop} onKeyDown={onKeyDown}
        progress={phase.kind === 'removing' ? phase.fraction : null}
        slider={ready && hasAutoFinds ? { defaultValue: USUAL_CABLE_CERTAINTY, high: COPY.more, label: COPY.slider, low: COPY.sure, onChange: (next) => { point(null); setCertainty(next); }, tooltip: COPY.sliderTooltip, value: certainty, valueText: COPY.found(shown.length) } : null}
        srStatus={ready && pointed ? COPY.at(shown.indexOf(pointed) + 1, shown.length, !leftOut.has(pointed.id)) : null} status={status}
      />
    </>
  );
}
