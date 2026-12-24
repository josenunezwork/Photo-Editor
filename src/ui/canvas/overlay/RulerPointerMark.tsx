import { useCanvasPointer } from '@/state/canvasPointerStore';
import { useEditorStore } from '@/state/editorStore';
import type { GuideDragSession } from '@/ui/canvas/hooks/interactionTypes';

import { useDraggedExtent } from './draggedExtent';
import { guidesWithDraft } from './overlayPainters';

interface RulerMarksProps {
  axis: 'x' | 'y';
  /** Where the strip starts in canvas pixels: the vertical ruler begins under the horizontal one. */
  stripOffset?: number;
}

/**
 * What a ruler points at besides its numbers: the reach of the dragged layer or the selection, a notch at each guide and the hairline that
 * follows the pointer. Each owns its subscriptions, so a pointer move re-renders one line and never the ruler canvases.
 */
export function RulerMarks({ guideDraft, ...strip }: RulerMarksProps & { guideDraft: GuideDragSession | null }) {
  return <>
    <RulerSpan {...strip} />
    <RulerGuideNotches {...strip} guideDraft={guideDraft} />
    <RulerPointerMark {...strip} guideDraft={guideDraft} />
  </>;
}

/** The reach of the layer in the hand while one is dragged, else of the selection. A dragged layer's ends are ruled, to be read off. */
function RulerSpan({ axis, stripOffset = 0 }: RulerMarksProps) {
  const selection = useEditorStore((state) => state.document?.selection?.bounds ?? null);
  const dragged = useDraggedExtent();
  const viewport = useEditorStore((state) => state.viewport);
  const bounds = dragged ?? selection;
  if (!bounds) return null;
  const horizontal = axis === 'x';
  const pan = (horizontal ? viewport.panX : viewport.panY) - stripOffset;
  const from = Math.round(pan + (horizontal ? bounds.x : bounds.y) * viewport.zoom);
  const length = Math.max(1, Math.round(pan + (horizontal ? bounds.x + bounds.w : bounds.y + bounds.h) * viewport.zoom) - from);
  return <span
    aria-hidden="true"
    className={'absolute left-0 top-0 ' + (horizontal ? 'h-full ' : 'w-full ') + (dragged ? 'border-canvas-ink ' + (horizontal ? 'border-x' : 'border-y') : '')}
    data-ruler-drag={dragged ? axis : undefined}
    style={horizontal ? { transform: `translateX(${from.toString()}px)`, width: length + (dragged ? 1 : 0) }
      : { transform: `translateY(${from.toString()}px)`, height: length + (dragged ? 1 : 0) }}
  ><span className="absolute inset-0 bg-canvas-ink opacity-20" /></span>;
}

/** A small arrow on the ruler's inner edge at each guide it measures, pointing at the line. */
function RulerGuideNotches({ axis, guideDraft, stripOffset = 0 }: RulerMarksProps & { guideDraft: GuideDragSession | null }) {
  const guides = useEditorStore((state) => (state.showGuides ? state.document?.guides : undefined));
  const viewport = useEditorStore((state) => state.viewport);
  const horizontal = axis === 'x';
  if (!guides) return null;
  return <>{guidesWithDraft(guides, guideDraft?.discard ? null : guideDraft).map((guide) => {
    // A guide about to be deleted has no place to point at, least of all the one it was lifted from.
    if ((guide.orientation === 'vertical') !== horizontal || (guideDraft?.discard && guide.id === guideDraft.guideId)) return null;
    const at = Math.round((horizontal ? viewport.panX : viewport.panY) + guide.position * viewport.zoom - stripOffset);
    return <span
      aria-hidden="true"
      className={'absolute bg-canvas-ink ' + (horizontal
        ? 'bottom-0 left-[-3px] h-[5px] w-[7px] [clip-path:polygon(0_0,100%_0,50%_100%)]'
        : 'right-0 top-[-3px] h-[7px] w-[5px] [clip-path:polygon(0_0,100%_50%,0_100%)]')}
      data-ruler-guide={guide.id}
      key={guide.id}
      style={{ transform: horizontal ? `translateX(${at.toString()}px)` : `translateY(${at.toString()}px)` }}
    />;
  })}</>;
}

function RulerPointerMark({ axis, guideDraft, stripOffset = 0 }: RulerMarksProps & { guideDraft: GuideDragSession | null }) {
  const hovering = useCanvasPointer();
  const viewport = useEditorStore((state) => state.viewport);
  // A guide drag does not publish the pointer, and on the guide's own ruler its notch already says where it is.
  const pointer = guideDraft ? ((guideDraft.orientation === 'vertical') === (axis === 'x') ? null : guideDraft.point) : hovering;
  if (!pointer) return null;
  // The pointer is a whole document pixel; the mark sits at its centre, which shows once a pixel is large on screen.
  const pan = axis === 'x' ? viewport.panX : viewport.panY;
  const position = Math.round(pan + (Math.floor(pointer[axis]) + 0.5) * viewport.zoom - stripOffset);
  return (
    <span
      aria-hidden="true"
      className={'absolute left-0 top-0 bg-accent ' + (axis === 'x' ? 'h-full w-px' : 'h-px w-full')}
      data-ruler-pointer={axis}
      style={{ transform: axis === 'x' ? `translateX(${position.toString()}px)` : `translateY(${position.toString()}px)` }}
    />
  );
}
