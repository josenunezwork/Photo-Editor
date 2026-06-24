import { useCallback, useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react';

import { navigatorRecenterPan, navigatorThumb, navigatorViewRect } from '@/lib/navigator';
import { useEditorStore } from '@/state/editorStore';

const MINIMAP_WIDTH = 240;
const MINIMAP_HEIGHT = 150;
const SAMPLE_MAX_EDGE = 240;

export function NavigatorPanel() {
  const bridge = useEditorStore((state) => state.resourceBridge);
  const hasDocument = useEditorStore((state) => state.document !== null);
  const revision = useEditorStore((state) => state.document?.revision ?? null);
  const viewport = useEditorStore((state) => state.viewport);
  const canvasSize = useEditorStore((state) => state.canvasSize);
  const documentWidth = useEditorStore((state) => state.document?.width ?? 0);
  const documentHeight = useEditorStore((state) => state.document?.height ?? 0);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  // Cached composite thumbnail so panning/zooming only redraws the rectangle.
  const thumbnailRef = useRef<HTMLCanvasElement | null>(null);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;

    if (!canvas) {
      return;
    }

    const context = canvas.getContext('2d');

    if (!context) {
      return;
    }

    const dpr = window.devicePixelRatio || 1;
    const targetWidth = Math.round(MINIMAP_WIDTH * dpr);
    const targetHeight = Math.round(MINIMAP_HEIGHT * dpr);

    if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
      canvas.width = targetWidth;
      canvas.height = targetHeight;
    }

    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, MINIMAP_WIDTH, MINIMAP_HEIGHT);

    const { document, viewport: currentViewport, canvasSize: currentCanvasSize } = useEditorStore.getState();

    if (!document) {
      return;
    }

    const thumb = navigatorThumb(document.width, document.height, MINIMAP_WIDTH, MINIMAP_HEIGHT);

    if (thumb.scale <= 0) {
      return;
    }

    context.fillStyle = 'rgba(0, 0, 0, 0.4)';
    context.fillRect(thumb.x, thumb.y, thumb.w, thumb.h);

    const thumbnail = thumbnailRef.current;

    if (thumbnail) {
      context.imageSmoothingEnabled = true;
      context.drawImage(thumbnail, thumb.x, thumb.y, thumb.w, thumb.h);
    }

    const rect = navigatorViewRect(thumb, currentCanvasSize.width, currentCanvasSize.height, currentViewport);
    context.strokeStyle = 'rgba(59, 130, 246, 0.95)';
    context.lineWidth = 1.5;
    context.strokeRect(rect.x + 0.75, rect.y + 0.75, Math.max(1, rect.w - 1.5), Math.max(1, rect.h - 1.5));
  }, []);

  // Re-sample the composite thumbnail when the document changes.
  useEffect(() => {
    if (!bridge || !hasDocument) {
      thumbnailRef.current = null;
      draw();
      return undefined;
    }

    let cancelled = false;
    const frame = window.requestAnimationFrame(() => {
      if (cancelled) {
        return;
      }

      const sample = bridge.captureCompositeSample(SAMPLE_MAX_EDGE);

      if (sample && sample.width > 0 && sample.height > 0) {
        const source = thumbnailRef.current ?? window.document.createElement('canvas');
        source.width = sample.width;
        source.height = sample.height;
        const sourceContext = source.getContext('2d');

        if (sourceContext) {
          const imageData = sourceContext.createImageData(sample.width, sample.height);
          imageData.data.set(sample.data);
          sourceContext.putImageData(imageData, 0, 0);
          thumbnailRef.current = source;
        }
      }

      draw();
    });

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frame);
    };
  }, [bridge, hasDocument, revision, draw]);

  // Redraw the viewport rectangle when the view (but not the pixels) changes.
  useEffect(() => {
    draw();
  }, [draw, viewport, canvasSize, documentWidth, documentHeight]);

  const recenter = useCallback((event: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    const { document, viewport: currentViewport, canvasSize: currentCanvasSize, setViewport } = useEditorStore.getState();

    if (!canvas || !document) {
      return;
    }

    const bounds = canvas.getBoundingClientRect();
    const minimapX = ((event.clientX - bounds.left) / bounds.width) * MINIMAP_WIDTH;
    const minimapY = ((event.clientY - bounds.top) / bounds.height) * MINIMAP_HEIGHT;
    const thumb = navigatorThumb(document.width, document.height, MINIMAP_WIDTH, MINIMAP_HEIGHT);
    setViewport(navigatorRecenterPan(thumb, minimapX, minimapY, currentCanvasSize.width, currentCanvasSize.height, currentViewport));
  }, []);

  return (
    <div className="flex flex-col items-center gap-2 p-2">
      {hasDocument ? (
        <canvas
          aria-label="Navigator minimap. Click or drag to recenter the view."
          className="cursor-pointer rounded border border-border bg-canvas"
          onPointerDown={(event) => {
            // Recenter first so a click still works even if pointer capture is
            // unavailable; capture only enables the optional drag-to-pan.
            recenter(event);

            try {
              event.currentTarget.setPointerCapture(event.pointerId);
            } catch {
              // Pointer capture is best-effort; click-to-recenter already ran.
            }
          }}
          onPointerMove={(event) => {
            if (event.currentTarget.hasPointerCapture(event.pointerId)) {
              recenter(event);
            }
          }}
          ref={canvasRef}
          style={{ width: MINIMAP_WIDTH, height: MINIMAP_HEIGHT }}
        />
      ) : (
        <div className="flex h-28 w-full items-center justify-center px-3 text-center text-[11px] text-muted">
          Open a document to navigate it from a minimap.
        </div>
      )}
    </div>
  );
}
