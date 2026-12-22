import { useEffect, useRef, useState, type CSSProperties } from 'react';

import type { TrimRect } from '@/lib/document/trimScan';
import type { FrameSize } from '@/lib/document/canvasFrame';
import { useEditorStore } from '@/state/editorStore';
import type { ScopeSourceData } from '@/state/layerResourceBridge';

const THUMBNAIL_EDGE = 320;

/** A small copy of the open photo, read once per visit. Null until it arrives, and where it cannot be read. */
export function usePhotoThumbnail(open: boolean): ScopeSourceData | null {
  const [thumbnail, setThumbnail] = useState<ScopeSourceData | null>(null);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void useEditorStore.getState().resourceBridge?.captureCompositeSampleAsync?.(THUMBNAIL_EDGE, controller.signal)
      .then((sample) => { if (!controller.signal.aborted) setThumbnail(sample); })
      .catch(() => undefined);
    return () => controller.abort();
  }, [open]);
  return thumbnail;
}

function share(value: number, whole: number): string {
  return ((value / whole) * 100).toFixed(3) + '%';
}

/**
 * The photo with its new frame drawn over it. `frame` is in the photo's own pixels, so it starts below zero where
 * canvas is added. What falls outside the frame is dimmed.
 */
export function FrameMiniature({ cuts, fill, frame, height, photo, thumbnail, width }: {
  cuts: boolean;
  /** The color of added canvas; absent, it shows as see-through. */
  fill?: string;
  frame: TrimRect;
  height: number;
  photo: FrameSize;
  thumbnail: ScopeSourceData | null;
  width: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !thumbnail) return;
    canvas.width = thumbnail.width;
    canvas.height = thumbnail.height;
    canvas.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(thumbnail.data), thumbnail.width, thumbnail.height), 0, 0);
  }, [thumbnail]);

  const x = Math.min(0, frame.x);
  const y = Math.min(0, frame.y);
  const wide = Math.max(photo.width, frame.x + frame.width) - x;
  const tall = Math.max(photo.height, frame.y + frame.height) - y;
  const scale = Math.min(width / wide, height / tall);
  const place = (rect: TrimRect): CSSProperties => ({
    height: share(rect.height, tall), left: share(rect.x - x, wide), top: share(rect.y - y, tall), width: share(rect.width, wide),
  });
  return (
    <div aria-hidden="true" className="grid shrink-0 place-items-center" data-frame-miniature style={{ height, width }}>
      <div className="relative overflow-hidden rounded-[2px]" style={{ height: Math.max(4, tall * scale), width: Math.max(4, wide * scale) }}>
        <div className="checkerboard absolute" data-frame-fill style={{ ...place(frame), ...(fill ? { background: fill } : {}) }} />
        <div className={`absolute ${thumbnail ? '' : 'bg-control-fill-hover'}`} style={place({ ...photo, x: 0, y: 0 })}>
          {thumbnail ? <canvas className="block h-full w-full" ref={canvasRef} /> : null}
        </div>
        <div
          className="absolute"
          data-frame-outline
          style={{ ...place(frame), boxShadow: `inset 0 0 0 1.5px ${cuts ? 'var(--warn)' : 'var(--accent)'}, 0 0 0 999px color-mix(in srgb, var(--bg-elevated) 72%, transparent)` }}
        />
      </div>
    </div>
  );
}
