import { useCanvasPointer } from '@/state/canvasPointerStore';
import { useEditorStore } from '@/state/editorStore';

/**
 * The hairline on a ruler that follows the pointer, as GIMP's and Photoshop's rulers mark it. It owns its two
 * subscriptions so a pointer move re-renders this one line and neither the ruler canvases nor CanvasView.
 *
 * `stripOffset` is where the strip starts in canvas pixels: the vertical ruler begins under the horizontal one.
 */
export function RulerPointerMark({ axis, stripOffset = 0 }: { axis: 'x' | 'y'; stripOffset?: number }) {
  const pointer = useCanvasPointer();
  const viewport = useEditorStore((state) => state.viewport);
  if (!pointer) return null;
  // The pointer is a whole document pixel; the mark sits at its centre, which shows once a pixel is large on screen.
  const pan = axis === 'x' ? viewport.panX : viewport.panY;
  const position = Math.round(pan + (pointer[axis] + 0.5) * viewport.zoom - stripOffset);
  return (
    <span
      aria-hidden="true"
      className={'absolute left-0 top-0 bg-accent ' + (axis === 'x' ? 'h-full w-px' : 'h-px w-full')}
      data-ruler-pointer={axis}
      style={{ transform: axis === 'x' ? `translateX(${position.toString()}px)` : `translateY(${position.toString()}px)` }}
    />
  );
}
