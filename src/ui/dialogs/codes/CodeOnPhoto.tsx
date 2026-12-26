import { useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';

import type { BuiltCode, CodePlace } from '@/lib/codes/codeVector';
import { codeLogoRect } from '@/lib/vector/codeLogo';
import { svgPathData } from '@/lib/vector/svgPathData';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { Point } from '@/model/types';
import { useEditorStore } from '@/state/editorStore';
import { isPhotoSheetBackdrop } from '@/ui/dialogs/photoSheet';

import { codeCorners, movedPlace, pulledPlace } from './codePlace';

/** The width `CodeOnPhotoProps.drawing` is made with. */
export const DRAWN = 1000;
/** Screen pixels around a corner that take hold of it. */
const GRIP = 12;

interface CodeOnPhotoProps {
  /** The code drawn from 0,0 to `DRAWN`, so that moving it draws nothing anew. */
  readonly drawing: BuiltCode;
  readonly document: Document;
  /** An example, until there is something to hold. */
  readonly faint: boolean;
  /** The layer the code is kept in; null for a new one. */
  readonly layer: Layer | null;
  readonly onPlace: (next: CodePlace) => void;
  readonly place: CodePlace;
}

const workspace = () => globalThis.document.getElementById('canvas-workspace');

/** The pointer in photo pixels, also beyond the photo's edge. */
function photoPoint({ clientX, clientY }: PointerEvent): Point {
  const { panX, panY, zoom } = useEditorStore.getState().viewport;
  const { left = 0, top = 0 } = workspace()?.getBoundingClientRect() ?? {};
  return { x: (clientX - left - panX) / zoom, y: (clientY - top - panY) / zoom };
}

/** On which side of the line from `a` to `b` a point lies. */
const side = (a: Point, b: Point, { x, y }: Point) => Math.sign((b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x));

/** The code as it will stand on the photo, with corners to pull. */
export function CodeOnPhoto({ drawing, document, faint, layer, onPlace, place }: CodeOnPhotoProps) {
  const { panX, panY, zoom } = useEditorStore((state) => state.viewport);
  const { tall } = drawing;
  const now = useRef({ layer, onPlace, place, tall });
  now.current = { layer, onPlace, place, tall };

  useEffect(() => {
    let drag: { readonly corner: number | null; readonly from: Point; readonly place: CodePlace } | null = null;
    /** The corner under the pointer, null for the code itself, undefined for the photo beside it. */
    const under = (at: Point): number | null | undefined => {
      const corners = codeCorners(now.current.place, now.current.tall, now.current.layer);
      const grip = GRIP / useEditorStore.getState().viewport.zoom;
      const corner = corners.findIndex(({ x, y }) => Math.max(Math.abs(x - at.x), Math.abs(y - at.y)) <= grip);
      if (corner >= 0) return corner;
      const inner = side(corners[0], corners[1], corners[2]);
      return corners.every((from, index) => side(from, corners[(index + 1) % 4]!, at) === inner) ? null : undefined;
    };
    const down = (event: PointerEvent) => {
      if (event.button !== 0 || !isPhotoSheetBackdrop(event.target)) return;
      const from = photoPoint(event), corner = under(from);
      if (corner === undefined) return;
      event.preventDefault();
      drag = { corner, from, place: now.current.place };
    };
    const move = (event: PointerEvent) => {
      const at = photoPoint(event);
      if (drag) {
        now.current.onPlace(drag.corner === null ? movedPlace(drag.place, now.current.layer, drag.from, at)
          : pulledPlace(drag.place, now.current.tall, now.current.layer, drag.corner, at));
      } else if (isPhotoSheetBackdrop(event.target)) {
        const corner = under(at);
        event.target.style.cursor = corner === undefined ? '' : corner === null ? 'move' : corner % 2 ? 'nesw-resize' : 'nwse-resize';
      }
    };
    const up = () => { drag = null; };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
  }, []);

  const shapes = useMemo(() => {
    const logo = codeLogoRect(drawing.content);
    return (
      <>
        {drawing.content.shapes.map(({ fill, id, path, stroke }) => (
          <path d={svgPathData(path)} fill={fill.enabled ? fill.color : 'none'} key={id} stroke={stroke.enabled ? stroke.color : 'none'} strokeLinecap="round" strokeLinejoin="round" strokeWidth={stroke.width} />
        ))}
        {logo ? <image height={logo.h} href={drawing.content.code!.logo!.dataUrl} preserveAspectRatio="none" width={logo.w} x={logo.x} y={logo.y} /> : null}
      </>
    );
  }, [drawing]);

  const host = workspace();
  if (!host) return null;
  const corners = codeCorners(place, tall, layer), [start, right, , down] = corners;
  const matrix = [(right.x - start.x) / DRAWN, (right.y - start.y) / DRAWN, (down.x - start.x) / (DRAWN * tall), (down.y - start.y) / (DRAWN * tall), start.x, start.y];
  const outline = corners.map(({ x, y }) => `${x.toString()},${y.toString()}`).join(' ');
  return createPortal(
    <svg
      aria-hidden="true"
      className="pointer-events-none absolute left-0 top-0 z-10 overflow-visible"
      data-code-preview=""
      height={document.height * zoom}
      style={{ transform: `translate(${panX.toString()}px, ${panY.toString()}px)` }}
      viewBox={`0 0 ${document.width.toString()} ${document.height.toString()}`}
      width={document.width * zoom}
    >
      <g opacity={faint ? 0.4 : 1} transform={`matrix(${matrix.join(' ')})`}>{shapes}</g>
      <polygon fill="none" points={outline} stroke="#000000" strokeOpacity="0.45" strokeWidth={3 / zoom} />
      <polygon fill="none" points={outline} stroke="#ffffff" strokeWidth={1.25 / zoom} />
      {corners.map(({ x, y }, index) => (
        <rect fill="#ffffff" height={9 / zoom} key={index} stroke="#000000" strokeOpacity="0.55" strokeWidth={1 / zoom} width={9 / zoom} x={x - 4.5 / zoom} y={y - 4.5 / zoom} />
      ))}
    </svg>,
    host,
  );
}
