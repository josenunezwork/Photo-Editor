import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { EyeOff, X } from 'lucide-react';

import { awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import type { DetectedFaceCandidate } from '@/lib/pixelOps/hidePrivate/findPrivateFaces';
import { colorName } from '@/lib/shell/colorName';
import { askForModel, useAsksForModel } from '@/lib/shell/modelQuestion';
import { closeQuietThing, useQuietThingDialog } from '@/lib/shell/quietThingState';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import { transientLayerIdIsUncommitted } from '@/lib/shell/transientResourcePlane';
import type { Document } from '@/model/Document';
import { createId, findLayerById } from '@/model/Layer';
import {
  flushPendingRasterCommit,
  hasPendingRasterCommit,
  useEditorStore,
  type LayerResourceBridge,
} from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { lookWithFinder } from '@/ui/canvas/put-behind-lazy/lookWithFinder';
import { lookAhead, reachesSides, thingInPicture, type PressedPicture, type PressPoint } from '@/ui/canvas/put-behind-lazy/thingInPicture';
import { isOverCanvas, isPhotoSheetBackdrop, photoPointAt, PHOTO_SHEET_OVERLAY_CLASS, PHOTO_TOOL_SURFACE_CLASS, usePhotoSheetOverPanels } from '@/ui/dialogs/photoSheet';
import { PhotoSheetFooter, PhotoSheetSlider, PhotoSheetTrouble } from '@/ui/dialogs/PhotoSheetParts';
import { usePhotoSheetPreviewHold } from '@/ui/dialogs/usePhotoSheetPreviewHold';
import { Dialog } from '@/ui/primitives';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { BUTTON_GHOST } from '@/ui/primitives/buttonStyles';
import { ClampNotice, heldClampText, type HeldClampNotice } from '@/ui/primitives/clampNotice';

import {
  finishQuietMask,
  SPARED,
  type QuietFaceBox,
  type QuietMaskWorkerRequest,
  type QuietMaskWorkerResponse,
} from './quietThingMask.worker';
import {
  admitQuietThingKeep,
  buildQuietThingPlan,
  clothesAt,
  createQuietLayerId,
  expandColorRimMask,
  faceOverlapShare,
  isPointOnFace,
  maskOverlapShare,
  measureQuietThing,
  peopleLookAt,
  type PeopleLook,
  type QuietPhotoSample,
  type QuietThingAnalysis,
  type QuietThingMaskPayload,
} from './quietThingMath';

const SAMPLE_MAX_EDGE = 1024;
const DEFAULT_SLIDER = 75;
const SLOW_PROGRESS_MS = 900;

const COPY = {
  title: 'Quiet a Thing',
  subtitle: 'Blend into the surroundings',
  howQuiet: 'How quiet',
  clickPrompt: 'Click a loud thing in the photo.',
  clickMore: 'Click another loud thing, or Keep.',
  preparing: 'Reading the photo…',
  finding: 'Finding it…',
  keeping: 'Finishing edges…',
  stop: 'Stop',
  nothing: 'Nothing stands out there. Click the middle of it.',
  faceRefused: 'Faces and skin are never changed. Click something else.',
  unavailable: 'The photo could not be read. Try again.',
  busy: 'Finish the current edit before opening Quiet a Thing.',
  changed: 'The photo changed. Close and open Quiet a Thing again.',
  occupied: 'Before/After Compare hides this preview.',
  turnOffCompare: 'Turn off Compare',
  previewShown: 'Quiet a Thing preview shown.',
  remove: 'Remove',
  cancel: 'Cancel',
  keep: 'Keep',
} as const;

interface QuietedThing {
  readonly id: string;
  readonly previewLayerId: string;
  readonly name: string;
  readonly analysis: QuietThingAnalysis;
  readonly sampleMask: Float32Array;
  /** The outline at sample size, before its edge is settled: the preview and Keep each settle it on their own pixels. */
  readonly seedAlpha8: Uint8Array;
  readonly previewAlpha8: Uint8Array;
  readonly quietness: number;
}

interface PreparedPhoto {
  readonly source: Document;
  readonly bare: Document;
  readonly sample: QuietPhotoSample;
  readonly picture: PressedPicture;
  readonly faces: Promise<readonly DetectedFaceCandidate[]>;
}

function toTopDownFloat(alpha8: Uint8Array): Float32Array {
  const out = new Float32Array(alpha8.length);
  for (let i = 0; i < alpha8.length; i += 1) out[i] = alpha8[i]! / 255;
  return out;
}

function toBottomUpFloat(alpha8: Uint8Array, width: number, height: number): Float32Array {
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const src = (height - 1 - y) * width;
    const dst = y * width;
    for (let x = 0; x < width; x += 1) out[dst + x] = alpha8[src + x]! / 255;
  }
  return out;
}

