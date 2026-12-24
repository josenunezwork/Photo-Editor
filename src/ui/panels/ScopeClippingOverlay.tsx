import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import type { ScopeSource } from '@/lib/shell/scopes';
import { useEditorStore } from '@/state/editorStore';

import { useCompositeSample } from './compositeSample';
import { paintClippingOverlay, readScopeInks } from './scopePainter';

const CANVAS_AREA_ID = 'canvas-workspace';
/** Display-sharp readback edge used only while a clipping overlay switch is on. */
const OVERLAY_MAX_EDGE = 1024;

export interface ScopeClippingOverlayProps {
  fallbackSource: ScopeSource;
  live: boolean;
  shadows: boolean;
  highlights: boolean;
  /** Repaints when the document theme changes, because CSS colour tokens are resolved into canvas pixels. */
  themeKey: number;
}

/**
 * Ephemeral clipping mask drawn over the photo inside `#canvas-workspace`. It never touches the document, History, or
 * exports, and unmounts the moment the switches turn off or the Scopes panel closes.
 */
export function ScopeClippingOverlay({ fallbackSource, live, shadows, highlights, themeKey }: ScopeClippingOverlayProps) {
  const host = useCanvasArea();
  const documentWidth = useEditorStore((state) => state.document?.width ?? 0);
  const documentHeight = useEditorStore((state) => state.document?.height ?? 0);
  const viewport = useEditorStore((state) => state.viewport);
  const hubOpen = useEditorStore((state) => state.hubOpen);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sharpEdge = Math.min(OVERLAY_MAX_EDGE, Math.max(256, documentWidth, documentHeight));
  const sharpSample = useCompositeSample(sharpEdge);
  // Instant first frame and smooth slider drags use the already-captured scope sample; settled frames snap sharp.
  const source = !live && sharpSample && !sharpSample.live ? sharpSample.source : fallbackSource;
  const active = shadows || highlights;
  const visible = Boolean(host && documentWidth > 0 && documentHeight > 0 && !hubOpen && active);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!visible || !canvas) return;
    if (canvas.width !== source.width || canvas.height !== source.height) {
      canvas.width = source.width;
      canvas.height = source.height;
    }
    const context = canvas.getContext('2d');
    if (!context) return;
    paintClippingOverlay(context, source, readScopeInks(), { shadows, highlights });
  }, [highlights, shadows, source, themeKey, visible]);

  if (!visible || !host) return null;

  const mode = shadows && highlights ? 'both' : shadows ? 'shadows' : 'highlights';
  return createPortal(
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-[3] overflow-hidden"
      data-scope-clipping-overlay={mode}
    >
      <canvas
        className="pointer-events-none absolute select-none"
        ref={canvasRef}
        style={{
          left: viewport.panX,
          top: viewport.panY,
          width: documentWidth * viewport.zoom,
          height: documentHeight * viewport.zoom,
          imageRendering: viewport.zoom >= 1.5 ? 'pixelated' : 'auto',
        }}
      />
    </div>,
    host,
  );
}

function useCanvasArea(): HTMLElement | null {
  const [host, setHost] = useState<HTMLElement | null>(() =>
    typeof globalThis.document !== 'undefined' ? globalThis.document.getElementById(CANVAS_AREA_ID) : null,
  );
  useEffect(() => {
    setHost((current) => current ?? globalThis.document.getElementById(CANVAS_AREA_ID));
  }, []);
  return host;
}
