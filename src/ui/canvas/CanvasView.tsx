import { useCallback, useEffect, useRef, useState, type PointerEvent, type WheelEvent } from 'react';

import { FilePlus2, FolderOpen, Maximize2, Sparkles } from 'lucide-react';

import { Compositor } from '@/engine/Compositor';
import { createDocument, replaceLayers, updateLayer, type Document as EditorDocument } from '@/model/Document';
import { createId, createRasterLayer, type Layer } from '@/model/Layer';
import {
  featherSelection,
  createSelectionFromMask,
  rasterizeEllipse,
  rasterizePolygon,
  rasterizeRectangle,
  type PointShape,
  type RectShape,
  type Selection,
} from '@/model/Selection';
import { createSampleDocument } from '@/lib/image/sample';
import { decodeToDocument, decodeToLayer, isSupportedImageFile } from '@/lib/image/open';
import { useEditorStore, type CursorPosition, type LayerThumbnail } from '@/state/editorStore';
import { Dialog, IconButton, Tooltip } from '@/ui/primitives';
import { byteRgbaToHex, hexToRgba, lumaSrgb, rgbaToHex, rgbaToLinearTuple, type RgbaColor } from '@/lib/color';
import { isEditableTarget } from '@/lib/keymap';
import { beginBrushStroke, coverageToTextureBytes, extendBrushStroke, type BrushStroke } from '@/tools/paint/brush';
import { createGradientPixels, type GradientLine } from '@/tools/paint/gradient';
import { fuzzySelect, selectByColor, type PixelBuffer } from '@/tools/select/fuzzy';
import { copyImageBlobToClipboard, downloadBlob, encodePixelsToBlob, exportExtension, imageDataToMask, decodeBlobToImageData, uint8ArrayToArrayBuffer } from '@/lib/export/encode';
import { checkedRgba8BufferByteLength } from '@/lib/dimensions';
import {
  createGimpshopArchive,
  isGimpshopProjectFile,
  parseGimpshopProject,
  projectAssetBlob,
  projectDownloadName,
  sanitizeFileName,
} from '@/lib/project/gimpshop';
import { useCanvasActionsRegistry, type ExportRequest, type NewDocumentRequest, type SizeRequest, type ToastTone } from './CanvasActionsContext';

interface LocalPoint {
  x: number;
  y: number;
}

interface PanState {
  pointerId: number;
  startX: number;
  startY: number;
  panX: number;
  panY: number;
}

interface StrokeSession {
  pointerId: number;
  layerId: string;
  targetKind: 'layer' | 'mask';
  width: number;
  height: number;
  backupId: string;
  stroke: BrushStroke;
}

interface MoveSession {
  pointerId: number;
  before: EditorDocument;
  layerId: string;
  start: LocalPoint;
  offset: LocalPoint;
}

interface RectInteraction {
  type: 'marquee' | 'crop';
  start: LocalPoint;
  current: LocalPoint;
  rect: RectShape;
}

interface TransformInteraction {
  type: 'transform';
  mode: 'scale' | 'rotate';
  layerId: string;
  before: EditorDocument;
  start: LocalPoint;
  current: LocalPoint;
  rect: RectShape;
  startRotation: number;
  rotation: number;
}

interface LassoInteraction {
  type: 'lasso';
  mode: 'freehand' | 'polygon';
  points: PointShape[];
  preview?: PointShape;
}

interface GradientInteraction {
  type: 'gradient';
  start: LocalPoint;
  current: LocalPoint;
}

type CanvasInteraction = RectInteraction | TransformInteraction | LassoInteraction | GradientInteraction | null;
type FilePickerMode = 'open' | 'place';

interface ConfirmDiscardState {
  resolve: (confirmed: boolean) => void;
}

interface ToastMessage {
  id: number;
  message: string;
  tone: ToastTone;
}

interface DrawableTarget {
  layer: Layer;
  kind: 'layer' | 'mask';
  width: number;
  height: number;
  offset: LocalPoint;
}

interface LoadedProjectMask {
  width: number;
  height: number;
  data: Float32Array;
}

interface LoadedProjectLayer {
  layer: Layer;
  bitmap: ImageBitmap | null;
  mask: LoadedProjectMask | null;
}

function firstImageFile(fileList: FileList | File[]): File | null {
  return Array.from(fileList).find(isSupportedImageFile) ?? null;
}

function firstOpenableFile(fileList: FileList | File[]): File | null {
  return Array.from(fileList).find((file) => isGimpshopProjectFile(file) || isSupportedImageFile(file)) ?? null;
}

function closeLoadedProjectLayers(layers: LoadedProjectLayer[]): void {
  for (const layer of layers) {
    layer.bitmap?.close();
  }
}

function activeRasterLayer(document: EditorDocument | null): Layer | null {
  const layer = document?.layers.find((candidate) => candidate.id === document.activeLayerId) ?? null;
  return layer?.type === 'raster' && !layer.locked ? layer : null;
}

function normalizedRect(a: LocalPoint, b: LocalPoint, shiftKey: boolean, altKey: boolean): RectShape {
  let x0 = a.x;
  let y0 = a.y;
  let x1 = b.x;
  let y1 = b.y;

  if (shiftKey) {
    const size = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
    x1 = x0 + Math.sign(x1 - x0 || 1) * size;
    y1 = y0 + Math.sign(y1 - y0 || 1) * size;
  }

  if (altKey) {
    x0 = a.x - (x1 - a.x);
    y0 = a.y - (y1 - a.y);
  }

  const x = Math.min(x0, x1);
  const y = Math.min(y0, y1);
  return {
    x,
    y,
    w: Math.abs(x1 - x0),
    h: Math.abs(y1 - y0),
  };
}

function layerRect(layer: Layer): RectShape {
  return {
    x: layer.offset.x,
    y: layer.offset.y,
    w: layer.size.w,
    h: layer.size.h,
  };
}

function rectCenter(rect: RectShape): LocalPoint {
  return {
    x: rect.x + rect.w * 0.5,
    y: rect.y + rect.h * 0.5,
  };
}

function rotateAround(point: LocalPoint, center: LocalPoint, angle: number): LocalPoint {
  const s = Math.sin(angle);
  const c = Math.cos(angle);
  const x = point.x - center.x;
  const y = point.y - center.y;

  return {
    x: center.x + c * x - s * y,
    y: center.y + s * x + c * y,
  };
}

function rotatedRectCorners(rect: RectShape, rotation: number): LocalPoint[] {
  const center = rectCenter(rect);
  return [
    rotateAround({ x: rect.x, y: rect.y }, center, rotation),
    rotateAround({ x: rect.x + rect.w, y: rect.y }, center, rotation),
    rotateAround({ x: rect.x + rect.w, y: rect.y + rect.h }, center, rotation),
    rotateAround({ x: rect.x, y: rect.y + rect.h }, center, rotation),
  ];
}

function pointInTransformedRect(point: LocalPoint, rect: RectShape, rotation: number): boolean {
  const center = rectCenter(rect);
  const local = rotateAround(point, center, -rotation);
  return local.x >= rect.x && local.y >= rect.y && local.x <= rect.x + rect.w && local.y <= rect.y + rect.h;
}

function rotateHandlePoints(rect: RectShape, rotation: number, zoom: number): LocalPoint[] {
  const center = rectCenter(rect);
  const distance = 24 / Math.max(zoom, 0.001);

  return rotatedRectCorners(rect, rotation).map((corner) => {
    const dx = corner.x - center.x;
    const dy = corner.y - center.y;
    const length = Math.max(1e-6, Math.hypot(dx, dy));

    return {
      x: corner.x + (dx / length) * distance,
      y: corner.y + (dy / length) * distance,
    };
  });
}

function shouldRotateTransform(layer: Layer, point: LocalPoint, zoom: number): boolean {
  const rect = layerRect(layer);
  const rotation = layer.rotation;
  const hitRadius = 12 / Math.max(zoom, 0.001);
  const cornerRadius = 44 / Math.max(zoom, 0.001);

  if (rotateHandlePoints(rect, rotation, zoom).some((handle) => Math.hypot(point.x - handle.x, point.y - handle.y) <= hitRadius)) {
    return true;
  }

  return !pointInTransformedRect(point, rect, rotation) &&
    rotatedRectCorners(rect, rotation).some((corner) => Math.hypot(point.x - corner.x, point.y - corner.y) <= cornerRadius);
}

function snappedRotation(angle: number, shiftKey: boolean): number {
  if (!shiftKey) {
    return angle;
  }

  const step = Math.PI / 12;
  return Math.round(angle / step) * step;
}

function clampRectToDocument(rect: RectShape, document: EditorDocument): RectShape {
  const x0 = Math.max(0, Math.min(document.width, rect.x));
  const y0 = Math.max(0, Math.min(document.height, rect.y));
  const x1 = Math.max(0, Math.min(document.width, rect.x + rect.w));
  const y1 = Math.max(0, Math.min(document.height, rect.y + rect.h));

  return {
    x: Math.min(x0, x1),
    y: Math.min(y0, y1),
    w: Math.abs(x1 - x0),
    h: Math.abs(y1 - y0),
  };
}

function rectHasArea(rect: RectShape): boolean {
  return rect.w >= 1 && rect.h >= 1;
}

function selectionValue(selection: Selection | null, x: number, y: number): number {
  if (!selection) {
    return 1;
  }

  const ix = Math.floor(x);
  const iy = Math.floor(y);

  if (ix < 0 || iy < 0 || ix >= selection.width || iy >= selection.height) {
    return 0;
  }

  return selection.data[iy * selection.width + ix] ?? 0;
}

function coverageFromSelection(
  target: DrawableTarget,
  region: Selection,
  documentSelection: Selection | null,
  regionIsDocumentSized: boolean,
): Uint8Array {
  const data = new Float32Array(target.width * target.height);

  for (let y = 0; y < target.height; y += 1) {
    for (let x = 0; x < target.width; x += 1) {
      const docX = target.offset.x + x;
      const docY = target.offset.y + y;
      const regionValue = regionIsDocumentSized
        ? selectionValue(region, docX, docY)
        : selectionValue(region, x, y);
      data[y * target.width + x] = regionValue * selectionValue(documentSelection, docX, docY);
    }
  }

  return coverageToTextureBytes(data);
}

function updateLayerOffset(document: EditorDocument, layerId: string, offset: LocalPoint): EditorDocument {
  return updateLayer(document, layerId, (layer) => ({ ...layer, offset }));
}

function layerSelectionToDocument(document: EditorDocument, layer: Layer, selection: Selection): Selection {
  const data = new Float32Array(document.width * document.height);

  for (let y = 0; y < selection.height; y += 1) {
    const docY = Math.floor(layer.offset.y + y);

    if (docY < 0 || docY >= document.height) {
      continue;
    }

    for (let x = 0; x < selection.width; x += 1) {
      const docX = Math.floor(layer.offset.x + x);

      if (docX < 0 || docX >= document.width) {
        continue;
      }

      data[docY * document.width + docX] = selection.data[y * selection.width + x] ?? 0;
    }
  }

  return createSelectionFromMask(document.width, document.height, data, selection.feather);
}