function sampleResize(sample: QuietPhotoSample, longest: number): { width: number; height: number; data: Uint8Array } {
  const { width, height, data } = sample;
  const maxSide = Math.max(width, height);
  if (longest >= maxSide) return { width, height, data: Uint8Array.from(data) };
  const scale = longest / maxSide;
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    const sy = Math.min(height - 1, Math.floor(((y + 0.5) * height) / h));
    for (let x = 0; x < w; x += 1) {
      const sx = Math.min(width - 1, Math.floor(((x + 0.5) * width) / w));
      const si = (sy * width + sx) * 4;
      const di = (y * w + x) * 4;
      out[di] = data[si]!;
      out[di + 1] = data[si + 1]!;
      out[di + 2] = data[si + 2]!;
      out[di + 3] = data[si + 3]!;
    }
  }
  return { width: w, height: h, data: out };
}

function viewportMayCropPreview(docWidth: number, docHeight: number, zoom: number): boolean {
  if (docWidth <= 0 || docHeight <= 0 || !Number.isFinite(zoom) || zoom <= 0) return false;
  const rect = typeof globalThis.document !== 'undefined'
    ? globalThis.document.getElementById('canvas-workspace')?.getBoundingClientRect()
    : null;
  const cw = rect && rect.width > 0 ? rect.width : 960;
  const ch = rect && rect.height > 0 ? rect.height : 720;
  const dpr = typeof window !== 'undefined' && Number.isFinite(window.devicePixelRatio) && window.devicePixelRatio > 0 ? window.devicePixelRatio : 1;
  const scale = Math.min(1, zoom * dpr);
  return docWidth * scale * docHeight * scale > cw * dpr * ch * dpr * 1.5;
}

/** The faces in a picture `scaleX`, `scaleY` times the photo's size. */
function packFaces(faces: readonly DetectedFaceCandidate[], scaleX = 1, scaleY = 1): readonly QuietFaceBox[] {
  return faces.map(({ mask, rect }) => ({
    x: rect.x * scaleX, y: rect.y * scaleY, w: rect.w * scaleX, h: rect.h * scaleY, maskW: mask.width, maskH: mask.height, maskAlpha: mask.alpha,
  }));
}

const bytesOf = ({ data }: QuietPhotoSample): Uint8Array => new Uint8Array(data.buffer, data.byteOffset, data.byteLength);

function runMaskWorker(request: Omit<QuietMaskWorkerRequest, 'seed'> & { readonly seeds: readonly Uint8Array[] }, signal: AbortSignal): Promise<readonly Uint8Array[]> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const worker = new Worker(new URL('./quietThingMask.worker.ts', import.meta.url), { type: 'module' });
    const stop = () => { worker.terminate(); reject(new DOMException('Cancelled', 'AbortError')); };
    signal.addEventListener('abort', stop, { once: true });
    const done = () => { signal.removeEventListener('abort', stop); worker.terminate(); };
    worker.onmessage = ({ data }: MessageEvent<QuietMaskWorkerResponse>) => {
      done();
      if (data.ok) resolve(data.masks);
      else reject(new Error(data.error));
    };
    worker.onerror = () => { done(); reject(new Error('quiet-mask-worker-failed')); };
    worker.postMessage(request, request.rgba ? [request.rgba.buffer] : []);
  });
}

/** What the bundled people model sees in a square of the photo: hair, skin, clothes. */
async function readPeople(sample: QuietPhotoSample, look: PeopleLook, signal: AbortSignal): Promise<Float32Array> {
  const [{ LocalSegmentationRuntime }, { photoSquare }] = await Promise.all([
    import('@/ui/canvas/segmentation-lazy/localSegmentationRuntime'), import('@/ui/canvas/segmentation-lazy/photoPeople'),
  ]);
  const people = new LocalSegmentationRuntime();
  try {
    return await people.classScores(photoSquare({ width: sample.width, height: sample.height, rgba: bytesOf(sample) }, look.left, look.top, look.side), signal);
  } finally { people.dispose(); }
}

function disposeLayers(bridge: LayerResourceBridge, layerIds: readonly string[]): void {
  if (useEditorStore.getState().resourceBridge !== bridge) return;
  for (let i = layerIds.length - 1; i >= 0; i -= 1) {
    try { bridge.disposeLayer(layerIds[i]!); } catch { /* Best-effort GPU cleanup. */ }
  }
}

async function installFullMasksAsync(
  bridge: LayerResourceBridge,
  document: Document,
  masks: readonly QuietThingMaskPayload[],
  signal: AbortSignal,
): Promise<string[] | null> {
  const installed: string[] = [];
  try {
    for (const item of masks) {
      if (signal.aborted || useEditorStore.getState().resourceBridge !== bridge) {
        disposeLayers(bridge, installed);
        return null;
      }
      const layer = findLayerById(document.layers, item.layerId);
      if (!layer) continue;
      if (typeof bridge.installLayerMaskCheckedAsync === 'function') {
        const ok = await bridge.installLayerMaskCheckedAsync(layer, item.width, item.height, item.alpha8, { signal });
        if (!ok || signal.aborted || useEditorStore.getState().resourceBridge !== bridge) {
          if (ok) installed.push(layer.id);
          disposeLayers(bridge, installed);
          return null;
        }
        installed.push(layer.id);
      } else {
        bridge.createMask(layer, 1);
        installed.push(layer.id);
        if (bridge.uploadMaskTopDown) bridge.uploadMaskTopDown(layer.id, item.width, item.height, toTopDownFloat(item.alpha8));
        else bridge.uploadMask(layer.id, item.width, item.height, toBottomUpFloat(item.alpha8, item.width, item.height));
      }
    }
    return installed;
  } catch {
    disposeLayers(bridge, installed);
    return null;
  }
}

