import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';

import type { Compositor } from '@/engine/Compositor';
import { leastCableScore, USUAL_CABLE_CERTAINTY } from '@/lib/cables/cableCertainty';
import type { CableHealPatch } from '@/lib/cables/removeCables';
import type { CableFind, CablePoint } from '@/lib/cables/types';
import {
  integerSourceToDocumentOffset,
  prepareSourceToDocumentPoint,
  sourceToDocumentPoint,
  tryDocumentToSourcePoint,
} from '@/lib/layer/layerTransform';
import type { ShowNotification } from '@/lib/platform/notifications';
import type { Document as EditorDocument } from '@/model/Document';
import { layerSourceSize, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { showDocumentEditSuccess } from '@/ui/canvas/documentEditNotifications';
import { closeFindCables, takeInitialCableSearch } from '@/ui/canvas/findCablesState';
import { hidePointerReadout, placeBesidePointer } from '@/ui/canvas/hooks/pointerReadout';
import { commitCleanedRegionPatches } from '@/ui/canvas/pixelOps/commitCleanedRegionPatches';
import { intersectRects, selectionSourceRect, selectionValue } from '@/ui/canvas/pixelOps/coverage';
import {
  chooseFindOverlayTarget,
  layerPixelsAreEmpty,
  readLayerPixelsSrgb,
  shouldPassFindOverlayKey,
  useFindOverlayFocus,
  type FindOverlayTarget,
} from '@/ui/canvas/pixelOps/findOverlayLayer';
import { healReadableLayer } from '@/ui/canvas/pixelOps/healTurnedLayer';
import type { WholeLayerPixelOpRun } from '@/ui/canvas/pixelOps/wholeLayerPixelOpRun';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { Slider } from '@/ui/primitives/Slider';
import { cableAt, cableMidpoint, cableSvgPath, filterVisibleCables, strokeTouchesSelection } from './cablePaths';
import { removeFoundCables, searchForCables, snapManualCableInWorker } from './cableWorkerHost';
import type { CableSelectionMaskTransfer, ManualSnapChunkTransfer } from './cableWorkerProtocol';
import { FIND_CABLES_COPY as COPY } from './findCablesCopy';

const BUTTON_CLASS = 'btn focus-ring mo-press inline-flex h-7 items-center rounded border border-transparent px-2.5 text-[12px] font-medium ';
/** Screen pixels a pointer must travel before a click becomes a drawn stroke along a missed cable. */
const DRAG_THRESHOLD_PX = 6;
/** Tile size for Undo snapshots along cable strips: compact even for long 24 MP diagonals. */
const UNDO_TILE = 128;
/** Max stroke length per chunk read back for worker snapping, keeping 24 MP diagonal reads tiny. */
const SNAP_CHUNK_LEN = 600;
const SNAP_CHUNK_OVERLAP = 36;

export interface FindCablesProps {
  /** Seats the bar where the selection readout and Find Specks bar stand. */
  readonly barClassName: string;
  readonly commitLayerTileCommand: WholeLayerPixelOpRun['commitLayerTileCommand'];
  readonly compositorRef: RefObject<Compositor | null>;
  readonly dirtyRef: { current: boolean };
  readonly editIsActive: () => boolean;
  readonly showToast: ShowNotification;
  /** Held Space pans, so the overlay lets the press through. */
  readonly spacePressedRef: RefObject<boolean>;
}

type Phase =
  | { readonly kind: 'looking' }
  | { readonly kind: 'found' }
  | { readonly kind: 'removing'; readonly fraction: number }
  | { readonly kind: 'stopped'; readonly reason: string };

interface DragState {
  readonly pointerId: number;
  readonly startLocal: { readonly x: number; readonly y: number };
  readonly dragging: boolean;
  readonly points: CablePoint[];
}

/**
 * Builds a bounded selection alpha mask covering only the intersection of the active selection and
 * the padded union bounds of `cables`, filling only narrow strips along each cable so 24 MP photos
 * never run a full-frame main-thread loop.
 */
function buildSelectionMask(
  layer: Layer,
  document: EditorDocument,
  cables: readonly CableFind[],
): CableSelectionMaskTransfer | null {
  const selection = document.selection;
  if (!selection?.bounds) return null;
  const { w, h } = layerSourceSize(layer);
  const selRect = selectionSourceRect(layer, w, h, selection.bounds, 0.5);
  if (!selRect) return { rect: { x: 0, y: 0, w: 1, h: 1 }, alpha: new Uint8Array(1).buffer };

  let cx0 = Infinity, cy0 = Infinity, cx1 = -Infinity, cy1 = -Infinity;
  for (const cable of cables) {
    const pad = Math.ceil(cable.width * 2.5 + 24);
    for (const pt of cable.points) {
      if (pt.x - pad < cx0) cx0 = pt.x - pad;
      if (pt.y - pad < cy0) cy0 = pt.y - pad;
      if (pt.x + pad > cx1) cx1 = pt.x + pad;
      if (pt.y + pad > cy1) cy1 = pt.y + pad;
    }
  }
  const rx0 = Math.max(0, Math.floor(cx0)), ry0 = Math.max(0, Math.floor(cy0));
  const rx1 = Math.min(w, Math.ceil(cx1)), ry1 = Math.min(h, Math.ceil(cy1));
  const rect = rx1 > rx0 && ry1 > ry0 ? intersectRects(selRect, { x: rx0, y: ry0, w: rx1 - rx0, h: ry1 - ry0 }) : null;
  if (!rect) return { rect: { x: 0, y: 0, w: 1, h: 1 }, alpha: new Uint8Array(1).buffer };

  const alpha = new Uint8Array(rect.w * rect.h);
  const translation = integerSourceToDocumentOffset(layer);
  const toDocument = translation ? null : prepareSourceToDocumentPoint(layer);
  const at = { x: 0, y: 0 };

  const fillBox = (x0: number, y0: number, x1: number, y1: number) => {
    const bx0 = Math.max(rect.x, x0), by0 = Math.max(rect.y, y0);
    const bx1 = Math.min(rect.x + rect.w, x1), by1 = Math.min(rect.y + rect.h, y1);
    for (let y = by0; y < by1; y += 1) {
      const row = (y - rect.y) * rect.w;
      const docY = translation ? y + translation.y : 0;
      for (let x = bx0; x < bx1; x += 1) {
        if (translation) {
          alpha[row + (x - rect.x)] = Math.round(selectionValue(selection, x + translation.x, docY) * 255);
        } else if (toDocument!(x + 0.5, y + 0.5, at)) {
          alpha[row + (x - rect.x)] = Math.round(selectionValue(selection, at.x, at.y) * 255);
        }
      }
    }
  };

  for (const cable of cables) {
    const pad = Math.ceil(cable.width * 2.5 + 24);
    for (let i = 0; i < cable.points.length; i += 1) {
      const a = cable.points[i]!;
      const b = cable.points[Math.min(cable.points.length - 1, i + 1)]!;
      fillBox(
        Math.floor(Math.min(a.x, b.x) - pad),
        Math.floor(Math.min(a.y, b.y) - pad),
        Math.ceil(Math.max(a.x, b.x) + pad),
        Math.ceil(Math.max(a.y, b.y) + pad),
      );
    }
  }
  return { rect, alpha: alpha.buffer };
}

/** Counts how many kept cables actually modified pixels inside the returned patches. */
function countModifiedCables(cables: readonly CableFind[], patches: readonly CableHealPatch[]): number {
  return cables.filter((cable) =>
    cable.points.some((pt) => {
      const px = Math.round(pt.x), py = Math.round(pt.y);
      return patches.some(({ rect, mask }) => {
        const lx = px - rect.x, ly = py - rect.y;
        if (lx < -1 || ly < -1 || lx > rect.w || ly > rect.h) return false;
        for (let dy = -1; dy <= 1; dy += 1) {
          const yy = ly + dy;
          if (yy < 0 || yy >= rect.h) continue;
          for (let dx = -1; dx <= 1; dx += 1) {
            const xx = lx + dx;
            if (xx >= 0 && xx < rect.w && mask[yy * rect.w + xx]) return true;
          }
        }
        return false;
      });
    }),
  ).length;
}

/** Splits a hand-drawn stroke into compact overlapping chunks for async GPU readback + worker snapping. */
function splitStrokeForSnap(points: readonly CablePoint[]): {
  readonly points: readonly CablePoint[];
  readonly trimStartPx: number;
  readonly trimEndPx: number;
}[] {
  const dists = new Float64Array(points.length);
  for (let i = 1; i < points.length; i += 1) {
    dists[i] = dists[i - 1]! + Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y);
  }
  const total = dists[points.length - 1]!;
  if (total <= SNAP_CHUNK_LEN) return [{ points, trimStartPx: 0, trimEndPx: 0 }];

  const out: { points: CablePoint[]; trimStartPx: number; trimEndPx: number }[] = [];
  let startS = 0;
  while (startS < total) {
    const endS = Math.min(total, startS + SNAP_CHUNK_LEN);
    const isFirst = startS === 0;
    const isLast = endS >= total;
    const fromS = Math.max(0, startS - (isFirst ? 0 : SNAP_CHUNK_OVERLAP));
    const toS = Math.min(total, endS + (isLast ? 0 : SNAP_CHUNK_OVERLAP));
    const part: CablePoint[] = [];
    for (let i = 0; i < points.length; i += 1) {
      if (dists[i]! >= fromS && dists[i]! <= toS) part.push(points[i]!);
    }
    if (part.length >= 2) {
      out.push({
        points: part,
        trimStartPx: isFirst ? 0 : startS - fromS,
        trimEndPx: isLast ? 0 : toS - endS,
      });
    }
    if (isLast) break;
    startS = endS;
  }
  return out;
}

