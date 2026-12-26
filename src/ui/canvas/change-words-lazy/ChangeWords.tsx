import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { createPortal } from 'react-dom';

import { clsx } from 'clsx';

import { homographyFromRect, isRenderableQuad } from '@/lib/homography';
import { documentHistoryShortcut } from '@/lib/shell/shortcutBoundaries';
import { rankNearestFontsAsync } from '@/lib/text/changeWords/fontMatch';
import {
  planReplacementText,
  previewScaleForPlan,
  quadIsRectangular,
  quadMetrics,
  renderReplacementPreviewCanvas,
} from '@/lib/text/changeWords/layoutText';
import { quadBounds } from '@/lib/text/changeWords/strokeMask';
import type { FontMatchCandidate, PixelBox, Quad4, WordStyleReading } from '@/lib/text/changeWords/types';
import { textCssMatrix3d } from '@/lib/text/textGeometry';
import type { Document } from '@/model/Document';
import type { Point } from '@/model/types';
import { useEditorStore } from '@/state/editorStore';
import { useOptionalCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { closeChangeWords } from '@/ui/canvas/changeWordsState';
import { showDocumentEditSuccess } from '@/ui/canvas/documentEditNotifications';
import { panWithinReach } from '@/ui/canvas/hooks/canvasNavigation';
import { HANDLE_FILL } from '@/ui/canvas/overlay/canvasInk';
import { readSeenDocumentAsync } from '@/ui/canvas/pixelOps/seenPixels';
import { BusyMark } from '@/ui/primitives/BusyMark';

import { CHANGE_WORDS_COPY as COPY } from './changeWordsCopy';
import {
  analyzeWordsInWorker,
  fillOldWordStrokes,
  findTextLineInDocument,
  type FilledStrokePatch,
} from './changeWordsWorkerHost';
import { commitChangedWords } from './commitChangedWords';

const BUTTON_CLASS = 'btn focus-ring mo-press inline-flex h-7 items-center justify-center rounded border px-2.5 text-[12px] font-medium transition-colors duration-[var(--mo-hover)] ease-pro ';
const BAR_CLASS = 'pointer-events-auto absolute left-1/2 z-[21] flex -translate-x-1/2 flex-col gap-2 rounded-floating border border-hairline bg-panel p-2.5 text-[12px] text-primary shadow-floating';
const HANDLE_HIT_PX = 14;
const CLICK_DRAG_LIMIT_PX = 6;

type Phase =
  | { readonly kind: 'pick' }
  | { readonly kind: 'finding' }
  | { readonly kind: 'analyzing'; readonly fraction: number }
  | { readonly kind: 'edit' };

type HandleKind =
  | { readonly kind: 'corner'; readonly index: 0 | 1 | 2 | 3 }
  | { readonly kind: 'edge'; readonly index: 0 | 1 | 2 | 3 }
  | { readonly kind: 'move' }
  | { readonly kind: 'draw'; readonly origin: Point }
  | { readonly kind: 'pan'; readonly startClient: Point; readonly startPan: Point };

interface ActiveDrag {
  readonly handle: HandleKind;
  readonly startDoc: Point;
  readonly startQuad: Quad4 | null;
}

function clampRectToDoc(rect: PixelBox, doc: Pick<Document, 'width' | 'height'>): PixelBox {
  const x0 = Math.max(0, Math.min(doc.width - 1, Math.floor(rect.x)));
  const y0 = Math.max(0, Math.min(doc.height - 1, Math.floor(rect.y)));
  const x1 = Math.max(x0 + 1, Math.min(doc.width, Math.ceil(rect.x + rect.w)));
  const y1 = Math.max(y0 + 1, Math.min(doc.height, Math.ceil(rect.y + rect.h)));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

function rectToQuad(x0: number, y0: number, x1: number, y1: number): Quad4 {
  const left = Math.min(x0, x1);
  const right = Math.max(x0, x1);
  const top = Math.min(y0, y1);
  const bottom = Math.max(y0, y1);
  return [
    { x: left, y: top },
    { x: right, y: top },
    { x: right, y: bottom },
    { x: left, y: bottom },
  ];
}

function edgeMidpoints(quad: Quad4): readonly [Point, Point, Point, Point] {
  return [
    { x: (quad[0].x + quad[1].x) * 0.5, y: (quad[0].y + quad[1].y) * 0.5 },
    { x: (quad[1].x + quad[2].x) * 0.5, y: (quad[1].y + quad[2].y) * 0.5 },
    { x: (quad[2].x + quad[3].x) * 0.5, y: (quad[2].y + quad[3].y) * 0.5 },
    { x: (quad[3].x + quad[0].x) * 0.5, y: (quad[3].y + quad[0].y) * 0.5 },
  ];
}

function pointInsideQuad(p: Point, quad: Quad4): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i += 1) {
    const a = quad[i]!;
    const b = quad[(i + 1) & 3]!;
    const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    if (Math.abs(cross) < 1e-6) continue;
    const s = cross > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (sign !== s) return false;
  }
  return true;
}

