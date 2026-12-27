import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type PointerEvent, type RefObject } from 'react';
import { clsx } from 'clsx';

import { focusUnlessTyping } from '@/lib/shell/automaticFocus';
import { publishSelectionOverlayActive } from '@/lib/shell/canvasDraftPresence';
import { brushInHand } from '@/lib/shell/brushCursorRing';
import { noteCanvasDraft, registerCanvasDraftUndo, takeBackCanvasDraft } from '@/lib/shell/canvasDraftUndo';
import { brushKeyAdjustment, brushKeyPatch, SHORTCUTS } from '@/lib/shell/keymap';
import { documentHistoryShortcut } from '@/lib/shell/shortcutBoundaries';
import { BRUSH_SIZE_MAX, BRUSH_SIZE_MIN } from '@/lib/shell/toolSizeLimits';
import { useEditorStore } from '@/state/editorStore';
import { beginBrushStroke, extendBrushStroke, type BrushOptions, type BrushSample, type BrushStroke } from '@/tools/paint/brush';
import type { MendPhoto, MendPoint } from '@/tools/paint/cutoutMendEdge';
import { createSmoother, flushSmoother, smoothPath, type StrokeSmoother } from '@/tools/paint/strokeSmoothing';
import { addCanvasKeyListener } from '@/ui/canvas/canvasKeyListener';
import { canvasCursor } from '@/ui/canvas/cursors/canvasCursors';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';
import { pointerPressure } from '@/ui/canvas/hooks/gesturePolicies';
import { strokeAxisLocker } from '@/ui/canvas/hooks/layerSessionMachines';
import { paintBrushRing } from '@/ui/canvas/overlay/brushRingPainter';
import { brushRingAnswerLevel, newBrushRingAnswer, noteBrushInHand } from '@/ui/canvas/overlay/brushRingShapes';
import { readCanvasInk } from '@/ui/canvas/overlay/canvasInk';
import { pointerPillPlacement } from '@/ui/canvas/overlay/handleClearance';
import { drawReadout } from '@/ui/canvas/overlay/markPainters';
import { MendAdd, MendEdge, MendPick, MendTakeAway } from '@/ui/icons/glyphs/mend';
import { Redo, Undo } from '@/ui/icons/glyphs/history';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { usePhotoSheetOverPanels } from '@/ui/dialogs/photoSheet';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_HEADER_GRIP_CLASS, DIALOG_SUBMIT_BUTTON_CLASS, DIALOG_SUBMIT_REASON_CLASS } from '@/ui/primitives/dialogLayout';
import { useDialogPlace } from '@/ui/primitives/dialogPlace';
import { motionStill } from '@/ui/primitives/motion';
import { Slider } from '@/ui/primitives/Slider';
import { ToggleGroup } from '@/ui/primitives/ToggleGroup';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { TooltipIconButton } from '@/ui/primitives/TooltipIconButton';
import { cutoutDoubtLine } from '@/ui/canvas/overlay/cutoutDoubtLine';
import { CUTOUT_MEND_COPY as COPY } from './cutoutMendCopy';
import type { SubjectReview } from './subjectSelectionCanvas';

export interface CutoutMendPanelProps {
  readonly review: SubjectReview;
  readonly keep: () => void;
  readonly cancel: () => void;
  readonly markDirty: () => void;
  /** Held Space pans, so the photo lets the press through. */
  readonly spacePressedRef: RefObject<boolean>;
}

type Way = 'click' | 'add' | 'take-away';

interface Stroke {
  readonly pointerId: number;
  readonly brush: BrushStroke;
  readonly smoother: StrokeSmoother;
  readonly options: BrushOptions;
  readonly keeps: boolean;
  /** The line the hand drew, for a stroke that follows edges. */
  readonly path: MendPoint[];
  readonly photo: MendPhoto | null;
  /** A Shift-click line takes both ends on press and ignores later movement. */
  readonly straightSegment: boolean;
  lastRaw: BrushSample;
}