/**
 * GPU-backed Undo/Redo for committed masks: Undo snapshots the resident GPU mask into a backup texture (<1 ms) so
 * Redo restores directly on the GPU with zero 96 MB Float32Array allocation, falling back to CPU upload only if the
 * WebGL context changed.
 */
function buildMaskUndoRedo(
  document: Document,
  masks: readonly QuietThingMaskPayload[],
): { readonly redo: () => void; readonly undo: () => void; readonly backupIds: string[] } {
  const backupIds = masks.map((m) => createId(`quiet-bak-${m.layerId}`));
  const backedUpBridge = new Map<string, LayerResourceBridge>();

  const redo = () => {
    const bridge = useEditorStore.getState().resourceBridge;
    if (!bridge) throw new Error('The canvas backing store is unavailable for masks.');
    const installed: string[] = [];
    try {
      for (let i = 0; i < masks.length; i += 1) {
        const item = masks[i]!;
        const backupId = backupIds[i]!;
        const layer = findLayerById(document.layers, item.layerId);
        if (!layer) continue;
        if (backedUpBridge.get(item.layerId) === bridge) {
          bridge.restoreMask(backupId, item.layerId);
          installed.push(layer.id);
          backedUpBridge.delete(item.layerId);
          try { bridge.disposeBackup(backupId); } catch { /* Best-effort cleanup. */ }
        } else {
          bridge.createMask(layer, 1);
          installed.push(layer.id);
          if (bridge.uploadMaskTopDown) bridge.uploadMaskTopDown(layer.id, item.width, item.height, toTopDownFloat(item.alpha8));
          else bridge.uploadMask(layer.id, item.width, item.height, toBottomUpFloat(item.alpha8, item.width, item.height));
        }
      }
      if (useEditorStore.getState().resourceBridge !== bridge) {
        throw new Error('The canvas backing store changed while restoring masks.');
      }
    } catch (error) {
      for (const id of installed.reverse()) {
        try { bridge.disposeLayer(id); } catch { /* Preserve original error. */ }
      }
      throw error;
    }
  };

  const undo = () => {
    const bridge = useEditorStore.getState().resourceBridge;
    if (!bridge) throw new Error('The canvas backing store is unavailable for mask undo.');
    for (let i = masks.length - 1; i >= 0; i -= 1) {
      const item = masks[i]!;
      const backupId = backupIds[i]!;
      try {
        bridge.copyMask(item.layerId, backupId);
        backedUpBridge.set(item.layerId, bridge);
      } catch {
        backedUpBridge.delete(item.layerId);
      }
      bridge.disposeLayer(item.layerId);
    }
  };

  return { redo, undo, backupIds };
}

function nameForThing(hex: string, existing: readonly QuietedThing[]): string {
  const color = colorName(hex)?.replace(/\b[a-z]/gu, (letter) => letter.toUpperCase());
  const base = color ? `Quiet ${color} Thing` : 'Quiet Thing';
  if (!existing.some((item) => item.name === base)) return base;
  for (let n = 2; n < 100; n += 1) {
    const candidate = `${base} ${n}`;
    if (!existing.some((item) => item.name === candidate)) return candidate;
  }
  return base;
}

/** Shows a small white marker on the photo while a click is being looked up, and forwards clicks/wheel to the photo. */
function QuietClickOverlay({ disabled, findingPoint, onClickPhoto }: Readonly<{
  disabled: boolean;
  findingPoint: PressPoint | null;
  onClickPhoto: (point: PressPoint) => void;
}>) {
  const { panX, panY, zoom } = useEditorStore((state) => state.viewport);
  const [box, setBox] = useState<DOMRect | undefined>(() => globalThis.document.getElementById('canvas-workspace')?.getBoundingClientRect());
  const live = useRef({ disabled, onClickPhoto });
  useLayoutEffect(() => { live.current = { disabled, onClickPhoto }; });

  useEffect(() => {
    const update = () => setBox(globalThis.document.getElementById('canvas-workspace')?.getBoundingClientRect());
    update();
    const workspace = globalThis.document.getElementById('canvas-workspace');
    const observer = workspace && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    if (workspace) observer?.observe(workspace);
    window.addEventListener('resize', update);
    return () => { observer?.disconnect(); window.removeEventListener('resize', update); };
  }, []);

  useEffect(() => {
    const onCanvas = (event: MouseEvent) => isPhotoSheetBackdrop(event.target) && isOverCanvas(event.clientX, event.clientY);
    const press = (event: PointerEvent) => {
      if (!onCanvas(event)) return;
      event.preventDefault();
      event.stopPropagation();
      if (live.current.disabled || event.button !== 0 || !event.isPrimary) return;
      const point = photoPointAt(event.clientX, event.clientY);
      if (point) live.current.onClickPhoto(point);
    };
    const keepFocus = (event: MouseEvent) => { if (onCanvas(event)) event.preventDefault(); };
    const zoomPhoto = (event: WheelEvent) => {
      if ((event.target instanceof Element && event.target.closest('[role="dialog"]')) || !isOverCanvas(event.clientX, event.clientY)) return;
      event.preventDefault();
      event.stopPropagation();
      globalThis.document.querySelector('[data-canvas-tool-surface]')?.dispatchEvent(new WheelEvent('wheel', event));
    };
    window.addEventListener('pointerdown', press, true);
    window.addEventListener('mousedown', keepFocus, true);
    window.addEventListener('wheel', zoomPhoto, { capture: true, passive: false });
    return () => {
      window.removeEventListener('pointerdown', press, true);
      window.removeEventListener('mousedown', keepFocus, true);
      window.removeEventListener('wheel', zoomPhoto, true);
    };
  }, []);

  if (!box || !findingPoint) return null;
  return createPortal(
    <div aria-hidden="true" className={`${PHOTO_TOOL_SURFACE_CLASS} pointer-events-none`} style={{ height: box.height, left: box.left, top: box.top, width: box.width }}>
      <span
        className="absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-[0_0_0_1px_rgb(18_18_24/0.75)]"
        style={{ left: findingPoint.x * zoom + panX, top: findingPoint.y * zoom + panY }}
      />
    </div>,
    globalThis.document.body,
  );
}

