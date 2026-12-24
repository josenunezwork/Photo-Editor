import { useEffect, useRef, useState, type CSSProperties } from 'react';

import type { TrimRect } from '@/lib/document/trimScan';
import type { FrameSize } from '@/lib/document/canvasFrame';
import { useEditorStore } from '@/state/editorStore';
import type { ScopeSourceData } from '@/state/layerResourceBridge';

const THUMBNAIL_EDGE = 320;

/** Image Size, Canvas Size, Rotate and Trim stand beside the photo they change, all at one width. */
export const FRAME_SHEET_WIDTH_CLASS = 'w-[min(400px,calc(100vw-24px))]';

/** A small copy of the open photo, read once per visit. Null until it arrives, and where it cannot be read. */
export function usePhotoThumbnail(open: boolean, edge = THUMBNAIL_EDGE): ScopeSourceData | null {
  const [thumbnail, setThumbnail] = useState<ScopeSourceData | null>(null);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void useEditorStore.getState().resourceBridge?.captureCompositeSampleAsync?.(edge, controller.signal)
      .then((sample) => { if (!controller.signal.aborted) setThumbnail(sample); })
      .catch(() => undefined);
    return () => controller.abort();
  }, [edge, open]);
  return thumbnail;
}

function share(value: number, whole: number): string {
  return ((value / whole) * 100).toFixed(3) + '%';
}

/** The copy of the photo, stretched over whatever box holds it; a plain tile until it arrives. */
export function PhotoSample({ sample }: { sample: ScopeSourceData | null }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !sample) return;
    canvas.width = sample.width;
    canvas.height = sample.height;
    canvas.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(sample.data), sample.width, sample.height), 0, 0);
  }, [sample]);
  return sample ? <canvas className="block h-full w-full" ref={canvasRef} /> : <div className="h-full w-full bg-control-fill-hover" />;
}

/**
 * The photo at its new size against its old one, both to one scale and standing on the same corner, so a smaller photo
 * is seen to shrink and a larger one to outgrow its old outline.
 */
export function SizeMiniature({ height, photo, target, thumbnail, width }: {
  height: number; photo: FrameSize; target: FrameSize; thumbnail: ScopeSourceData | null; width: number;
}) {
  const wide = Math.max(photo.width, target.width);
  const tall = Math.max(photo.height, target.height);
  const scale = Math.min(width / wide, height / tall);
  const box = (size: FrameSize): CSSProperties => ({ height: Math.max(2, size.height * scale), width: Math.max(2, size.width * scale) });
  const same = photo.width === target.width && photo.height === target.height;
  return (
    <div aria-hidden="true" className="grid shrink-0 place-items-center" data-size-miniature style={{ height, width }}>
      <div className="relative" style={{ height: tall * scale, width: wide * scale }}>
        <div className="absolute bottom-0 left-0 overflow-hidden rounded-[2px]" style={{ ...box(target), boxShadow: '0 0 0 1.5px var(--accent)' }}>
          <PhotoSample sample={thumbnail} />
        </div>
        {same ? null : <div className="absolute bottom-0 left-0 rounded-[2px] border border-dashed border-control" style={box(photo)} />}
      </div>
    </div>
  );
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
        <div className="absolute" style={place({ ...photo, x: 0, y: 0 })}><PhotoSample sample={thumbnail} /></div>
        <div
          className="absolute"
          data-frame-outline
          style={{ ...place(frame), boxShadow: `inset 0 0 0 1.5px ${cuts ? 'var(--warn)' : 'var(--accent)'}, 0 0 0 999px color-mix(in srgb, var(--bg-elevated) 72%, transparent)` }}
        />
      </div>
    </div>
  );
}
