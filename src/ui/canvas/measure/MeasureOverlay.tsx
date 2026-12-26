import { useEffect, useMemo, useRef, useState } from 'react';
import { canvasPresentationHeld } from '@/lib/shell/canvasPresentationHold';
import { isEditableTarget } from '@/lib/shell/shortcutBoundaries';
import { shortcutPlatform } from '@/lib/shell/shortcutLabels';
import type { Viewport } from '@/model/EditorValueTypes';
import { useEditorStore } from '@/state/editorStore';
import { useOptionalCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { addCanvasKeyListener } from '@/ui/canvas/canvasKeyListener';
import { distanceToSegment } from '@/ui/canvas/geometry/rectTransform';
import { snapAngleEndpoint } from '@/ui/canvas/hooks/gestureGeometry';
import { pointIsOnRulers } from '@/ui/canvas/hooks/gesturePolicies';
import { isCanvasToolTarget } from '@/ui/canvas/hooks/useCanvasPointerBoundary';
import { findSizeLines, isSizeLineLocked, lineNormal, solveLiveEndDrag, type LiveSizeLine, type Point } from './makeSizeLine';
import { clearMeasureEdgeCache, snapMeasuredEndpoint, snapToEdge, snapToExistingCorner, warmMeasureEdgeMap } from './measureEdgeSnap';
import { formatPixelLength, formatRealLength, lineLengthAndAngle } from './measureUnits';
import { addActiveLineAsSize, moveSizeLine, useMeasureStore, type ActiveMeasuredLine } from './sizeLineActions';

const END_GRAB_PX = 7;
const PILL_CLASS = 'floating-material pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-full px-2 py-0.5 text-[12px] font-medium tabular-nums text-primary ring-1 ring-inset ring-border';

interface Drag {
  readonly pointerId: number; readonly end: 'start' | 'end'; readonly fixed: Point;
  readonly priorLine: ActiveMeasuredLine | null;
  readonly live?: LiveSizeLine; readonly grabDelta?: Point;
  prevStart?: Point; prevEnd?: Point; prevStandoff?: number;
}
interface LiveDraft { readonly groupId: string; readonly start: Point; readonly end: Point; readonly standoff: number }

/** Pointer-transparent Measure overlay: wheel zoom, Space-pan, right-click menus and ToolHint stay untouched. */
export function MeasureOverlay({ viewport }: { readonly viewport: Viewport }) {
  const rootRef = useRef<HTMLDivElement>(null), dragRef = useRef<Drag | null>(null), draftRef = useRef<LiveDraft | null>(null);
  const spaceRef = useRef(false), hadInlineRef = useRef(false);
  const document = useEditorStore((s) => s.document), actions = useOptionalCanvasActions(), { line, scales } = useMeasureStore();
  const [liveDraft, setLiveDraftState] = useState<LiveDraft | null>(null);
  const setLiveDraft = (next: LiveDraft | null) => { draftRef.current = next; setLiveDraftState(next); };
  const ownLine = line && document && line.documentId === document.id ? line : null;
  const scale = document ? scales[document.id] ?? null : null, locale = globalThis.navigator?.language;
  const visibleLines = useMemo(() => (document ? findSizeLines(document, { visibleOnly: true }) : []), [document]);
  const interactiveLines = useMemo(() => (document ? visibleLines.filter((l) => !isSizeLineLocked(document, l.pair)) : []), [document, visibleLines]);
  const docId = document?.id ?? null, docRev = document?.revision ?? 0;
  useEffect(() => {
    if (!document) return undefined;
    const c = new AbortController();
    void warmMeasureEdgeMap(document, actions?.smallPhotoSource?.(), c.signal);
    return () => { c.abort(); };
  }, [actions, document]);
  useEffect(() => {
    dragRef.current = null;
    setLiveDraft(null);
    const s = useMeasureStore.getState();
    if (s.line && s.line.documentId !== docId) s.setLine(null);
    if (s.refusal && s.refusalDocumentId !== docId) s.setRefusal(null);
    return () => {
      dragRef.current = null;
      clearMeasureEdgeCache();
    };
  }, [docId]);
  useEffect(() => {
    if (dragRef.current?.live) {
      dragRef.current = null;
      setLiveDraft(null);
    }
  }, [docRev]);
  const ctxRef = useRef({ viewport, actions, visibleLines, interactiveLines });
  ctxRef.current = { viewport, actions, visibleLines, interactiveLines };

  useEffect(() => {
    const getWs = () => rootRef.current?.closest<HTMLElement>('#canvas-workspace') ?? null;
    const setCursor = (c: string) => { const s = getWs()?.querySelector<HTMLElement>(':scope > [data-canvas-tool-surface]'); if (s && s.style.cursor !== c) s.style.cursor = c; };
    const toS = (vp: Viewport, p: Point): Point => ({ x: p.x * vp.zoom + vp.panX, y: p.y * vp.zoom + vp.panY });
    const local = (ws: HTMLElement, e: { clientX: number; clientY: number }): Point => { const r = ws.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    const onPhoto = (ws: HTMLElement, target: EventTarget | null, s: Point) => isCanvasToolTarget({ target, currentTarget: ws }) && !(useEditorStore.getState().showRulers && pointIsOnRulers(s));
    const hitPill = (vp: Viewport, l: LiveSizeLine, s: Point) => distanceToSegment(s, toS(vp, l.labelPill.a), toS(vp, l.labelPill.b)) <= Math.max(l.labelPill.radius * vp.zoom + 4, 14);
    const cornersOf = (excludeId?: string) => ctxRef.current.visibleLines.filter((l) => l.pair.group.id !== excludeId).flatMap(({ measureStart, measureEnd }) => [measureStart, measureEnd]);
    const hitEnd = (s: Point) => {
      const { viewport: vp, interactiveLines: lines } = ctxRef.current, doc = useEditorStore.getState().document, a = useMeasureStore.getState().line;
      const own = a && doc && a.documentId === doc.id ? a : null;
      const near = (p: Point) => { const pt = toS(vp, p); return Math.hypot(pt.x - s.x, pt.y - s.y) <= END_GRAB_PX; };
      if (own && near(own.end)) return { end: 'end' as const };
      if (own && near(own.start)) return { end: 'start' as const };
      for (const live of lines) {
        if (near(live.dimEnd)) return { live, end: 'end' as const };
        if (near(live.dimStart)) return { live, end: 'start' as const };
      }
      return null;
    };
    const placeEnd = (fixed: Point, at: Point, e: globalThis.PointerEvent, corners: readonly Point[]) => {
      const doc = useEditorStore.getState().document, { viewport: vp, actions: act } = ctxRef.current;
      if (!doc || e.altKey) return { point: at, edgeGuided: false };
      return e.shiftKey ? { point: snapAngleEndpoint(fixed, at, true), edgeGuided: false } : snapMeasuredEndpoint(doc, fixed, at, 6 / vp.zoom, corners, act?.smallPhotoSource?.());
    };
    const cancelDrag = (restore: boolean) => {
      const drag = dragRef.current;
      if (!drag) return false;
      dragRef.current = null;
      const ws = getWs();
      if (ws?.hasPointerCapture(drag.pointerId)) { try { ws.releasePointerCapture(drag.pointerId); } catch { /* ended */ } }
      if (restore && !drag.live) useMeasureStore.getState().setLine(drag.priorLine);
      setLiveDraft(null); setCursor('');
      return true;
    };
    const onCaptureDown = (e: globalThis.PointerEvent) => {
      const doc = useEditorStore.getState().document, ws = getWs();
      hadInlineRef.current = Boolean(doc && ws && isCanvasToolTarget({ target: e.target, currentTarget: ws }) && ctxRef.current.actions?.hasInlineTextDraft?.(doc.id));
    };
    const onPointerDown = (e: globalThis.PointerEvent) => {
      const doc = useEditorStore.getState().document, ws = getWs(), { viewport: vp, interactiveLines: lines, actions: act } = ctxRef.current;
      if (!doc || !ws || e.button !== 0 || spaceRef.current || canvasPresentationHeld() || hadInlineRef.current || (e.ctrlKey && shortcutPlatform() === 'mac') || ws.hasPointerCapture(e.pointerId)) return;
      const screen = local(ws, e);
      if (!onPhoto(ws, e.target, screen) || (e.detail >= 2 && lines.some((l) => hitPill(vp, l, screen)))) return;
      const at: Point = { x: (screen.x - vp.panX) / vp.zoom, y: (screen.y - vp.panY) / vp.zoom }, hit = hitEnd(screen), ms = useMeasureStore.getState();
      const own = ms.line?.documentId === doc.id ? ms.line : null;
      if (hit?.live) {
        const { live, end } = hit, h = end === 'end' ? live.dimEnd : live.dimStart;
        dragRef.current = { pointerId: e.pointerId, end, fixed: end === 'end' ? live.measureStart : live.measureEnd, priorLine: own, live, grabDelta: { x: h.x - at.x, y: h.y - at.y }, prevStart: live.measureStart, prevEnd: live.measureEnd, prevStandoff: live.standoff };
        setLiveDraft({ groupId: live.pair.group.id, start: live.measureStart, end: live.measureEnd, standoff: live.standoff });
      } else if (hit && own) {
        dragRef.current = { pointerId: e.pointerId, end: hit.end, fixed: hit.end === 'end' ? own.start : own.end, priorLine: own };
      } else {
        const r = 6 / vp.zoom, start = e.altKey ? at : snapToExistingCorner(at, cornersOf(), r * 1.5) ?? snapToEdge(doc, at, r, act?.smallPhotoSource?.());
        dragRef.current = { pointerId: e.pointerId, end: 'end', fixed: start, priorLine: own };
        ms.setLine({ documentId: doc.id, start, end: start });
      }
      ms.setRefusal(null);
      try { ws.setPointerCapture(e.pointerId); } catch { /* synthetic */ }
    };
    const onPointerMove = (e: globalThis.PointerEvent) => {
      const doc = useEditorStore.getState().document, ws = getWs(), { viewport: vp } = ctxRef.current;
      if (!doc || !ws) return;
      const drag = dragRef.current, screen = local(ws, e);
      if (!drag) { setCursor(!spaceRef.current && onPhoto(ws, e.target, screen) && hitEnd(screen) ? 'grab' : ''); return; }
      if (drag.pointerId !== e.pointerId) return;
      const at: Point = { x: (screen.x - vp.panX) / vp.zoom, y: (screen.y - vp.panY) / vp.zoom };
      if (!drag.live) {
        const moved = placeEnd(drag.fixed, at, e, cornersOf());
        useMeasureStore.getState().setLine(drag.end === 'end' ? { documentId: doc.id, start: drag.fixed, end: moved.point, edgeGuided: moved.edgeGuided } : { documentId: doc.id, start: moved.point, end: drag.fixed, edgeGuided: moved.edgeGuided });
      } else {
        const solved = solveLiveEndDrag(drag.fixed, drag.end, { x: at.x + drag.grabDelta!.x, y: at.y + drag.grabDelta!.y }, drag.prevStart!, drag.prevEnd!, drag.prevStandoff!);
        const moved = placeEnd(drag.fixed, solved.point, e, cornersOf(drag.live.pair.group.id));
        drag.prevStart = drag.end === 'end' ? drag.fixed : moved.point; drag.prevEnd = drag.end === 'end' ? moved.point : drag.fixed; drag.prevStandoff = solved.standoff;
        setCursor('grabbing');
        setLiveDraft({ groupId: drag.live.pair.group.id, start: drag.prevStart, end: drag.prevEnd, standoff: solved.standoff });
      }
    };
    const onPointerUp = (e: globalThis.PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      dragRef.current = null;
      const ws = getWs(), { viewport: vp } = ctxRef.current, draft = draftRef.current, ms = useMeasureStore.getState();
      if (ws?.hasPointerCapture(e.pointerId)) { try { ws.releasePointerCapture(e.pointerId); } catch { /* released */ } }
      if (!drag.live) {
        if (ms.line && Math.hypot(ms.line.end.x - ms.line.start.x, ms.line.end.y - ms.line.start.y) * vp.zoom < 3) ms.setLine(null);
      } else if (draft) {
        const doc = useEditorStore.getState().document;
        if (Math.hypot(draft.start.x - drag.live.measureStart.x, draft.start.y - drag.live.measureStart.y) > 0.5 || Math.hypot(draft.end.x - drag.live.measureEnd.x, draft.end.y - drag.live.measureEnd.y) > 0.5) {
          moveSizeLine(draft.groupId, draft.start, draft.end, draft.standoff, doc ? ms.scales[doc.id] ?? null : null, globalThis.navigator?.language, 'Move size end');
        }
        setLiveDraft(null);
      }
      setCursor('');
    };
    const onDoubleClick = (e: globalThis.MouseEvent) => {
      const doc = useEditorStore.getState().document, ws = getWs(), { viewport: vp, interactiveLines: lines, actions: act } = ctxRef.current;
      const screen = ws ? local(ws, e) : null;
      const hit = doc && ws && screen && !spaceRef.current && onPhoto(ws, e.target, screen) ? lines.find((l) => hitPill(vp, l, screen)) : null;
      if (hit && doc) { e.stopPropagation(); useEditorStore.getState().setActiveLayer(hit.pair.text.id); act?.editActiveTextOnCanvas?.(doc.id, hit.pair.text.id); }
    };
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.code === 'Space') { if (!isEditableTarget(e.target)) { spaceRef.current = true; setCursor(''); } return; }
      if (e.defaultPrevented || e.isComposing || isEditableTarget(e.target)) return;
      if (e.key === 'Escape') {
        if (cancelDrag(true)) { e.preventDefault(); e.stopPropagation(); }
        else if (useMeasureStore.getState().line) { e.preventDefault(); useMeasureStore.getState().setLine(null); useMeasureStore.getState().setRefusal(null); }
      } else if (e.key === 'Enter' && useMeasureStore.getState().line && !dragRef.current && !(e.target instanceof Element && e.target.closest('button, a, [role="button"]'))) {
        e.preventDefault(); addActiveLineAsSize(globalThis.navigator?.language);
      }
    };
    const onKeyUp = (e: globalThis.KeyboardEvent) => { if (e.code === 'Space') spaceRef.current = false; };
    const onCancel = (e: globalThis.PointerEvent) => { if (dragRef.current?.pointerId === e.pointerId) cancelDrag(true); };
    const onBlur = () => { spaceRef.current = false; cancelDrag(true); setCursor(''); };
    const ws = getWs();
    const handlers: ReadonlyArray<readonly [keyof WindowEventMap, (e: Event) => void]> = [
      ['pointerdown', onPointerDown as (e: Event) => void], ['pointermove', onPointerMove as (e: Event) => void],
      ['pointerup', onPointerUp as (e: Event) => void], ['pointercancel', onCancel as (e: Event) => void],
      ['dblclick', onDoubleClick as (e: Event) => void], ['blur', onBlur],
    ];
    ws?.addEventListener('pointerdown', onCaptureDown, true);
    for (const [type, fn] of handlers) window.addEventListener(type, fn);
    const offDown = addCanvasKeyListener(window, 'keydown', onKeyDown);
    const offUp = addCanvasKeyListener(window, 'keyup', onKeyUp, { runsBehindHub: 'clears held Space state after returning from Hub' });
    return () => {
      ws?.removeEventListener('pointerdown', onCaptureDown, true);
      for (const [type, fn] of handlers) window.removeEventListener(type, fn);
      offDown(); offUp(); setCursor('');
    };
  }, []);

  if (!document) return null;
  const toS = (p: Point): Point => ({ x: p.x * viewport.zoom + viewport.panX, y: p.y * viewport.zoom + viewport.panY });
  const labelOf = (a: Point, b: Point) => { const { pixels } = lineLengthAndAngle(a, b); return scale ? formatRealLength({ value: pixels * scale.unitsPerPixel, unit: scale.unit }, locale) : formatPixelLength(pixels, locale); };
  const n = liveDraft ? lineNormal(liveDraft.start, liveDraft.end) : null;
  const preview = liveDraft && n
    ? { a: toS({ x: liveDraft.start.x + n.x * liveDraft.standoff, y: liveDraft.start.y + n.y * liveDraft.standoff }), b: toS({ x: liveDraft.end.x + n.x * liveDraft.standoff, y: liveDraft.end.y + n.y * liveDraft.standoff }), s: toS(liveDraft.start), e: toS(liveDraft.end), standoff: liveDraft.standoff, label: labelOf(liveDraft.start, liveDraft.end) }
    : ownLine ? { a: toS(ownLine.start), b: toS(ownLine.end), s: null, e: null, standoff: 0, label: labelOf(ownLine.start, ownLine.end) } : null;

  return (
    <div className="pointer-events-none absolute inset-0 z-[6]" data-measure-overlay="" ref={rootRef}>
      <svg aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full overflow-visible">
        {interactiveLines.map((live) => {
          if (liveDraft?.groupId === live.pair.group.id) return null;
          const ds = toS(live.dimStart), de = toS(live.dimEnd);
          return <g key={live.pair.group.id}><circle cx={ds.x} cy={ds.y} fill="#ffffff" r={3.5} stroke="rgba(14,14,16,0.75)" strokeWidth={1.5} /><circle cx={de.x} cy={de.y} fill="#ffffff" r={3.5} stroke="rgba(14,14,16,0.75)" strokeWidth={1.5} /></g>;
        })}
        {preview ? (
          <g>
            {preview.s && preview.e && Math.abs(preview.standoff) >= 4 ? (
              <><line stroke="rgba(14,14,16,0.45)" strokeDasharray="3 3" strokeWidth={2} x1={preview.s.x} x2={preview.a.x} y1={preview.s.y} y2={preview.a.y} /><line stroke="rgba(14,14,16,0.45)" strokeDasharray="3 3" strokeWidth={2} x1={preview.e.x} x2={preview.b.x} y1={preview.e.y} y2={preview.b.y} /></>
            ) : null}
            <line stroke="rgba(14,14,16,0.6)" strokeLinecap="round" strokeWidth={3.5} x1={preview.a.x} x2={preview.b.x} y1={preview.a.y} y2={preview.b.y} />
            <line stroke="#ffffff" strokeLinecap="round" strokeWidth={1.5} x1={preview.a.x} x2={preview.b.x} y1={preview.a.y} y2={preview.b.y} />
            <circle cx={preview.a.x} cy={preview.a.y} fill="#ffffff" r={4} stroke="rgba(14,14,16,0.75)" strokeWidth={1.5} />
            <circle cx={preview.b.x} cy={preview.b.y} fill="#ffffff" r={4} stroke="rgba(14,14,16,0.75)" strokeWidth={1.5} />
          </g>
        ) : null}
      </svg>
      {preview ? <span className={PILL_CLASS} style={{ left: (preview.a.x + preview.b.x) / 2, top: (preview.a.y + preview.b.y) / 2 }}>{preview.label}</span> : null}
    </div>
  );
}