function drawMarchingAnts(
  context: CanvasRenderingContext2D,
  selection: Selection,
  viewport: { zoom: number; panX: number; panY: number },
  phase: number,
): void {
  const drawSegments = (strokeStyle: string, offset: number) => {
    context.save();
    context.strokeStyle = strokeStyle;
    context.lineWidth = 1;
    context.setLineDash([4, 4]);
    context.lineDashOffset = -phase + offset;
    context.beginPath();

    for (let y = 0; y < selection.height; y += 1) {
      for (let x = 0; x < selection.width; x += 1) {
        const value = (selection.data[y * selection.width + x] ?? 0) >= 0.5;
        const right = x + 1 < selection.width ? (selection.data[y * selection.width + x + 1] ?? 0) >= 0.5 : false;
        const down = y + 1 < selection.height ? (selection.data[(y + 1) * selection.width + x] ?? 0) >= 0.5 : false;
        const sx = viewport.panX + x * viewport.zoom;
        const sy = viewport.panY + y * viewport.zoom;

        if (value !== right) {
          const px = sx + viewport.zoom;
          context.moveTo(px, sy);
          context.lineTo(px, sy + viewport.zoom);
        }

        if (value !== down) {
          const py = sy + viewport.zoom;
          context.moveTo(sx, py);
          context.lineTo(sx + viewport.zoom, py);
        }
      }
    }

    context.stroke();
    context.restore();
  };

  drawSegments('rgba(0,0,0,0.9)', 0);
  drawSegments('rgba(255,255,255,0.95)', 4);
}

