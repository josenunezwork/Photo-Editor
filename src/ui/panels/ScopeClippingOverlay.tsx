import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import type { ScopeSource } from '@/lib/shell/scopes';
import { useEditorStore } from '@/state/editorStore';

import { paintClippingOverlay, readScopeInks } from './scopePainter';

/** Fine enough for clean edges at Fit; read once per finished edit, never during a drag. */
const OVERLAY_MAX_EDGE = 1024;

export interface ScopeClippingOverlayProps {
  /** What the figures were read from: a new one means the photo changed. */
  measured: ScopeSource;
  live: boolean;
  shadows: boolean;
  highlights: boolean;
  /** Repaints when the document theme changes, because CSS colour tokens are resolved into canvas pixels. */
  themeKey: number;
}

/** Marks the lost tones on the photo. Display only: never in the document, History or an export. */
export function ScopeClippingOverlay({ measured, live, shadows, highlights, themeKey }: ScopeClippingOverlayProps) {
  const [host] = useState(() => globalThis.document.getElementById('canvas-workspace'));
  const documentWidth = useEditorStore((state) => state.document?.width ?? 0);
  const documentHeight = useEditorStore((state) => state.document?.height ?? 0);
  const viewport = useEditorStore((state) => state.viewport);
  // Compare puts Before on the canvas and Crop may turn the photo under its frame: the marks fit neither.
  const away = useEditorStore((state) => state.compareEffectsEnabled || state.compareEffectsPeek || state.activeTool === 'crop');
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sharp = useRef<{ of: ScopeSource; source: ScopeSource } | null>(null);

  // Read and painted in one step before the browser paints, so an edit never shows the coarse marks in between.
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return;
    if (!live && sharp.current?.of !== measured) {
      const read = useEditorStore.getState().resourceBridge?.captureCompositeSample(OVERLAY_MAX_EDGE);
      sharp.current = { of: measured, source: read && read.width > 0 ? read : measured };
    }
    const source = live ? measured : sharp.current?.source ?? measured;
    if (canvas.width !== source.width || canvas.height !== source.height) {
      canvas.width = source.width;
      canvas.height = source.height;
    }
    paintClippingOverlay(context, source, readScopeInks(), { shadows, highlights });
  }, [away, highlights, live, measured, shadows, themeKey]);

  if (!host || away) return null;

  return createPortal(
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-[3] overflow-hidden"
      data-scope-clipping-overlay={shadows && highlights ? 'both' : shadows ? 'shadows' : 'highlights'}
    >
      <canvas
        className="absolute"
        ref={canvasRef}
        style={{
          left: viewport.panX,
          top: viewport.panY,
          width: documentWidth * viewport.zoom,
          height: documentHeight * viewport.zoom,
          imageRendering: viewport.zoom >= 1.5 ? 'pixelated' : undefined,
        }}
      />
    </div>,
    host,
  );
}