const GLYPH = 16;
/** A brush smaller than this on the screen cannot be aimed, so the first one opens at least this wide. */
const FIRST_BRUSH_PX = 36;
/** A press that moves further than this is not a click. */
const CLICK_SLOP_PX = 5;
const UNDO_OWNER = 'cutout-mend';
/** What the editor may still do beside an open cut-out: zoom, save and search. Anything else would act on the photo under it. */
const PASSING_COMMAND = /^[-+=_01ks]$/iu;

/** Where the window is too narrow for a seat beside the photo: the canvas's own corner. */
const CORNER = { position: 'absolute', right: 12, top: 56, translate: '50% 50%' } as const;

/** Whether the next panel opens with strokes that follow edges: as the last one was left. */
let edgesFollowed = true;

/** The photo's own pixels, for strokes that follow its edges: fetched ahead, so the first press need not wait for them. */
function useMendPhoto(wanted: boolean): () => MendPhoto | null {
  const document = useEditorStore((state) => state.document);
  const held = useRef<{ readonly of: typeof document; readonly photo: MendPhoto } | null>(null);
  useEffect(() => {
    const { resourceBridge } = useEditorStore.getState();
    if (!wanted || !document || held.current?.of === document) return;
    const search = new AbortController();
    void resourceBridge?.captureCompositeSampleAsync?.(Math.max(document.width, document.height), search.signal)
      .then((photo) => { if (photo && !search.signal.aborted) held.current = { of: document, photo }; }).catch(() => { /* read on the press instead */ });
    return () => { search.abort(); };
  }, [document, wanted]);
  return () => {
    const { document: now, resourceBridge } = useEditorStore.getState();
    if (!now) return null;
    if (held.current?.of !== now) {
      const photo = resourceBridge?.captureCompositeSample(Math.max(now.width, now.height));
      if (!photo) return null;
      held.current = { of: now, photo };
    }
    return held.current.photo;
  };
}

/** Said in the panel all the time: three small drawings alone do not tell anybody what the first stroke will do. */
const WHAT_TO_DO: Record<Way, string> = { click: COPY.clickDetail, add: COPY.addDetail, 'take-away': COPY.takeAwayDetail };

