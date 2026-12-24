import { useCanvasPointer } from '@/state/canvasPointerStore';
import { useEditorStore } from '@/state/editorStore';
import type { GuideDragSession } from '@/ui/canvas/hooks/interactionTypes';

import { guidesWithDraft } from './overlayPainters';

interface RulerMarksProps {
  axis: 'x' | 'y';
  /** Where the strip starts in canvas pixels: the vertical ruler begins under the horizontal one. */
  stripOffset?: number;
}

/**
 * What a ruler points at besides its numbers: the reach of the selection, a notch at each guide and the hairline that
 * follows the pointer. Each owns its subscriptions, so a pointer move re-renders one line and never the ruler canvases.
 */
export function RulerMarks({ guideDraft, ...strip }: RulerMarksProps & { guideDraft: GuideDragSession | null }) {
  return <>
    <RulerSelectionSpan {...strip} />
    <RulerGuideNotches {...strip} guideDraft={guideDraft} />
    <RulerPointerMark {...strip} />
  </>;
}

function RulerSelectionSpan({ axis, stripOffset = 0 }: RulerMarksProps) {
  const bounds = useEditorStore((state) => state.document?.selection?.bounds ?? null);
  const viewport = useEditorStore((state) => state.viewport);
  if (!bounds) return null;
  const horizontal = axis === 'x';
  const pan = (horizontal ? viewport.panX : viewport.panY) - stripOffset;
  const from = Math.round(pan + (horizontal ? bounds.x : bounds.y) * viewport.zoom);
  const length = Math.max(1, Math.round(pan + (horizontal ? bounds.x + bounds.w : bounds.y + bounds.h) * viewport.zoom) - from);
  return <span
    aria-hidden="true"
    className={'absolute left-0 top-0 bg-canvas-ink opacity-20 ' + (horizontal ? 'h-full' : 'w-full')}
    style={horizontal ? { transform: `translateX(${from.toString()}px)`, width: length } : { transform: `translateY(${from.toString()}px)`, height: length }}
  />;
}

/** A small arrow on the ruler's inner edge at each guide it measures, pointing at the line. */
function RulerGuideNotches({ axis, guideDraft, stripOffset = 0 }: RulerMarksProps & { guideDraft: GuideDragSession | null }) {
  const guides = useEditorStore((state) => (state.showGuides ? state.document?.guides : undefined));
  const viewport = useEditorStore((state) => state.viewport);
  const horizontal = axis === 'x';
  if (!guides) return null;
  return <>{guidesWithDraft(guides, guideDraft?.discard ? null : guideDraft).map((guide) => {
    if ((guide.orientation === 'vertical') !== horizontal) return null;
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

function RulerPointerMark({ axis, stripOffset = 0 }: RulerMarksProps) {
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
