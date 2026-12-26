import type { CSSProperties } from 'react';

import type { TrimRect } from '@/lib/document/trimScan';
import type { FrameSize } from '@/lib/document/canvasFrame';
import type { ScopeSourceData } from '@/state/layerResourceBridge';

import { PhotoSample } from './SizeMiniature';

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
