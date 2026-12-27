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

import { clsx } from 'clsx';
import { CaseUpper } from 'lucide-react';

import { homographyFromRect, isRenderableQuad } from '@/lib/homography';
import { documentHistoryShortcut } from '@/lib/shell/shortcutBoundaries';
import type { ShowNotification } from '@/lib/platform/notifications';
import { fontOptions } from '@/lib/text/changeWords/fontOptions';
import {
  planReplacementText,
  previewScaleForPlan,
  quadIsRectangular,
  quadMetrics,
  renderReplacementPreviewCanvas,
} from '@/lib/text/changeWords/layoutText';
import { cropAround } from '@/lib/text/changeWords/strokeMask';
import type { FontMatchCandidate, Quad4, WordStyleReading } from '@/lib/text/changeWords/types';
import { textCssMatrix3d } from '@/lib/text/textGeometry';
import type { Document } from '@/model/Document';
import type { Point } from '@/model/types';
import { useEditorStore } from '@/state/editorStore';
import { addCanvasKeyListener } from '@/ui/canvas/canvasKeyListener';
import { closeChangeWords, setChangeWordsFound } from '@/ui/canvas/changeWordsState';
import { showDocumentEditSuccess } from '@/ui/canvas/documentEditNotifications';
import { panWithinReach } from '@/ui/canvas/hooks/canvasNavigation';
import { PHOTO_BAR_SURFACE_CLASS } from '@/ui/canvas/overlay/canvasCornerSeats';
import { HANDLE_ACTIVE_FILL, HANDLE_EDGE, HANDLE_FILL } from '@/ui/canvas/overlay/canvasInk';
import { handleSize, type HandleState } from '@/ui/canvas/overlay/markPainters';
import { readSeenDocumentAsync } from '@/ui/canvas/pixelOps/seenPixels';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { BUTTON_GHOST, BUTTON_PRIMARY, BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import { choiceCardLabel } from '@/ui/primitives/choiceCard';
import { ColorSwatch } from '@/ui/primitives/ColorSwatch';
import { FIELD_CLASS } from '@/ui/primitives/textFieldClass';
import { TooltipIconButton } from '@/ui/primitives/TooltipIconButton';

import { CHANGE_WORDS_COPY as COPY } from './changeWordsCopy';
import {
  analyzeWordsInWorker,
  fillOldWordStrokes,
  findTextLineInDocument,
  rankFontsInWorker,
  type FilledStrokePatch,
} from './changeWordsWorkerHost';
import { commitChangedWords } from './commitChangedWords';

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

const gripKey = (grip: HandleKind | null): string => (grip ? grip.kind + ('index' in grip ? grip.index.toString() : '') : '');

interface ActiveDrag {
  readonly handle: HandleKind;
  readonly startDoc: Point;
  readonly startQuad: Quad4 | null;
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

/** Whether much of these pixels is see-through, as around the letters of a logo: there is no ground to mend then. */
function isMostlyClear(rgba: Uint8Array): boolean {
  let clear = 0;
  for (let at = 3; at < rgba.length; at += 4) if (rgba[at]! < 128) clear += 1;
  return clear * 10 > rgba.length;
}

/** A tenth of the photo each way around a click. */
function nearClick({ x, y }: Point, { height, width }: Document) {
  const reach = Math.max(width, height) / 10;
  const left = Math.max(0, Math.floor(x - reach)), top = Math.max(0, Math.floor(y - reach));
  return { x: left, y: top, w: Math.min(width, Math.ceil(x + reach)) - left, h: Math.min(height, Math.ceil(y + reach)) - top };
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

/** The arrow that says which way a side moves, for a box at any angle. */
function sideCursor(quad: Quad4, index: 0 | 1 | 2 | 3): string {
  const from = quad[index], to = quad[((index + 1) & 3) as 0 | 1 | 2 | 3];
  const across = Math.atan2(to.y - from.y, to.x - from.x) / (Math.PI / 4) + 10;
  return ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'][Math.round(across) % 4]!;
}

/** One handle, as the canvas draws its own (`drawHandle`). */
function BoxHandle({ at, shape, state, turn = 0 }: { readonly at: Point; readonly shape: 'round' | 'side'; readonly state: HandleState; readonly turn?: number }) {
  const size = handleSize(shape, state);
  const rx = shape === 'round' ? size / 2 : 0;
  const box = { height: size, rx, transform: `rotate(${turn * 180 / Math.PI + (rx ? 0 : 45)} ${at.x} ${at.y})`, width: size, x: at.x - size / 2, y: at.y - size / 2 };
  return (
    <>
      {state === 'active' ? <rect {...box} stroke="var(--canvas-ink-casing)" strokeWidth={3.5} /> : null}
      <rect {...box} fill={state === 'active' ? HANDLE_ACTIVE_FILL : HANDLE_FILL}
        stroke={state === 'active' ? HANDLE_FILL : state === 'hover' ? HANDLE_ACTIVE_FILL : HANDLE_EDGE} strokeWidth={state === 'rest' ? 1.25 : 1.5} />
    </>
  );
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
export function ChangeWords({ showToast }: { readonly showToast: ShowNotification }) {
  const document = useEditorStore((state) => state.document);
  const activeTool = useEditorStore((state) => state.activeTool);
  const [sourceDoc] = useState(document);
  const [openedTool] = useState(activeTool);
  const current = sourceDoc !== null && document === sourceDoc && activeTool === openedTool;

  useEffect(() => {
    if (!current) closeChangeWords();
  }, [current]);

  return current && sourceDoc ? <ChangeWordsOverlay showToast={showToast} sourceDoc={sourceDoc} /> : null;
}

function ChangeWordsOverlay({ showToast, sourceDoc }: { readonly showToast: ShowNotification; readonly sourceDoc: Document }) {
  const viewport = useEditorStore((state) => state.viewport);

  const [phase, setPhase] = useState<Phase>({ kind: 'pick' });
  const [quad, setQuad] = useState<Quad4 | null>(null);
  const [draftRect, setDraftRect] = useState<Quad4 | null>(null);
  const [style, setStyle] = useState<WordStyleReading | null>(null);
  const [fonts, setFonts] = useState<readonly FontMatchCandidate[]>([]);
  const [chosenFontId, setChosenFontId] = useState('');
  /** The font the pointer rests on: the photo shows it until the pointer leaves. */
  const [triedFontId, setTriedFontId] = useState<string | null>(null);
  const [words, setWords] = useState('');
  const [color, setColor] = useState('#ffffff');
  const [allCaps, setAllCaps] = useState(false);
  const [fillPatch, setFillPatch] = useState<FilledStrokePatch | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showProgress, setShowProgress] = useState(false);
  const [overHandle, setOverHandle] = useState<HandleKind | null>(null);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [held, setHeld] = useState<HandleKind | null>(null);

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
    const removeDown = addCanvasKeyListener(window, 'keydown', down, { capture: true });
    const removeUp = addCanvasKeyListener(window, 'keyup', up, { capture: true, runsBehindHub: 'lets go of a held Space; changes nothing' });
    window.addEventListener('blur', releaseSpace);
    return () => {
      removeDown();
      removeUp();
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

  // The words can be typed at once, and the status line tells what the box can do.
  useEffect(() => {
    setChangeWordsFound(phase.kind === 'edit');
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

  const activeFont = fonts.find(({ id }) => id === (triedFontId ?? chosenFontId)) ?? null;

  const planned = useMemo(() => {
    if (phase.kind !== 'edit' || !style || !quad || !activeFont) return null;
    return planReplacementText({
      words,
      font: activeFont,
      color,
      allCaps,
      quad,
      style,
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
    const hasOptics = planned.blurSigmaPx > 0 || style.grainIntensity >= 0.015;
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
      t.italic ? 1 : 0,
      t.caps,
      t.letterSpacing,
      t.color,
      Math.round(t.x * 100),
      Math.round(t.y * 100),
      planned.blurSigmaPx,
      planned.opacity,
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
      renderReplacementPreviewCanvas(canvas, curPlan, curStyle, scale);
    });
    return () => window.cancelAnimationFrame(frameId);
  }, [previewRasterKey]);

  /** Reads the old words in the box, then looks for the nearest fonts and fills the old strokes at the same time. */
  const runBoxAnalysis = useCallback(async (targetQuad: Quad4, drawnByHand: boolean) => {
    workRef.current?.abort();
    const controller = new AbortController();
    workRef.current = controller;
    setNotice(null);
    setQuad(targetQuad);
    setFillPatch(null);
    setPhase({ kind: 'analyzing', fraction: 0.08 });

    const cropRect = cropAround(targetQuad, { x: 0, y: 0, w: sourceDoc.width, h: sourceDoc.height });
    const cropPixels = await readSeenDocumentAsync(sourceDoc, cropRect, controller.signal);
    if (controller.signal.aborted) return;
    if (!cropPixels) {
      setNotice(COPY.unreadable);
      setQuad(null);
      setPhase({ kind: 'pick' });
      return;
    }

    const analysis = await analyzeWordsInWorker(cropPixels.data, cropRect, targetQuad, drawnByHand, controller.signal);
    if (controller.signal.aborted) return;
    if (!analysis?.style) {
      setNotice(isMostlyClear(cropPixels.data) ? COPY.noGround : COPY.noLetters);
      setQuad(null);
      setPhase({ kind: 'pick' });
      return;
    }

    setQuad(analysis.style.tightQuad);
    setPhase({ kind: 'analyzing', fraction: 0.25 });

    const [matches, patch] = await Promise.all([
      rankFontsInWorker(analysis.style, fontOptions(), controller.signal),
      fillOldWordStrokes(
        sourceDoc,
        analysis.stroke,
        controller.signal,
        (fraction) => setPhase({ kind: 'analyzing', fraction: 0.25 + fraction * 0.75 }),
      ),
    ]);
    if (controller.signal.aborted) return;
    if (!patch || !matches) {
      setNotice(COPY.fillFailed);
      setQuad(null);
      setPhase({ kind: 'pick' });
      return;
    }
    setStyle(matches.style);
    setQuad(matches.style.tightQuad);
    setColor(matches.style.inkHex);
    setAllCaps(matches.allCaps);
    setFonts(matches.fonts);
    setChosenFontId(matches.fonts[0]!.id);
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
      const near = await readSeenDocumentAsync(sourceDoc, nearClick(clickDoc, sourceDoc), controller.signal);
      if (controller.signal.aborted) return;
      setNotice(near && isMostlyClear(near.data) ? COPY.noGround : COPY.noLine);
      setQuad(null);
      setPhase({ kind: 'pick' });
      return;
    }
    await runBoxAnalysis(found.quad, false);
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
      setHeld(dragRef.current.handle);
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
        setHeld(hit);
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
      const over = hitTestHandle(screenPt);
      setOverHandle((was) => (gripKey(was) === gripKey(over) ? was : over));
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
      // By whole pixels: the words keep their place in the layer and are not drawn anew.
      setQuad(drag.startQuad.map((at) => ({ x: at.x + Math.round(dx), y: at.y + Math.round(dy) })) as unknown as Quad4);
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
    setHeld(null);
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;
    setHeld(null);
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
        if (m.width >= 8 && m.height >= 8) void runBoxAnalysis(drawn, true);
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
      showToast(liveDoc !== sourceDoc ? COPY.changed : COPY.commitFailed, liveDoc !== sourceDoc ? 'info' : 'error');
      closeChangeWords();
      return;
    }
    showDocumentEditSuccess(showToast, COPY.done, result.witness);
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
    // The color picker opens from the bar but lies outside it; its keys are its own.
    if (!event.currentTarget.contains(event.target as Node)) return;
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

  const drawnBox = phase.kind === 'pick' ? draftRect : quad;
  const corners = drawnBox?.map(toScreenPoint) ?? null;
  const busy = phase.kind === 'finding' || phase.kind === 'analyzing';
  const grip = held ?? overHandle;
  const cursor = held?.kind === 'pan' ? 'grabbing'
    : spaceHeld ? 'grab'
      : busy ? 'progress'
        : phase.kind === 'pick' ? 'crosshair'
          : grip?.kind === 'corner' ? 'grab'
            : grip?.kind === 'edge' && quad ? sideCursor(quad, grip.index)
              : grip?.kind === 'move' ? 'move' : 'default';
  const stateOf = (kind: 'corner' | 'edge', index: number): HandleState => (
    grip?.kind !== kind || grip.index !== index ? 'rest' : held ? 'active' : 'hover'
  );

  // The bar leaves the bottom when the words stand there.
  const middleY = quad ? quad.reduce((sum, at) => sum + viewport.panY + at.y * viewport.zoom, 0) / 4 : 0;
  const barAtTop = middleY > (overlayRef.current?.clientHeight ?? Infinity) * 0.72;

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
        onPointerLeave={() => setOverHandle(null)}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        ref={overlayRef}
        role="group"
        style={{ cursor }}
        tabIndex={0}
      >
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
        {corners ? (
          <svg aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full overflow-visible" fill="none">
            <polygon points={corners.map(({ x, y }) => `${x},${y}`).join(' ')} stroke="var(--canvas-ink-casing)" strokeWidth={3} />
            <polygon points={corners.map(({ x, y }) => `${x},${y}`).join(' ')} stroke="var(--canvas-ink)" strokeDasharray={draftRect ? '4 3' : undefined} strokeWidth={1.25} />
            {phase.kind === 'edit' && quad ? edgeMidpoints(quad).map((at, index) => (
              <BoxHandle at={toScreenPoint(at)} key={index} shape="side" state={stateOf('edge', index)} turn={quadMetrics(quad).angleRad} />
            )) : null}
            {phase.kind === 'edit' ? corners.map((at, index) => <BoxHandle at={at} key={index} shape="round" state={stateOf('corner', index)} />) : null}
          </svg>
        ) : null}
      </div>

      <div
        className={clsx(
          'pointer-events-auto absolute left-1/2 z-[21] flex -translate-x-1/2 flex-col gap-1.5 p-1.5', PHOTO_BAR_SURFACE_CLASS,
          phase.kind === 'edit' ? 'w-[min(640px,calc(100%-32px))]' : 'max-w-[min(520px,calc(100%-32px))]',
        )}
        data-change-words="bar"
        onKeyDown={onKeyDown}
        onPointerDown={(event) => event.stopPropagation()}
        style={barAtTop ? { top: 14 } : { bottom: 64 }}
      >
        {phase.kind !== 'edit' ? (
          <div className="flex items-center gap-3 pl-2 text-[12px] text-primary">
            {busy && showProgress ? <BusyMark progress={phase.kind === 'analyzing' ? phase.fraction : null} /> : null}
            <span role="status">
              {phase.kind === 'finding' ? COPY.finding : phase.kind === 'analyzing' ? COPY.preparing : notice ?? COPY.prompt}
            </span>
            <button className={BUTTON_GHOST} onClick={handleCancel} type="button">{COPY.cancel}</button>
          </div>
        ) : (
          <>
            <div className="flex items-center gap-1.5">
              <input
                aria-label={COPY.wordsLabel}
                className={FIELD_CLASS.panel + ' flex-1'}
                data-change-words="input"
                onChange={(event) => setWords(event.target.value)}
                placeholder={COPY.placeholder}
                ref={inputRef}
                type="text"
                value={words}
              />
              <TooltipIconButton active={allCaps} data-change-words="caps" label={COPY.allCaps} onClick={() => setAllCaps((on) => !on)} side="top" size="sm" tooltip={COPY.allCaps}>
                <CaseUpper aria-hidden="true" className="h-4 w-4" />
              </TooltipIconButton>
              <ColorSwatch hideLabel label={COPY.color} onChange={setColor} tooltip={{ content: COPY.color, side: 'top' }} value={color} />
              <button className={BUTTON_GHOST + ' ml-1.5'} onClick={handleResetBox} type="button">{COPY.resetBox}</button>
              <button className={BUTTON_SECONDARY} onClick={handleCancel} type="button">{COPY.cancel}</button>
              <button className={BUTTON_PRIMARY} data-change-words="keep" disabled={words.trim().length === 0} onClick={handleKeep} type="button">{COPY.keep}</button>
            </div>
            <div aria-label={COPY.fontsLabel} className="grid grid-cols-4 gap-1.5" data-change-words="fonts" onPointerLeave={() => setTriedFontId(null)} role="radiogroup">
              {fonts.map((font) => (
                <label
                  className={'flex min-w-0 cursor-pointer flex-col rounded px-2.5 py-1.5 ' + choiceCardLabel(font.id === chosenFontId)}
                  data-change-words-font={font.family}
                  key={font.id}
                  onPointerEnter={() => setTriedFontId(font.id)}
                >
                  <input checked={font.id === chosenFontId} className="sr-only" name="change-words-font" onChange={() => { setChosenFontId(font.id); setTriedFontId(null); }} type="radio" />
                  <span
                    aria-hidden="true"
                    className="truncate text-[15px] leading-6 text-primary"
                    style={{ fontFamily: font.value, fontStyle: font.italic ? 'italic' : 'normal', fontWeight: font.fontWeight, textTransform: allCaps ? 'uppercase' : 'none' }}
                  >
                    {words.trim() || COPY.wordsLabel}
                  </span>
                  <span className="truncate text-[11px] leading-4 text-secondary">{font.label}</span>
                </label>
              ))}
            </div>
          </>
        )}
      </div>
    </>
  );
}
