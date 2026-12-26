import { useEffect, useMemo, useRef, useState } from 'react';

import { canvasPresentationHeld } from '@/lib/shell/canvasPresentationHold';
import { isEditableTarget } from '@/lib/shell/shortcutBoundaries';
import { shortcutPlatform } from '@/lib/shell/shortcutLabels';
import type { Viewport } from '@/model/EditorValueTypes';
import { pointToSegmentDistance } from '@/model/sizeLineIdentity';
import { useEditorStore } from '@/state/editorStore';
import { useOptionalCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { addCanvasKeyListener } from '@/ui/canvas/canvasKeyListener';
import { snapAngleEndpoint } from '@/ui/canvas/hooks/gestureGeometry';
import { pointIsOnRulers } from '@/ui/canvas/hooks/gesturePolicies';
import { isCanvasToolTarget } from '@/ui/canvas/hooks/useCanvasPointerBoundary';

import {
  chooseStandoff,
  findSizeLines,
  isSizeLineLocked,
  lineNormal,
  solveLiveEndDrag,
  type LiveSizeLine,
  type Point,
} from './makeSizeLine';
import {
  clearMeasureEdgeCache,
  snapMeasuredEndpoint,
  snapToEdge,
  snapToExistingCorner,
  warmMeasureEdgeMap,
} from './measureEdgeSnap';
import { useMeasureStore, type ActiveMeasuredLine } from './measureStore';
import { formatPixelLength, formatRealLength, lineLengthAndAngle } from './measureUnits';
import { addActiveLineAsSize, moveSizeLine } from './sizeLineActions';

/** A press this close to an end, in screen pixels, moves that end instead of starting a new line. */
const END_GRAB_PX = 7;
/** A press this close to a line's shaft slides its standoff perpendicularly from the measured edge. */
const SHAFT_GRAB_PX = 8;
/** Minimum pointer movement before a shaft press becomes a standoff drag, so double-clicking a label stays steady. */
const DRAG_DEADZONE_PX = 3;

type Drag =
  | {
    readonly kind: 'new-end';
    readonly pointerId: number;
    readonly end: 'start' | 'end';
    readonly fixed: Point;
    readonly standoff?: number;
    readonly priorLine: ActiveMeasuredLine | null;
  }
  | {
    readonly kind: 'new-standoff';
    readonly pointerId: number;
    readonly start: Point;
    readonly end: Point;
    readonly priorLine: ActiveMeasuredLine;
  }
  | {
    readonly kind: 'live-end';
    readonly pointerId: number;
    readonly live: LiveSizeLine;
    readonly end: 'start' | 'end';
    readonly fixed: Point;
    /** Small offset between the pointer and the visible handle at press so the handle never jumps. */
    readonly grabDelta: Point;
    prevStart: Point;
    prevEnd: Point;
    prevStandoff: number;
  }
  | {
    readonly kind: 'live-standoff';
    readonly pointerId: number;
    readonly live: LiveSizeLine;
    readonly pressScreen: Point;
    moved: boolean;
  };

interface LiveDraft {
  readonly groupId: string;
  readonly start: Point;
  readonly end: Point;
  readonly standoff: number;
  readonly edgeGuided: boolean;
}

/**
 * The Measure tool on the photo: drag along something to read its length and angle, snap to edges (and follow
 * receding box edges in perspective), or grab any existing unlocked size line's end to move it and update its number.
 * The overlay stays `pointer-events-none` so wheel zoom, trackpad pan, Space-pan, right-click menus, and ToolHint
 * work identically to every other tool. Nothing here writes History except Add as Size or committing a moved size line.
 */
export function MeasureOverlay({ viewport }: { readonly viewport: Viewport }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<Drag | null>(null);
  const liveDraftRef = useRef<LiveDraft | null>(null);
  const spaceRef = useRef(false);
  const hadInlineTextOnDownRef = useRef(false);
  const document = useEditorStore((state) => state.document);
  const actions = useOptionalCanvasActions();
  const { line, scales, setLine, setRefusal } = useMeasureStore();
  const [liveDraft, setLiveDraftState] = useState<LiveDraft | null>(null);
  const [hoverHandle, setHoverHandle] = useState<string | null>(null);

  const setLiveDraft = (next: LiveDraft | null) => {
    liveDraftRef.current = next;
    setLiveDraftState(next);
  };

  const ownLine = line && document && line.documentId === document.id ? line : null;
  const scale = document ? scales[document.id] ?? null : null;
  const locale = globalThis.navigator?.language;

  const visibleLines = useMemo(() => (document ? findSizeLines(document, { visibleOnly: true }) : []), [document]);
  const interactiveLines = useMemo(
    () => (document ? visibleLines.filter((live) => !isSizeLineLocked(document, live.pair)) : []),
    [document, visibleLines],
  );
  const existingCorners = useMemo(
    () => visibleLines.flatMap(({ measureStart, measureEnd }) => [measureStart, measureEnd]),
    [visibleLines],
  );

  // Warm the bounded downscaled luma map off the hot drag path whenever the photo opens or changes.
  useEffect(() => {
    if (!document) return undefined;
    const controller = new AbortController();
    void warmMeasureEdgeMap(document, actions?.smallPhotoSource?.(), controller.signal);
    return () => { controller.abort(); };
  }, [actions, document]);

  // Release the cached luma map on document switch and when leaving the Measure tool.
  const documentId = document?.id ?? null;
  useEffect(() => () => { clearMeasureEdgeCache(); }, [documentId]);

  const activeStandoff = ownLine && document
    ? ownLine.standoff ?? chooseStandoff(document, ownLine.start, ownLine.end, visibleLines)
    : 0;
  const activeNormal = ownLine ? lineNormal(ownLine.start, ownLine.end) : { x: 0, y: 1 };
  const activeDimStart = ownLine ? { x: ownLine.start.x + activeNormal.x * activeStandoff, y: ownLine.start.y + activeNormal.y * activeStandoff } : null;
  const activeDimEnd = ownLine ? { x: ownLine.end.x + activeNormal.x * activeStandoff, y: ownLine.end.y + activeNormal.y * activeStandoff } : null;

  const latestRef = useRef({
    document,
    viewport,
    actions,
    ownLine,
    scale,
    locale,
    visibleLines,
    interactiveLines,
    existingCorners,
    activeDimStart,
    activeDimEnd,
    setLine,
    setRefusal,
  });
  latestRef.current = {
    document,
    viewport,
    actions,
    ownLine,
    scale,
    locale,
    visibleLines,
    interactiveLines,
    existingCorners,
    activeDimStart,
    activeDimEnd,
    setLine,
    setRefusal,
  };

  useEffect(() => {
    const getWorkspace = (): HTMLElement | null => rootRef.current?.closest<HTMLElement>('#canvas-workspace') ?? null;
    const setSurfaceCursor = (cursor: string) => {
      const surface = getWorkspace()?.querySelector<HTMLElement>(':scope > [data-canvas-tool-surface]');
      if (surface && surface.style.cursor !== cursor) surface.style.cursor = cursor;
    };

    const toScreenOf = (vp: Viewport, point: Point): Point => ({ x: point.x * vp.zoom + vp.panX, y: point.y * vp.zoom + vp.panY });
    const localPointOf = (workspace: HTMLElement, event: { readonly clientX: number; readonly clientY: number }): Point => {
      const rect = workspace.getBoundingClientRect();
      return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    };
    const toDocumentOf = (workspace: HTMLElement, vp: Viewport, event: { readonly clientX: number; readonly clientY: number }): Point => {
      const local = localPointOf(workspace, event);
      return { x: (local.x - vp.panX) / vp.zoom, y: (local.y - vp.panY) / vp.zoom };
    };

    const hitLabelPill = (vp: Viewport, live: LiveSizeLine, screen: Point): boolean => {
      const a = toScreenOf(vp, live.labelPill.a);
      const b = toScreenOf(vp, live.labelPill.b);
      const radius = Math.max(live.labelPill.radius * vp.zoom + 4, 14);
      return pointToSegmentDistance(screen, a, b) <= radius;
    };

    const hitAt = (screen: Point): { readonly cursor: string; readonly handle: string | null } => {
      const { viewport: vp, ownLine: own, activeDimStart: dimStart, activeDimEnd: dimEnd, interactiveLines: lines } = latestRef.current;
      const near = (point: Point, threshold = END_GRAB_PX) => {
        const pt = toScreenOf(vp, point);
        return Math.hypot(pt.x - screen.x, pt.y - screen.y) <= threshold;
      };
      if (own && (near(own.end) || near(own.start))) return { cursor: 'grab', handle: 'active-end' };
      if (dimStart && dimEnd && pointToSegmentDistance(screen, toScreenOf(vp, dimStart), toScreenOf(vp, dimEnd)) <= SHAFT_GRAB_PX) {
        return { cursor: 'move', handle: 'active-shaft' };
      }
      for (const live of lines) {
        // Only the visible handles on the offset dimension line grab an existing size line; the box corners stay free for the next drag.
        if (near(live.dimStart)) return { cursor: 'grab', handle: `${live.pair.group.id}:start` };
        if (near(live.dimEnd)) return { cursor: 'grab', handle: `${live.pair.group.id}:end` };
        if (pointToSegmentDistance(screen, toScreenOf(vp, live.dimStart), toScreenOf(vp, live.dimEnd)) <= SHAFT_GRAB_PX) {
          return { cursor: 'move', handle: `${live.pair.group.id}:shaft` };
        }
      }
      return { cursor: '', handle: null };
    };

    const placeStart = (point: Point, event: globalThis.PointerEvent): Point => {
      const { document: doc, viewport: vp, existingCorners: corners, actions: act } = latestRef.current;
      if (!doc || event.altKey) return point;
      const snapRadius = 6 / vp.zoom;
      const corner = snapToExistingCorner(point, corners, snapRadius * 1.5);
      return corner ?? snapToEdge(doc, point, snapRadius, act?.smallPhotoSource?.());
    };

    const placeEnd = (
      fixed: Point,
      point: Point,
      event: globalThis.PointerEvent,
      corners: readonly Point[],
    ): { readonly point: Point; readonly edgeGuided: boolean } => {
      const { document: doc, viewport: vp, actions: act } = latestRef.current;
      if (!doc) return { point, edgeGuided: false };
      if (event.shiftKey) return { point: snapAngleEndpoint(fixed, point, true), edgeGuided: false };
      // Alt lets the end go where the pointer is; otherwise it settles on the edge and follows straight box edges.
      if (event.altKey) return { point, edgeGuided: false };
      return snapMeasuredEndpoint(doc, fixed, point, 6 / vp.zoom, corners, act?.smallPhotoSource?.());
    };

    const cancelActiveDrag = (restoreLine: boolean) => {
      const drag = dragRef.current;
      if (!drag) return false;
      dragRef.current = null;
      const workspace = getWorkspace();
      if (workspace?.hasPointerCapture(drag.pointerId)) {
        try { workspace.releasePointerCapture(drag.pointerId); } catch { /* capture already ended */ }
      }
      if (restoreLine && (drag.kind === 'new-end' || drag.kind === 'new-standoff')) {
        useMeasureStore.getState().setLine(drag.priorLine);
      }
      setLiveDraft(null);
      setSurfaceCursor('');
      return true;
    };

    // Observe whether inline text editing was open BEFORE React's bubble handler closes it on canvas press.
    const onCapturePointerDown = (event: globalThis.PointerEvent) => {
      const { document: doc, actions: act } = latestRef.current;
      const workspace = getWorkspace();
      hadInlineTextOnDownRef.current = Boolean(
        doc && workspace && isCanvasToolTarget({ target: event.target, currentTarget: workspace }) && act?.hasInlineTextDraft?.(doc.id),
      );
    };

    const onPointerDown = (event: globalThis.PointerEvent) => {
      const {
        document: doc, viewport: vp, ownLine: own, activeDimStart: dimStart, activeDimEnd: dimEnd,
        interactiveLines: lines, setLine: putLine, setRefusal: putRefusal,
      } = latestRef.current;
      const workspace = getWorkspace();
      if (!doc || !workspace || event.button !== 0 || spaceRef.current || canvasPresentationHeld()) return;
      if (hadInlineTextOnDownRef.current) return;
      if (event.ctrlKey && shortcutPlatform() === 'mac') return;
      if (!isCanvasToolTarget({ target: event.target, currentTarget: workspace })) return;
      // Space-pan, pinch, ruler guide drag, or frame grab already claimed this pointer on the workspace.
      if (workspace.hasPointerCapture(event.pointerId)) return;

      const screen = localPointOf(workspace, event);
      if (useEditorStore.getState().showRulers && pointIsOnRulers(screen)) return;

      // Second click of a double-click on a size line's number pill lets `dblclick` open inline text without starting a drag.
      if (event.detail >= 2 && lines.some((live) => hitLabelPill(vp, live, screen))) return;

      const at = toDocumentOf(workspace, vp, event);
      const near = (point: Point) => {
        const pt = toScreenOf(vp, point);
        return Math.hypot(pt.x - screen.x, pt.y - screen.y) <= END_GRAB_PX;
      };
      let drag: Drag | null = null;

      if (own && near(own.end)) {
        drag = { kind: 'new-end', pointerId: event.pointerId, end: 'end', fixed: own.start, standoff: own.standoff, priorLine: own };
      } else if (own && near(own.start)) {
        drag = { kind: 'new-end', pointerId: event.pointerId, end: 'start', fixed: own.end, standoff: own.standoff, priorLine: own };
      } else if (own && dimStart && dimEnd && pointToSegmentDistance(screen, toScreenOf(vp, dimStart), toScreenOf(vp, dimEnd)) <= SHAFT_GRAB_PX) {
        drag = { kind: 'new-standoff', pointerId: event.pointerId, start: own.start, end: own.end, priorLine: own };
      }

      // Grab an existing unlocked live Size line's visible handle (to resize + update its number) or shaft (to slide its standoff).
      if (!drag) {
        for (const live of lines) {
          if (near(live.dimEnd)) {
            const grabDelta = { x: live.dimEnd.x - at.x, y: live.dimEnd.y - at.y };
            drag = {
              kind: 'live-end', pointerId: event.pointerId, live, end: 'end', fixed: live.measureStart, grabDelta,
              prevStart: live.measureStart, prevEnd: live.measureEnd, prevStandoff: live.standoff,
            };
            setLiveDraft({ groupId: live.pair.group.id, start: live.measureStart, end: live.measureEnd, standoff: live.standoff, edgeGuided: false });
            break;
          }
          if (near(live.dimStart)) {
            const grabDelta = { x: live.dimStart.x - at.x, y: live.dimStart.y - at.y };
            drag = {
              kind: 'live-end', pointerId: event.pointerId, live, end: 'start', fixed: live.measureEnd, grabDelta,
              prevStart: live.measureStart, prevEnd: live.measureEnd, prevStandoff: live.standoff,
            };
            setLiveDraft({ groupId: live.pair.group.id, start: live.measureStart, end: live.measureEnd, standoff: live.standoff, edgeGuided: false });
            break;
          }
          if (pointToSegmentDistance(screen, toScreenOf(vp, live.dimStart), toScreenOf(vp, live.dimEnd)) <= SHAFT_GRAB_PX) {
            // Wait for DRAG_DEADZONE_PX before showing the ghost or committing, so double-clicking a label never flashes or moves.
            drag = { kind: 'live-standoff', pointerId: event.pointerId, live, pressScreen: screen, moved: false };
            break;
          }
        }
      }

      if (!drag) {
        const start = placeStart(at, event);
        drag = { kind: 'new-end', pointerId: event.pointerId, end: 'end', fixed: start, priorLine: own };
        putLine({ documentId: doc.id, start, end: start });
      }
      dragRef.current = drag;
      putRefusal(null);
      try { workspace.setPointerCapture(event.pointerId); } catch { /* synthetic events may not carry an active browser pointer */ }
    };

    const onPointerMove = (event: globalThis.PointerEvent) => {
      const { document: doc, viewport: vp, visibleLines: allVisible, existingCorners: corners, setLine: putLine } = latestRef.current;
      const workspace = getWorkspace();
      if (!doc || !workspace) return;

      const drag = dragRef.current;
      const screen = localPointOf(workspace, event);
      if (!drag) {
        if (!spaceRef.current && isCanvasToolTarget({ target: event.target, currentTarget: workspace })
          && !(useEditorStore.getState().showRulers && pointIsOnRulers(screen))) {
          const hit = hitAt(screen);
          setHoverHandle(hit.handle);
          setSurfaceCursor(hit.cursor);
        } else {
          setHoverHandle(null);
          setSurfaceCursor('');
        }
        return;
      }
      if (drag.pointerId !== event.pointerId) return;

      const at = toDocumentOf(workspace, vp, event);
      if (drag.kind === 'new-end') {
        const moved = placeEnd(drag.fixed, at, event, corners);
        putLine(
          drag.end === 'end'
            ? { documentId: doc.id, start: drag.fixed, end: moved.point, standoff: drag.standoff, edgeGuided: moved.edgeGuided }
            : { documentId: doc.id, start: moved.point, end: drag.fixed, standoff: drag.standoff, edgeGuided: moved.edgeGuided },
        );
      } else if (drag.kind === 'new-standoff') {
        const normal = lineNormal(drag.start, drag.end);
        const mid = { x: (drag.start.x + drag.end.x) / 2, y: (drag.start.y + drag.end.y) / 2 };
        const raw = (at.x - mid.x) * normal.x + (at.y - mid.y) * normal.y;
        const standoff = Math.abs(raw) < 6 / vp.zoom ? 0 : Math.round(raw);
        putLine({ documentId: doc.id, start: drag.start, end: drag.end, standoff });
      } else if (drag.kind === 'live-end') {
        const otherCorners = allVisible
          .filter((candidate) => candidate.pair.group.id !== drag.live.pair.group.id)
          .flatMap(({ measureStart, measureEnd }) => [measureStart, measureEnd]);
        const handleTarget = { x: at.x + drag.grabDelta.x, y: at.y + drag.grabDelta.y };
        const solved = solveLiveEndDrag(drag.fixed, drag.end, handleTarget, drag.prevStart, drag.prevEnd, drag.prevStandoff);
        const moved = placeEnd(drag.fixed, solved.point, event, otherCorners);
        const nextStart = drag.end === 'end' ? drag.fixed : moved.point;
        const nextEnd = drag.end === 'end' ? moved.point : drag.fixed;
        drag.prevStart = nextStart;
        drag.prevEnd = nextEnd;
        drag.prevStandoff = solved.standoff;
        setSurfaceCursor('grabbing');
        setLiveDraft({
          groupId: drag.live.pair.group.id,
          start: nextStart,
          end: nextEnd,
          standoff: solved.standoff,
          edgeGuided: moved.edgeGuided,
        });
      } else if (drag.kind === 'live-standoff') {
        if (!drag.moved && Math.hypot(screen.x - drag.pressScreen.x, screen.y - drag.pressScreen.y) < DRAG_DEADZONE_PX) return;
        drag.moved = true;
        const normal = lineNormal(drag.live.measureStart, drag.live.measureEnd);
        const mid = { x: (drag.live.measureStart.x + drag.live.measureEnd.x) / 2, y: (drag.live.measureStart.y + drag.live.measureEnd.y) / 2 };
        const raw = (at.x - mid.x) * normal.x + (at.y - mid.y) * normal.y;
        const standoff = Math.abs(raw) < 6 / vp.zoom ? 0 : Math.round(raw);
        setSurfaceCursor('move');
        setLiveDraft({ groupId: drag.live.pair.group.id, start: drag.live.measureStart, end: drag.live.measureEnd, standoff, edgeGuided: false });
      }
    };

    const onPointerUp = (event: globalThis.PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      dragRef.current = null;
      const workspace = getWorkspace();
      if (workspace?.hasPointerCapture(event.pointerId)) {
        try { workspace.releasePointerCapture(event.pointerId); } catch { /* already released */ }
      }

      const { viewport: vp, scale: currentScale, locale: currentLocale, setLine: putLine } = latestRef.current;
      const draft = liveDraftRef.current;
      if (drag.kind === 'new-end') {
        const live = useMeasureStore.getState().line;
        // A click with no drag leaves no line behind.
        if (live && Math.hypot(live.end.x - live.start.x, live.end.y - live.start.y) * vp.zoom < 3) putLine(null);
      } else if ((drag.kind === 'live-end' || (drag.kind === 'live-standoff' && drag.moved)) && draft) {
        const changed = Math.hypot(draft.start.x - drag.live.measureStart.x, draft.start.y - drag.live.measureStart.y) > 0.5
          || Math.hypot(draft.end.x - drag.live.measureEnd.x, draft.end.y - drag.live.measureEnd.y) > 0.5
          || Math.abs(draft.standoff - drag.live.standoff) > 0.5;
        if (changed) {
          moveSizeLine(
            draft.groupId,
            draft.start,
            draft.end,
            draft.standoff,
            currentScale,
            currentLocale,
            drag.kind === 'live-end' ? 'Move size end' : 'Move size line',
            { updateLabel: drag.kind === 'live-end' },
          );
        }
        setLiveDraft(null);
      }
      setSurfaceCursor('');
    };

    const onPointerCancel = (event: globalThis.PointerEvent) => {
      if (dragRef.current?.pointerId === event.pointerId) cancelActiveDrag(true);
    };

    const onDoubleClick = (event: globalThis.MouseEvent) => {
      const { document: doc, viewport: vp, interactiveLines: lines, actions: act } = latestRef.current;
      const workspace = getWorkspace();
      if (!doc || !workspace || spaceRef.current) return;
      if (!isCanvasToolTarget({ target: event.target, currentTarget: workspace })) return;
      const screen = localPointOf(workspace, event);
      if (useEditorStore.getState().showRulers && pointIsOnRulers(screen)) return;
      for (const live of lines) {
        if (hitLabelPill(vp, live, screen)) {
          event.stopPropagation();
          useEditorStore.getState().setActiveLayer(live.pair.text.id);
          act?.editActiveTextOnCanvas?.(doc.id, live.pair.text.id);
          return;
        }
      }
    };

    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      // Space pans from every tool; ignore it while typing in a text field (e.g. "24 1/2 in").
      if (event.code === 'Space') {
        if (!isEditableTarget(event.target)) {
          spaceRef.current = true;
          setSurfaceCursor('');
        }
        return;
      }
      if (event.defaultPrevented || event.isComposing || isEditableTarget(event.target)) return;
      if (event.key === 'Escape') {
        if (cancelActiveDrag(true)) {
          event.preventDefault();
          event.stopPropagation();
        } else if (useMeasureStore.getState().line) {
          event.preventDefault();
          useMeasureStore.getState().setLine(null);
          useMeasureStore.getState().setRefusal(null);
        }
      } else if (event.key === 'Enter' && useMeasureStore.getState().line && !dragRef.current) {
        // Leave focused buttons/links to their own Enter activation for keyboard accessibility.
        if (event.target instanceof Element && event.target.closest('button, a, [role="button"]')) return;
        event.preventDefault();
        addActiveLineAsSize(globalThis.navigator?.language);
      }
    };

    const onKeyUp = (event: globalThis.KeyboardEvent) => {
      if (event.code === 'Space') spaceRef.current = false;
    };

    const onBlur = () => {
      spaceRef.current = false;
      cancelActiveDrag(true);
      setHoverHandle(null);
      setSurfaceCursor('');
    };

    const workspace = getWorkspace();
    workspace?.addEventListener('pointerdown', onCapturePointerDown, true);
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
    window.addEventListener('dblclick', onDoubleClick);
    window.addEventListener('blur', onBlur);
    const removeKeyDown = addCanvasKeyListener(window, 'keydown', onKeyDown);
    const removeKeyUp = addCanvasKeyListener(window, 'keyup', onKeyUp, {
      runsBehindHub: 'clears held Space state so panning never sticks after returning from the Hub',
    });

    return () => {
      workspace?.removeEventListener('pointerdown', onCapturePointerDown, true);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
      window.removeEventListener('dblclick', onDoubleClick);
      window.removeEventListener('blur', onBlur);
      removeKeyDown();
      removeKeyUp();
      setSurfaceCursor('');
    };
  }, []);

  if (!document) return null;

  const toScreen = (point: Point): Point => ({ x: point.x * viewport.zoom + viewport.panX, y: point.y * viewport.zoom + viewport.panY });

  const formatForPoints = (start: Point, end: Point): string => {
    const { pixels } = lineLengthAndAngle(start, end);
    return scale
      ? formatRealLength({ value: pixels * scale.unitsPerPixel, unit: scale.unit }, locale)
      : formatPixelLength(pixels, locale);
  };

  const screenActive = ownLine ? {
    start: toScreen(ownLine.start),
    end: toScreen(ownLine.end),
    dimStart: toScreen(activeDimStart!),
    dimEnd: toScreen(activeDimEnd!),
    label: formatForPoints(ownLine.start, ownLine.end),
  } : null;
  const activeMid = screenActive ? { x: (screenActive.dimStart.x + screenActive.dimEnd.x) / 2, y: (screenActive.dimStart.y + screenActive.dimEnd.y) / 2 } : null;

  const draftNormal = liveDraft ? lineNormal(liveDraft.start, liveDraft.end) : null;
  const screenDraft = liveDraft && draftNormal ? {
    start: toScreen(liveDraft.start),
    end: toScreen(liveDraft.end),
    dimStart: toScreen({ x: liveDraft.start.x + draftNormal.x * liveDraft.standoff, y: liveDraft.start.y + draftNormal.y * liveDraft.standoff }),
    dimEnd: toScreen({ x: liveDraft.end.x + draftNormal.x * liveDraft.standoff, y: liveDraft.end.y + draftNormal.y * liveDraft.standoff }),
    label: formatForPoints(liveDraft.start, liveDraft.end),
  } : null;
  const draftMid = screenDraft ? { x: (screenDraft.dimStart.x + screenDraft.dimEnd.x) / 2, y: (screenDraft.dimStart.y + screenDraft.dimEnd.y) / 2 } : null;

  return (
    <div
      className="pointer-events-none absolute inset-0 z-[6]"
      data-measure-overlay=""
      ref={rootRef}
    >
      <svg aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full overflow-visible">
        {/* Subtle end handles on visible, unlocked live Size lines so any end can be dragged to update its number. */}
        {interactiveLines.map((live) => {
          if (liveDraft?.groupId === live.pair.group.id) return null;
          const ds = toScreen(live.dimStart), de = toScreen(live.dimEnd);
          const hotStart = hoverHandle === `${live.pair.group.id}:start`;
          const hotEnd = hoverHandle === `${live.pair.group.id}:end`;
          const hotShaft = hoverHandle === `${live.pair.group.id}:shaft`;
          return (
            <g key={live.pair.group.id}>
              {hotShaft ? (
                <line stroke="var(--door)" strokeDasharray="3 3" strokeOpacity={0.85} strokeWidth={1.5} x1={ds.x} x2={de.x} y1={ds.y} y2={de.y} />
              ) : null}
              <circle
                cx={ds.x}
                cy={ds.y}
                fill={hotStart ? 'var(--door)' : '#ffffff'}
                r={hotStart ? 5 : 3.5}
                stroke="rgba(14,14,16,0.75)"
                strokeWidth={1.5}
              />
              <circle
                cx={de.x}
                cy={de.y}
                fill={hotEnd ? 'var(--door)' : '#ffffff'}
                r={hotEnd ? 5 : 3.5}
                stroke="rgba(14,14,16,0.75)"
                strokeWidth={1.5}
              />
            </g>
          );
        })}

        {/* Active measurement: edge line on the thing + preview of where the offset size line will sit. */}
        {screenActive ? (
          <g>
            {Math.abs(activeStandoff) >= 4 ? (
              <>
                <line stroke="rgba(14,14,16,0.45)" strokeDasharray="3 3" strokeWidth={2.5} x1={screenActive.start.x} x2={screenActive.dimStart.x} y1={screenActive.start.y} y2={screenActive.dimStart.y} />
                <line stroke="#ffffff" strokeDasharray="3 3" strokeOpacity={0.85} strokeWidth={1} x1={screenActive.start.x} x2={screenActive.dimStart.x} y1={screenActive.start.y} y2={screenActive.dimStart.y} />
                <line stroke="rgba(14,14,16,0.45)" strokeDasharray="3 3" strokeWidth={2.5} x1={screenActive.end.x} x2={screenActive.dimEnd.x} y1={screenActive.end.y} y2={screenActive.dimEnd.y} />
                <line stroke="#ffffff" strokeDasharray="3 3" strokeOpacity={0.85} strokeWidth={1} x1={screenActive.end.x} x2={screenActive.dimEnd.x} y1={screenActive.end.y} y2={screenActive.dimEnd.y} />
                <line stroke="rgba(14,14,16,0.55)" strokeLinecap="round" strokeWidth={3} x1={screenActive.dimStart.x} x2={screenActive.dimEnd.x} y1={screenActive.dimStart.y} y2={screenActive.dimEnd.y} />
                <line stroke="#ffffff" strokeLinecap="round" strokeOpacity={0.92} strokeWidth={1.5} x1={screenActive.dimStart.x} x2={screenActive.dimEnd.x} y1={screenActive.dimStart.y} y2={screenActive.dimEnd.y} />
              </>
            ) : null}
            <line stroke="rgba(14,14,16,0.6)" strokeLinecap="round" strokeWidth={3.5} x1={screenActive.start.x} x2={screenActive.end.x} y1={screenActive.start.y} y2={screenActive.end.y} />
            <line
              stroke={ownLine?.edgeGuided ? 'var(--door)' : '#ffffff'}
              strokeLinecap="round"
              strokeWidth={1.5}
              x1={screenActive.start.x}
              x2={screenActive.end.x}
              y1={screenActive.start.y}
              y2={screenActive.end.y}
            />
            {[screenActive.start, screenActive.end].map((point, index) => (
              <circle cx={point.x} cy={point.y} fill="#ffffff" key={index} r={4} stroke="rgba(14,14,16,0.75)" strokeWidth={1.5} />
            ))}
          </g>
        ) : null}

        {/* Live drag ghost while moving an existing Size line's end or standoff. */}
        {screenDraft ? (
          <g>
            {Math.abs(liveDraft!.standoff) >= 4 ? (
              <>
                <line stroke="rgba(14,14,16,0.45)" strokeDasharray="3 3" strokeWidth={2} x1={screenDraft.start.x} x2={screenDraft.dimStart.x} y1={screenDraft.start.y} y2={screenDraft.dimStart.y} />
                <line stroke="rgba(14,14,16,0.45)" strokeDasharray="3 3" strokeWidth={2} x1={screenDraft.end.x} x2={screenDraft.dimEnd.x} y1={screenDraft.end.y} y2={screenDraft.dimEnd.y} />
              </>
            ) : null}
            <line stroke="rgba(14,14,16,0.65)" strokeLinecap="round" strokeWidth={3.5} x1={screenDraft.dimStart.x} x2={screenDraft.dimEnd.x} y1={screenDraft.dimStart.y} y2={screenDraft.dimEnd.y} />
            <line stroke="var(--door)" strokeLinecap="round" strokeWidth={1.75} x1={screenDraft.dimStart.x} x2={screenDraft.dimEnd.x} y1={screenDraft.dimStart.y} y2={screenDraft.dimEnd.y} />
            {[screenDraft.dimStart, screenDraft.dimEnd].map((point, index) => (
              <circle cx={point.x} cy={point.y} fill="var(--door)" key={index} r={4.5} stroke="#ffffff" strokeWidth={1.5} />
            ))}
          </g>
        ) : null}
      </svg>

      {screenActive && activeMid ? (
        <span
          className="floating-material pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-full px-2 py-0.5 text-[12px] font-medium tabular-nums text-primary ring-1 ring-inset ring-border"
          style={{ left: activeMid.x, top: activeMid.y }}
        >
          {screenActive.label}
        </span>
      ) : null}

      {screenDraft && draftMid ? (
        <span
          className="floating-material pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-full px-2 py-0.5 text-[12px] font-medium tabular-nums text-primary ring-1 ring-inset ring-border"
          style={{ left: draftMid.x, top: draftMid.y }}
        >
          {screenDraft.label}
        </span>
      ) : null}
    </div>
  );
}