/** Moves one edge parallel to itself along the opposite edges so pulling the box widens or heightens it cleanly. */
function pullEdge(quad: Quad4, edgeIndex: 0 | 1 | 2 | 3, dx: number, dy: number): Quad4 {
  const next: [Point, Point, Point, Point] = [
    { ...quad[0] },
    { ...quad[1] },
    { ...quad[2] },
    { ...quad[3] },
  ];
  const aIdx = edgeIndex;
  const bIdx = ((edgeIndex + 1) & 3) as 0 | 1 | 2 | 3;
  // Project drag delta onto the perpendicular direction of the opposite pair so angled boxes stretch cleanly along their axes.
  const oppIdx = ((edgeIndex + 3) & 3) as 0 | 1 | 2 | 3;
  const ax = quad[aIdx].x - quad[oppIdx].x;
  const ay = quad[aIdx].y - quad[oppIdx].y;
  const len = Math.hypot(ax, ay);
  let mx = dx;
  let my = dy;
  if (len > 1) {
    const ux = ax / len;
    const uy = ay / len;
    const proj = dx * ux + dy * uy;
    mx = ux * proj;
    my = uy * proj;
  }
  next[aIdx] = { x: quad[aIdx].x + mx, y: quad[aIdx].y + my };
  next[bIdx] = { x: quad[bIdx].x + mx, y: quad[bIdx].y + my };
  return isRenderableQuad(next) ? next : quad;
}

/** Pulls one corner independently (perspective for signs seen from the side), with Shift holding rectangular shape. */
function pullCorner(quad: Quad4, cornerIndex: 0 | 1 | 2 | 3, target: Point, keepSquare: boolean): Quad4 {
  const next: [Point, Point, Point, Point] = [
    { ...quad[0] },
    { ...quad[1] },
    { ...quad[2] },
    { ...quad[3] },
  ];
  if (keepSquare && quadIsRectangular(quad, 4)) {
    const opp = ((cornerIndex + 2) & 3) as 0 | 1 | 2 | 3;
    const prev = ((cornerIndex + 3) & 3) as 0 | 1 | 2 | 3;
    const nxt = ((cornerIndex + 1) & 3) as 0 | 1 | 2 | 3;
    const uxRaw = quad[nxt].x - quad[opp].x;
    const uyRaw = quad[nxt].y - quad[opp].y;
    const vxRaw = quad[prev].x - quad[opp].x;
    const vyRaw = quad[prev].y - quad[opp].y;
    const uLen = Math.hypot(uxRaw, uyRaw) || 1;
    const vLen = Math.hypot(vxRaw, vyRaw) || 1;
    const ux = uxRaw / uLen, uy = uyRaw / uLen;
    const vx = vxRaw / vLen, vy = vyRaw / vLen;
    const dx = target.x - quad[opp].x;
    const dy = target.y - quad[opp].y;
    const du = Math.max(12, dx * ux + dy * uy);
    const dv = Math.max(12, dx * vx + dy * vy);
    next[nxt] = { x: quad[opp].x + ux * du, y: quad[opp].y + uy * du };
    next[prev] = { x: quad[opp].x + vx * dv, y: quad[opp].y + vy * dv };
    next[cornerIndex] = { x: quad[opp].x + ux * du + vx * dv, y: quad[opp].y + uy * du + vy * dv };
    return isRenderableQuad(next) ? next : quad;
  }
  next[cornerIndex] = target;
  return isRenderableQuad(next) ? next : quad;
}

/** Edit ▸ Change Words in Photo…: drag a box or click a line, then type replacement words as live editable text. */
export function ChangeWords() {
  const document = useEditorStore((state) => state.document);
  const activeTool = useEditorStore((state) => state.activeTool);
  const [sourceDoc] = useState(document);
  const [openedTool] = useState(activeTool);
  const current = sourceDoc !== null && document === sourceDoc && activeTool === openedTool;

  useEffect(() => {
    if (!current) closeChangeWords();
  }, [current]);

  const workspace = typeof globalThis.document !== 'undefined'
    ? globalThis.document.getElementById('canvas-workspace')
    : null;
  if (!current || !sourceDoc || !workspace) return null;
  return createPortal(<ChangeWordsOverlay sourceDoc={sourceDoc} />, workspace);
}