export function CanvasView() {
  const containerRef = useRef<HTMLElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const filePickerModeRef = useRef<FilePickerMode>('open');
  const compositorRef = useRef<Compositor | null>(null);
  const panRef = useRef<PanState | null>(null);
  const strokeRef = useRef<StrokeSession | null>(null);
  const moveRef = useRef<MoveSession | null>(null);
  const commitCropRef = useRef<((rect: RectShape) => void) | null>(null);
  const brushCursorRef = useRef<LocalPoint | null>(null);
  const lastCursorRef = useRef<CursorPosition | null>(null);
  const spacePressedRef = useRef(false);
  const zoomReadoutTimeoutRef = useRef<number | null>(null);
  const toastIdRef = useRef(0);
  const dirtyRef = useRef(true);
  const renderHaltedRef = useRef(false);
  const latestRef = useRef({
    document: useEditorStore.getState().document,
    viewport: useEditorStore.getState().viewport,
    canvasSize: useEditorStore.getState().canvasSize,
  });
  const setCanvasActions = useCanvasActionsRegistry().setActions;
  const document = useEditorStore((state) => state.document);
  const dirty = useEditorStore((state) => state.dirty);
  const viewport = useEditorStore((state) => state.viewport);
  const canvasSize = useEditorStore((state) => state.canvasSize);
  const activeTool = useEditorStore((state) => state.activeTool);
  const showRulers = useEditorStore((state) => state.showRulers);
  const setDocument = useEditorStore((state) => state.setDocument);
  const markDocumentSaved = useEditorStore((state) => state.markDocumentSaved);
  const rememberRecentFile = useEditorStore((state) => state.rememberRecentFile);
  const setViewport = useEditorStore((state) => state.setViewport);
  const zoomAtPoint = useEditorStore((state) => state.zoomAtPoint);
  const fitToWindow = useEditorStore((state) => state.fitToWindow);
  const actualSize = useEditorStore((state) => state.actualSize);
  const resizeCanvasInStore = useEditorStore((state) => state.resizeCanvas);
  const setCanvasSize = useEditorStore((state) => state.setCanvasSize);
  const setCursor = useEditorStore((state) => state.setCursor);
  const setResourceBridge = useEditorStore((state) => state.setResourceBridge);
  const setLayerThumbnails = useEditorStore((state) => state.setLayerThumbnails);
  const activeEditTarget = useEditorStore((state) => state.activeEditTarget);
  const toolOptions = useEditorStore((state) => state.toolOptions);
  const foregroundColor = useEditorStore((state) => state.foregroundColor);
  const backgroundColor = useEditorStore((state) => state.backgroundColor);
  const setForegroundColor = useEditorStore((state) => state.setForegroundColor);
  const setBackgroundColor = useEditorStore((state) => state.setBackgroundColor);
  const applySelection = useEditorStore((state) => state.applySelection);
  const previewDocument = useEditorStore((state) => state.previewDocument);
  const commitDocumentChange = useEditorStore((state) => state.commitDocumentChange);
  const commitCompletedResourceCommand = useEditorStore((state) => state.commitCompletedResourceCommand);
  const commitCompletedDocumentResourceCommand = useEditorStore((state) => state.commitCompletedDocumentResourceCommand);
  const markDocumentDirty = useEditorStore((state) => state.markDocumentDirty);
  const [interaction, setInteraction] = useState<CanvasInteraction>(null);
  const [dragActive, setDragActive] = useState(false);
  const [isPanning, setIsPanning] = useState(false);
  const [spacePanning, setSpacePanning] = useState(false);
  const [zoomReadout, setZoomReadout] = useState<number | null>(null);
  const [engineError, setEngineError] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [confirmDiscard, setConfirmDiscard] = useState<ConfirmDiscardState | null>(null);

  useEffect(() => {
    latestRef.current = { document, viewport, canvasSize };
    dirtyRef.current = true;
  }, [document, viewport, canvasSize]);

  useEffect(() => {
    const titleName = document?.name ?? 'GIMPshop Web';
    window.document.title = document ? `${titleName}${dirty ? '*' : ''} — GIMPshop Web` : 'GIMPshop Web';
  }, [dirty, document]);

  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!useEditorStore.getState().dirty) {
        return;
      }

      event.preventDefault();
      event.returnValue = '';
    };

    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;

    if (!canvas) {
      return undefined;
    }

    const handleContextLost = (event: Event) => {
      event.preventDefault();
      renderHaltedRef.current = true;
      dirtyRef.current = false;
      compositorRef.current = null;
      setResourceBridge(null);
      setEngineError('WebGL context was lost. Reload the page or reopen the document to continue editing.');
    };
    const handleContextRestored = () => {
      renderHaltedRef.current = true;
      setEngineError('WebGL context was restored, but layer GPU resources need to be rebuilt. Reopen the document to continue editing.');
    };

    canvas.addEventListener('webglcontextlost', handleContextLost);
    canvas.addEventListener('webglcontextrestored', handleContextRestored);

    try {
      const compositor = new Compositor(canvas);
      renderHaltedRef.current = false;
      compositorRef.current = compositor;
      setEngineError(null);
      setResourceBridge({
        createLayer: (layer, fill) => compositor.createLayerTexture(layer, fill),
        duplicateLayer: (sourceId, layer) => compositor.duplicateLayerTexture(sourceId, layer),
        disposeLayer: (layerId) => compositor.disposeLayerResource(layerId),
        disposeBackup: (backupId) => compositor.disposeBackupResource(backupId),
        flipLayer: (layerId, horizontal, vertical) => compositor.flipLayerResources(layerId, horizontal, vertical),
        rotateLayer: (layerId, clockwise) => compositor.rotateLayerResources(layerId, clockwise),
        clearLayer: (layerId) => compositor.clearLayer(layerId, [0, 0, 0, 0]),
        createMask: (layer, fill) => compositor.createMask(layer, fill),
        deleteMask: (layerId) => compositor.deleteMaskResource(layerId),
        copyLayer: (sourceId, targetId) => compositor.copyLayerTexture(sourceId, targetId),
        restoreLayer: (sourceId, targetId) => compositor.restoreLayerTexture(sourceId, targetId),
        replaceLayer: (sourceId, targetId) => compositor.replaceLayerTexture(sourceId, targetId),
        copyMask: (layerId, targetId) => compositor.copyMaskTexture(layerId, targetId),
        restoreMask: (sourceId, layerId) => compositor.restoreMaskTexture(sourceId, layerId),
        replaceMask: (sourceId, layerId) => compositor.replaceMaskTexture(sourceId, layerId),
        uploadMask: (layerId, width, height, data) => compositor.resources.uploadMaskData(layerId, width, height, data),
        applyMask: (layerId) => compositor.applyMaskToLayer(layerId),
        applyCoverage: (layerId, kind, width, height, coverage, color, opacity, erase) =>
          compositor.applyCoverageToDrawable(layerId, kind, width, height, coverage, color, opacity, erase),
        applyImage: (layerId, kind, width, height, pixels, opacity) =>
          compositor.applyImageToDrawable(layerId, kind, width, height, pixels, opacity),
        resampleDrawable: (layerId, kind, sourceRect, nextWidth, nextHeight) =>
          compositor.resampleDrawableToLayer(layerId, kind, sourceRect, nextWidth, nextHeight),
        invalidateEffectCache: (nodeId) => compositor.invalidateEffectCache(nodeId),
        invalidateEffectCaches: (nodeIds) => compositor.invalidateEffectCaches(nodeIds),
        captureHistogram: (layer) => compositor.captureLayerHistogram(layer),
      });
    } catch (error) {
      renderHaltedRef.current = true;
      setEngineError(error instanceof Error ? error.message : 'Unable to initialize WebGL2.');
    }

    return () => {
      canvas.removeEventListener('webglcontextlost', handleContextLost);
      canvas.removeEventListener('webglcontextrestored', handleContextRestored);
      setResourceBridge(null);
      compositorRef.current?.dispose();
      compositorRef.current = null;
    };
  }, [setResourceBridge]);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    const overlay = overlayRef.current;

    if (!container || !canvas || !overlay) {
      return undefined;
    }

    const resize = () => {
      const rect = container.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const width = Math.max(1, rect.width);
      const height = Math.max(1, rect.height);
      const pixelWidth = Math.max(1, Math.round(width * dpr));
      const pixelHeight = Math.max(1, Math.round(height * dpr));

      if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
        canvas.width = pixelWidth;
        canvas.height = pixelHeight;
      }

      if (overlay.width !== pixelWidth || overlay.height !== pixelHeight) {
        overlay.width = pixelWidth;
        overlay.height = pixelHeight;
      }

      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      overlay.style.width = canvas.style.width;
      overlay.style.height = canvas.style.height;
      setCanvasSize({ width, height, dpr });
      dirtyRef.current = true;
    };

    const observer = new ResizeObserver(resize);
    observer.observe(container);
    resize();
    window.addEventListener('resize', resize);

    return () => {
      observer.disconnect();
      window.removeEventListener('resize', resize);
    };
  }, [setCanvasSize]);

  useEffect(() => {
    let frame = 0;

    const render = () => {
      const compositor = compositorRef.current;

      if (compositor && dirtyRef.current && !renderHaltedRef.current && !compositor.isContextLost()) {
        const latest = latestRef.current;

        try {
          if (latest.document) {
            compositor.render(latest.document, latest.viewport, latest.canvasSize);
          } else {
            compositor.clear(latest.canvasSize);
          }

          dirtyRef.current = false;
        } catch (error) {
          renderHaltedRef.current = true;
          setEngineError(error instanceof Error ? error.message : 'Rendering failed.');
        }
      }

      frame = window.requestAnimationFrame(render);
    };

    frame = window.requestAnimationFrame(render);

    return () => window.cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    let frame = 0;
    const overlay = overlayRef.current;
    const context = overlay?.getContext('2d');

    if (!overlay || !context) {
      return undefined;
    }

    const toScreen = (point: LocalPoint): LocalPoint => ({
      x: viewport.panX + point.x * viewport.zoom,
      y: viewport.panY + point.y * viewport.zoom,
    });

    const drawRect = (rect: RectShape, accent = '#3b82f6') => {
      const a = toScreen({ x: rect.x, y: rect.y });
      const w = rect.w * viewport.zoom;
      const h = rect.h * viewport.zoom;
      context.strokeStyle = accent;
      context.lineWidth = 1;
      context.setLineDash([]);
      context.strokeRect(a.x, a.y, w, h);

      for (const handle of [
        [a.x, a.y],
        [a.x + w / 2, a.y],
        [a.x + w, a.y],
        [a.x, a.y + h / 2],
        [a.x + w, a.y + h / 2],
        [a.x, a.y + h],
        [a.x + w / 2, a.y + h],
        [a.x + w, a.y + h],
      ] as const) {
        context.fillStyle = '#1f1f22';
        context.strokeStyle = accent;
        context.fillRect(handle[0] - 4, handle[1] - 4, 8, 8);
        context.strokeRect(handle[0] - 4, handle[1] - 4, 8, 8);
      }
    };

    const drawTransformedRect = (rect: RectShape, rotation: number, accent = '#5a98ff') => {
      const corners = rotatedRectCorners(rect, rotation).map(toScreen);
      const first = corners[0];

      if (!first) {
        return;
      }

      context.strokeStyle = accent;
      context.lineWidth = 1;
      context.setLineDash([]);
      context.beginPath();
      context.moveTo(first.x, first.y);

      for (let index = 1; index < corners.length; index += 1) {
        const corner = corners[index];

        if (corner) {
          context.lineTo(corner.x, corner.y);
        }
      }

      context.closePath();
      context.stroke();

      for (const corner of corners) {
        context.fillStyle = '#1f1f22';
        context.strokeStyle = accent;
        context.fillRect(corner.x - 4, corner.y - 4, 8, 8);
        context.strokeRect(corner.x - 4, corner.y - 4, 8, 8);
      }

      for (const handle of rotateHandlePoints(rect, rotation, viewport.zoom).map(toScreen)) {
        context.beginPath();
        context.arc(handle.x, handle.y, 4.5, 0, Math.PI * 2);
        context.fillStyle = '#1f1f22';
        context.strokeStyle = 'rgba(236,236,240,0.85)';
        context.fill();
        context.stroke();
      }
    };

    const draw = () => {
      context.setTransform(canvasSize.dpr, 0, 0, canvasSize.dpr, 0, 0);
      context.clearRect(0, 0, canvasSize.width, canvasSize.height);

      if (document?.selection?.bounds) {
        drawMarchingAnts(context, document.selection, viewport, performance.now() / 80);
      }

      if (interaction?.type === 'marquee') {
        drawRect(interaction.rect);
      } else if (interaction?.type === 'lasso') {
        context.setLineDash([]);
        context.strokeStyle = '#5a98ff';
        context.lineWidth = 1;
        context.beginPath();
        interaction.points.forEach((point, index) => {
          const screen = toScreen(point);

          if (index === 0) {
            context.moveTo(screen.x, screen.y);
          } else {
            context.lineTo(screen.x, screen.y);
          }
        });
        if (interaction.mode === 'polygon' && interaction.preview && interaction.points.length > 0) {
          const preview = toScreen(interaction.preview);
          context.lineTo(preview.x, preview.y);
        }
        context.stroke();

        if (interaction.mode === 'polygon') {
          context.fillStyle = '#1f1f22';
          context.strokeStyle = '#5a98ff';
          for (const point of interaction.points) {
            const screen = toScreen(point);
            context.fillRect(screen.x - 3, screen.y - 3, 6, 6);
            context.strokeRect(screen.x - 3, screen.y - 3, 6, 6);
          }
        }
      } else if (interaction?.type === 'gradient') {
        const start = toScreen(interaction.start);
        const end = toScreen(interaction.current);
        context.setLineDash([]);
        context.strokeStyle = '#5a98ff';
        context.lineWidth = 1;
        context.beginPath();
        context.moveTo(start.x, start.y);
        context.lineTo(end.x, end.y);
        context.stroke();
        context.fillStyle = '#3b82f6';
        context.fillRect(start.x - 3, start.y - 3, 6, 6);
        context.fillRect(end.x - 3, end.y - 3, 6, 6);
      } else if (interaction?.type === 'crop') {
        drawRect(interaction.rect, '#5a98ff');
        const a = toScreen({ x: interaction.rect.x, y: interaction.rect.y });
        const w = interaction.rect.w * viewport.zoom;
        const h = interaction.rect.h * viewport.zoom;
        context.strokeStyle = 'rgba(236,236,240,0.45)';
        context.beginPath();
        context.moveTo(a.x + w / 3, a.y);
        context.lineTo(a.x + w / 3, a.y + h);
        context.moveTo(a.x + (w * 2) / 3, a.y);
        context.lineTo(a.x + (w * 2) / 3, a.y + h);
        context.moveTo(a.x, a.y + h / 3);
        context.lineTo(a.x + w, a.y + h / 3);
        context.moveTo(a.x, a.y + (h * 2) / 3);
        context.lineTo(a.x + w, a.y + (h * 2) / 3);
        context.stroke();
      } else if (interaction?.type === 'transform') {
        drawTransformedRect(interaction.rect, interaction.rotation, '#5a98ff');
	      } else if (activeTool === 'transform' && document) {
	        const layer = activeRasterLayer(document);

	        if (layer) {
	          drawTransformedRect(layerRect(layer), layer.rotation, '#5a98ff');
	        }
	      }

	      if ((activeTool === 'brush' || activeTool === 'pencil' || activeTool === 'eraser') && brushCursorRef.current && document) {
	        const cursor = brushCursorRef.current;
	        const radius = Math.max(0.5, (toolOptions.brushSize * viewport.zoom) / 2);
	        context.setLineDash([]);
	        context.lineWidth = 1;
	        context.strokeStyle = activeTool === 'eraser' ? 'rgba(239,68,68,0.95)' : 'rgba(236,236,240,0.95)';
	        context.beginPath();
	        context.arc(cursor.x, cursor.y, radius, 0, Math.PI * 2);
	        context.stroke();
	        context.strokeStyle = 'rgba(0,0,0,0.7)';
	        context.beginPath();
	        context.arc(cursor.x, cursor.y, radius + 1, 0, Math.PI * 2);
	        context.stroke();
	      }

	      frame = window.requestAnimationFrame(draw);
	    };

    frame = window.requestAnimationFrame(draw);
    return () => window.cancelAnimationFrame(frame);
	  }, [activeTool, canvasSize.dpr, canvasSize.height, canvasSize.width, document, interaction, toolOptions.brushSize, viewport]);

  useEffect(() => {
    const compositor = compositorRef.current;

    if (!compositor || !document) {
      setLayerThumbnails({});
      return undefined;
    }

    const frame = window.requestAnimationFrame(() => {
      const thumbnails: Record<string, LayerThumbnail> = {};

      for (const layer of document.layers) {
        const layerThumb = layer.type === 'raster' ? compositor.captureLayerThumbnail(layer) : null;
        const maskThumb = layer.hasMask ? compositor.captureLayerThumbnail(layer, true) : null;
        thumbnails[layer.id] = {
          layer: layerThumb ?? undefined,
          mask: maskThumb ?? undefined,
        };
      }

      setLayerThumbnails(thumbnails);
    });

    return () => window.cancelAnimationFrame(frame);
  }, [document, setLayerThumbnails]);

  const showZoomReadout = useCallback((zoom: number) => {
    setZoomReadout(zoom);

    if (zoomReadoutTimeoutRef.current !== null) {
      window.clearTimeout(zoomReadoutTimeoutRef.current);
    }

    zoomReadoutTimeoutRef.current = window.setTimeout(() => setZoomReadout(null), 700);
  }, []);

  const showToast = useCallback((message: string, tone: ToastTone = 'info') => {
    toastIdRef.current += 1;
    const id = toastIdRef.current;
    setToasts((current) => [...current.slice(-3), { id, message, tone }]);
    window.setTimeout(() => {
      setToasts((current) => current.filter((toast) => toast.id !== id));
    }, tone === 'error' ? 5200 : 3600);
  }, []);

  const confirmDiscardIfNeeded = useCallback(async (): Promise<boolean> => {
    if (!useEditorStore.getState().dirty) {
      return true;
    }

    return new Promise<boolean>((resolve) => {
      setConfirmDiscard({ resolve });
    });
  }, []);

  const setLoadedDocument = useCallback(
    (nextDocument: NonNullable<typeof document>, options?: { dirty?: boolean; savedProjectName?: string | null }) => {
      setDocument(nextDocument, options);
      dirtyRef.current = true;
    },
    [setDocument],
  );

  const openImage = useCallback(
    async (file: File, mode: FilePickerMode = 'open') => {
      const compositor = compositorRef.current;

      if (!compositor || !isSupportedImageFile(file)) {
        return;
      }

      if (mode === 'open') {
        const confirmed = await confirmDiscardIfNeeded();

        if (!confirmed) {
          return;
        }

        const { document: nextDocument, warning } = await decodeToDocument(
          file,
          compositor.resources,
          (layerId, source) => {
            compositor.uploadImageToLayer(layerId, source);
          },
          { maxTextureSize: compositor.caps.maxTextureSize },
        );
        setLoadedDocument(nextDocument, { dirty: false, savedProjectName: null });
        rememberRecentFile(file.name, 'image');

        if (warning) {
          showToast(warning, 'info');
        }

        return;
      }

      const currentDocument = useEditorStore.getState().document;

      if (!currentDocument) {
        await openImage(file, 'open');
        return;
      }

      const { layer, warning } = await decodeToLayer(
        file,
        compositor.resources,
        (layerId, source) => {
          compositor.uploadImageToLayer(layerId, source);
        },
        {
          x: Math.round((currentDocument.width - Math.min(currentDocument.width, compositor.caps.maxTextureSize)) * 0.5),
          y: Math.round((currentDocument.height - Math.min(currentDocument.height, compositor.caps.maxTextureSize)) * 0.5),
        },
        { maxTextureSize: compositor.caps.maxTextureSize },
      );
      const activeIndex = currentDocument.layers.findIndex((candidate) => candidate.id === currentDocument.activeLayerId);
      const insertIndex = activeIndex >= 0 ? activeIndex + 1 : currentDocument.layers.length;
      const layers = [...currentDocument.layers];
      layers.splice(insertIndex, 0, {
        ...layer,
        offset: {
          x: Math.round((currentDocument.width - layer.size.w) * 0.5),
          y: Math.round((currentDocument.height - layer.size.h) * 0.5),
        },
      });
      commitDocumentChange('Place image', currentDocument, replaceLayers(currentDocument, layers, layer.id));
      rememberRecentFile(file.name, 'image');

      if (warning) {
        showToast(warning, 'info');
      }
    },
    [commitDocumentChange, confirmDiscardIfNeeded, rememberRecentFile, setLoadedDocument, showToast],
  );

  const openProject = useCallback(
    async (file: File) => {
      const compositor = compositorRef.current;

      if (!compositor) {
        return;
      }

      const confirmed = await confirmDiscardIfNeeded();

      if (!confirmed) {
        return;
      }

      const project = await parseGimpshopProject(file);
      const layerAssets = new Map(project.manifest.layers.map((layer) => [layer.id, layer]));
      const loadedLayers: LoadedProjectLayer[] = [];
      let selection: Selection | null = null;

      try {
        for (const layer of project.document.layers) {
          if (layer.type !== 'raster') {
            continue;
          }

          const manifestLayer = layerAssets.get(layer.id);
          const asset = manifestLayer?.rasterAsset;
          let bitmap = asset
            ? await createImageBitmap(projectAssetBlob(project, asset), {
                colorSpaceConversion: 'none',
                imageOrientation: 'from-image',
                premultiplyAlpha: 'none',
              })
            : null;

          try {
            const maskAsset = manifestLayer?.maskAsset;
            const maskImage = layer.hasMask && maskAsset
              ? await decodeBlobToImageData(projectAssetBlob(project, maskAsset))
              : null;

            loadedLayers.push({
              layer,
              bitmap,
              mask: maskImage
                ? {
                    width: maskImage.width,
                    height: maskImage.height,
                    data: imageDataToMask(maskImage),
                  }
                : null,
            });
            bitmap = null;
          } finally {
            bitmap?.close();
          }
        }

        const selectionManifest = project.manifest.document.selection;
        selection = selectionManifest
          ? createSelectionFromMask(
              selectionManifest.width,
              selectionManifest.height,
              imageDataToMask(await decodeBlobToImageData(projectAssetBlob(project, selectionManifest.asset))),
              selectionManifest.feather,
            )
          : null;
      } catch (error) {
        closeLoadedProjectLayers(loadedLayers);
        throw error;
      }

      try {
        compositor.resources.disposeAll();

        for (const loadedLayer of loadedLayers) {
          compositor.resources.createLayerTexture(loadedLayer.layer.id, loadedLayer.layer.size.w, loadedLayer.layer.size.h);

          if (loadedLayer.bitmap) {
            compositor.uploadImageToLayer(loadedLayer.layer.id, loadedLayer.bitmap);
          } else {
            compositor.clearLayer(loadedLayer.layer.id, [0, 0, 0, 0]);
          }

          if (loadedLayer.mask) {
            compositor.resources.uploadMaskData(
              loadedLayer.layer.id,
              loadedLayer.mask.width,
              loadedLayer.mask.height,
              loadedLayer.mask.data,
            );
          }
        }

        setLoadedDocument({ ...project.document, selection }, { dirty: false, savedProjectName: file.name });
        setViewport(project.viewport);
        rememberRecentFile(file.name, 'project');
        showToast('Opened ' + file.name, 'success');
      } finally {
        closeLoadedProjectLayers(loadedLayers);
      }
    },
    [confirmDiscardIfNeeded, rememberRecentFile, setLoadedDocument, setViewport, showToast],
  );

  const createNewDocument = useCallback(
    async ({ width, height, dpi, fill }: NewDocumentRequest) => {
      const compositor = compositorRef.current;

      if (!compositor) {
        return;
      }

      const confirmed = await confirmDiscardIfNeeded();

      if (!confirmed) {
        return;
      }

      const safeWidth = Math.max(1, Math.round(width));
      const safeHeight = Math.max(1, Math.round(height));

      if (
        !Number.isFinite(safeWidth) ||
        !Number.isFinite(safeHeight) ||
        safeWidth > compositor.caps.maxTextureSize ||
        safeHeight > compositor.caps.maxTextureSize
      ) {
        showToast(`Canvas size must be between 1 and ${compositor.caps.maxTextureSize}px per side.`, 'error');
        return;
      }

      const layer = createRasterLayer({ name: 'Background', width: safeWidth, height: safeHeight });
      const nextDocument = createDocument({
        name: 'Untitled',
        width: safeWidth,
        height: safeHeight,
        dpi: Math.max(1, Math.round(dpi)),
        layers: [layer],
        activeLayerId: layer.id,
      });
      const fillColor = fill === 'white'
        ? [1, 1, 1, 1] as const
        : fill === 'foreground'
          ? rgbaToLinearTuple(hexToRgba(useEditorStore.getState().foregroundColor))
          : fill === 'background'
            ? rgbaToLinearTuple(hexToRgba(useEditorStore.getState().backgroundColor))
            : [0, 0, 0, 0] as const;

      compositor.resources.disposeAll();
      compositor.resources.createLayerTexture(layer.id, safeWidth, safeHeight);
      compositor.clearLayer(layer.id, fillColor);
      setLoadedDocument(nextDocument, { dirty: true, savedProjectName: null });
      showToast('Created new document', 'success');
    },
    [confirmDiscardIfNeeded, setLoadedDocument, showToast],
  );

  const createSample = useCallback(async () => {
    const compositor = compositorRef.current;

    if (!compositor) {
      return;
    }

    const confirmed = await confirmDiscardIfNeeded();

    if (!confirmed) {
      return;
    }

    compositor.resources.disposeAll();
    const nextDocument = await createSampleDocument(compositor.resources, (layerId, source) => {
      compositor.uploadImageToLayer(layerId, source);
    });
    setLoadedDocument(nextDocument, { dirty: false, savedProjectName: null });
    showToast('Opened sample document', 'success');
  }, [confirmDiscardIfNeeded, setLoadedDocument, showToast]);

  const openFilePicker = useCallback(async () => {
    filePickerModeRef.current = 'open';
    fileInputRef.current?.click();
  }, []);

  const placeFilePicker = useCallback(() => {
    filePickerModeRef.current = 'place';
    fileInputRef.current?.click();
  }, []);

  const saveProject = useCallback(async () => {
    const compositor = compositorRef.current;
    const currentDocument = useEditorStore.getState().document;

    if (!compositor || !currentDocument) {
      return;
    }

    try {
      const archive = await createGimpshopArchive({
        document: currentDocument,
        viewport: useEditorStore.getState().viewport,
        readLayerPixels: (layer) => compositor.readLayerPixelsSrgb(layer),
        readMaskPixels: (layer) => compositor.readMaskPixelsSrgb(layer),
      });
      const fileName = projectDownloadName(currentDocument);
      downloadBlob(new Blob([uint8ArrayToArrayBuffer(archive)], { type: 'application/x-gimpshop' }), fileName);
      markDocumentSaved(fileName);
      rememberRecentFile(fileName, 'project');
      showToast(`Saved ${fileName}`, 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Save failed.', 'error');
    }
  }, [markDocumentSaved, rememberRecentFile, showToast]);

  const exportComposite = useCallback(
    async ({ format, quality, scale, background }: ExportRequest) => {
      const compositor = compositorRef.current;
      const currentDocument = useEditorStore.getState().document;

      if (!compositor || !currentDocument) {
        return;
      }

      try {
        checkedRgba8BufferByteLength(currentDocument.width, currentDocument.height, 'Export image');
        const pixels = compositor.readCompositePixelsSrgb(currentDocument);
        const matte: [number, number, number] = background === 'black' ? [0, 0, 0] : [255, 255, 255];
        const flattenAlpha = background === 'white' || background === 'black';
        const blob = await encodePixelsToBlob(pixels, { format, quality, matte, scale, flattenAlpha });
        const fileName = `${sanitizeFileName(currentDocument.name)}.${exportExtension(format)}`;
        downloadBlob(blob, fileName);
        rememberRecentFile(fileName, 'export');
        showToast(`Exported ${fileName}`, 'success');
      } catch (error) {
        showToast(error instanceof Error ? error.message : 'Export failed.', 'error');
      }
    },
    [rememberRecentFile, showToast],
  );

  const quickExportPng = useCallback(async () => {
    await exportComposite({ format: 'png', quality: 1 });
  }, [exportComposite]);

  const copyCompositeToClipboard = useCallback(async () => {
    const compositor = compositorRef.current;
    const currentDocument = useEditorStore.getState().document;

    if (!compositor || !currentDocument) {
      return;
    }

    try {
      checkedRgba8BufferByteLength(currentDocument.width, currentDocument.height, 'Copy image');
      const pixels = compositor.readCompositePixelsSrgb(currentDocument);
      const blob = await encodePixelsToBlob(pixels, { format: 'png' });
      await copyImageBlobToClipboard(blob);
      showToast('Copied image to clipboard', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Copy to clipboard failed.', 'error');
    }
  }, [showToast]);

  const resizeCanvasAction = useCallback(
    ({ width, height }: SizeRequest) => {
      const compositor = compositorRef.current;
      const currentDocument = useEditorStore.getState().document;
      const safeWidth = Math.max(1, Math.round(width));
      const safeHeight = Math.max(1, Math.round(height));

      if (!currentDocument || !compositor) {
        return;
      }

      if (safeWidth > compositor.caps.maxTextureSize || safeHeight > compositor.caps.maxTextureSize) {
        showToast(`Canvas size exceeds this GPU's ${compositor.caps.maxTextureSize}px texture limit.`, 'error');
        return;
      }

      resizeCanvasInStore(safeWidth, safeHeight);
      showToast(`Canvas resized to ${safeWidth} x ${safeHeight}px`, 'success');
    },
    [resizeCanvasInStore, showToast],
  );

  const scaleImage = useCallback(
    ({ width, height }: SizeRequest) => {
      const compositor = compositorRef.current;
      const bridge = useEditorStore.getState().resourceBridge;
      const currentDocument = useEditorStore.getState().document;
      const safeWidth = Math.max(1, Math.round(width));
      const safeHeight = Math.max(1, Math.round(height));

      if (!compositor || !bridge || !currentDocument) {
        return;
      }

      if (safeWidth === currentDocument.width && safeHeight === currentDocument.height) {
        return;
      }

      if (safeWidth > compositor.caps.maxTextureSize || safeHeight > compositor.caps.maxTextureSize) {
        showToast(`Image size exceeds this GPU's ${compositor.caps.maxTextureSize}px texture limit.`, 'error');
        return;
      }

      const scaleX = safeWidth / currentDocument.width;
      const scaleY = safeHeight / currentDocument.height;
      const backups: Array<{ layer: Layer; layerBackup: string; maskBackup?: string }> = [];

      for (const layer of currentDocument.layers) {
        if (layer.type !== 'raster') {
          continue;
        }

        const layerBackup = createId('scale-layer-backup');
        bridge.copyLayer(layer.id, layerBackup);
        const entry: { layer: Layer; layerBackup: string; maskBackup?: string } = { layer, layerBackup };

        if (layer.hasMask) {
          const maskBackup = createId('scale-mask-backup');
          bridge.copyMask(layer.id, maskBackup);
          entry.maskBackup = maskBackup;
        }

        backups.push(entry);
      }

      const resample = () => {
        for (const entry of backups) {
          const nextWidth = Math.max(1, Math.round(entry.layer.size.w * scaleX));
          const nextHeight = Math.max(1, Math.round(entry.layer.size.h * scaleY));
          bridge.resampleDrawable(entry.layer.id, 'layer', { x: 0, y: 0, w: entry.layer.size.w, h: entry.layer.size.h }, nextWidth, nextHeight);

          if (entry.layer.hasMask) {
            bridge.resampleDrawable(entry.layer.id, 'mask', { x: 0, y: 0, w: entry.layer.size.w, h: entry.layer.size.h }, nextWidth, nextHeight);
          }
        }
      };
      const restore = () => {
        for (const entry of backups) {
          bridge.replaceLayer(entry.layerBackup, entry.layer.id);

          if (entry.maskBackup) {
            bridge.replaceMask(entry.maskBackup, entry.layer.id);
          }
        }
      };

      resample();

      const afterLayers = currentDocument.layers.map((layer) => ({
        ...layer,
        offset: { x: Math.round(layer.offset.x * scaleX), y: Math.round(layer.offset.y * scaleY) },
        size: { w: Math.max(1, Math.round(layer.size.w * scaleX)), h: Math.max(1, Math.round(layer.size.h * scaleY)) },
      }));
      const after = {
        ...replaceLayers(currentDocument, afterLayers, currentDocument.activeLayerId),
        width: safeWidth,
        height: safeHeight,
        selection: null,
      };

      const scaleBackupIds = backups.flatMap((entry) => [entry.layerBackup, entry.maskBackup].filter(Boolean) as string[]);
      const scaleBackupBytes = backups.reduce(
        (sum, entry) => sum + entry.layer.size.w * entry.layer.size.h * 8 * (entry.maskBackup ? 2 : 1),
        0,
      );
      commitCompletedDocumentResourceCommand('Scale image', currentDocument, after, resample, restore, scaleBackupIds, scaleBackupBytes);
      showToast(`Image scaled to ${safeWidth} x ${safeHeight}px`, 'success');
    },
    [commitCompletedDocumentResourceCommand, showToast],
  );

  const cropToSelection = useCallback(() => {
    const currentDocument = useEditorStore.getState().document;
    const bounds = currentDocument?.selection?.bounds;

    if (!currentDocument || !bounds) {
      showToast('No active selection to crop.', 'error');
      return;
    }

    commitCropRef.current?.({ x: bounds.x, y: bounds.y, w: bounds.w, h: bounds.h });
    showToast('Cropped to selection', 'success');
  }, [showToast]);

  const flattenImage = useCallback(() => {
    const compositor = compositorRef.current;
    const currentDocument = useEditorStore.getState().document;

    if (!compositor || !currentDocument) {
      return;
    }

    compositor.invalidate();
    const pixels = compositor.readCompositePixelsSrgb(currentDocument);
    const layer = createRasterLayer({
      name: 'Background',
      width: currentDocument.width,
      height: currentDocument.height,
    });
    compositor.uploadPixelsToLayer(layer.id, pixels.width, pixels.height, pixels.data);
    const after = replaceLayers({ ...currentDocument, selection: null }, [layer], layer.id);

    commitCompletedDocumentResourceCommand(
      'Flatten image',
      currentDocument,
      after,
      () => compositor.uploadPixelsToLayer(layer.id, pixels.width, pixels.height, pixels.data),
      () => compositor.invalidate(),
    );
    showToast('Image flattened', 'success');
  }, [commitCompletedDocumentResourceCommand, showToast]);

  const mergeDown = useCallback(() => {
    const compositor = compositorRef.current;
    const currentDocument = useEditorStore.getState().document;

    if (!compositor || !currentDocument?.activeLayerId) {
      return;
    }

    const activeIndex = currentDocument.layers.findIndex((layer) => layer.id === currentDocument.activeLayerId);
    const active = currentDocument.layers[activeIndex] ?? null;
    const lowerIndex = active
      ? currentDocument.layers
          .slice(0, activeIndex)
          .map((layer, index) => ({ layer, index }))
          .reverse()
          .find((entry) => entry.layer.parentId === active.parentId)?.index ?? -1
      : -1;
    const lower = lowerIndex >= 0 ? currentDocument.layers[lowerIndex] ?? null : null;

    if (!active || !lower || active.type === 'group' || lower.type === 'group') {
      showToast('Merge Down is available for raster or adjustment layers above a non-group layer.', 'error');
      return;
    }

    compositor.invalidate();
    const previewDocument = {
      ...currentDocument,
      layers: [lower, active],
      activeLayerId: active.id,
      selection: null,
      revision: currentDocument.revision + 1000003,
    };
    const pixels = compositor.readCompositePixelsSrgb(previewDocument);
    const mergedLayer = createRasterLayer({
      name: lower.name + ' merged',
      width: currentDocument.width,
      height: currentDocument.height,
      parentId: lower.parentId,
    });
    compositor.uploadPixelsToLayer(mergedLayer.id, pixels.width, pixels.height, pixels.data);

    const afterLayers = currentDocument.layers.filter((_, index) => index !== lowerIndex && index !== activeIndex);
    afterLayers.splice(lowerIndex, 0, mergedLayer);
    const after = replaceLayers(currentDocument, afterLayers, mergedLayer.id);

    commitCompletedDocumentResourceCommand(
      'Merge down',
      currentDocument,
      after,
      () => compositor.uploadPixelsToLayer(mergedLayer.id, pixels.width, pixels.height, pixels.data),
      () => compositor.invalidate(),
    );
    showToast('Merged layer down', 'success');
  }, [commitCompletedDocumentResourceCommand, showToast]);

  const openFileByMode = useCallback(
    async (file: File, mode: FilePickerMode) => {
      try {
        if (isGimpshopProjectFile(file)) {
          if (mode === 'place') {
            showToast('Project files cannot be placed as layers.', 'error');
            return;
          }

          await openProject(file);
          return;
        }

        if (isSupportedImageFile(file)) {
          await openImage(file, mode);
        }
      } catch (error) {
        showToast(error instanceof Error ? error.message : `Could not open ${file.name}.`, 'error');
      }
    },
    [openImage, openProject, showToast],
  );

  useEffect(() => {
    setCanvasActions({
      openFilePicker,
      placeFilePicker,
      openImageFile: openImage,
      openProjectFile: openProject,
      createNewDocument,
      createSample,
      saveProject,
      exportComposite,
      quickExportPng,
      copyCompositeToClipboard,
      resizeCanvas: resizeCanvasAction,
      scaleImage,
      cropToSelection,
      flattenImage,
      mergeDown,
      showToast,
      fitToWindow,
      actualSize,
    });

    return () => setCanvasActions(null);
  }, [
    actualSize,
    copyCompositeToClipboard,
    createNewDocument,
    createSample,
    cropToSelection,
    exportComposite,
    fitToWindow,
    flattenImage,
    mergeDown,
    openFilePicker,
    openImage,
    openProject,
    placeFilePicker,
    quickExportPng,
    resizeCanvasAction,
    saveProject,
    scaleImage,
    setCanvasActions,
    showToast,
  ]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isEditableTarget(event.target)) {
        return;
      }

      if (event.code === 'Space') {
        spacePressedRef.current = true;
        setSpacePanning(true);
        event.preventDefault();
      }
    };

    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code === 'Space') {
        spacePressedRef.current = false;
        setSpacePanning(false);
      }
    };

    const onPaste = (event: ClipboardEvent) => {
      const clipboard = event.clipboardData;

      if (!clipboard) {
        return;
      }

      const fileFromFiles = firstImageFile(clipboard.files);
      const fileFromItems =
        fileFromFiles ??
        Array.from(clipboard.items)
          .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
          .map((item) => item.getAsFile())
          .find((file): file is File => file !== null) ??
        null;

      if (fileFromItems) {
        event.preventDefault();
        void openImage(fileFromItems, useEditorStore.getState().document ? 'place' : 'open');
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('paste', onPaste);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('paste', onPaste);
    };
  }, [openImage]);

  const getLocalPoint = useCallback((clientX: number, clientY: number): LocalPoint => {
    const rect = containerRef.current?.getBoundingClientRect();

    if (!rect) {
      return { x: 0, y: 0 };
    }

    return {
      x: clientX - rect.left,
      y: clientY - rect.top,
    };
  }, []);

	  const updateCursor = useCallback(
	    (point: LocalPoint) => {
	      brushCursorRef.current = point;

	      if (!document) {
	        if (lastCursorRef.current !== null) {
	          lastCursorRef.current = null;
	          setCursor(null);
	        }
	        return;
	      }

      const x = (point.x - viewport.panX) / viewport.zoom;
      const y = (point.y - viewport.panY) / viewport.zoom;

	      if (x < 0 || y < 0 || x >= document.width || y >= document.height) {
	        if (lastCursorRef.current !== null) {
	          lastCursorRef.current = null;
	          setCursor(null);
	        }
	        return;
	      }

	      const next = { x: Math.floor(x), y: Math.floor(y) };

	      if (!lastCursorRef.current || lastCursorRef.current.x !== next.x || lastCursorRef.current.y !== next.y) {
	        lastCursorRef.current = next;
	        setCursor(next);
	      }
	    },
	    [document, setCursor, viewport.panX, viewport.panY, viewport.zoom],
	  );

  const screenToDocument = useCallback(
    (point: LocalPoint): LocalPoint => ({
      x: (point.x - viewport.panX) / viewport.zoom,
      y: (point.y - viewport.panY) / viewport.zoom,
    }),
    [viewport.panX, viewport.panY, viewport.zoom],
  );

  const getDrawableTarget = useCallback((): DrawableTarget | null => {
    const layer = activeRasterLayer(document);

    if (!document || !layer) {
      return null;
    }

    const kind = activeEditTarget?.layerId === layer.id && activeEditTarget.kind === 'mask' && layer.hasMask ? 'mask' : 'layer';
    return {
      layer,
      kind,
      width: layer.size.w,
      height: layer.size.h,
      offset: layer.offset,
    };
  }, [activeEditTarget, document]);

  const copyTarget = useCallback(
    (target: DrawableTarget, backupId: string) => {
      const bridge = useEditorStore.getState().resourceBridge;

      if (target.kind === 'mask') {
        bridge?.copyMask(target.layer.id, backupId);
      } else {
        bridge?.copyLayer(target.layer.id, backupId);
      }
    },
    [],
  );

  const restoreTarget = useCallback(
    (target: DrawableTarget, backupId: string) => {
      const bridge = useEditorStore.getState().resourceBridge;

      if (target.kind === 'mask') {
        bridge?.restoreMask(backupId, target.layer.id);
      } else {
        bridge?.restoreLayer(backupId, target.layer.id);
      }
    },
    [],
  );

  const applyCoverage = useCallback(
    (target: DrawableTarget, coverage: Uint8Array, erase: boolean) => {
      const fg = hexToRgba(foregroundColor);
      const maskValue = lumaSrgb(fg);
      const color = target.kind === 'mask'
        ? [maskValue, maskValue, maskValue, 1] as const
        : rgbaToLinearTuple(fg);
      useEditorStore.getState().resourceBridge?.applyCoverage(
        target.layer.id,
        target.kind,
        target.width,
        target.height,
        coverage,
        color,
        toolOptions.brushOpacity / 100,
        erase,
      );
      dirtyRef.current = true;
    },
    [foregroundColor, toolOptions.brushOpacity],
  );

  const applyImage = useCallback(
    (target: DrawableTarget, pixels: Uint8Array, opacity: number) => {
      useEditorStore.getState().resourceBridge?.applyImage(target.layer.id, target.kind, target.width, target.height, pixels, opacity);
      dirtyRef.current = true;
    },
    [],
  );

  const beginPaint = useCallback(
    (event: PointerEvent<HTMLElement>, docPoint: LocalPoint) => {
      const target = getDrawableTarget();

      if (!target) {
        return false;
      }

      const layerPoint = { x: docPoint.x - target.offset.x, y: docPoint.y - target.offset.y };

      if (layerPoint.x < 0 || layerPoint.y < 0 || layerPoint.x >= target.width || layerPoint.y >= target.height) {
        return false;
      }

      const backupId = createId('paint-backup');
      copyTarget(target, backupId);
      const stroke = beginBrushStroke(
        target.width,
        target.height,
        target.offset,
        { x: layerPoint.x, y: layerPoint.y, pressure: event.pressure || 1 },
        {
          size: toolOptions.brushSize,
          hardness: activeTool === 'pencil' ? 100 : toolOptions.brushHardness,
          opacity: toolOptions.brushOpacity,
          flow: toolOptions.brushFlow,
          spacing: toolOptions.brushSpacing,
          kind: activeTool === 'eraser' ? 'eraser' : activeTool === 'pencil' ? 'pencil' : 'brush',
        },
        document?.selection ?? null,
      );
      strokeRef.current = {
        pointerId: event.pointerId,
        layerId: target.layer.id,
        targetKind: target.kind,
        width: target.width,
        height: target.height,
        backupId,
        stroke,
      };
      applyCoverage(target, coverageToTextureBytes(stroke.coverage), activeTool === 'eraser');
      return true;
    },
    [activeTool, applyCoverage, copyTarget, document, getDrawableTarget, toolOptions],
  );

  const continuePaint = useCallback(
    (event: PointerEvent<HTMLElement>, docPoint: LocalPoint) => {
      const session = strokeRef.current;
      const target = getDrawableTarget();

      if (!session || !target || session.pointerId !== event.pointerId || session.layerId !== target.layer.id || session.targetKind !== target.kind) {
        return false;
      }

      const layerPoint = { x: docPoint.x - target.offset.x, y: docPoint.y - target.offset.y };
      extendBrushStroke(
        session.stroke,
        { x: layerPoint.x, y: layerPoint.y, pressure: event.pressure || 1 },
        {
          size: toolOptions.brushSize,
          hardness: activeTool === 'pencil' ? 100 : toolOptions.brushHardness,
          opacity: toolOptions.brushOpacity,
          flow: toolOptions.brushFlow,
          spacing: toolOptions.brushSpacing,
          kind: activeTool === 'eraser' ? 'eraser' : activeTool === 'pencil' ? 'pencil' : 'brush',
        },
        document?.selection ?? null,
      );
      restoreTarget(target, session.backupId);
      applyCoverage(target, coverageToTextureBytes(session.stroke.coverage), activeTool === 'eraser');
      return true;
    },
    [activeTool, applyCoverage, document, getDrawableTarget, restoreTarget, toolOptions],
  );

  const finishPaint = useCallback(
    (pointerId: number) => {
      const session = strokeRef.current;
      const target = getDrawableTarget();

      if (!session || !target || session.pointerId !== pointerId || session.layerId !== target.layer.id || session.targetKind !== target.kind) {
        return;
      }

      const finalId = createId('paint-final');
      copyTarget(target, finalId);
      const backupId = session.backupId;
      const label = activeTool === 'eraser' ? 'Erase stroke' : activeTool === 'pencil' ? 'Pencil stroke' : 'Brush stroke';
      commitCompletedResourceCommand(
        label,
        () => restoreTarget(target, finalId),
        () => restoreTarget(target, backupId),
        [finalId, backupId],
        target.width * target.height * 8 * 2,
      );
      strokeRef.current = null;
    },
    [activeTool, commitCompletedResourceCommand, copyTarget, getDrawableTarget, restoreTarget],
  );

  const runBucketFill = useCallback(
    (docPoint: LocalPoint) => {
      const compositor = compositorRef.current;
      const currentDocument = useEditorStore.getState().document;
      const target = getDrawableTarget();

      if (!compositor || !currentDocument || !target) {
        return;
      }

      const sourceIsDocument = toolOptions.bucketSampleMerged;
      const sourcePixels = sourceIsDocument ? compositor.readCompositePixelsSrgb(currentDocument) : compositor.readLayerPixelsSrgb(target.layer);

      if (!sourcePixels) {
        return;
      }

      const sx = sourceIsDocument ? Math.floor(docPoint.x) : Math.floor(docPoint.x - target.offset.x);
      const sy = sourceIsDocument ? Math.floor(docPoint.y) : Math.floor(docPoint.y - target.offset.y);

      if (sx < 0 || sy < 0 || sx >= sourcePixels.width || sy >= sourcePixels.height) {
        return;
      }

      const pixelBuffer: PixelBuffer = sourcePixels;
      const region = toolOptions.bucketContiguous
        ? fuzzySelect(pixelBuffer, sx, sy, {
            threshold: toolOptions.bucketThreshold,
            criterion: toolOptions.bucketCriterion,
            antialias: toolOptions.bucketAntialias,
            diagonal: false,
          })
        : selectByColor(pixelBuffer, sy * sourcePixels.width + sx, {
            threshold: toolOptions.bucketThreshold,
            criterion: toolOptions.bucketCriterion,
            antialias: toolOptions.bucketAntialias,
          });
      const coverage = coverageFromSelection(target, region, currentDocument.selection, sourceIsDocument);
      const backupId = createId('bucket-backup');
      const finalId = createId('bucket-final');
      copyTarget(target, backupId);
      applyCoverage(target, coverage, false);
      copyTarget(target, finalId);
      commitCompletedResourceCommand(
        'Bucket fill',
        () => restoreTarget(target, finalId),
        () => restoreTarget(target, backupId),
        [finalId, backupId],
        target.width * target.height * 8 * 2,
      );
    },
    [applyCoverage, commitCompletedResourceCommand, copyTarget, getDrawableTarget, restoreTarget, toolOptions],
  );

  const runWandSelect = useCallback(
    (docPoint: LocalPoint) => {
      const compositor = compositorRef.current;
      const currentDocument = useEditorStore.getState().document;
      const layer = activeRasterLayer(currentDocument);

      if (!compositor || !currentDocument || !layer) {
        return;
      }

      const sourceIsDocument = toolOptions.wandSampleMerged;
      const sourcePixels = sourceIsDocument ? compositor.readCompositePixelsSrgb(currentDocument) : compositor.readLayerPixelsSrgb(layer);

      if (!sourcePixels) {
        return;
      }

      const sx = sourceIsDocument ? Math.floor(docPoint.x) : Math.floor(docPoint.x - layer.offset.x);
      const sy = sourceIsDocument ? Math.floor(docPoint.y) : Math.floor(docPoint.y - layer.offset.y);

      if (sx < 0 || sy < 0 || sx >= sourcePixels.width || sy >= sourcePixels.height) {
        return;
      }

      const rawSelection = toolOptions.wandContiguous
        ? fuzzySelect(sourcePixels, sx, sy, {
            threshold: toolOptions.wandThreshold,
            criterion: toolOptions.wandCriterion,
            antialias: toolOptions.wandAntialias,
            diagonal: false,
          })
        : selectByColor(sourcePixels, sy * sourcePixels.width + sx, {
            threshold: toolOptions.wandThreshold,
            criterion: toolOptions.wandCriterion,
            antialias: toolOptions.wandAntialias,
          });
      const selection = sourceIsDocument ? rawSelection : layerSelectionToDocument(currentDocument, layer, rawSelection);
      applySelection(toolOptions.wandFeather > 0 ? featherSelection(selection, toolOptions.wandFeather, true) : selection, toolOptions.selectionMode, 'Fuzzy select');
    },
    [applySelection, toolOptions],
  );

  const runPicker = useCallback(
    (docPoint: LocalPoint, background: boolean) => {
      const compositor = compositorRef.current;
      const currentDocument = useEditorStore.getState().document;

      if (!compositor || !currentDocument) {
        return;
      }

      let color: RgbaColor | null = null;

      try {
        color = compositor.sampleCompositePixel(currentDocument, Math.floor(docPoint.x), Math.floor(docPoint.y));
      } catch (error) {
        showToast(error instanceof Error ? error.message : 'Could not sample that pixel.', 'error');
        return;
      }

      if (!color) {
        return;
      }

      if (background) {
        setBackgroundColor(rgbaToHex(color));
      } else {
        setForegroundColor(rgbaToHex(color));
      }
    },
    [setBackgroundColor, setForegroundColor, showToast],
  );

  const commitGradient = useCallback(
    (line: GradientLine) => {
      const currentDocument = useEditorStore.getState().document;
      const target = getDrawableTarget();

      if (!currentDocument || !target) {
        return;
      }

      const layerLine = {
        start: { x: line.start.x - target.offset.x, y: line.start.y - target.offset.y },
        end: { x: line.end.x - target.offset.x, y: line.end.y - target.offset.y },
      };
      const pixels = createGradientPixels(
        target.width,
        target.height,
        target.offset,
        layerLine,
        foregroundColor,
        backgroundColor,
        {
          shape: toolOptions.gradientShape,
          colorMode: toolOptions.gradientColorMode,
          blendSpace: toolOptions.gradientBlendSpace,
          reverse: toolOptions.gradientReverse,
          dither: toolOptions.gradientDither,
        },
        currentDocument.selection,
      );
      const backupId = createId('gradient-backup');
      const finalId = createId('gradient-final');
      copyTarget(target, backupId);
      applyImage(target, pixels, toolOptions.brushOpacity / 100);
      copyTarget(target, finalId);
      commitCompletedResourceCommand(
        'Gradient fill',
        () => restoreTarget(target, finalId),
        () => restoreTarget(target, backupId),
        [finalId, backupId],
        target.width * target.height * 8 * 2,
      );
    },
    [
      applyImage,
      backgroundColor,
      commitCompletedResourceCommand,
      copyTarget,
      foregroundColor,
      getDrawableTarget,
      restoreTarget,
      toolOptions,
    ],
  );

	  const commitCrop = useCallback(
	    (rect: RectShape) => {
      const bridge = useEditorStore.getState().resourceBridge;
      const currentDocument = useEditorStore.getState().document;

      if (!bridge || !currentDocument) {
        return;
      }

      const crop = clampRectToDocument(rect, currentDocument);

      if (!rectHasArea(crop)) {
        return;
      }

      const backups: Array<{ layer: Layer; layerBackup?: string; maskBackup?: string }> = [];

      for (const layer of currentDocument.layers) {
        if (layer.type !== 'raster') {
          continue;
        }

        const layerBackup = createId('crop-layer-backup');
        bridge.copyLayer(layer.id, layerBackup);
        const entry: { layer: Layer; layerBackup?: string; maskBackup?: string } = { layer, layerBackup };

        if (layer.hasMask) {
          const maskBackup = createId('crop-mask-backup');
          bridge.copyMask(layer.id, maskBackup);
          entry.maskBackup = maskBackup;
        }

        backups.push(entry);
      }

      for (const entry of backups) {
        bridge.resampleDrawable(
          entry.layer.id,
          'layer',
          { x: crop.x - entry.layer.offset.x, y: crop.y - entry.layer.offset.y, w: crop.w, h: crop.h },
          Math.max(1, Math.round(crop.w)),
          Math.max(1, Math.round(crop.h)),
        );

        if (entry.layer.hasMask) {
          bridge.resampleDrawable(
            entry.layer.id,
            'mask',
            { x: crop.x - entry.layer.offset.x, y: crop.y - entry.layer.offset.y, w: crop.w, h: crop.h },
            Math.max(1, Math.round(crop.w)),
            Math.max(1, Math.round(crop.h)),
          );
        }
      }

      const afterLayers = currentDocument.layers.map((layer) => ({
        ...layer,
        size: { w: Math.max(1, Math.round(crop.w)), h: Math.max(1, Math.round(crop.h)) },
        offset: { x: 0, y: 0 },
      }));
      const after = {
        ...replaceLayers(currentDocument, afterLayers, currentDocument.activeLayerId),
        width: Math.max(1, Math.round(crop.w)),
        height: Math.max(1, Math.round(crop.h)),
        selection: null,
      };
      commitCompletedDocumentResourceCommand(
        'Crop',
        currentDocument,
        after,
        () => {
          for (const entry of backups) {
            if (entry.layerBackup) bridge.replaceLayer(entry.layerBackup, entry.layer.id);
            if (entry.maskBackup) bridge.replaceMask(entry.maskBackup, entry.layer.id);
          }
          for (const entry of backups) {
            bridge.resampleDrawable(
              entry.layer.id,
              'layer',
              { x: crop.x - entry.layer.offset.x, y: crop.y - entry.layer.offset.y, w: crop.w, h: crop.h },
              Math.max(1, Math.round(crop.w)),
              Math.max(1, Math.round(crop.h)),
            );
            if (entry.layer.hasMask) {
              bridge.resampleDrawable(
                entry.layer.id,
                'mask',
                { x: crop.x - entry.layer.offset.x, y: crop.y - entry.layer.offset.y, w: crop.w, h: crop.h },
                Math.max(1, Math.round(crop.w)),
                Math.max(1, Math.round(crop.h)),
              );
            }
          }
        },
        () => {
          for (const entry of backups) {
            if (entry.layerBackup) bridge.replaceLayer(entry.layerBackup, entry.layer.id);
            if (entry.maskBackup) bridge.replaceMask(entry.maskBackup, entry.layer.id);
          }
        },
        backups.flatMap((entry) => [entry.layerBackup, entry.maskBackup].filter(Boolean) as string[]),
        backups.reduce((sum, entry) => sum + entry.layer.size.w * entry.layer.size.h * 8 * (entry.maskBackup ? 2 : 1), 0),
      );
      setInteraction(null);
    },
	    [commitCompletedDocumentResourceCommand],
	  );
	  commitCropRef.current = commitCrop;

	  const commitTransform = useCallback(
    (rect: RectShape) => {
      const bridge = useEditorStore.getState().resourceBridge;
      const currentDocument = useEditorStore.getState().document;
      const layer = activeRasterLayer(currentDocument);

      if (!bridge || !currentDocument || !layer || !rectHasArea(rect)) {
        return;
      }

      const layerBackup = createId('transform-layer-backup');
      const maskBackup = layer.hasMask ? createId('transform-mask-backup') : null;
      bridge.copyLayer(layer.id, layerBackup);

      if (maskBackup) {
        bridge.copyMask(layer.id, maskBackup);
      }

      const nextWidth = Math.max(1, Math.round(rect.w));
      const nextHeight = Math.max(1, Math.round(rect.h));
      bridge.resampleDrawable(layer.id, 'layer', { x: 0, y: 0, w: layer.size.w, h: layer.size.h }, nextWidth, nextHeight);

      if (layer.hasMask) {
        bridge.resampleDrawable(layer.id, 'mask', { x: 0, y: 0, w: layer.size.w, h: layer.size.h }, nextWidth, nextHeight);
      }

      const after = updateLayer(currentDocument, layer.id, (current) => ({
        ...current,
        offset: { x: Math.round(rect.x), y: Math.round(rect.y) },
        size: { w: nextWidth, h: nextHeight },
      }));
      commitCompletedDocumentResourceCommand(
        'Free transform',
        currentDocument,
        after,
        () => {
          bridge.replaceLayer(layerBackup, layer.id);
          if (maskBackup) bridge.replaceMask(maskBackup, layer.id);
          bridge.resampleDrawable(layer.id, 'layer', { x: 0, y: 0, w: layer.size.w, h: layer.size.h }, nextWidth, nextHeight);
          if (layer.hasMask) {
            bridge.resampleDrawable(layer.id, 'mask', { x: 0, y: 0, w: layer.size.w, h: layer.size.h }, nextWidth, nextHeight);
          }
        },
        () => {
          bridge.replaceLayer(layerBackup, layer.id);
          if (maskBackup) bridge.replaceMask(maskBackup, layer.id);
        },
        maskBackup ? [layerBackup, maskBackup] : [layerBackup],
        layer.size.w * layer.size.h * 8 * (maskBackup ? 2 : 1),
      );
      setInteraction(null);
    },
    [commitCompletedDocumentResourceCommand],
  );

  const commitRotation = useCallback(
    (draft: TransformInteraction) => {
      if (Math.abs(draft.rotation - draft.startRotation) < 1e-6) {
        previewDocument(draft.before);
        setInteraction(null);
        return;
      }

      const after = updateLayer(draft.before, draft.layerId, (layer) => ({
        ...layer,
        rotation: draft.rotation,
      }));

      commitDocumentChange('Free transform', draft.before, after);
      setInteraction(null);
    },
    [commitDocumentChange, previewDocument],
  );

  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    if (!document) {
      return;
    }

    const shouldPan = event.button === 1 || activeTool === 'hand' || spacePressedRef.current;
    const point = getLocalPoint(event.clientX, event.clientY);

    if (shouldPan) {
      panRef.current = {
        pointerId: event.pointerId,
        startX: point.x,
        startY: point.y,
        panX: viewport.panX,
        panY: viewport.panY,
      };
      event.currentTarget.setPointerCapture(event.pointerId);
      setIsPanning(true);
      event.preventDefault();
      return;
    }

    const docPoint = screenToDocument(point);

    if (docPoint.x < 0 || docPoint.y < 0 || docPoint.x >= document.width || docPoint.y >= document.height) {
      return;
    }

    if (activeTool === 'brush' || activeTool === 'pencil' || activeTool === 'eraser') {
      if (beginPaint(event, docPoint)) {
        event.currentTarget.setPointerCapture(event.pointerId);
        event.preventDefault();
      }
      return;
    }

    if (activeTool === 'bucket') {
      runBucketFill(docPoint);
      event.preventDefault();
      return;
    }

    if (activeTool === 'wand') {
      runWandSelect(docPoint);
      event.preventDefault();
      return;
    }

    if (activeTool === 'picker') {
      runPicker(docPoint, event.altKey);
      event.preventDefault();
      return;
    }

    if (activeTool === 'move') {
      const layer = activeRasterLayer(document);

      if (!layer) {
        return;
      }

      moveRef.current = {
        pointerId: event.pointerId,
        before: document,
        layerId: layer.id,
        start: docPoint,
        offset: layer.offset,
      };
      event.currentTarget.setPointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }

    if (activeTool === 'marquee' || activeTool === 'crop') {
      setInteraction({
        type: activeTool,
        start: docPoint,
        current: docPoint,
        rect: normalizedRect(docPoint, docPoint, event.shiftKey, event.altKey),
      });
      event.currentTarget.setPointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }

    if (activeTool === 'lasso') {
      if (toolOptions.lassoMode === 'polygon') {
        const existing = interaction?.type === 'lasso' && interaction.mode === 'polygon' ? interaction : null;
        const points = existing ? [...existing.points, docPoint] : [docPoint];

        if (event.detail >= 2 && points.length >= 3) {
          applySelection(
            rasterizePolygon(points, { width: document.width, height: document.height, antialias: true }),
            toolOptions.selectionMode,
            'Polygon lasso select',
          );
          setInteraction(null);
        } else {
          setInteraction({ type: 'lasso', mode: 'polygon', points, preview: docPoint });
        }
      } else {
        setInteraction({ type: 'lasso', mode: 'freehand', points: [docPoint] });
      }
      event.currentTarget.setPointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }

    if (activeTool === 'gradient') {
      setInteraction({ type: 'gradient', start: docPoint, current: docPoint });
      event.currentTarget.setPointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }

    if (activeTool === 'transform') {
      const layer = activeRasterLayer(document);

      if (!layer) {
        return;
      }

      const rotate = shouldRotateTransform(layer, docPoint, viewport.zoom);
      const rect = layerRect(layer);
      const start = rotate ? docPoint : { x: layer.offset.x, y: layer.offset.y };

      setInteraction({
        type: 'transform',
        mode: rotate ? 'rotate' : 'scale',
        layerId: layer.id,
        before: document,
        start,
        current: docPoint,
        rect: rotate
          ? rect
          : {
              x: layer.offset.x,
              y: layer.offset.y,
              w: Math.max(1, docPoint.x - layer.offset.x),
              h: Math.max(1, docPoint.y - layer.offset.y),
            },
        startRotation: layer.rotation,
        rotation: layer.rotation,
      });
      event.currentTarget.setPointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }

    event.preventDefault();
  };

  const onPointerMove = (event: PointerEvent<HTMLElement>) => {
    const point = getLocalPoint(event.clientX, event.clientY);
    const pan = panRef.current;

    if (pan && pan.pointerId === event.pointerId) {
      setViewport({
        panX: pan.panX + point.x - pan.startX,
        panY: pan.panY + point.y - pan.startY,
      });
      event.preventDefault();
      return;
    }

    updateCursor(point);
    const docPoint = screenToDocument(point);

    if (continuePaint(event, docPoint)) {
      event.preventDefault();
      return;
    }

    const move = moveRef.current;

    if (move && move.pointerId === event.pointerId && document) {
      const dx = docPoint.x - move.start.x;
      const dy = docPoint.y - move.start.y;
      previewDocument(updateLayerOffset(move.before, move.layerId, { x: move.offset.x + dx, y: move.offset.y + dy }));
      event.preventDefault();
      return;
    }

    if (interaction?.type === 'marquee' || interaction?.type === 'crop') {
      setInteraction({
        ...interaction,
        current: docPoint,
        rect: normalizedRect(interaction.start, docPoint, event.shiftKey, event.altKey),
      });
      event.preventDefault();
      return;
    }

    if (interaction?.type === 'transform') {
      if (interaction.mode === 'rotate') {
        const center = rectCenter(interaction.rect);
        const startAngle = Math.atan2(interaction.start.y - center.y, interaction.start.x - center.x);
        const currentAngle = Math.atan2(docPoint.y - center.y, docPoint.x - center.x);
        const rotation = snappedRotation(interaction.startRotation + currentAngle - startAngle, event.shiftKey);

        setInteraction({
          ...interaction,
          current: docPoint,
          rotation,
        });
        previewDocument(updateLayer(interaction.before, interaction.layerId, (layer) => ({
          ...layer,
          rotation,
        })));
        event.preventDefault();
        return;
      }

      setInteraction({
        ...interaction,
        current: docPoint,
        rect: normalizedRect(interaction.start, docPoint, event.shiftKey, false),
      });
      event.preventDefault();
      return;
    }

    if (interaction?.type === 'lasso') {
      if (interaction.mode === 'polygon') {
        setInteraction({ ...interaction, preview: docPoint });
        event.preventDefault();
        return;
      }

      const last = interaction.points[interaction.points.length - 1];

      if (!last || Math.hypot(docPoint.x - last.x, docPoint.y - last.y) >= 2) {
        setInteraction({ type: 'lasso', mode: 'freehand', points: [...interaction.points, docPoint] });
      }

      event.preventDefault();
      return;
    }

    if (interaction?.type === 'gradient') {
      setInteraction({ ...interaction, current: docPoint });
      event.preventDefault();
    }
  };

  const endPointer = (event: PointerEvent<HTMLElement>) => {
    const pan = panRef.current;

    if (pan && pan.pointerId === event.pointerId) {
      panRef.current = null;
      setIsPanning(false);

      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }

      return;
    }

    finishPaint(event.pointerId);

    const move = moveRef.current;

    if (move && move.pointerId === event.pointerId) {
      const after = useEditorStore.getState().document;
      moveRef.current = null;

      if (after && after !== move.before) {
        commitDocumentChange('Move layer', move.before, after);
      }
    }

    if (interaction?.type === 'transform' && interaction.mode === 'rotate') {
      commitRotation(interaction);
    } else if (interaction?.type === 'transform' && interaction.mode === 'scale') {
      if (rectHasArea(interaction.rect)) {
        commitTransform(interaction.rect);
      } else {
        setInteraction(null);
      }
    } else if (document && interaction?.type === 'marquee') {
      const rect = clampRectToDocument(interaction.rect, document);

      if (rectHasArea(rect)) {
        const selection = toolOptions.marqueeShape === 'ellipse'
          ? rasterizeEllipse(rect, { width: document.width, height: document.height, antialias: true })
          : rasterizeRectangle(rect, { width: document.width, height: document.height, antialias: true });
        applySelection(
          toolOptions.featherRadius > 0 ? featherSelection(selection, toolOptions.featherRadius, true) : selection,
          toolOptions.selectionMode,
          'Marquee select',
        );
      }

      setInteraction(null);
    } else if (document && interaction?.type === 'lasso' && interaction.mode === 'freehand') {
      if (interaction.points.length >= 3) {
        applySelection(
          rasterizePolygon(interaction.points, { width: document.width, height: document.height, antialias: true }),
          toolOptions.selectionMode,
          'Lasso select',
        );
      }

      setInteraction(null);
    } else if (interaction?.type === 'gradient') {
      commitGradient({ start: interaction.start, end: interaction.current });
      setInteraction(null);
    } else if (interaction?.type === 'crop') {
      if (rectHasArea(interaction.rect)) {
        commitCrop(interaction.rect);
      } else {
        setInteraction(null);
      }
    }

    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isEditableTarget(event.target)) {
        return;
      }

      if (event.key === 'Escape' && (interaction?.type === 'crop' || interaction?.type === 'transform' || interaction?.type === 'lasso')) {
        if (interaction.type === 'transform' && interaction.mode === 'rotate') {
          previewDocument(interaction.before);
        }

        setInteraction(null);
        event.preventDefault();
        return;
      }

      if (event.key === 'Enter' && interaction?.type === 'crop') {
        commitCrop(interaction.rect);
        event.preventDefault();
        return;
      }

      if (event.key === 'Enter' && interaction?.type === 'transform') {
        if (interaction.mode === 'rotate') {
          commitRotation(interaction);
        } else {
          commitTransform(interaction.rect);
        }

        event.preventDefault();
        return;
      }

      if (event.key === 'Enter' && interaction?.type === 'lasso' && interaction.mode === 'polygon') {
        const currentDocument = useEditorStore.getState().document;

        if (currentDocument && interaction.points.length >= 3) {
          applySelection(
            rasterizePolygon(interaction.points, { width: currentDocument.width, height: currentDocument.height, antialias: true }),
            toolOptions.selectionMode,
            'Polygon lasso select',
          );
        }

        setInteraction(null);
        event.preventDefault();
        return;
      }

      if (activeTool === 'move' && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
        const currentDocument = useEditorStore.getState().document;
        const layer = activeRasterLayer(currentDocument);

        if (!currentDocument || !layer) {
          return;
        }

        const amount = event.shiftKey ? 10 : 1;
        const dx = event.key === 'ArrowLeft' ? -amount : event.key === 'ArrowRight' ? amount : 0;
        const dy = event.key === 'ArrowUp' ? -amount : event.key === 'ArrowDown' ? amount : 0;
        const after = updateLayerOffset(currentDocument, layer.id, { x: layer.offset.x + dx, y: layer.offset.y + dy });
        commitDocumentChange('Nudge layer', currentDocument, after);
        event.preventDefault();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTool, applySelection, commitCrop, commitDocumentChange, commitRotation, commitTransform, interaction, previewDocument, toolOptions.selectionMode]);

  const onWheel = (event: WheelEvent<HTMLElement>) => {
    if (!document) {
      return;
    }

    event.preventDefault();
    const point = getLocalPoint(event.clientX, event.clientY);
    const factor = Math.exp(-event.deltaY * 0.0015);
    const nextZoom = viewport.zoom * factor;
    zoomAtPoint(point.x, point.y, nextZoom);
    showZoomReadout(nextZoom);
  };

  const cursorClass = isPanning
    ? 'cursor-grabbing'
    : activeTool === 'hand' || spacePanning
      ? 'cursor-grab'
      : activeTool === 'move' || activeTool === 'transform'
        ? 'cursor-move'
        : activeTool === 'zoom'
          ? 'cursor-zoom-tool'
          : activeTool === 'picker'
            ? 'cursor-picker-tool'
            : activeTool === 'brush' || activeTool === 'pencil' || activeTool === 'eraser' || activeTool === 'marquee' || activeTool === 'lasso' || activeTool === 'wand' || activeTool === 'crop' || activeTool === 'gradient' || activeTool === 'bucket'
              ? 'cursor-crosshair'
              : 'cursor-default';

  return (
    <section
      className={`relative min-h-0 overflow-hidden bg-canvas ${cursorClass}`}
      onDragEnter={(event) => {
        event.preventDefault();
        setDragActive(true);
      }}
      onDragLeave={(event) => {
        if (event.currentTarget === event.target) {
          setDragActive(false);
        }
      }}
      onDragOver={(event) => {
        event.preventDefault();
      }}
      onDrop={(event) => {
        event.preventDefault();
        setDragActive(false);
        const file = firstOpenableFile(event.dataTransfer.files);

        if (file) {
          void openFileByMode(file, useEditorStore.getState().document && !isGimpshopProjectFile(file) ? 'place' : 'open');
        }
      }}
      onPointerCancel={endPointer}
      onPointerDown={onPointerDown}
      onPointerLeave={() => {
        brushCursorRef.current = null;
        lastCursorRef.current = null;
        setCursor(null);
      }}
      onPointerMove={onPointerMove}
      onPointerUp={endPointer}
      onWheel={onWheel}
      ref={containerRef}
    >
      <canvas className="absolute inset-0 h-full w-full" ref={canvasRef} />
      <canvas className="pointer-events-none absolute inset-0 z-[5] h-full w-full" ref={overlayRef} />
      <input
        accept=".gimpshop,image/png,image/jpeg,image/webp,image/*"
        className="hidden"
        onChange={(event) => {
          const mode = filePickerModeRef.current;
          const file = firstOpenableFile(event.currentTarget.files ?? []);
          event.currentTarget.value = '';

          if (file) {
            void openFileByMode(file, mode);
          }
        }}
        ref={fileInputRef}
        type="file"
      />
      {showRulers ? (
        <>
          <div className="pointer-events-none absolute left-0 right-0 top-0 z-10 h-6 border-b border-strong bg-panel/80 backdrop-blur-sm">
            <div className="numeric flex h-full items-center gap-6 pl-9 text-[10px] text-muted">
              <span>0</span>
              <span>256</span>
              <span>512</span>
              <span>768</span>
              <span>1024</span>
              <span>1280</span>
            </div>
          </div>
          <div className="pointer-events-none absolute bottom-0 left-0 top-6 z-10 w-7 border-r border-strong bg-panel/80 backdrop-blur-sm">
            <div className="numeric flex h-full flex-col items-center gap-12 pt-8 text-[10px] text-muted">
              <span>0</span>
              <span className="-rotate-90">256</span>
              <span className="-rotate-90">512</span>
              <span className="-rotate-90">768</span>
            </div>
          </div>
        </>
      ) : null}
      {!document ? (
        <div className="relative z-20 flex h-full items-center justify-center p-8">
          <div className="w-[440px] rounded border border-border bg-panel/95 shadow-2xl shadow-black/35">
            <div className="flex items-center justify-between border-b border-border bg-panel-raised px-4 py-3">
              <div>
                <h1 className="text-[15px] font-semibold text-primary">Open an image to start</h1>
                <p className="mt-1 text-[12px] text-muted">Create a blank document or open PNG, JPEG, or WebP.</p>
              </div>
              <Maximize2 aria-hidden="true" className="h-4 w-4 text-muted" />
            </div>
            <div className="grid grid-cols-3 gap-3 p-4">
              <button
                className="focus-ring rounded border border-border bg-input px-3 py-3 text-left transition-colors duration-150 ease-pro hover:bg-hover"
                onClick={() => void createNewDocument({ width: 1600, height: 1000, dpi: 72, fill: 'transparent' })}
                type="button"
              >
                <FilePlus2 aria-hidden="true" className="mb-3 h-5 w-5 text-accent" />
                <span className="block text-[13px] font-medium text-primary">New</span>
                <span className="mt-1 block text-[11px] text-muted">Transparent</span>
              </button>
              <button
                className="focus-ring rounded border border-border bg-input px-3 py-3 text-left transition-colors duration-150 ease-pro hover:bg-hover"
                onClick={openFilePicker}
                type="button"
              >
                <FolderOpen aria-hidden="true" className="mb-3 h-5 w-5 text-accent" />
                <span className="block text-[13px] font-medium text-primary">Open</span>
                <span className="mt-1 block text-[11px] text-muted">Local file</span>
              </button>
              <button
                className="focus-ring rounded border border-border bg-input px-3 py-3 text-left transition-colors duration-150 ease-pro hover:bg-hover"
                onClick={() => void createSample()}
                type="button"
              >
                <Sparkles aria-hidden="true" className="mb-3 h-5 w-5 text-accent" />
                <span className="block text-[13px] font-medium text-primary">Try Sample</span>
                <span className="mt-1 block text-[11px] text-muted">Generated</span>
              </button>
            </div>
            <div className="mx-4 mb-4 rounded border border-dashed border-border bg-canvas/70 px-4 py-3 text-center text-[12px] text-secondary">
              Drop or paste an image, or open a .gimpshop project
            </div>
          </div>
        </div>
      ) : null}
      {dragActive ? (
        <div className="pointer-events-none absolute inset-4 z-30 grid place-items-center rounded border border-dashed border-accent bg-accent-muted/20 text-[13px] font-medium text-primary">
          Drop to open or place
        </div>
      ) : null}
      {toasts.length > 0 ? (
        <div
          aria-live="polite"
          role="status"
          className="pointer-events-none absolute left-1/2 top-14 z-30 flex w-[min(520px,calc(100%-32px))] -translate-x-1/2 flex-col gap-2"
        >
          {toasts.map((toast) => (
            <div
              className={toast.tone === 'error'
                ? 'rounded border border-danger bg-danger/20 px-3 py-2 text-center text-[12px] font-medium text-primary shadow-xl shadow-black/30 backdrop-blur-sm'
                : toast.tone === 'success'
                  ? 'rounded border border-accent-muted bg-accent-muted/60 px-3 py-2 text-center text-[12px] text-primary shadow-xl shadow-black/30 backdrop-blur-sm'
                  : 'rounded border border-border bg-panel/95 px-3 py-2 text-center text-[12px] text-primary shadow-xl shadow-black/30 backdrop-blur-sm'}
              key={toast.id}
            >
              {toast.message}
            </div>
          ))}
        </div>
      ) : null}
      {engineError ? (
        <div
          role="alert"
          className="absolute left-1/2 top-1/2 z-40 w-[360px] -translate-x-1/2 -translate-y-1/2 rounded border border-danger bg-panel p-4 text-[12px] text-primary"
        >
          {engineError}
        </div>
      ) : null}
      {zoomReadout !== null ? (
        <div className="pointer-events-none absolute left-1/2 top-12 z-30 -translate-x-1/2 rounded border border-border bg-panel/90 px-3 py-1.5 text-[12px] text-primary shadow-xl shadow-black/30">
          {Math.round(zoomReadout * 100)}%
        </div>
      ) : null}
      <div className="absolute bottom-3 right-3 z-20 flex items-center gap-1 rounded border border-border bg-panel/90 p-1">
        <Tooltip content="Fit on screen" side="top">
          <IconButton disabled={!document} label="Fit on screen" onClick={fitToWindow} size="sm">
            <span className="numeric text-[10px]">Fit</span>
          </IconButton>
        </Tooltip>
        <Tooltip content="Actual size" side="top">
          <IconButton
            disabled={!document}
            label="Actual size"
            onClick={() => {
              actualSize();
              showZoomReadout(1);
            }}
            size="sm"
          >
            <span className="numeric text-[10px]">100</span>
          </IconButton>
        </Tooltip>
      </div>
      <Dialog
        open={confirmDiscard !== null}
        onOpenChange={(open) => {
          if (!open && confirmDiscard) {
            confirmDiscard.resolve(false);
            setConfirmDiscard(null);
          }
        }}
        title="Discard Unsaved Changes?"
      >
        <div className="space-y-4">
          <p className="text-[12px] leading-5 text-secondary">
            The current document has unsaved changes. Opening or creating another document will discard them.
          </p>
          <div className="flex justify-end gap-2 border-t border-border pt-3">
            <button
              className="focus-ring h-8 rounded border border-border bg-input px-3 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
              onClick={() => {
                confirmDiscard?.resolve(false);
                setConfirmDiscard(null);
              }}
              type="button"
            >
              Cancel
            </button>
            <button
              className="focus-ring h-8 rounded border border-danger bg-danger/20 px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-danger hover:text-white"
              onClick={() => {
                confirmDiscard?.resolve(true);
                setConfirmDiscard(null);
              }}
              type="button"
            >
              Discard
            </button>
          </div>
        </div>
      </Dialog>
    </section>
  );
}
