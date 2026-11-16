import { useEffect, useRef } from 'react';

import type { PixelBuffer } from '@/lib/export/encode';

import { CULL_PREVIEW_ZOOM_IN, CULL_PREVIEW_ZOOM_OUT } from './cullPreviewCopy';

/** A definite viewport box fits portraits independently of the canvas's intrinsic bitmap size. */
export function CullPreviewCanvas({ pixels, zoomed, onToggleZoom }: {
  pixels: PixelBuffer; zoomed: boolean; onToggleZoom: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = pixels.width;
    canvas.height = pixels.height;
    canvas.getContext('2d')?.putImageData(
      new ImageData(new Uint8ClampedArray(pixels.data), pixels.width, pixels.height), 0, 0,
    );
  }, [pixels]);

  return <div className={zoomed ? 'grid min-h-full min-w-full w-max place-items-center' : 'absolute inset-0'}>
    <button aria-label={zoomed ? CULL_PREVIEW_ZOOM_OUT : CULL_PREVIEW_ZOOM_IN}
      aria-pressed={zoomed} className={`focus-ring relative block ${zoomed ? 'cursor-zoom-out' : 'h-full w-full cursor-zoom-in'}`}
      onClick={onToggleZoom} style={zoomed ? { width: pixels.width, height: pixels.height } : undefined} type="button">
      <canvas className="absolute inset-0 h-full w-full object-contain" data-cull-preview-canvas="true"
        data-cull-preview-zoom={zoomed ? '100' : 'fit'} ref={canvasRef} />
    </button>
  </div>;
}
