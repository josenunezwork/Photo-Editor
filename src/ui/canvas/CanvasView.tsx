import { useCallback, useEffect, useRef, useState, type PointerEvent, type WheelEvent } from 'react';

import { FilePlus2, FolderOpen, Maximize2, Sparkles } from 'lucide-react';

import { Compositor } from '@/engine/Compositor';
import { createBlankDocument } from '@/model/Document';
import { createSampleDocument } from '@/lib/image/sample';
import { decodeToDocument } from '@/lib/image/open';
import { useEditorStore, type LayerThumbnail, type NewDocumentFill } from '@/state/editorStore';
import { IconButton, Tooltip } from '@/ui/primitives';
import { useCanvasActionsRegistry, type NewDocumentRequest } from './CanvasActionsContext';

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

function isEditableTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    (target instanceof HTMLElement && target.isContentEditable)
  );
}

function firstImageFile(fileList: FileList | File[]): File | null {
  return Array.from(fileList).find((file) => file.type.startsWith('image/')) ?? null;
}

export function CanvasView() {
  const containerRef = useRef<HTMLElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const compositorRef = useRef<Compositor | null>(null);
  const panRef = useRef<PanState | null>(null);
  const spacePressedRef = useRef(false);
  const zoomReadoutTimeoutRef = useRef<number | null>(null);
  const dirtyRef = useRef(true);
  const latestRef = useRef({
    document: useEditorStore.getState().document,
    viewport: useEditorStore.getState().viewport,
    canvasSize: useEditorStore.getState().canvasSize,
  });
  const setCanvasActions = useCanvasActionsRegistry().setActions;
  const document = useEditorStore((state) => state.document);
  const viewport = useEditorStore((state) => state.viewport);
  const canvasSize = useEditorStore((state) => state.canvasSize);
  const activeTool = useEditorStore((state) => state.activeTool);
  const setDocument = useEditorStore((state) => state.setDocument);
  const setViewport = useEditorStore((state) => state.setViewport);
  const zoomAtPoint = useEditorStore((state) => state.zoomAtPoint);
  const fitToWindow = useEditorStore((state) => state.fitToWindow);
  const actualSize = useEditorStore((state) => state.actualSize);
  const setCanvasSize = useEditorStore((state) => state.setCanvasSize);
  const setCursor = useEditorStore((state) => state.setCursor);
  const setResourceBridge = useEditorStore((state) => state.setResourceBridge);
  const setLayerThumbnails = useEditorStore((state) => state.setLayerThumbnails);
  const undo = useEditorStore((state) => state.undo);
  const redo = useEditorStore((state) => state.redo);
  const [dragActive, setDragActive] = useState(false);
  const [isPanning, setIsPanning] = useState(false);
  const [spacePanning, setSpacePanning] = useState(false);
  const [zoomReadout, setZoomReadout] = useState<number | null>(null);
  const [engineError, setEngineError] = useState<string | null>(null);

  useEffect(() => {
    latestRef.current = { document, viewport, canvasSize };
    dirtyRef.current = true;
  }, [document, viewport, canvasSize]);

  useEffect(() => {
    const canvas = canvasRef.current;

    if (!canvas) {
      return undefined;
    }

    try {
      const compositor = new Compositor(canvas);
      compositorRef.current = compositor;
      setResourceBridge({
        createLayer: (layer, fill) => compositor.createLayerTexture(layer, fill),
        duplicateLayer: (sourceId, layer) => compositor.duplicateLayerTexture(sourceId, layer),
        createMask: (layer, fill) => compositor.createMask(layer, fill),
        copyLayer: (sourceId, targetId) => compositor.copyLayerTexture(sourceId, targetId),
        restoreLayer: (sourceId, targetId) => compositor.restoreLayerTexture(sourceId, targetId),
        applyMask: (layerId) => compositor.applyMaskToLayer(layerId),
        captureHistogram: (layer) => compositor.captureLayerHistogram(layer),
      });
    } catch (error) {
      setEngineError(error instanceof Error ? error.message : 'Unable to initialize WebGL2.');
    }

    return () => {
      setResourceBridge(null);
      compositorRef.current?.dispose();
      compositorRef.current = null;
    };
  }, [setResourceBridge]);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;

    if (!container || !canvas) {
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

      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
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

      if (compositor && dirtyRef.current) {
        const latest = latestRef.current;

        if (latest.document) {
          compositor.render(latest.document, latest.viewport, latest.canvasSize);
        } else {
          compositor.clear(latest.canvasSize);
        }

        dirtyRef.current = false;
      }

      frame = window.requestAnimationFrame(render);
    };

    frame = window.requestAnimationFrame(render);

    return () => window.cancelAnimationFrame(frame);
  }, []);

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

  const setLoadedDocument = useCallback(
    (nextDocument: NonNullable<typeof document>) => {
      setDocument(nextDocument);
      dirtyRef.current = true;
    },
    [setDocument],
  );

  const openImage = useCallback(
    async (file: File) => {
      const compositor = compositorRef.current;

      if (!compositor || !file.type.startsWith('image/')) {
        return;
      }

      compositor.resources.disposeAll();
      const nextDocument = await decodeToDocument(file, compositor.resources, (layerId, source) => {
        compositor.uploadImageToLayer(layerId, source);
      });
      setLoadedDocument(nextDocument);
    },
    [setLoadedDocument],
  );

  const createNewDocument = useCallback(
    ({ width, height, fill }: NewDocumentRequest) => {
      const compositor = compositorRef.current;

      if (!compositor) {
        return;
      }

      const safeWidth = Math.max(1, Math.round(width));
      const safeHeight = Math.max(1, Math.round(height));
      const nextDocument = createBlankDocument(safeWidth, safeHeight);
      const layer = nextDocument.layers[0];

      compositor.resources.disposeAll();
      compositor.resources.createLayerTexture(layer.id, safeWidth, safeHeight);
      compositor.clearLayer(layer.id, fill === 'white' ? [1, 1, 1, 1] : [0, 0, 0, 0]);
      setLoadedDocument(nextDocument);
    },
    [setLoadedDocument],
  );

  const createSample = useCallback(async () => {
    const compositor = compositorRef.current;

    if (!compositor) {
      return;
    }

    compositor.resources.disposeAll();
    const nextDocument = await createSampleDocument(compositor.resources, (layerId, source) => {
      compositor.uploadImageToLayer(layerId, source);
    });
    setLoadedDocument(nextDocument);
  }, [setLoadedDocument]);

  const openFilePicker = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  useEffect(() => {
    setCanvasActions({
      openFilePicker,
      openImageFile: openImage,
      createNewDocument,
      createSample,
      fitToWindow,
      actualSize,
    });

    return () => setCanvasActions(null);
  }, [actualSize, createNewDocument, createSample, fitToWindow, openFilePicker, openImage, setCanvasActions]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isEditableTarget(event.target)) {
        return;
      }

      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
        if (event.shiftKey) {
          redo();
        } else {
          undo();
        }

        event.preventDefault();
        return;
      }

      if (event.code === 'Space') {
        spacePressedRef.current = true;
        setSpacePanning(true);
        event.preventDefault();
      }

      if ((event.metaKey || event.ctrlKey) && event.key === '0') {
        fitToWindow();
        event.preventDefault();
      }

      if ((event.metaKey || event.ctrlKey) && event.key === '1') {
        actualSize();
        showZoomReadout(1);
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
        void openImage(fileFromItems);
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
  }, [actualSize, fitToWindow, openImage, redo, showZoomReadout, undo]);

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
      if (!document) {
        setCursor(null);
        return;
      }

      const x = (point.x - viewport.panX) / viewport.zoom;
      const y = (point.y - viewport.panY) / viewport.zoom;

      if (x < 0 || y < 0 || x >= document.width || y >= document.height) {
        setCursor(null);
        return;
      }

      setCursor({ x: Math.floor(x), y: Math.floor(y) });
    },
    [document, setCursor, viewport.panX, viewport.panY, viewport.zoom],
  );

  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    if (!document) {
      return;
    }

    const shouldPan = event.button === 1 || activeTool === 'hand' || spacePressedRef.current;

    if (!shouldPan) {
      return;
    }

    const point = getLocalPoint(event.clientX, event.clientY);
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
  };

  const endPan = (event: PointerEvent<HTMLElement>) => {
    const pan = panRef.current;

    if (!pan || pan.pointerId !== event.pointerId) {
      return;
    }

    panRef.current = null;
    setIsPanning(false);

    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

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
      : 'cursor-crosshair';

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
        const file = firstImageFile(event.dataTransfer.files);

        if (file) {
          void openImage(file);
        }
      }}
      onPointerCancel={endPan}
      onPointerDown={onPointerDown}
      onPointerLeave={() => setCursor(null)}
      onPointerMove={onPointerMove}
      onPointerUp={endPan}
      onWheel={onWheel}
      ref={containerRef}
    >
      <canvas className="absolute inset-0 h-full w-full" ref={canvasRef} />
      <input
        accept="image/png,image/jpeg,image/webp,image/*"
        className="hidden"
        onChange={(event) => {
          const file = firstImageFile(event.currentTarget.files ?? []);
          event.currentTarget.value = '';

          if (file) {
            void openImage(file);
          }
        }}
        ref={fileInputRef}
        type="file"
      />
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
                onClick={() => createNewDocument({ width: 1600, height: 1000, fill: 'transparent' })}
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
              Drop or paste an image anywhere in the canvas
            </div>
          </div>
        </div>
      ) : null}
      {dragActive ? (
        <div className="pointer-events-none absolute inset-4 z-30 grid place-items-center rounded border border-dashed border-accent bg-accent-muted/20 text-[13px] font-medium text-primary">
          Drop image to open
        </div>
      ) : null}
      {engineError ? (
        <div className="absolute left-1/2 top-1/2 z-40 w-[360px] -translate-x-1/2 -translate-y-1/2 rounded border border-danger bg-panel p-4 text-[12px] text-primary">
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
    </section>
  );
}
