import type { CSSProperties, ReactNode } from 'react';
import { createPortal } from 'react-dom';

import type { FrameSize } from '@/lib/document/canvasFrame';
import type { TrimRect } from '@/lib/document/trimScan';
import { percentText } from '@/lib/shell/copyFormat';
import type { ScopeSourceData } from '@/state/layerResourceBridge';
import { useEditorStore } from '@/state/editorStore';

import { PhotoSample } from './SizeMiniature';

/** The room round the photo, thin enough to read what is about to go. */
const LEAVING = 'color-mix(in srgb, var(--bg-canvas) 78%, transparent)';

type Place = (rect: TrimRect) => CSSProperties;

/**
 * Marks laid over the open photo at its own zoom, under the dialog and out of the pointer's way. They live in the canvas
 * workspace, so they are clipped to it, and they touch neither the document nor History.
 */
export function OnPhoto({ children }: { children: (place: Place) => ReactNode }) {
  const { panX, panY, zoom } = useEditorStore((state) => state.viewport);
  const workspace = globalThis.document.getElementById('canvas-workspace');
  if (!workspace) return null;
  const place: Place = (rect) => ({
    height: rect.height * zoom, left: panX + rect.x * zoom, top: panY + rect.y * zoom, width: rect.width * zoom,
  });
  return createPortal(
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-10 overflow-hidden" data-photo-frame-preview>{children(place)}</div>,
    workspace,
  );
}

/** Everything in `outer` that `inner` leaves uncovered, as one clipped box. */
function Surround({ className, inner, outer, place, style }: {
  className?: string; inner: TrimRect; outer: TrimRect; place: Place; style?: CSSProperties;
}) {
  const across = (x: number) => percentText((x - outer.x) / outer.width, 4);
  const down = (y: number) => percentText((y - outer.y) / outer.height, 4);
  const [left, right] = [across(Math.max(outer.x, inner.x)), across(Math.min(outer.x + outer.width, inner.x + inner.width))];
  const [top, bottom] = [down(Math.max(outer.y, inner.y)), down(Math.min(outer.y + outer.height, inner.y + inner.height))];
  const hole = `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${left} ${top}, ${right} ${top}, ${right} ${bottom}, ${left} ${bottom}, ${left} ${top})`;
  return <div className={`absolute ${className ?? ''}`} style={{ ...style, ...place(outer), clipPath: hole }} />;
}

/** The new bounds on the photo itself: what is added shows its fill, what is cut sinks into the ground round the photo. */
export function FrameOnPhoto({ cuts, fill, frame, photo }: {
  cuts: boolean;
  /** The color of added canvas; absent, it shows as see-through. */
  fill?: string;
  frame: TrimRect;
  photo: FrameSize;
}) {
  const whole: TrimRect = { height: photo.height, width: photo.width, x: 0, y: 0 };
  return (
    <OnPhoto>
      {(place) => (
        <>
          <Surround className="checkerboard" inner={whole} outer={frame} place={place} style={fill ? { background: fill } : undefined} />
          <Surround inner={frame} outer={whole} place={place} style={{ background: LEAVING }} />
          <div
            className="absolute"
            style={{ ...place(frame), boxShadow: `0 0 0 1.5px ${cuts ? 'var(--door)' : 'var(--canvas-ink)'}, 0 0 0 2.5px var(--canvas-ink-casing)` }}
          />
        </>
      )}
    </OnPhoto>
  );
}

/** The photo turned in place on the canvas that will hold it. */
export function TurnOnPhoto({ degrees, photo, sample, size }: {
  degrees: number;
  photo: FrameSize;
  sample: ScopeSourceData;
  size: FrameSize;
}) {
  const canvas = { ...size, x: (photo.width - size.width) / 2, y: (photo.height - size.height) / 2 };
  return (
    <OnPhoto>
      {(place) => (
        <>
          {/* The room, over the unturned photo. */}
          <div className="absolute inset-0 bg-canvas" />
          <div className="checkerboard absolute overflow-hidden" style={{ ...place(canvas), boxShadow: '0 0 0 1.5px var(--canvas-ink), 0 0 0 2.5px var(--canvas-ink-casing)' }}>
            <div
              className="absolute left-1/2 top-1/2"
              style={{ ...place({ ...photo, x: 0, y: 0 }), left: '50%', top: '50%', transform: `translate(-50%, -50%) rotate(${String(degrees)}deg)` }}
            >
              <PhotoSample sample={sample} />
            </div>
          </div>
        </>
      )}
    </OnPhoto>
  );
}