/** Mending a found cut-out on the photo itself, before anything is kept: click the parts to keep, add with a brush, take away with a brush. */
export function CutoutMendPanel({ review, keep, cancel, markDirty, spacePressedRef }: CutoutMendPanelProps) {
  const { mend, doubt } = review;
  const version = useSyncExternalStore(mend.subscribe, mend.getVersion);
  const [way, setWay] = useState<Way>(() => (doubt?.kind === 'parts' || doubt?.kind === 'several' || doubt?.kind === 'nothing' ? 'click'
    : doubt?.kind === 'all' ? 'take-away' : 'add'));
  const [looked, setLooked] = useState(doubt === null || mend.canUndo);
  // Over the panels, as the windows that lead here: the hair a person came to mend stays in sight.
  const seat = usePhotoSheetOverPanels(true) ?? CORNER;
  const place = useDialogPlace({ name: COPY.title, remember: true, seat: seat.translate?.toString() });
  const [notice, setNotice] = useState<string | null>(null);
  const [looking, setLooking] = useState<LocalPoint | null>(null);
  const viewport = useEditorStore((state) => state.viewport);
  const toolOptions = useEditorStore((state) => state.toolOptions);
  const foregroundColor = useEditorStore((state) => state.foregroundColor);
  const [brush, setBrush] = useState(() => ({
    brushSize: Math.min(BRUSH_SIZE_MAX, Math.max(toolOptions.brushSize, Math.round(FIRST_BRUSH_PX / Math.max(0.001, viewport.zoom)))),
    brushHardness: toolOptions.brushHardness,
  }));
  const [altHeld, setAltHeld] = useState(false);
  const [edges, setEdges] = useState(edgesFollowed);
  const readPhoto = useMendPhoto(edges);
  const keepsSomething = useMemo(() => version >= 0 && mend.keepsSomething, [mend, version]);
  const photo = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement | null>(null);
  const { bindSurface } = place;
  const bindPanel = useCallback((node: HTMLElement | null) => { panel.current = node; bindSurface(node); }, [bindSurface]);
  const stroke = useRef<Stroke | null>(null);
  const press = useRef<{ readonly pointerId: number; readonly at: LocalPoint } | null>(null);
  const lineFrom = useRef<BrushSample | null>(null);
  const pointer = useRef<LocalPoint | null>(null);
  const picking = useRef<AbortController | null>(null);
  const reversed = altHeld && way !== 'click';
  const keeps = (way === 'add') !== reversed;

  const changed = useCallback(() => { setLooked(true); setNotice(null); markDirty(); }, [markDirty]);
  const choose = (next: Way) => { setWay(next); setNotice(null); };
  const toggleEdges = () => { edgesFollowed = !edges; setEdges(!edges); };

  // ── Undo ─────────────────────────────────────────────────────────────────
  const stepBack = useCallback(() => {
    const id = mend.undo();
    markDirty();
    if (id === null) return undefined;
    return {
      canRestore: () => (mend.mark >= id ? 'never' as const : mend.nextRedo === id),
      restore: () => { const back = mend.redo() !== null; markDirty(); return back; },
    };
  }, [markDirty, mend]);
  const draft = useCallback(() => (mend.canUndo ? { kind: UNDO_OWNER, label: COPY.step, mark: mend.mark } : null), [mend]);
  useLayoutEffect(() => { noteCanvasDraft(draft(), UNDO_OWNER); }, [draft, version]);
  useEffect(() => {
    publishSelectionOverlayActive('cutout-mend', true);
    return () => publishSelectionOverlayActive('cutout-mend', false);
  }, []);
  useEffect(() => {
    const release = registerCanvasDraftUndo({ read: draft, stepBack }, UNDO_OWNER);
    return () => { release(); noteCanvasDraft(null, UNDO_OWNER); };
  }, [draft, stepBack]);
  const undo = () => { if (mend.canUndo) takeBackCanvasDraft(stepBack, UNDO_OWNER); };
  const redo = () => { mend.redo(); markDirty(); };

  // ── The brush at the pointer ─────────────────────────────────────────────
  const canvas = useRef<HTMLCanvasElement>(null);
  const answer = useRef(newBrushRingAnswer());
  const frame = useRef(0);
  const paintRing = useRef(() => {});
  const requestRing = useCallback(() => {
    if (frame.current === 0) frame.current = requestAnimationFrame(() => { frame.current = 0; paintRing.current(); });
  }, []);
  useLayoutEffect(() => {
    paintRing.current = () => {
      const surface = canvas.current, context = surface?.getContext('2d'), document = useEditorStore.getState().document;
      if (!surface || !context || !document) return;
      const width = surface.clientWidth, height = surface.clientHeight, dpr = window.devicePixelRatio || 1;
      if (surface.width !== Math.round(width * dpr) || surface.height !== Math.round(height * dpr)) {
        surface.width = Math.round(width * dpr);
        surface.height = Math.round(height * dpr);
      }
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      context.clearRect(0, 0, width, height);
      if (way === 'click') return;
      const canvasBox = { left: 0, top: 0, right: width, bottom: height };
      const level = brushRingAnswerLevel(answer.current, performance.now(), motionStill());
      paintBrushRing(context, {
        // Round, whatever tip the Brush tool holds, and never mirrored: this is the mask's brush.
        activeTool: 'brush', toolOptions: { ...toolOptions, ...brush, brushTipId: null }, tip: null, quickMaskActive: true,
        document, viewport, canvasBox, controlsHeight: 0, foregroundColor, canvasInk: readCanvasInk(),
        toScreen: (point) => ({ x: viewport.panX + point.x * viewport.zoom, y: viewport.panY + point.y * viewport.zoom }),
        pointer: pointer.current, pressBlocked: false, ringHidden: false, hintsPaint: false, ringState: null, mark: keeps ? 'plus' : 'minus',
        answer: answer.current.adjusting, answerLevel: level,
        drawPlate: (text, anchor) => { drawReadout(context, text, (size) => pointerPillPlacement(anchor, size, canvasBox, [])); },
      });
      if (level > 0) requestRing();
    };
    noteBrushInHand(answer.current, brushInHand('brush', { ...toolOptions, ...brush, brushTipId: null }), stroke.current !== null);
    requestRing();
  }, [brush, foregroundColor, keeps, requestRing, toolOptions, viewport, way]);
  useEffect(() => () => { cancelAnimationFrame(frame.current); frame.current = 0; picking.current?.abort(); }, []);
  useEffect(() => {
    const observer = new ResizeObserver(requestRing);
    if (canvas.current) observer.observe(canvas.current);
    return () => observer.disconnect();
  }, [requestRing]);

  // ── Painting and clicking ────────────────────────────────────────────────
  const onPhoto = (event: { clientX: number; clientY: number }): LocalPoint => {
    const rect = photo.current!.getBoundingClientRect();
    return { x: (event.clientX - rect.left - viewport.panX) / viewport.zoom, y: (event.clientY - rect.top - viewport.panY) / viewport.zoom };
  };
  const dropStroke = () => {
    if (!stroke.current) return false;
    stroke.current = null;
    mend.cancel();
    markDirty();
    return true;
  };
  const lay = ({ brush: laid, keeps: kept, options, path, photo: pixels }: Stroke) => {
    mend.paint(laid, kept, pixels && { photo: pixels, path, radius: options.size / 2 });
  };
  const extend = (held: Stroke, samples: readonly BrushSample[]) => {
    for (const raw of samples) {
      for (const sample of smoothPath(held.smoother, held.lastRaw, raw, toolOptions.brushSmoothing)) {
        extendBrushStroke(held.brush, sample, held.options, null);
        held.path.push(sample);
      }
      held.lastRaw = raw;
    }
    lay(held);
    markDirty();
  };
  const beginStroke = (event: PointerEvent<HTMLElement>) => {
    const at: BrushSample = { ...onPhoto(event), pressure: pointerPressure(event) };
    const from = event.shiftKey ? lineFrom.current : null;
    const options: BrushOptions = {
      size: brush.brushSize, hardness: brush.brushHardness, opacity: 100, flow: 100, spacing: toolOptions.brushSpacing, kind: 'brush',
    };
    const first = from ?? at;
    stroke.current = {
      pointerId: event.pointerId, options, keeps: (way === 'add') !== event.altKey, straightSegment: from !== null, lastRaw: first,
      path: [first], photo: edges ? readPhoto() : null,
      brush: beginBrushStroke(mend.width, mend.height, { x: 0, y: 0 }, first, options, null, 0), smoother: createSmoother(first),
    };
    if (from) {
      extendBrushStroke(stroke.current.brush, at, options, null);
      stroke.current.path.push(at);
      stroke.current.lastRaw = at;
      Object.assign(stroke.current.smoother, at);
    }
    lay(stroke.current);
    changed();
  };
  const click = (at: LocalPoint, screen: LocalPoint) => {
    picking.current?.abort();
    if (mend.clickAgain(at.x, at.y)) { setLooking(null); changed(); return; }
    const search = new AbortController();
    picking.current = search;
    setNotice(null);
    setLooking(screen);
    void review.pick(at.x, at.y, search.signal).catch(() => false).then((found) => {
      if (search.signal.aborted) return;
      picking.current = null;
      setLooking(null);
      changed();
      if (!found) setNotice(COPY.notFound);
    });
  };
  const local = (event: PointerEvent<HTMLElement>): LocalPoint => {
    const rect = photo.current!.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || spacePressedRef.current) return;
    event.preventDefault();
    event.stopPropagation();
    if (stroke.current || press.current) return;
    // Focus taken by a press shows no ring, not even once a bracket key is pressed: the brush's own ring is the thing to look at.
    event.currentTarget.dataset.pressed = '';
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    if (way === 'click') press.current = { pointerId: event.pointerId, at: local(event) };
    else beginStroke(event);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    pointer.current = local(event);
    requestRing();
    const held = stroke.current;
    // The active tool's own hover has no business under an open cut-out. A pan still passes.
    if (held || press.current || event.buttons === 0) event.stopPropagation();
    if (!held || held.pointerId !== event.pointerId || held.straightSegment) return;
    const locked = strokeAxisLocker(held, event.shiftKey, () => held.lastRaw);
    const moves = event.nativeEvent.getCoalescedEvents?.() ?? [];
    extend(held, (moves.length > 1 ? moves : [event.nativeEvent]).map((move) => ({ ...locked(onPhoto(move)), pressure: pointerPressure({ pointerType: event.pointerType, pressure: move.pressure }) })));
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const held = stroke.current, pressed = press.current;
    if (held?.pointerId === event.pointerId) {
      event.stopPropagation();
      const last = flushSmoother(held.smoother, held.lastRaw);
      if (last) {
        extendBrushStroke(held.brush, last, held.options, null);
        held.path.push(last);
      }
      lay(held);
      stroke.current = null;
      lineFrom.current = held.lastRaw;
      mend.commit();
      changed();
    } else if (pressed?.pointerId === event.pointerId) {
      event.stopPropagation();
      press.current = null;
      const at = local(event);
      if (Math.hypot(at.x - pressed.at.x, at.y - pressed.at.y) <= CLICK_SLOP_PX) click(onPhoto(event), at);
    }
  };
  const onPointerCancel = () => { press.current = null; dropStroke(); };

  // ── Keys ─────────────────────────────────────────────────────────────────
  const onKey = useRef((_event: KeyboardEvent) => {});
  useLayoutEffect(() => {
    onKey.current = (event) => {
      if (event.key === 'Alt') { setAltHeld(event.type === 'keydown'); return; }
      const target = event.target instanceof Element ? event.target : null;
      const here = target?.closest('[data-cutout-mend]') ?? null;
      if (event.type !== 'keydown' || event.isComposing || (!here && target !== globalThis.document.body && target?.id !== 'canvas-workspace')) return;
      const take = () => { event.preventDefault(); event.stopImmediatePropagation(); };
      if (event.key === 'Escape') {
        take();
        if (picking.current) { picking.current.abort(); picking.current = null; setLooking(null); } else if (!dropStroke()) cancel();
        return;
      }
      if (event.key === 'Enter') {
        // A focused button does its own work; a choice is already made, so Enter goes on from it.
        if (target instanceof HTMLButtonElement && target.getAttribute('role') !== 'radio') return;
        take();
        if (!event.repeat && looked && keepsSomething && !stroke.current) keep();
        return;
      }
      if (documentHistoryShortcut(event)) { if (stroke.current) { take(); dropStroke(); } return; }
      if (event.metaKey || event.ctrlKey) { if (!PASSING_COMMAND.test(event.key)) take(); return; }
      const adjustment = brushKeyAdjustment(event);
      if (adjustment) {
        take();
        const patch = way === 'click' ? null : brushKeyPatch('brush', { ...toolOptions, ...brush, brushTipId: null }, adjustment);
        if (patch) setBrush({ brushSize: patch.brushSize ?? brush.brushSize, brushHardness: patch.brushHardness ?? brush.brushHardness });
        return;
      }
      if (event.key.length > 1 ? !/^(?:Backspace|Delete)$/u.test(event.key) : event.key === ' ') return;
      take();
      const letter = event.key.toLowerCase();
      if (event.repeat || event.altKey || stroke.current) return;
      if (letter === 'v') choose('click');
      else if (letter === 'b') choose('add');
      else if (letter === 'e') choose('take-away');
      else if (letter === 'f' && way !== 'click') toggleEdges();
      else if (letter === 'x' && way !== 'click') choose(way === 'add' ? 'take-away' : 'add');
    };
  });
  useEffect(() => {
    const listen = (event: KeyboardEvent) => onKey.current(event);
    const release = () => setAltHeld(false);
    const removals = [addCanvasKeyListener(window, 'keydown', listen, { capture: true }), addCanvasKeyListener(window, 'keyup', listen, { capture: true })];
    window.addEventListener('blur', release);
    return () => { removals.forEach((remove) => { remove(); }); window.removeEventListener('blur', release); };
  }, []);

  // ── Focus ────────────────────────────────────────────────────────────────
  useLayoutEffect(() => {
    const surface = panel.current;
    let opener = document.activeElement;
    let waiting = 0;
    const layer = () => document.querySelector('[data-gimpshop-focus-layer="true"][data-state]');
    // The menu or dialog that opened this can still be closing. Let it hand focus back before this takes it.
    const focusAfterLayerCloses = () => {
      waiting = requestAnimationFrame(() => {
        if (layer()) { focusAfterLayerCloses(); return; }
        waiting = requestAnimationFrame(() => {
          if (layer() || document.activeElement?.closest('[data-cutout-mend]')) return;
          opener = document.activeElement;
          focusUnlessTyping(surface?.querySelector<HTMLElement>('[role="radio"][tabindex="0"]') ?? null);
        });
      });
    };
    focusAfterLayerCloses();
    return () => {
      cancelAnimationFrame(waiting);
      if (!document.activeElement?.closest('[data-cutout-mend]')) return;
      const target = opener instanceof HTMLElement && opener.isConnected && opener !== document.body && !opener.closest('[data-cutout-mend]')
        ? opener : document.getElementById('canvas-workspace');
      target?.focus({ preventScroll: true });
    };
  }, []);

  // Two of the doubts ask for a click, which is no help to somebody who has taken a brush.
  const doubted = doubt && !looked && (way === 'click' || (doubt.kind !== 'parts' && doubt.kind !== 'several')) ? doubt : null;
  const again = way === 'click' ? mend.nextClick : null;
  const line = notice ?? (doubted ? cutoutDoubtLine(doubted) : !keepsSomething ? COPY.nothingKept : again === 'more' ? COPY.clickMore : again === 'drop' ? COPY.clickDrop : WHAT_TO_DO[way]);
  const { action } = review;

  return (
    <>
      <div
        aria-label={COPY.photo}
        className="absolute inset-0 z-[9] touch-none overflow-hidden outline-none [&:not([data-pressed])]:focus-visible:shadow-[inset_0_0_0_2px_var(--accent-hover)]"
        data-cutout-mend="photo"
        onBlur={(event) => { delete event.currentTarget.dataset.pressed; }}
        onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); }}
        onDoubleClick={(event) => event.stopPropagation()}
        onLostPointerCapture={onPointerCancel}
        onPointerCancel={onPointerCancel}
        onPointerDown={onPointerDown}
        onPointerLeave={() => { if (!stroke.current) { pointer.current = null; requestRing(); } }}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        ref={photo}
        role="group"
        style={{ cursor: way === 'click' ? 'pointer' : canvasCursor('cursor-crosshair', { tool: 'brush' }) ?? 'crosshair' }}
        tabIndex={0}
      >
        <canvas aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full" ref={canvas} />
        {looking ? (
          <span className="floating-material pointer-events-none absolute flex -translate-x-1/2 -translate-y-1/2 animate-pop-in rounded-full p-1.5 motion-reduce:animate-none" style={{ left: looking.x, top: looking.y }}>
            <BusyMark size={16} />
          </span>
        ) : null}
      </div>
      <section
        aria-labelledby="cutout-mend-title"
        className={'fixed z-page w-[328px] max-w-[calc(100vw-24px)] -translate-x-1/2 -translate-y-1/2 animate-dialog-in [animation-duration:var(--mo-enter)] motion-safe:[--motion-scale:0.985] data-[dialog-dragging]:cursor-grabbing rounded-floating border border-hairline bg-elevated p-3 text-[12px] text-primary shadow-floating motion-reduce:animate-none'}
        data-cutout-mend="panel"
        onDoubleClick={(event) => event.stopPropagation()}
        onDrop={(event) => { event.preventDefault(); event.stopPropagation(); }}
        onPointerDown={(event) => event.stopPropagation()}
        onPointerMove={(event) => event.stopPropagation()}
        onPointerUp={(event) => event.stopPropagation()}
        ref={bindPanel}
        style={seat}
      >
        <div {...place.header} className={`${DIALOG_HEADER_GRIP_CLASS} -m-3 flex items-center justify-between gap-2 p-3`}>
          <h2 className="text-[13px] font-semibold" id="cutout-mend-title">{COPY.title}</h2>
          <div className="flex items-center gap-0.5">
            <TooltipIconButton disabled={!mend.canUndo} label={COPY.undo} onClick={undo} shortcut={SHORTCUTS.undo} side="bottom" size="sm" tooltip={COPY.undo}><Undo size={GLYPH} /></TooltipIconButton>
            <TooltipIconButton disabled={!mend.canRedo} label={COPY.redo} onClick={redo} shortcut={SHORTCUTS.redo} side="bottom" size="sm" tooltip={COPY.redo}><Redo size={GLYPH} /></TooltipIconButton>
          </div>
        </div>
        <p className={clsx('relative mt-1 min-h-4 leading-4', doubted ? 'text-primary' : 'text-secondary')} role="status">
          {looking ? COPY.looking : line}
        </p>
        <div className="mt-3 [&>.control-segmented]:w-full [&>.control-segmented]:auto-cols-auto">
          <ToggleGroup
            items={[
              { value: 'click', label: COPY.click, tooltip: COPY.clickTooltip, detail: COPY.clickDetail, icon: <MendPick size={GLYPH} /> },
              { value: 'add', label: COPY.add, tooltip: COPY.addTooltip, detail: COPY.addDetail, icon: <MendAdd size={GLYPH} /> },
              { value: 'take-away', label: COPY.takeAway, tooltip: COPY.takeAwayTooltip, detail: COPY.takeAwayDetail, icon: <MendTakeAway size={GLYPH} /> },
            ]}
            label={COPY.ways}
            onValueChange={(next) => choose(next as Way)}
            value={reversed ? (way === 'add' ? 'take-away' : 'add') : way}
          />
        </div>
        {/* One row in every way of mending, so nothing below it moves. */}
        <div className="mt-3 flex h-7 items-center gap-2">
          {way !== 'click' ? (
            <>
              <div className="min-w-0 flex-1">
                <Slider ariaLabel={COPY.size} eased fineDrag kind="size" label={COPY.size} max={BRUSH_SIZE_MAX} min={BRUSH_SIZE_MIN}
                  onChange={(brushSize) => setBrush((held) => ({ ...held, brushSize }))} step={1} tooltip={COPY.sizeTooltip} tooltipSide="bottom"
                  value={brush.brushSize} valueText={`${Math.round(brush.brushSize).toString()} px`} />
              </div>
              <span aria-hidden="true" className="numeric w-[52px] shrink-0 text-right text-[11px] text-secondary">{Math.round(brush.brushSize)} px</span>
              <TooltipIconButton active={edges} label={COPY.edges} letterKeys onClick={toggleEdges} side="bottom" size="sm" tooltip={edges ? COPY.edgesOn : COPY.edgesOff}><MendEdge size={GLYPH} /></TooltipIconButton>
            </>
          ) : doubt?.kind === 'parts' ? (
            <button className="btn btn-quiet focus-ring mo-press h-7 rounded bg-button-fill px-2.5 font-medium text-primary hover:bg-button-fill-hover"
              onClick={() => { mend.keepAllFound(); changed(); }} type="button">{COPY.keepAll}</button>
          ) : null}
        </div>
        <div className="mt-3 flex justify-end gap-2">
          <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={cancel} type="button">{COPY.cancel}</button>
          <KeepButton action={action} keep={keep} ready={keepsSomething} sure={looked} />
        </div>
      </section>
    </>
  );
}

/** The one loud button, but not before a doubtful cut-out has been looked at. */
function KeepButton({ action, keep, ready, sure }: { readonly action: string; readonly keep: () => void; readonly ready: boolean; readonly sure: boolean }) {
  const button = (
    <button
      aria-disabled={ready ? undefined : true}
      className={sure && ready ? `${DIALOG_SUBMIT_BUTTON_CLASS} ${DIALOG_SUBMIT_REASON_CLASS}`
        : `${DIALOG_CANCEL_BUTTON_CLASS} bg-button-fill ${ready ? '!text-primary' : 'opacity-dim'}`}
      onClick={() => { if (ready) keep(); }}
      type="button"
    >
      {action}
    </button>
  );
  return ready ? button : <Tooltip content={COPY.nothingKept} side="bottom">{button}</Tooltip>;
}