function ChangeWordsOverlay({ sourceDoc }: { readonly sourceDoc: Document }) {
  const viewport = useEditorStore((state) => state.viewport);
  const actions = useOptionalCanvasActions();

  const [phase, setPhase] = useState<Phase>({ kind: 'pick' });
  const [quad, setQuad] = useState<Quad4 | null>(null);
  const [draftRect, setDraftRect] = useState<Quad4 | null>(null);
  const [style, setStyle] = useState<WordStyleReading | null>(null);
  const [fonts, setFonts] = useState<FontMatchCandidate[]>([]);
  const [selectedFontId, setSelectedFontId] = useState<string>('');
  const [words, setWords] = useState('');
  const [color, setColor] = useState('#ffffff');
  const [allCaps, setAllCaps] = useState(false);
  const [fillPatch, setFillPatch] = useState<FilledStrokePatch | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showProgress, setShowProgress] = useState(false);
  const [hoverCursor, setHoverCursor] = useState<string>('crosshair');
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [isPanningDrag, setIsPanningDrag] = useState(false);

  const overlayRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const fillCanvasRef = useRef<HTMLCanvasElement>(null);
  const textCanvasRef = useRef<HTMLCanvasElement>(null);
  const dragRef = useRef<ActiveDrag | null>(null);
  const spaceHeldRef = useRef(false);
  const workRef = useRef<AbortController | null>(null);

  // Track Space for canvas panning (outside text inputs) and clean up on blur/unmount.
  useEffect(() => {
    const isEditableFocus = () => {
      const active = globalThis.document.activeElement;
      return active instanceof HTMLInputElement
        || active instanceof HTMLTextAreaElement
        || active instanceof HTMLButtonElement
        || (active instanceof HTMLElement && active.isContentEditable);
    };
    const down = (event: KeyboardEvent) => {
      if (event.code === 'Space' && !isEditableFocus()) {
        event.preventDefault();
        if (!spaceHeldRef.current) {
          spaceHeldRef.current = true;
          setSpaceHeld(true);
        }
      }
    };
    const releaseSpace = () => {
      if (spaceHeldRef.current) {
        spaceHeldRef.current = false;
        setSpaceHeld(false);
      }
    };
    const up = (event: KeyboardEvent) => {
      if (event.code === 'Space') releaseSpace();
    };
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up, true);
    window.addEventListener('blur', releaseSpace);
    return () => {
      window.removeEventListener('keydown', down, true);
      window.removeEventListener('keyup', up, true);
      window.removeEventListener('blur', releaseSpace);
      workRef.current?.abort();
    };
  }, []);

  // Forward wheel / trackpad pan / pinch zoom to the canvas tool surface underneath (matches HairBrush).
  useEffect(() => {
    const element = overlayRef.current;
    if (!element) return undefined;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      event.stopPropagation();
      const workspace = globalThis.document.getElementById('canvas-workspace');
      workspace?.querySelector(':scope > [data-canvas-tool-surface]')?.dispatchEvent(new WheelEvent('wheel', event));
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, []);

  useLayoutEffect(() => {
    overlayRef.current?.focus({ preventScroll: true });
    return () => {
      const active = globalThis.document.activeElement;
      if (!active || active === globalThis.document.body || active.closest('[data-change-words]')) {
        globalThis.document.getElementById('canvas-workspace')?.focus({ preventScroll: true });
      }
    };
  }, []);

  // Show progress badge if worker work takes longer than 400 ms (matches long-work responsiveness rule).
  useEffect(() => {
    if (phase.kind !== 'finding' && phase.kind !== 'analyzing') {
      setShowProgress(false);
      return undefined;
    }
    const timer = window.setTimeout(() => setShowProgress(true), 350);
    return () => window.clearTimeout(timer);
  }, [phase.kind]);

  // Focus text input as soon as edit stage opens so one can start typing immediately.
  useEffect(() => {
    if (phase.kind === 'edit') {
      window.requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
    }
  }, [phase.kind]);

  // Paint the transparent-outside hole fill patch onto its preview canvas whenever it updates.
  useEffect(() => {
    const canvas = fillCanvasRef.current;
    if (!canvas || !fillPatch) return;
    canvas.width = fillPatch.rect.w;
    canvas.height = fillPatch.rect.h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, fillPatch.rect.w, fillPatch.rect.h);
    const bytes = new Uint8ClampedArray(
      fillPatch.rgba.buffer as ArrayBuffer,
      fillPatch.rgba.byteOffset,
      fillPatch.rgba.byteLength,
    );
    ctx.putImageData(new ImageData(bytes, fillPatch.rect.w, fillPatch.rect.h), 0, 0);
  }, [fillPatch]);

  const activeFont = useMemo(
    () => fonts.find((f) => f.id === selectedFontId) ?? fonts[0] ?? null,
    [fonts, selectedFontId],
  );

  const planned = useMemo(() => {
    if (phase.kind !== 'edit' || !style || !quad || !activeFont) return null;
    return planReplacementText({
      words,
      font: activeFont,
      color,
      allCaps,
      quad,
      style,
      blurSigmaPx: style.blurSigmaPx,
      grainIntensity: style.grainIntensity,
      grainSize: style.grainSize,
      grainMonochrome: style.grainMonochrome,
    });
  }, [activeFont, allCaps, color, phase.kind, quad, style, words]);

  const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1;
  const rawDisplayScale = viewport.zoom * dpr;
  const previewScaleBucket = rawDisplayScale <= 0.28
    ? 0.28
    : rawDisplayScale <= 0.42
      ? 0.42
      : rawDisplayScale <= 0.65
        ? 0.65
        : 1;

  const textPreviewSize = useMemo(() => {
    if (!planned || !style) return null;
    const hasOptics = style.blurSigmaPx >= 0.35 || style.grainIntensity >= 0.015;
    const scale = previewScaleForPlan(planned.sourceWidth, planned.sourceHeight, hasOptics, previewScaleBucket);
    return {
      w: Math.max(1, Math.round(planned.sourceWidth * scale)),
      h: Math.max(1, Math.round(planned.sourceHeight * scale)),
    };
  }, [planned, previewScaleBucket, style]);

  // Compute CSS matrix3d transform mapping the capped preview backing store directly to viewport space.
  const textPreviewMatrix = useMemo(() => {
    if (!planned || !quad || !textPreviewSize) return null;
    const toScreen = (p: Point): Point => ({
      x: viewport.panX + p.x * viewport.zoom,
      y: viewport.panY + p.y * viewport.zoom,
    });
    let docCorners: readonly [Point, Point, Point, Point];
    if (planned.quad) {
      docCorners = planned.quad.corners;
    } else {
      const { x, y } = planned.offset;
      const { sourceWidth: w, sourceHeight: h, rotation } = planned;
      const cx = x + w * 0.5;
      const cy = y + h * 0.5;
      const cos = Math.cos(rotation);
      const sin = Math.sin(rotation);
      const rot = (dx: number, dy: number): Point => ({ x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos });
      docCorners = [rot(-w * 0.5, -h * 0.5), rot(w * 0.5, -h * 0.5), rot(w * 0.5, h * 0.5), rot(-w * 0.5, h * 0.5)];
    }
    const screenCorners = docCorners.map(toScreen) as [Point, Point, Point, Point];
    const H = homographyFromRect(textPreviewSize.w, textPreviewSize.h, screenCorners);
    return H ? textCssMatrix3d(H) : null;
  }, [planned, quad, textPreviewSize, viewport.panX, viewport.panY, viewport.zoom]);

  // Key preview rasterization strictly on pixel-affecting properties so moving or panning the box
  // updates only CSS transform with zero canvas/blur/grain work.
  const hasTextPreviewCanvas = phase.kind === 'edit' && Boolean(planned && textPreviewMatrix);
  const previewRasterKey = useMemo(() => {
    if (!hasTextPreviewCanvas || !planned || !style) return '';
    const t = planned.text;
    const seed = planned.effects.find((fx) => fx.type === 'film-grain')?.params.seed ?? 0;
    return [
      planned.sourceWidth,
      planned.sourceHeight,
      t.content,
      t.fontFamily,
      t.fontSize,
      t.fontWeight,
      t.fontStretch,
      t.italic ? 1 : 0,
      t.caps,
      t.letterSpacing,
      t.color,
      Math.round(t.x * 100),
      Math.round(t.y * 100),
      style.blurSigmaPx,
      style.grainIntensity,
      style.grainSize,
      style.grainMonochrome ? 1 : 0,
      seed,
      previewScaleBucket,
    ].join('|');
  }, [hasTextPreviewCanvas, planned, previewScaleBucket, style]);

  const latestPreviewRef = useRef({ planned, style, previewScaleBucket });
  latestPreviewRef.current = { planned, style, previewScaleBucket };

  // Coalesce capped-resolution live text preview (with matched softness and grain) to at most once per frame.
  useEffect(() => {
    if (!previewRasterKey) return undefined;
    const frameId = window.requestAnimationFrame(() => {
      const canvas = textCanvasRef.current;
      const { planned: curPlan, style: curStyle, previewScaleBucket: scale } = latestPreviewRef.current;
      if (!canvas || !curPlan || !curStyle) return;
      renderReplacementPreviewCanvas(canvas, curPlan, {
        blurSigmaPx: curStyle.blurSigmaPx,
        grainIntensity: curStyle.grainIntensity,
        grainSize: curStyle.grainSize,
        grainMonochrome: curStyle.grainMonochrome,
      }, scale);
    });
    return () => window.cancelAnimationFrame(frameId);
  }, [previewRasterKey]);

  /** Runs stroke extraction, style measurement, async font ranking, and stroke-only Content-Aware Fill for `targetQuad`. */
  const runBoxAnalysis = useCallback(async (targetQuad: Quad4) => {
    workRef.current?.abort();
    const controller = new AbortController();
    workRef.current = controller;
    setNotice(null);
    setQuad(targetQuad);
    setFillPatch(null);
    setPhase({ kind: 'analyzing', fraction: 0.08 });

    const box = quadBounds(targetQuad);
    const collar = Math.max(14, Math.min(34, Math.round(Math.min(box.w, box.h) * 0.3)));
    const cropRect = clampRectToDoc(
      { x: box.x - collar, y: box.y - collar, w: box.w + collar * 2, h: box.h + collar * 2 },
      sourceDoc,
    );
    const cropPixels = await readSeenDocumentAsync(sourceDoc, cropRect, controller.signal);
    if (controller.signal.aborted) return;
    if (!cropPixels) {
      setNotice(COPY.unreadable);
      setQuad(null);
      setPhase({ kind: 'pick' });
      return;
    }

    const analysis = await analyzeWordsInWorker(cropPixels.data, cropRect, targetQuad, controller.signal);
    if (controller.signal.aborted) return;
    if (!analysis || !analysis.stroke.found || !analysis.style.found) {
      setNotice(COPY.noLetters);
      setQuad(null);
      setPhase({ kind: 'pick' });
      return;
    }

    setStyle(analysis.style);
    setColor(analysis.style.inkHex);
    setAllCaps(analysis.style.isAllCaps);
    setQuad(analysis.style.tightQuad);
    setPhase({ kind: 'analyzing', fraction: 0.25 });

    // Probe nearest fonts in small main-thread slices concurrently with the Content-Aware Fill worker.
    const [ranked, patch] = await Promise.all([
      rankNearestFontsAsync(analysis.style, controller.signal),
      fillOldWordStrokes(
        sourceDoc,
        analysis.stroke,
        controller.signal,
        (fraction) => setPhase({ kind: 'analyzing', fraction: 0.25 + fraction * 0.75 }),
      ),
    ]);
    if (controller.signal.aborted) return;
    if (!patch) {
      setNotice(COPY.fillFailed);
      setQuad(null);
      setPhase({ kind: 'pick' });
      return;
    }
    setFonts(ranked);
    setSelectedFontId(ranked[0]?.id ?? '');
    setFillPatch(patch);
    setPhase({ kind: 'edit' });
  }, [sourceDoc]);

  /** Click on a line of words: finds the whole line automatically, scaling up across 24 MP photos as needed. */
  const runClickFindLine = useCallback(async (clickDoc: Point) => {
    workRef.current?.abort();
    const controller = new AbortController();
    workRef.current = controller;
    setNotice(null);
    setQuad(null);
    setPhase({ kind: 'finding' });

    const found = await findTextLineInDocument(sourceDoc, clickDoc, controller.signal);
    if (controller.signal.aborted) return;

    if (!found || !found.found || !found.quad) {
      setNotice(COPY.noLine);
      setQuad(null);
      setPhase({ kind: 'pick' });
      return;
    }
    await runBoxAnalysis(found.quad);
  }, [runBoxAnalysis, sourceDoc]);

  const toDocPoint = useCallback((clientX: number, clientY: number): Point => {
    const rect = overlayRef.current?.getBoundingClientRect();
    const lx = rect ? clientX - rect.left : clientX;
    const ly = rect ? clientY - rect.top : clientY;
    return {
      x: (lx - viewport.panX) / viewport.zoom,
      y: (ly - viewport.panY) / viewport.zoom,
    };
  }, [viewport.panX, viewport.panY, viewport.zoom]);

  const toScreenPoint = useCallback((docPoint: Point): Point => ({
    x: viewport.panX + docPoint.x * viewport.zoom,
    y: viewport.panY + docPoint.y * viewport.zoom,
  }), [viewport.panX, viewport.panY, viewport.zoom]);

  const hitTestHandle = useCallback((screenPoint: Point): HandleKind | null => {
    if (phase.kind !== 'edit' || !quad) return null;
    for (let i = 0; i < 4; i += 1) {
      const c = toScreenPoint(quad[i]!);
      if (Math.hypot(screenPoint.x - c.x, screenPoint.y - c.y) <= HANDLE_HIT_PX) {
        return { kind: 'corner', index: i as 0 | 1 | 2 | 3 };
      }
    }
    const mids = edgeMidpoints(quad);
    for (let i = 0; i < 4; i += 1) {
      const m = toScreenPoint(mids[i]!);
      if (Math.hypot(screenPoint.x - m.x, screenPoint.y - m.y) <= HANDLE_HIT_PX) {
        return { kind: 'edge', index: i as 0 | 1 | 2 | 3 };
      }
    }
    const docPt: Point = {
      x: (screenPoint.x - viewport.panX) / viewport.zoom,
      y: (screenPoint.y - viewport.panY) / viewport.zoom,
    };
    if (pointInsideQuad(docPt, quad)) return { kind: 'move' };
    return null;
  }, [phase.kind, quad, toScreenPoint, viewport.panX, viewport.panY, viewport.zoom]);

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const docPt = toDocPoint(event.clientX, event.clientY);
    // Space+drag or middle-button drag pans the photo cleanly in any phase.
    if (event.button === 1 || (event.button === 0 && spaceHeldRef.current)) {
      event.preventDefault();
      event.stopPropagation();
      event.currentTarget.focus({ preventScroll: true });
      event.currentTarget.setPointerCapture(event.pointerId);
      const live = useEditorStore.getState().viewport;
      dragRef.current = {
        handle: {
          kind: 'pan',
          startClient: { x: event.clientX, y: event.clientY },
          startPan: { x: live.panX, y: live.panY },
        },
        startDoc: docPt,
        startQuad: null,
      };
      setIsPanningDrag(true);
      return;
    }
    if (event.button !== 0) return;
    if (phase.kind === 'finding' || phase.kind === 'analyzing') return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.focus({ preventScroll: true });
    const rect = event.currentTarget.getBoundingClientRect();
    const screenPt: Point = { x: event.clientX - rect.left, y: event.clientY - rect.top };

    if (phase.kind === 'edit' && quad) {
      const hit = hitTestHandle(screenPt);
      if (hit) {
        event.currentTarget.setPointerCapture(event.pointerId);
        dragRef.current = { handle: hit, startDoc: docPt, startQuad: quad };
      }
      // Stray clicks outside the box while editing keep the current edit intact (use "Pick again" to start over).
      return;
    }

    event.currentTarget.setPointerCapture(event.pointerId);
    setNotice(null);
    dragRef.current = { handle: { kind: 'draw', origin: docPt }, startDoc: docPt, startQuad: null };
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const screenPt: Point = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    const drag = dragRef.current;

    if (!drag) {
      if (phase.kind === 'edit' && quad) {
        const hit = hitTestHandle(screenPt);
        setHoverCursor(
          hit?.kind === 'corner'
            ? 'grab'
            : hit?.kind === 'edge'
              ? (hit.index === 0 || hit.index === 2 ? 'ns-resize' : 'ew-resize')
              : hit?.kind === 'move'
                ? 'move'
                : 'default',
        );
      } else {
        setHoverCursor('crosshair');
      }
      return;
    }

    event.stopPropagation();
    if (drag.handle.kind === 'pan') {
      const { viewport: live, document: liveDoc, canvasSize, setViewport } = useEditorStore.getState();
      const wanted = {
        panX: drag.handle.startPan.x + (event.clientX - drag.handle.startClient.x),
        panY: drag.handle.startPan.y + (event.clientY - drag.handle.startClient.y),
      };
      setViewport(liveDoc ? panWithinReach(live, wanted, liveDoc, canvasSize) : wanted);
      return;
    }

    const docPt = toDocPoint(event.clientX, event.clientY);
    const dx = docPt.x - drag.startDoc.x;
    const dy = docPt.y - drag.startDoc.y;

    if (drag.handle.kind === 'draw') {
      const originScreen = toScreenPoint(drag.handle.origin);
      if (Math.hypot(screenPt.x - originScreen.x, screenPt.y - originScreen.y) >= CLICK_DRAG_LIMIT_PX) {
        setDraftRect(rectToQuad(drag.handle.origin.x, drag.handle.origin.y, docPt.x, docPt.y));
      }
      return;
    }
    if (!drag.startQuad) return;
    if (drag.handle.kind === 'move') {
      setQuad([
        { x: drag.startQuad[0].x + dx, y: drag.startQuad[0].y + dy },
        { x: drag.startQuad[1].x + dx, y: drag.startQuad[1].y + dy },
        { x: drag.startQuad[2].x + dx, y: drag.startQuad[2].y + dy },
        { x: drag.startQuad[3].x + dx, y: drag.startQuad[3].y + dy },
      ]);
      return;
    }
    if (drag.handle.kind === 'edge') {
      setQuad(pullEdge(drag.startQuad, drag.handle.index, dx, dy));
      return;
    }
    if (drag.handle.kind === 'corner') {
      setQuad(pullCorner(drag.startQuad, drag.handle.index, docPt, event.shiftKey));
    }
  };

  const endActiveDrag = () => {
    dragRef.current = null;
    setDraftRect(null);
    setIsPanningDrag(false);
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;
    setIsPanningDrag(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    event.stopPropagation();

    if (drag.handle.kind === 'draw') {
      const docPt = toDocPoint(event.clientX, event.clientY);
      const originScreen = toScreenPoint(drag.handle.origin);
      const rect = event.currentTarget.getBoundingClientRect();
      const endScreen: Point = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      const distScreen = Math.hypot(endScreen.x - originScreen.x, endScreen.y - originScreen.y);
      setDraftRect(null);
      if (distScreen < CLICK_DRAG_LIMIT_PX) {
        void runClickFindLine(docPt);
      } else {
        const drawn = rectToQuad(drag.handle.origin.x, drag.handle.origin.y, docPt.x, docPt.y);
        const m = quadMetrics(drawn);
        if (m.width >= 8 && m.height >= 8) void runBoxAnalysis(drawn);
      }
    }
  };

  const handleKeep = () => {
    if (phase.kind !== 'edit' || !planned || !fillPatch) return;
    if (words.trim().length === 0) {
      inputRef.current?.focus();
      return;
    }
    const result = commitChangedWords(sourceDoc, planned, fillPatch);
    if (!result) {
      const liveDoc = useEditorStore.getState().document;
      actions?.showToast?.(liveDoc !== sourceDoc ? COPY.changed : COPY.commitFailed, liveDoc !== sourceDoc ? 'info' : 'error');
      closeChangeWords();
      return;
    }
    showDocumentEditSuccess(actions?.showToast, COPY.done, result.witness);
    closeChangeWords();
  };

  const handleCancel = () => {
    workRef.current?.abort();
    closeChangeWords();
  };

  const handleResetBox = () => {
    workRef.current?.abort();
    setQuad(null);
    setDraftRect(null);
    setStyle(null);
    setFillPatch(null);
    setFonts([]);
    setNotice(null);
    setPhase({ kind: 'pick' });
    overlayRef.current?.focus({ preventScroll: true });
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    const inInput = event.target === inputRef.current;
    const command = event.metaKey || event.ctrlKey;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      handleCancel();
      return;
    }
    if (inInput) {
      if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
        event.preventDefault();
        event.stopPropagation();
        handleKeep();
      } else {
        event.stopPropagation();
      }
      return;
    }
    if (event.key === ' ' || event.key === 'Tab' || (command && /^[-+=_01]$/u.test(event.key))) return;
    if (documentHistoryShortcut(event) || (command && event.key.toLowerCase() === 'k' && !event.shiftKey)) return;
    event.stopPropagation();
    if (event.key === 'Enter' && phase.kind === 'edit') {
      event.preventDefault();
      handleKeep();
    }
  };

  // In pick phase only an actively dragged box renders, preventing any stale ghost outline after a failed pick.
  const activeBox = phase.kind === 'pick' ? draftRect : (draftRect ?? quad);
  const activeScreenCorners = activeBox ? activeBox.map(toScreenPoint) : null;
  const activeScreenMids = phase.kind === 'edit' && quad ? edgeMidpoints(quad).map(toScreenPoint) : null;
  const busy = phase.kind === 'finding' || phase.kind === 'analyzing';
  const overlayCursor = isPanningDrag ? 'grabbing' : spaceHeld ? 'grab' : busy ? 'progress' : hoverCursor;

  // Place the floating bar at the top when the selected words sit near the bottom edge of the workspace.
  const barAtTop = useMemo(() => {
    if (!quad || !overlayRef.current) return false;
    const avgY = quad.reduce((sum, p) => sum + (viewport.panY + p.y * viewport.zoom), 0) * 0.25;
    return avgY > overlayRef.current.clientHeight * 0.72;
  }, [quad, viewport.panY, viewport.zoom]);

  const samplePreviewWords = words.trim().length > 0 ? words : 'New words';

  return (
    <>
      <div
        aria-label={COPY.instructions}
        className="absolute inset-0 z-[19] touch-none overflow-hidden outline-none"
        data-change-words="overlay"
        onDoubleClick={(event) => event.stopPropagation()}
        onKeyDown={onKeyDown}
        onLostPointerCapture={endActiveDrag}
        onPointerCancel={endActiveDrag}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        ref={overlayRef}
        role="group"
        style={{ cursor: overlayCursor }}
        tabIndex={0}
      >
        {/* Live stroke-only hole fill preview (transparent outside old letter strokes). */}
        {phase.kind === 'edit' && fillPatch ? (
          <canvas
            aria-hidden="true"
            className="pointer-events-none absolute left-0 top-0"
            data-change-words="fill-preview"
            ref={fillCanvasRef}
            style={{
              height: fillPatch.rect.h * viewport.zoom,
              transform: `translate(${(viewport.panX + fillPatch.rect.x * viewport.zoom).toString()}px, ${(viewport.panY + fillPatch.rect.y * viewport.zoom).toString()}px)`,
              transformOrigin: '0 0',
              width: fillPatch.rect.w * viewport.zoom,
            }}
          />
        ) : null}

        {/* Live replacement text preview (baseline, angle, blur, grain, and 4-corner perspective). */}
        {phase.kind === 'edit' && planned && textPreviewMatrix && textPreviewSize ? (
          <canvas
            aria-hidden="true"
            className="pointer-events-none absolute left-0 top-0"
            data-change-words="text-preview"
            ref={textCanvasRef}
            style={{
              height: textPreviewSize.h,
              transform: textPreviewMatrix,
              transformOrigin: '0 0',
              width: textPreviewSize.w,
            }}
          />
        ) : null}

        {/* Interactive box outline and corner/side handles. */}
        {activeScreenCorners ? (
          <svg aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full overflow-visible" fill="none">
            <polygon
              points={activeScreenCorners.map((p) => `${p.x.toString()},${p.y.toString()}`).join(' ')}
              stroke="var(--canvas-ink-casing)"
              strokeWidth={3}
            />
            <polygon
              points={activeScreenCorners.map((p) => `${p.x.toString()},${p.y.toString()}`).join(' ')}
              stroke="#ffffff"
              strokeDasharray={draftRect ? '4 3' : undefined}
              strokeWidth={1.5}
            />
            {activeScreenMids?.map((m, idx) => (
              <rect
                fill={HANDLE_FILL}
                height={7}
                key={`edge-${idx.toString()}`}
                rx={1.5}
                stroke="var(--canvas-ink-casing)"
                strokeWidth={1.5}
                width={7}
                x={m.x - 3.5}
                y={m.y - 3.5}
              />
            ))}
            {phase.kind === 'edit' ? activeScreenCorners.map((c, idx) => (
              <circle
                cx={c.x}
                cy={c.y}
                data-change-words-corner={idx}
                fill={HANDLE_FILL}
                key={`corner-${idx.toString()}`}
                r={5}
                stroke="var(--door)"
                strokeWidth={2}
              />
            )) : null}
          </svg>
        ) : null}
      </div>

      {/* Calm floating bar: prompt while picking, live input + 4 nearest fonts while editing. */}
      <div
        className={clsx(
          BAR_CLASS,
          phase.kind === 'edit' ? 'w-[min(660px,calc(100%-32px))]' : 'max-w-[min(520px,calc(100%-32px))]',
        )}
        data-change-words="bar"
        onKeyDown={onKeyDown}
        onPointerDown={(event) => event.stopPropagation()}
        style={barAtTop ? { top: 14 } : { bottom: 64 }}
      >
        {phase.kind !== 'edit' ? (
          <div className="flex items-center gap-3">
            <div className="flex min-h-7 flex-1 items-center gap-2 rounded bg-input px-2.5 text-[12px]">
              {busy && showProgress ? <BusyMark progress={phase.kind === 'analyzing' ? phase.fraction : null} /> : null}
              <span className="text-primary" role="status">
                {phase.kind === 'finding'
                  ? COPY.finding
                  : phase.kind === 'analyzing'
                    ? COPY.preparing
                    : notice ?? COPY.prompt}
              </span>
            </div>
            <button
              className={BUTTON_CLASS + 'border-transparent btn-quiet bg-button-fill text-primary hover:bg-button-fill-hover'}
              onClick={handleCancel}
              type="button"
            >
              {COPY.cancel}
            </button>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <input
                aria-label={COPY.wordsLabel}
                className="focus-ring h-8 min-w-[180px] flex-1 rounded border border-hairline bg-input px-2.5 text-[13px] text-primary placeholder:text-muted"
                data-change-words="input"
                onChange={(event) => setWords(event.target.value)}
                placeholder={COPY.placeholder}
                ref={inputRef}
                type="text"
                value={words}
              />
              <button
                aria-pressed={allCaps}
                className={clsx(
                  BUTTON_CLASS,
                  'h-8',
                  allCaps
                    ? 'border-[var(--door)] bg-accent-surface text-primary'
                    : 'border-hairline bg-control-fill text-secondary hover:bg-button-fill hover:text-primary',
                )}
                data-change-words="caps"
                onClick={() => setAllCaps((prev) => !prev)}
                title={COPY.allCaps}
                type="button"
              >
                AA
              </button>
              <label
                className="focus-within:ring-1 focus-within:ring-[var(--door)] relative grid h-8 w-8 shrink-0 cursor-pointer place-items-center rounded border border-hairline bg-control-fill"
                title="Text color"
              >
                <span
                  aria-hidden="true"
                  className="h-4 w-4 rounded-sm border border-hairline"
                  style={{ backgroundColor: color }}
                />
                <input
                  aria-label="Text color"
                  className="absolute inset-0 cursor-pointer opacity-0"
                  data-change-words="color"
                  onChange={(event) => setColor(event.target.value)}
                  type="color"
                  value={color}
                />
              </label>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  className={BUTTON_CLASS + 'h-8 border-transparent btn-quiet bg-control-fill text-secondary hover:bg-button-fill hover:text-primary'}
                  onClick={handleResetBox}
                  type="button"
                >
                  {COPY.resetBox}
                </button>
                <button
                  className={BUTTON_CLASS + 'h-8 border-transparent btn-quiet bg-button-fill text-primary hover:bg-button-fill-hover'}
                  onClick={handleCancel}
                  type="button"
                >
                  {COPY.cancel}
                </button>
                <button
                  className={BUTTON_CLASS + 'h-8 border-transparent btn-solid bg-action text-on-action hover:bg-action-hover disabled:opacity-dim'}
                  data-change-words="keep"
                  disabled={words.trim().length === 0}
                  onClick={handleKeep}
                  type="button"
                >
                  {COPY.keep}
                </button>
              </div>
            </div>

            {/* Four nearest fonts offered by the app, each drawn with the new words. */}
            {fonts.length > 0 ? (
              <div aria-label={COPY.fontsLabel} className="grid grid-cols-4 gap-1.5" data-change-words="fonts" role="radiogroup">
                {fonts.map((candidate) => {
                  const selected = candidate.id === (activeFont?.id ?? '');
                  return (
                    <button
                      aria-checked={selected}
                      className={clsx(
                        'focus-ring mo-press flex min-w-0 flex-col items-start gap-0.5 rounded border px-2 py-1.5 text-left transition-colors duration-[var(--mo-hover)] ease-pro',
                        selected
                          ? 'border-[var(--door)] bg-accent-surface text-primary'
                          : 'border-hairline bg-control-fill text-primary hover:bg-hover',
                      )}
                      data-change-words-font={candidate.family}
                      key={candidate.id}
                      onClick={() => setSelectedFontId(candidate.id)}
                      role="radio"
                      type="button"
                    >
                      <span
                        className="w-full truncate text-[14px] leading-5 text-primary"
                        style={{
                          fontFamily: candidate.value,
                          fontStyle: candidate.italic ? 'italic' : 'normal',
                          fontWeight: candidate.fontWeight,
                          textTransform: allCaps ? 'uppercase' : 'none',
                        }}
                      >
                        {samplePreviewWords}
                      </span>
                      <span className="w-full truncate text-[10px] leading-3.5 text-muted">
                        {candidate.label}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : null}

            <div className="flex items-center justify-between text-[11px] leading-4 text-muted">
              <span>{COPY.dragCornerHint}</span>
              {planned ? (
                <span className="numeric">
                  {`${Math.round(planned.text.fontSize).toString()} px`}
                  {style && Math.abs(style.angleRad) >= 0.01 ? ` · ${Math.round((style.angleRad * 180) / Math.PI).toString()}°` : ''}
                </span>
              ) : null}
            </div>
          </>
        )}
      </div>
    </>
  );
}