function QuietThingSheet() {
  usePhotoSheetPreviewHold();
  const sheetStyle = usePhotoSheetOverPanels(true);
  const actions = useCanvasActions();
  const asking = useAsksForModel();
  const document = useEditorStore((state) => state.document);
  const viewportZoom = useEditorStore((state) => state.viewport.zoom);

  const [prepared, setPrepared] = useState<PreparedPhoto | null>(null);
  const [items, setItems] = useState<readonly QuietedThing[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [findingPoint, setFindingPoint] = useState<PressPoint | null>(null);
  const [keeping, setKeeping] = useState(false);
  const [showSlowProgress, setShowSlowProgress] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [trouble, setTrouble] = useState<string | null>(null);
  const [showsBefore, setShowsBefore] = useState(false);
  const [clampNotice, setClampNotice] = useState<HeldClampNotice | null>(null);
  const [previewRetry, setPreviewRetry] = useState(0);
  const [previewShown, setPreviewShown] = useState(false);

  const [ownerToken] = useState(() => createId('quiet-thing-review'));
  const leaseTokenRef = useRef<string | null>(null);
  const previewGenRef = useRef(0);
  const sessionAbortRef = useRef<AbortController | null>(null);
  const clickAbortRef = useRef<AbortController | null>(null);
  const keepAbortRef = useRef<AbortController | null>(null);
  const sliderRef = useRef<HTMLSpanElement>(null);
  const questionSeatRef = useRef<HTMLDivElement>(null);
  const itemsRef = useRef(items);
  itemsRef.current = items;

  const clearPreview = useCallback(() => {
    const leaseToken = leaseTokenRef.current;
    leaseTokenRef.current = null;
    if (leaseToken && actions) {
      try { actions.previewTransientDocument({ kind: 'clear', ownerToken, leaseToken }); } catch { /* Best-effort clear. */ }
    }
    setPreviewShown(false);
  }, [actions, ownerToken]);

  // Capture a lightweight working sample on open and warm object & face finders in workers.
  useEffect(() => {
    previewGenRef.current += 1;
    clickAbortRef.current?.abort();
    keepAbortRef.current?.abort();
    clearPreview();
    setPrepared(null);
    setItems([]);
    setActiveId(null);
    setFindingPoint(null);
    setKeeping(false);
    setShowSlowProgress(false);
    setNote(null);
    setTrouble(null);
    setShowsBefore(false);

    const port = shopReadyPort();
    try { flushPendingRasterCommit(); } catch { /* Handled below. */ }
    const opened = useEditorStore.getState().document;
    if (!port || !opened) { setTrouble(COPY.unavailable); return undefined; }
    const { automationDocumentIsolationActive, automationIsolationQuarantine } = useEditorStore.getState();
    if (port.editIsActive() || hasPendingRasterCommit() || automationDocumentIsolationActive || Boolean(automationIsolationQuarantine)) {
      setTrouble(COPY.busy);
      return undefined;
    }

    const abort = new AbortController();
    sessionAbortRef.current = abort;

    void (async () => {
      try {
        await awaitPendingFullResolutionUpgrade(opened.id);
        if (abort.signal.aborted) return;
        const currentDoc = useEditorStore.getState().document;
        const renderer = port.renderer();
        if (!currentDoc || currentDoc.id !== opened.id || !renderer || renderer.isContextLost()) {
          setTrouble(COPY.unavailable);
          return;
        }
        const bare: Document = { ...currentDoc, selection: null };
        const captured = await renderer.captureCompositeSampleAsync(bare, SAMPLE_MAX_EDGE, abort.signal);
        port.markDirty();
        if (abort.signal.aborted) return;
        if (!captured || useEditorStore.getState().document !== currentDoc) {
          setTrouble(useEditorStore.getState().document !== currentDoc ? COPY.changed : COPY.unavailable);
          return;
        }
        const sample: QuietPhotoSample = { width: captured.width, height: captured.height, data: Uint8Array.from(captured.data) };
        const picture: PressedPicture = {
          id: currentDoc.id,
          sampleKey: `${currentDoc.id}:${String(currentDoc.revision)}:quiet`,
          width: sample.width,
          height: sample.height,
          read: (longest) => sampleResize(sample, longest),
          readAsync: (longest) => Promise.resolve(sampleResize(sample, longest)),
          refine: (seed, grid) => Promise.resolve(finishQuietMask({
            width: sample.width, height: sample.height, rgba: null, seed, seedRgba: new Uint8Array(seed.length * 4), seedWidth: grid.width, seedHeight: grid.height, faces: [],
          })),
        };
        const faceFrame = sampleResize(sample, 440);
        const faces = import('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient')
          .then(({ runFindPrivateFacesWorker }) => runFindPrivateFacesWorker(
            { width: faceFrame.width, height: faceFrame.height, rgba: faceFrame.data },
            currentDoc.width,
            currentDoc.height,
            abort.signal,
          ))
          .catch(() => [] as readonly DetectedFaceCandidate[]);
        void lookAhead(picture, abort.signal);
        setPrepared({ source: currentDoc, bare, sample, picture, faces });
      } catch {
        if (!abort.signal.aborted) setTrouble(COPY.unavailable);
      }
    })();

    return () => {
      abort.abort();
      clickAbortRef.current?.abort();
      keepAbortRef.current?.abort();
      askForModel(null);
    };
  }, [document?.id, clearPreview]);

  // Immediately flag stale documents even before the first item is added.
  useEffect(() => {
    if (!prepared || keeping) return;
    if (document !== prepared.source) {
      clickAbortRef.current?.abort();
      clearPreview();
      setPrepared(null);
      setFindingPoint(null);
      setTrouble(COPY.changed);
    }
  }, [document, prepared, keeping, clearPreview]);

  // Show progress and a Stop button if a click or Keep takes longer than ~1 s.
  useEffect(() => {
    if (!findingPoint && !keeping) {
      setShowSlowProgress(false);
      return undefined;
    }
    const timer = window.setTimeout(() => setShowSlowProgress(true), SLOW_PROGRESS_MS);
    return () => window.clearTimeout(timer);
  }, [findingPoint, keeping]);

  useEffect(() => () => {
    previewGenRef.current += 1;
    clearPreview();
    askForModel(null);
  }, [clearPreview]);

  const activeItem = items.find((item) => item.id === activeId) ?? items.at(-1) ?? null;
  const hasVisibleEffect = items.some((item) => item.quietness > 0);
  const fastNeedsFullCanvas = Boolean(prepared && viewportMayCropPreview(prepared.source.width, prepared.source.height, viewportZoom));

  // Sample-resolution non-destructive live preview via transient resources (fast on 24 MP, atomic on item add/remove).
  useEffect(() => {
    if (!prepared || !actions || keeping || !hasVisibleEffect || showsBefore) {
      previewGenRef.current += 1;
      clearPreview();
      return;
    }
    const gen = previewGenRef.current + 1;
    previewGenRef.current = gen;
    const { sample } = prepared;
    const plan = buildQuietThingPlan(
      prepared.source,
      items.map((item) => ({
        layerId: item.previewLayerId,
        name: item.name,
        analysis: item.analysis,
        quietness: item.quietness,
        alpha8: item.previewAlpha8,
      })),
      sample.width,
      sample.height,
    );
    const shown = actions.previewTransientDocument({
      kind: 'show',
      ownerToken,
      sourceDocument: prepared.source,
      previewDocument: { ...plan.after, revision: prepared.source.revision },
      affectedEffectNodeIds: plan.affectedEffectNodeIds,
      presentation: {
        previewAtViewport: !fastNeedsFullCanvas,
        visualLabel: '',
        announceShown: COPY.previewShown,
        announceCleared: '',
      },
      onCleared: (reason) => {
        if (previewGenRef.current !== gen) return;
        leaseTokenRef.current = null;
        setPreviewShown(false);
        if (reason === 'source-changed') {
          setPrepared(null);
          setTrouble(COPY.changed);
        } else if (reason === 'renderer-unavailable') {
          setPrepared(null);
          setTrouble(COPY.unavailable);
        }
      },
    });
    if (shown.code !== 'shown') {
      clearPreview();
      if (shown.code === 'occupied') setTrouble(COPY.occupied);
      else { setPrepared(null); setTrouble(shown.code === 'stale' ? COPY.changed : COPY.unavailable); }
      return;
    }
    leaseTokenRef.current = shown.leaseToken;
    const installed = actions.previewTransientResources({
      ownerToken,
      leaseToken: shown.leaseToken,
      resources: plan.masks.map((m) => ({
        kind: 'mask' as const,
        layerId: m.layerId,
        width: m.width,
        height: m.height,
        data: toBottomUpFloat(m.alpha8, m.width, m.height),
      })),
    });
    if (installed.code !== 'installed') {
      clearPreview();
      setPrepared(null);
      setTrouble(installed.code === 'stale' ? COPY.changed : COPY.unavailable);
      return;
    }
    setPreviewShown(true);
    setTrouble(null);
  }, [prepared, items, hasVisibleEffect, showsBefore, keeping, fastNeedsFullCanvas, actions, ownerToken, previewRetry, clearPreview]);

  const handlePhotoClick = useCallback(async (docPoint: PressPoint) => {
    if (!prepared || trouble || keeping) return;
    if (useEditorStore.getState().document !== prepared.source) {
      clearPreview();
      setPrepared(null);
      setTrouble(COPY.changed);
      return;
    }
    const sessionAbort = sessionAbortRef.current;
    if (!sessionAbort || sessionAbort.signal.aborted) return;

    const { source, sample, picture } = prepared;
    const samplePoint: PressPoint = {
      x: Math.min(sample.width - 1, Math.max(0, (docPoint.x * sample.width) / source.width)),
      y: Math.min(sample.height - 1, Math.max(0, (docPoint.y * sample.height) / source.height)),
    };

    // Clicking an already-quieted thing selects it instead of stacking a duplicate layer.
    const sampleIdx = Math.floor(samplePoint.y) * sample.width + Math.floor(samplePoint.x);
    const existingHit = itemsRef.current.find((item) => item.sampleMask[sampleIdx]! >= 0.5);
    if (existingHit) {
      setActiveId(existingHit.id);
      setNote(null);
      return;
    }

    clickAbortRef.current?.abort();
    const clickAbort = new AbortController();
    clickAbortRef.current = clickAbort;
    const signal = AbortSignal.any([sessionAbort.signal, clickAbort.signal]);

    setNote(null);
    setShowsBefore(false);
    setFindingPoint(docPoint);

    try {
      const faces = await prepared.faces;
      if (signal.aborted) return;
      if (isPointOnFace(docPoint, faces)) {
        setFindingPoint(null);
        setNote(COPY.faceRefused);
        return;
      }

      const answer = await lookWithFinder(async (options) => {
        const picked = await thingInPicture(picture, samplePoint, signal, options);
        return { ...picked, found: picked.thing !== null };
      }, () => { void handlePhotoClick(docPoint); }, signal, questionSeatRef.current ?? undefined);

      if (!answer || signal.aborted) return;
      let thing = answer.thing;
      // The wall or the floor is what things are made quiet by, not a thing.
      const isGround = thing !== null && thing.reduce((sum, v) => sum + (v >= 0.5 ? 1 : 0), 0) > thing.length * 0.25
        && reachesSides(thing, sample.width, sample.height, 2);
      if (!thing || isGround) {
        setFindingPoint(null);
        setNote(COPY.nothing);
        return;
      }

      const overlap = faceOverlapShare(thing, sample.width, sample.height, source.width, source.height, faces);
      let isSkin = false;
      let leaveAlone: Uint8Array | null = null;
      if (overlap > 0.004 && overlap < 0.35) {
        // The outline holds a person: only what they wear at the click changes, never skin or hair.
        const look = peopleLookAt(thing, sample.width);
        const clothes = clothesAt(sample, thing, samplePoint, look, await readPeople(sample, look, signal));
        if (signal.aborted) return;
        if (clothes) {
          leaveAlone = Uint8Array.from(thing, (v, i) => (v >= 0.5 && clothes[i]! < 0.05 ? 1 : 0));
          thing = clothes;
        } else isSkin = true;
      }
      if (isSkin || overlap >= 0.35) {
        setFindingPoint(null);
        setNote(COPY.faceRefused);
        return;
      }

      // If the found object mostly overlaps an existing quieted thing, select that chip instead of duplicating it.
      const duplicate = itemsRef.current.find((prev) => maskOverlapShare(thing, prev.sampleMask) > 0.5);
      if (duplicate) {
        setActiveId(duplicate.id);
        setFindingPoint(null);
        setNote(null);
        return;
      }

      // Build excludeMask (previously quieted items + faces) so they never pollute the ring or double-apply.
      const excludeMask = new Uint8Array(sample.width * sample.height);
      const priorMask = new Uint8Array(sample.width * sample.height);
      for (const prev of itemsRef.current) {
        for (let i = 0; i < prev.sampleMask.length; i += 1) {
          if (prev.sampleMask[i]! >= 0.5) { excludeMask[i] = 1; priorMask[i] = 1; }
        }
      }
      if (leaveAlone) for (let i = 0; i < leaveAlone.length; i += 1) if (leaveAlone[i]) { excludeMask[i] = 1; priorMask[i] = 1; }
      if (faces.length > 0) {
        for (let y = 0; y < sample.height; y += 1) {
          const dy = ((y + 0.5) * source.height) / sample.height;
          const row = y * sample.width;
          for (let x = 0; x < sample.width; x += 1) {
            if (isPointOnFace({ x: ((x + 0.5) * source.width) / sample.width, y: dy }, faces)) excludeMask[row + x] = 1;
          }
        }
      }

      // Subtract prior items from the new thing so overlapping boundaries never double-apply.
      const cleanThing = thing.slice();
      for (let i = 0; i < cleanThing.length; i += 1) if (priorMask[i]) cleanThing[i] = 0;

      const analysis = measureQuietThing(sample, cleanThing, excludeMask);
      if (!analysis) {
        setFindingPoint(null);
        setNote(COPY.nothing);
        return;
      }

      const rimExpanded = expandColorRimMask(sample, cleanThing, analysis, excludeMask);
      const seedAlpha8 = Uint8Array.from(rimExpanded, (v, i) => (leaveAlone?.[i] ? SPARED : priorMask[i] ? 0 : Math.round(Math.max(0, Math.min(1, v)) * 255)));
      const previewAlpha8 = finishQuietMask({
        width: sample.width, height: sample.height, rgba: bytesOf(sample), seed: seedAlpha8,
        seedRgba: bytesOf(sample), seedWidth: sample.width, seedHeight: sample.height,
        faces: packFaces(faces, sample.width / source.width, sample.height / source.height),
      });

      const nextId = createId('quiet-item');
      const nextItem: QuietedThing = {
        id: nextId,
        previewLayerId: createQuietLayerId('quiet'),
        name: nameForThing(analysis.thingHex, itemsRef.current),
        analysis,
        sampleMask: cleanThing,
        seedAlpha8,
        previewAlpha8,
        quietness: analysis.defaultQuiet,
      };
      setItems((current) => [...current, nextItem]);
      setActiveId(nextId);
      setFindingPoint(null);
      setNote(null);
    } catch {
      if (!signal.aborted) {
        setFindingPoint(null);
        setNote(COPY.unavailable);
      }
    }
  }, [prepared, trouble, keeping, clearPreview]);

  const handleStopFinding = () => {
    clickAbortRef.current?.abort();
    clickAbortRef.current = null;
    setFindingPoint(null);
    setShowSlowProgress(false);
  };

  const handleRemoveItem = (id: string) => {
    if (keeping) return;
    const next = items.filter((item) => item.id !== id);
    if (next.length === items.length) return;
    setShowsBefore(false);
    setItems(next);
    if (activeId === id) setActiveId(next.at(-1)?.id ?? null);
  };

  const handleClose = () => {
    previewGenRef.current += 1;
    clickAbortRef.current?.abort();
    keepAbortRef.current?.abort();
    keepAbortRef.current = null;
    setKeeping(false);
    clearPreview();
    askForModel(null);
    closeQuietThing();
  };

  const handleKeep = async () => {
    if (!prepared || !hasVisibleEffect || keeping) return;
    const storeAtStart = useEditorStore.getState();
    if (storeAtStart.document !== prepared.source) {
      previewGenRef.current += 1;
      clearPreview();
      setPrepared(null);
      setTrouble(COPY.changed);
      return;
    }

    const activeItems = items.filter((item) => item.quietness > 0);
    if (activeItems.length === 0) return;

    const abort = new AbortController();
    keepAbortRef.current = abort;
    setKeeping(true);

    try {
      const { source, bare, sample } = prepared;
      const faces = await prepared.faces;
      if (abort.signal.aborted) return;
      const port = shopReadyPort();
      const full = await port?.renderer()?.readCompositeRegionPixelsSrgbAsync(bare, { x: 0, y: 0, w: source.width, h: source.height }, abort.signal);
      port?.markDirty();
      if (abort.signal.aborted) return;
      const masks = await runMaskWorker({
        width: source.width, height: source.height, rgba: full ? bytesOf(full) : null,
        seeds: activeItems.map((item) => item.seedAlpha8), seedRgba: bytesOf(sample), seedWidth: sample.width, seedHeight: sample.height,
        faces: packFaces(faces),
      }, abort.signal);
      if (abort.signal.aborted) return;

      const store = useEditorStore.getState();
      if (store.document !== source) {
        previewGenRef.current += 1;
        clearPreview();
        setPrepared(null);
        setTrouble(COPY.changed);
        return;
      }

      const plan = buildQuietThingPlan(
        source,
        activeItems.map((item, i) => ({
          layerId: createQuietLayerId('quiet'),
          name: item.name,
          analysis: item.analysis,
          quietness: item.quietness,
          alpha8: masks[i]!,
        })),
      );
      if (plan.masks.length === 0) return;
      for (const mask of plan.masks) {
        if (!transientLayerIdIsUncommitted(source, mask.layerId)) {
          setTrouble(COPY.unavailable);
          return;
        }
      }

      const memoryBytes = plan.masks.reduce((sum, m) => sum + m.alpha8.byteLength, 0);
      const admission = admitQuietThingKeep({
        beforeDocument: source,
        plan,
        historyBytes: store.history.estimatedMemoryBytes,
        history: store.history,
      });
      if (!admission.admitted) {
        setTrouble(admission.refusal.message);
        return;
      }

      // Release transient preview BEFORE installing durable full-res masks.
      previewGenRef.current += 1;
      clearPreview();

      const bridge = useEditorStore.getState().resourceBridge;
      if (!bridge) { setTrouble(COPY.unavailable); return; }

      const installedIds = await installFullMasksAsync(bridge, plan.after, plan.masks, abort.signal);
      if (!installedIds) {
        if (!abort.signal.aborted) setTrouble(COPY.unavailable);
        return;
      }
      if (abort.signal.aborted || useEditorStore.getState().document !== source || useEditorStore.getState().resourceBridge !== bridge) {
        disposeLayers(bridge, installedIds);
        if (!abort.signal.aborted) setTrouble(COPY.changed);
        return;
      }

      const { redo, undo, backupIds } = buildMaskUndoRedo(plan.after, plan.masks);
      const witness = useEditorStore.getState().commitCompletedDocumentResourceCommand(
        COPY.title,
        source,
        plan.after,
        redo,
        undo,
        backupIds,
        memoryBytes,
        plan.lastLayerId ? { selectedLayerIdsAfter: [plan.lastLayerId] } : undefined,
      );
      if (!witness) {
        disposeLayers(bridge, installedIds);
        setPrepared(null);
        setTrouble(COPY.changed);
        return;
      }
      shopReadyPort()?.markDirty();
      closeQuietThing();
    } catch {
      if (!abort.signal.aborted) setTrouble(COPY.unavailable);
    } finally {
      if (keepAbortRef.current === abort) keepAbortRef.current = null;
      setKeeping(false);
    }
  };

  const isBusy = (!prepared && !trouble) || findingPoint !== null || keeping;
  const canKeep = Boolean(prepared && hasVisibleEffect && (previewShown || showsBefore) && !trouble && !findingPoint && !keeping);
  const sliderValue = activeItem?.quietness ?? DEFAULT_SLIDER;
  const sliderStart = activeItem?.analysis.defaultQuiet ?? DEFAULT_SLIDER;

  const statusLine = asking ? null
    : keeping ? COPY.keeping
    : !prepared && !trouble ? COPY.preparing
    : findingPoint ? COPY.finding
    : note ?? (items.length > 0 ? COPY.clickMore : COPY.clickPrompt);

  return (
    <>
      <QuietClickOverlay
        disabled={!prepared || Boolean(trouble) || findingPoint !== null || keeping}
        findingPoint={findingPoint}
        onClickPhoto={(pt) => { void handlePhotoClick(pt); }}
      />
      <Dialog
        footer={
          <PhotoSheetFooter
            canKeep={canKeep}
            copy={COPY}
            onBefore={setShowsBefore}
            onCancel={handleClose}
            onKeep={() => { void handleKeep(); }}
            showsBefore={showsBefore}
          />
        }
        icon={EyeOff}
        initialFocusRef={sliderRef}
        onOpenChange={(next) => { if (!next) handleClose(); }}
        open
        overlayClassName={`${PHOTO_SHEET_OVERLAY_CLASS} cursor-crosshair`}
        subtitle={COPY.subtitle}
        surfaceStyle={sheetStyle}
        surfaceWidthClass="w-[min(372px,calc(100vw-24px))]"
        title={COPY.title}
        tone="tool"
      >
        <div aria-busy={isBusy} className="flex flex-col gap-4" data-quiet-thing-sheet="true">
          {/* The finder's question sits in the sheet: over the photo this sheet's backdrop would take every press on it. */}
          <div className="empty:hidden [&>*]:!static [&>*]:!w-full [&>*]:!max-w-none [&>*]:!translate-x-0" ref={questionSeatRef} />
          {statusLine ? (
            <div className="flex items-center justify-between gap-2 text-[12px] leading-4 text-secondary" data-quiet-thing-status="" role="status">
              <p className="flex items-center gap-2">
                {isBusy ? <BusyMark size={14} /> : null}
                <span>{statusLine}</span>
              </p>
              {showSlowProgress && findingPoint ? (
                <button className={BUTTON_GHOST} onClick={handleStopFinding} type="button">{COPY.stop}</button>
              ) : null}
            </div>
          ) : null}

          <PhotoSheetSlider
            isOff={!activeItem || Boolean(trouble) || keeping}
            label={COPY.howQuiet}
            note=""
            onChange={(next) => {
              if (!activeItem) return;
              setShowsBefore(false);
              setItems((current) => current.map((item) => (item.id === activeItem.id ? { ...item, quietness: next } : item)));
            }}
            onNotice={setClampNotice}
            start={sliderStart}
            thumbRef={sliderRef}
            value={sliderValue}
            waiting={COPY.clickPrompt}
          />

          {items.length > 0 ? (
            <div className="flex flex-wrap gap-1.5" data-quiet-thing-list="">
              {items.map((item) => {
                const selected = item.id === activeItem?.id;
                return (
                  <div
                    className={
                      'inline-flex items-center gap-1 rounded bg-control-fill pl-2 pr-1 text-[12px] leading-6 '
                      + (selected ? 'ring-1 ring-[var(--door)] text-primary' : 'text-secondary')
                    }
                    key={item.id}
                  >
                    <button className="focus-ring rounded text-left" {...busyRefusal(keeping, () => setActiveId(item.id))} type="button">
                      {item.name}
                    </button>
                    <button
                      aria-label={`${COPY.remove} ${item.name}`}
                      className="focus-ring inline-flex h-4 w-4 items-center justify-center rounded text-secondary hover:bg-button-fill hover:text-primary"
                      {...busyRefusal(keeping, () => handleRemoveItem(item.id))}
                      type="button"
                    >
                      <X aria-hidden="true" className="h-3 w-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          ) : null}

          <ClampNotice text={heldClampText(clampNotice, { [COPY.howQuiet]: sliderValue })} />
          <PhotoSheetTrouble
            copy={COPY}
            onCompareOff={() => { setTrouble(null); setPreviewRetry((c) => c + 1); }}
            trouble={trouble}
          />
        </div>
      </Dialog>
    </>
  );
}

export function QuietThingDialog() {
  const open = useQuietThingDialog((state) => state.open);
  return open ? <QuietThingSheet /> : null;
}