/** Filter ▸ Find Cables and Wires: highlights detected cables, lets the person toggle or draw missed ones, and removes them in one Undo step. */
export function FindCables(props: FindCablesProps) {
  const [target] = useState(() => chooseFindOverlayTarget(props.editIsActive, COPY));
  const [openedWith] = useState(() => useEditorStore.getState().activeTool);
  const document = useEditorStore((state) => state.document);
  const activeTool = useEditorStore((state) => state.activeTool);
  // Undo, another command, another tab or another tool ends this overlay.
  const current = (typeof target === 'string' || document === target.document) && activeTool === openedWith;
  useEffect(() => { if (!current) closeFindCables(); }, [current]);
  return current ? <FindCablesOverlay {...props} target={target} /> : null;
}

function FindCablesOverlay({
  barClassName, commitLayerTileCommand, compositorRef, dirtyRef, editIsActive, showToast, spacePressedRef, target,
}: FindCablesProps & { readonly target: FindOverlayTarget | string }) {
  const viewport = useEditorStore((state) => state.viewport);
  const [phase, setPhase] = useState<Phase>(() => (typeof target === 'string' ? { kind: 'stopped', reason: target } : { kind: 'looking' }));
  const [finds, setFinds] = useState<readonly CableFind[]>([]);
  const [certainty, setCertainty] = useState(USUAL_CABLE_CERTAINTY);
  const [leftOut, setLeftOut] = useState<ReadonlySet<string>>(() => new Set());
  const [pointed, setPointed] = useState<CableFind | null>(null);
  const [drawingPoints, setDrawingPoints] = useState<readonly CablePoint[] | null>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const hintRef = useRef<HTMLDivElement>(null);
  const work = useRef<AbortController | null>(null);
  const snapWork = useRef<AbortController | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const manualSeq = useRef(1);

  useFindOverlayFocus(overlayRef, 'data-find-cables');

  useEffect(() => {
    if (typeof target === 'string') return undefined;
    const { layer } = target;
    const precomputed = takeInitialCableSearch();
    const compositor = compositorRef.current;
    if (precomputed && precomputed.documentId === target.document.id && precomputed.layerId === layer.id && compositor) {
      setFinds(filterVisibleCables(precomputed.search.finds, compositor, layer, target.document));
      setPhase({ kind: 'found' });
      return undefined;
    }

    const controller = new AbortController();
    work.current = controller;
    const look = async () => {
      const comp = compositorRef.current;
      const pixels = comp && await readLayerPixelsSrgb(comp, layer, controller.signal);
      if (controller.signal.aborted) return;
      if (!comp || !pixels) { setPhase({ kind: 'stopped', reason: COPY.unreadable }); return; }
      if (layerPixelsAreEmpty(pixels)) { setPhase({ kind: 'stopped', reason: COPY.empty }); return; }
      const { w: width, h: height } = layerSourceSize(layer);
      const search = await searchForCables(width, height, pixels.buffer, controller.signal);
      if (!search || controller.signal.aborted) return;
      setFinds(filterVisibleCables(search.finds, comp, layer, target.document));
      setPhase({ kind: 'found' });
    };
    look().catch(() => { if (!controller.signal.aborted) setPhase({ kind: 'stopped', reason: COPY.failed }); });
    return () => controller.abort();
  }, [compositorRef, target]);
  useEffect(() => () => { work.current?.abort(); snapWork.current?.abort(); }, []);

  const layer = typeof target === 'string' ? null : target.layer;
  const least = leastCableScore(certainty);
  const shown = useMemo(
    () => finds.filter((find) => find.manual || find.score >= least),
    [finds, least],
  );
  const kept = useMemo(
    () => shown.filter((find) => !leftOut.has(find.id)),
    [leftOut, shown],
  );
  const paths = useMemo(
    () => (layer ? shown.map((find) => cableSvgPath(find.points, layer)) : []),
    [layer, shown],
  );
  const drawingSvg = useMemo(
    () => (layer && drawingPoints && drawingPoints.length >= 2 ? cableSvgPath(drawingPoints, layer) : ''),
    [drawingPoints, layer],
  );
  const hasAutoFinds = useMemo(() => finds.some((find) => !find.manual), [finds]);
  const ready = phase.kind === 'found';

  const toggle = (find: CableFind) => {
    const next = new Set(leftOut);
    if (!next.delete(find.id)) next.add(find.id);
    setLeftOut(next);
  };

  const point = (find: CableFind | null, at?: { x: number; y: number }) => {
    const hint = hintRef.current;
    if (find !== pointed) setPointed(find);
    if (!find || !hint) { hidePointerReadout(hint); return; }
    if (at) placeBesidePointer(hint, at);
  };

  const addDrawnCable = async (strokePoints: readonly CablePoint[]) => {
    if (typeof target === 'string' || !layer || strokePoints.length < 2) {
      setDrawingPoints(null);
      return;
    }
    const compositor = compositorRef.current;
    if (!compositor) { setDrawingPoints(null); return; }

    let rawLen = 0;
    for (let i = 1; i < strokePoints.length; i += 1) {
      rawLen += Math.hypot(strokePoints[i]!.x - strokePoints[i - 1]!.x, strokePoints[i]!.y - strokePoints[i - 1]!.y);
    }
    if (rawLen < 10) { setDrawingPoints(null); return; }

    const selection = target.document.selection ?? null;
    if (selection?.bounds && !strokeTouchesSelection(strokePoints, layer, selection)) {
      setDrawingPoints(null);
      showToast(COPY.outsideSelection, 'info');
      return;
    }

    snapWork.current?.abort();
    const controller = new AbortController();
    snapWork.current = controller;

    const { w, h } = layerSourceSize(layer);
    const readable = healReadableLayer(layer);
    const reach = Math.max(8, Math.min(22, Math.round(12 / Math.max(0.25, viewport.zoom))));
    const pad = reach + 34;
    const id = `manual-${manualSeq.current++}`;

    try {
      const strokeChunks = splitStrokeForSnap(strokePoints);
      const transfers: ManualSnapChunkTransfer[] = [];
      for (const part of strokeChunks) {
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const p of part.points) {
          if (p.x < minX) minX = p.x;
          if (p.y < minY) minY = p.y;
          if (p.x > maxX) maxX = p.x;
          if (p.y > maxY) maxY = p.y;
        }
        const rx = Math.max(0, Math.floor(minX) - pad);
        const ry = Math.max(0, Math.floor(minY) - pad);
        const rw = Math.min(w, Math.ceil(maxX) + pad) - rx;
        const rh = Math.min(h, Math.ceil(maxY) + pad) - ry;
        if (rw < 8 || rh < 8) continue;
        const crop = await compositor.readLayerRegionPixelsSrgbAsync(readable, { x: rx, y: ry, w: rw, h: rh });
        if (controller.signal.aborted) return;
        if (!crop) continue;
        const copy = new Uint8Array(crop.data);
        transfers.push({
          rect: { x: rx, y: ry, w: rw, h: rh },
          pixels: copy.buffer,
          points: part.points,
          trimStartPx: part.trimStartPx,
          trimEndPx: part.trimEndPx,
        });
      }

      const snapped = transfers.length > 0
        ? await snapManualCableInWorker(id, w, h, reach, strokePoints, transfers, controller.signal)
        : null;
      if (controller.signal.aborted) return;

      const added: CableFind = snapped ?? {
        id,
        points: [...strokePoints],
        widths: strokePoints.map(() => 6),
        width: 6,
        length: Math.round(rawLen),
        score: 1,
        manual: true,
      };
      setFinds((prev) => [...prev, added]);
    } catch {
      if (!controller.signal.aborted) {
        setFinds((prev) => [...prev, {
          id,
          points: [...strokePoints],
          widths: strokePoints.map(() => 6),
          width: 6,
          length: Math.round(rawLen),
          score: 1,
          manual: true,
        }]);
      }
    } finally {
      if (!controller.signal.aborted) setDrawingPoints(null);
    }
  };

  const remove = async () => {
    if (typeof target === 'string' || !ready || kept.length === 0) return;
    const compositor = compositorRef.current;
    if (!compositor) return;
    point(null);
    snapWork.current?.abort();
    overlayRef.current?.focus({ preventScroll: true });
    const controller = new AbortController();
    work.current = controller;
    setPhase({ kind: 'removing', fraction: 0 });
    const giveUp = (reason: string) => { showToast(reason, 'error'); setPhase({ kind: 'found' }); };
    const size = layerSourceSize(target.layer);
    const readable = healReadableLayer(target.layer);
    try {
      const pixels = await readLayerPixelsSrgb(compositor, target.layer, controller.signal);
      if (controller.signal.aborted) return;
      if (!pixels) { giveUp(COPY.unreadable); return; }
      const selectionMask = buildSelectionMask(target.layer, target.document, kept);
      const patches = await removeFoundCables(
        size.w,
        size.h,
        pixels.buffer,
        kept,
        selectionMask,
        controller.signal,
        (fraction) => setPhase({ kind: 'removing', fraction }),
      );
      if (!patches || controller.signal.aborted) return;
      if (patches.length === 0) { giveUp(COPY.notRemoved); return; }

      // Synchronous check-and-commit: zero await from here to History so the checked photo is the committed photo.
      const live = useEditorStore.getState();
      if (live.document !== target.document || live.resourceBridge !== target.bridge || compositorRef.current !== compositor || editIsActive()) {
        showToast(COPY.changed, 'info');
        closeFindCables();
        return;
      }
      live.assertDocumentMutationAuthority(undefined);
      let witness: ReturnType<typeof commitLayerTileCommand> = null;
      commitCleanedRegionPatches(patches, {
        bridge: target.bridge,
        layerId: target.layer.id,
        size,
        read: (rect) => compositor.readLayerRegionPixelsSrgb(readable, rect),
        commit: (diff) => {
          witness = commitLayerTileCommand(COPY.history, target.layer.id, diff, { consumesFreshCanvas: true });
          return witness !== null;
        },
      }, UNDO_TILE);
      dirtyRef.current = true;
      const removedCount = Math.max(1, countModifiedCables(kept, patches));
      showDocumentEditSuccess(showToast, COPY.done(removedCount), witness);
      closeFindCables(removedCount);
    } catch {
      dirtyRef.current = true;
      if (!controller.signal.aborted) giveUp(COPY.notRemoved);
    }
  };

  const stop = () => {
    work.current?.abort();
    snapWork.current?.abort();
    setDrawingPoints(null);
    if (phase.kind === 'removing') setPhase({ kind: 'found' });
    else closeFindCables();
  };

  const localPoint = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };
  const docPoint = ({ x, y }: { x: number; y: number }) => ({
    x: (x - viewport.panX) / viewport.zoom,
    y: (y - viewport.panY) / viewport.zoom,
  });
  const findUnder = (local: { x: number; y: number }) => (layer && ready
    ? shown[cableAt(shown, docPoint(local), layer, viewport.zoom)] ?? null
    : null);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || spacePressedRef.current || !ready || !layer) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.focus({ preventScroll: true });
    const local = localPoint(event);
    const src = tryDocumentToSourcePoint(layer, docPoint(local));
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      startLocal: local,
      dragging: false,
      points: src ? [src] : [],
    };
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (drag && drag.pointerId === event.pointerId && layer && ready) {
      event.stopPropagation();
      const local = localPoint(event);
      const dist = Math.hypot(local.x - drag.startLocal.x, local.y - drag.startLocal.y);
      const nextDragging = drag.dragging || dist >= DRAG_THRESHOLD_PX;
      const src = tryDocumentToSourcePoint(layer, docPoint(local));
      const pts = drag.points;
      if (src) {
        const last = pts[pts.length - 1];
        if (!last || Math.hypot(src.x - last.x, src.y - last.y) >= 2.5) pts.push(src);
      }
      if (nextDragging) {
        dragRef.current = { ...drag, dragging: true, points: pts };
        point(null);
        setDrawingPoints([...pts]);
      }
      return;
    }
    if (event.buttons !== 0) { point(null); return; }
    event.stopPropagation();
    const local = localPoint(event);
    point(findUnder(local), local);
  };

  const finishPointer = (event: PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    event.stopPropagation();
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (cancelled || !ready) { setDrawingPoints(null); return; }
    if (drag.dragging) {
      void addDrawnCable(drag.points);
    } else {
      setDrawingPoints(null);
      const hit = findUnder(localPoint(event));
      if (hit) toggle(hit);
    }
  };

  const step = (by: number) => {
    if (!layer || shown.length === 0) return;
    const from = pointed ? shown.indexOf(pointed) : by > 0 ? -1 : 0;
    const find = shown[(from + by + shown.length) % shown.length]!;
    const at = sourceToDocumentPoint(layer, cableMidpoint(find));
    const box = overlayRef.current?.getBoundingClientRect();
    let x = viewport.panX + at.x * viewport.zoom, y = viewport.panY + at.y * viewport.zoom;
    if (box && (x < 24 || y < 24 || x > box.width - 24 || y > box.height - 24)) {
      const panX = viewport.panX + box.width / 2 - x, panY = viewport.panY + box.height / 2 - y;
      useEditorStore.getState().setViewport({ panX, panY });
      x = box.width / 2; y = box.height / 2;
    }
    point(find, { x, y });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const command = event.metaKey || event.ctrlKey;
    if (shouldPassFindOverlayKey(event)) return;
    event.stopPropagation();
    if (event.key === 'Escape') { event.preventDefault(); stop(); return; }
    if (event.target !== overlayRef.current) return;
    if (event.key === 'Enter') { event.preventDefault(); if (!event.repeat) void remove(); return; }
    if (ready && /^Arrow/u.test(event.key)) { event.preventDefault(); step(event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1); return; }
    if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); if (pointed && ready) toggle(pointed); return; }
    if (command) event.preventDefault();
  };

  const out = shown.length - kept.length;
  const status = phase.kind === 'looking' ? COPY.looking : phase.kind === 'stopped' ? phase.reason
    : phase.kind === 'removing' ? COPY.removing
      : shown.length === 0 ? COPY.none(typeof target !== 'string' && Boolean(target.document.selection?.bounds)) : COPY.found(kept.length);
  const busy = phase.kind === 'looking' || phase.kind === 'removing';

  return (
    <>
      <div
        aria-label={COPY.instructions}
        className="absolute inset-0 z-[9] touch-none overflow-hidden outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--accent-hover)]"
        data-find-cables="overlay"
        onClick={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
        onKeyDown={onKeyDown}
        onPointerCancel={(event) => finishPointer(event, true)}
        onPointerDown={onPointerDown}
        onPointerLeave={() => { if (!dragRef.current) point(null); }}
        onPointerMove={onPointerMove}
        onPointerUp={(event) => finishPointer(event, false)}
        ref={overlayRef}
        role="group"
        style={{ cursor: drawingPoints ? 'crosshair' : pointed ? 'pointer' : 'crosshair' }}
        tabIndex={0}
      >
        <svg aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full animate-fade-in overflow-visible" fill="none" strokeLinecap="round" strokeLinejoin="round">
          <g transform={`matrix(${viewport.zoom} 0 0 ${viewport.zoom} ${viewport.panX} ${viewport.panY})`}>
            {phase.kind === 'found' || phase.kind === 'removing' ? shown.map((find, index) => {
              const taken = !leftOut.has(find.id);
              const d = paths[index];
              if (!d) return null;
              const active = find === pointed;
              return (
                <g data-cable-line={taken ? 'kept' : 'left-out'} key={find.id} opacity={taken ? 1 : 0.65}>
                  <path d={d} stroke="var(--canvas-ink-casing)" strokeWidth={active ? 5 : 3.75} vectorEffect="non-scaling-stroke" />
                  <path
                    d={d}
                    stroke="var(--canvas-ink)"
                    strokeDasharray={taken ? undefined : '4 5'}
                    strokeWidth={active ? 2.75 : 1.75}
                    vectorEffect="non-scaling-stroke"
                  />
                </g>
              );
            }) : null}
            {drawingSvg ? (
              <g data-cable-drawing="true">
                <path d={drawingSvg} stroke="var(--canvas-ink-casing)" strokeWidth={4} vectorEffect="non-scaling-stroke" />
                <path d={drawingSvg} stroke="var(--canvas-ink)" strokeWidth={2} vectorEffect="non-scaling-stroke" />
              </g>
            ) : null}
          </g>
        </svg>
        <div
          className="pointer-events-none absolute left-0 top-0 z-page rounded-floating border border-hairline bg-panel px-2 py-1 text-[11px] leading-4 text-secondary shadow-floating [&:not([hidden])]:block"
          data-find-cables-hint=""
          hidden
          ref={hintRef}
        >
          {pointed && leftOut.has(pointed.id) ? COPY.take : COPY.leave}
        </div>
      </div>
      <div className={barClassName} data-find-cables="bar" onKeyDown={onKeyDown} onPointerDown={(event) => event.stopPropagation()}>
        <div className="flex min-h-7 flex-auto items-center gap-2 rounded bg-input px-2 text-[12px]">
          {busy ? <BusyMark progress={phase.kind === 'removing' ? phase.fraction : null} /> : null}
          <span className="numeric min-w-[4.5rem] text-primary" role="status">
            {status}
            {ready && out > 0 ? <span className="text-secondary">{` · ${COPY.leftOut(out)}`}</span> : null}
            {ready && pointed ? <span className="sr-only">{COPY.at(shown.indexOf(pointed) + 1, shown.length, !leftOut.has(pointed.id))}</span> : null}
          </span>
          {ready && hasAutoFinds ? (
            <span className="flex items-center gap-2 text-secondary">
              <span aria-hidden="true">{COPY.sure}</span>
              <span className="w-32">
                <Slider
                  defaultValue={USUAL_CABLE_CERTAINTY}
                  label={COPY.slider}
                  max={100}
                  min={0}
                  onChange={(next) => { point(null); setCertainty(next); }}
                  tooltip={COPY.sliderTooltip}
                  value={certainty}
                  valueText={COPY.found(shown.length)}
                />
              </span>
              <span aria-hidden="true">{COPY.more}</span>
            </span>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button className={BUTTON_CLASS + 'btn-quiet bg-button-fill text-primary hover:bg-button-fill-hover'} onClick={stop} type="button">
            {COPY.cancel}
          </button>
          {(ready && (finds.length > 0 || shown.length > 0)) || phase.kind === 'removing' ? (
            <button
              className={BUTTON_CLASS + 'btn-solid numeric bg-action text-on-action hover:bg-action-hover disabled:opacity-dim'}
              disabled={!ready || kept.length === 0}
              onClick={() => void remove()}
              type="button"
            >
              {COPY.remove}
            </button>
          ) : null}
        </div>
        {ready && shown.length > 0 ? <p className="w-full px-2 pb-1 text-[11px] leading-4 text-secondary">{COPY.dragHint}</p> : null}
      </div>
    </>
  );
}
