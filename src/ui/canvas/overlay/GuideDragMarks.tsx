import { useLayoutEffect, useRef } from 'react';

import { guideGaps, type GuidePart } from '@/lib/shell/guideSnap';
import type { CanvasSize, Viewport } from '@/model/EditorValueTypes';
import type { Document } from '@/model/Document';
import type { GuideOrientation } from '@/model/Guide';
import { useEditorStore } from '@/state/editorStore';
import type { GuideDragSession } from '@/ui/canvas/hooks/interactionTypes';

import { READOUT } from './markPainters';
import { RULER_LEFT_WIDTH, RULER_TOP_HEIGHT } from './overlayPainters';
import { PhotoPlate } from './PhotoPlate';

/** From the pointer to the line of figures. The position plate hangs below and right of the pointer, so they sit above, or left. */
const FIGURES_OFF = { vertical: 30, horizontal: 48 } as const;
/** Past the position plate, for where the figures have no room on their own side. */
const FIGURES_PAST_PLATE = { vertical: 62, horizontal: 210 } as const;
/** From the guide to the figure on each side of it: clear of the sign that sits on the guide. */
const FIGURE_GAP = 14;
const FIGURE_HALF = { vertical: 11, horizontal: 26 } as const;
/** The shortest way a guide fades over, when the photo nearly touches the ruler. */
const MIN_FADE_PX = 32;

interface PhotoSpan { left: number; right: number; top: number; bottom: number }

/**
 * What a guide says while it is in the hand: how far it is from the nearest guide or edge on each side, a sign when it
 * catches the middle or a third, and, once it has left the photo, the line itself, fading out toward the ruler.
 */
export function GuideDragMarks({ canvasSize, document, draft, span, viewport }: {
  canvasSize: CanvasSize; document: Document; draft: GuideDragSession | null; span: PhotoSpan; viewport: Viewport;
}) {
  const showRulers = useEditorStore((state) => state.showRulers);
  return <>
    <LeavingGuide canvasSize={canvasSize} document={document} draft={draft} showRulers={showRulers} span={span} viewport={viewport} />
    {draft?.moved && !draft.discard
      ? <GuideMeasure canvasSize={canvasSize} document={document} draft={draft} showRulers={showRulers} viewport={viewport} /> : null}
  </>;
}

/** The canvas paints a guide only over the photo. Past the edge this line takes over, and after the release it finishes the fade. */
function LeavingGuide({ canvasSize, document, draft, showRulers, span, viewport }: {
  canvasSize: CanvasSize; document: Document; draft: GuideDragSession | null; showRulers: boolean; span: PhotoSpan; viewport: Viewport;
}) {
  const line = useRef<HTMLSpanElement | null>(null);
  useLayoutEffect(() => {
    const { style } = line.current!;
    if (!draft) {
      // The place stays: only the opacity runs out.
      style.transition = 'opacity var(--mo-exit) var(--ease-out)';
      style.opacity = '0';
      return;
    }
    style.transition = 'none';
    const vertical = draft.orientation === 'vertical';
    const pan = vertical ? viewport.panX : viewport.panY;
    const at = pan + draft.position * viewport.zoom;
    const end = pan + (vertical ? document.width : document.height) * viewport.zoom;
    const ruler = showRulers ? (vertical ? RULER_LEFT_WIDTH : RULER_TOP_HEIGHT) : 0;
    const past = at < pan ? pan - at : at - end;
    const room = at < pan ? pan - ruler : (vertical ? canvasSize.width : canvasSize.height) - end;
    style.opacity = draft.moved && draft.discard && past > 0 ? Math.max(0, 1 - past / Math.max(MIN_FADE_PX, room)).toFixed(3) : '0';
    style.transform = vertical ? `translate(${(Math.round(at) - 1).toString()}px, ${span.top.toString()}px)`
      : `translate(${span.left.toString()}px, ${(Math.round(at) - 1).toString()}px)`;
    style.width = `${(vertical ? 3 : span.right - span.left).toString()}px`;
    style.height = `${(vertical ? span.bottom - span.top : 3).toString()}px`;
    style.background = `repeating-linear-gradient(${vertical ? '180deg' : '90deg'}, var(--canvas-ink) 0 8px, transparent 8px 12px)`;
    style.filter = 'drop-shadow(0 0 1px var(--canvas-ink-casing))';
  });
  return <span
    aria-hidden="true"
    className="pointer-events-none absolute left-0 top-0 z-[8] opacity-0"
    data-guide-leaving=""
    ref={line}
  />;
}

/** One decimal at most: a guide on the middle of an odd-sized photo stands on a half pixel. */
const figure = (px: number) => (Math.round(px * 10) / 10).toString();

function GuideMeasure({ canvasSize, document, draft, showRulers, viewport }: {
  canvasSize: CanvasSize; document: Document; draft: GuideDragSession; showRulers: boolean; viewport: Viewport;
}) {
  const { orientation, point, position, snap } = draft;
  const vertical = orientation === 'vertical';
  const { before, after } = guideGaps({ id: draft.guideId, orientation, position }, document.guides, document);
  const line = Math.round((vertical ? viewport.panX : viewport.panY) + position * viewport.zoom);
  const pointer = vertical ? viewport.panY + point.y * viewport.zoom : viewport.panX + point.x * viewport.zoom;
  const start = (showRulers ? (vertical ? RULER_TOP_HEIGHT : RULER_LEFT_WIDTH) : 0) + FIGURE_HALF[orientation] + 6;
  const end = (vertical ? canvasSize.height : canvasSize.width) - FIGURE_HALF[orientation] - 6;
  const near = pointer - FIGURES_OFF[orientation];
  const cross = Math.round(Math.min(end, Math.max(start, near < start ? pointer + FIGURES_PAST_PLATE[orientation] : near)));
  const place = (along: number, across: number) => `translate(${(vertical ? along : across).toString()}px, ${(vertical ? across : along).toString()}px)`;

  const side = (gap: number | null, direction: -1 | 1) => {
    if (gap === null) return null;
    const length = gap * viewport.zoom;
    const from = direction < 0 ? line - length : line;
    const shift = direction < 0 ? '-100%' : '0';
    return <span data-guide-gap={direction < 0 ? 'before' : 'after'} key={direction}>
      <span
        // Dashed in a crisp 3px dark casing, so a measure reads on white paper and never looks like a solid layer edge.
        className={'absolute left-0 top-0 ' + (vertical ? 'h-[3px]' : 'w-[3px]')}
        style={{
          background: vertical
            ? 'repeating-linear-gradient(90deg, var(--canvas-ink) 0 3px, transparent 3px 6px) center / 100% 1px no-repeat, repeating-linear-gradient(90deg, var(--canvas-ink-casing) 0 4px, transparent 4px 6px) center / 100% 3px no-repeat'
            : 'repeating-linear-gradient(180deg, var(--canvas-ink) 0 3px, transparent 3px 6px) center / 1px 100% no-repeat, repeating-linear-gradient(180deg, var(--canvas-ink-casing) 0 4px, transparent 4px 6px) center / 3px 100% no-repeat',
          transform: place(from, cross - 1), [vertical ? 'width' : 'height']: length,
        }}
      />
      <span
        className={'absolute left-0 top-0 bg-canvas-ink shadow-[0_0_0_1px_var(--canvas-ink-casing)] ' + (vertical ? 'h-[9px] w-px' : 'h-px w-[9px]')}
        style={{ transform: place(Math.round(direction < 0 ? from : from + length), cross - 4) }}
      />
      <PhotoPlate
        className="absolute left-0 top-0"
        style={{ transform: `${place(line + direction * FIGURE_GAP, cross)} translate(${vertical ? shift : '-50%'}, ${vertical ? '-50%' : shift})` }}
        text={figure(gap)}
      />
    </span>;
  };

  return <div aria-hidden="true" className="pointer-events-none absolute left-0 top-0 z-[9]" data-guide-measure={orientation}>
    {side(before, -1)}
    {side(after, 1)}
    {snap?.part ? <span className="absolute left-0 top-0" style={{ transform: place(line, cross) }}>
      <GuidePartSign key={snap.part} orientation={orientation} part={snap.part} />
    </span> : null}
  </div>;
}

const PART_FILL: Readonly<Record<GuidePart, number>> = { half: 6, 'first-third': 4, 'second-third': 8 };

/** The photo as a bar, filled as far as the guide has come: half, a third or two thirds. */
function GuidePartSign({ orientation, part }: { orientation: GuideOrientation; part: GuidePart }) {
  return <svg
    className="absolute -left-2.5 -top-2.5 animate-pop-in motion-reduce:animate-none"
    data-guide-part={part}
    height="20" viewBox="0 0 20 20" width="20"
  >
    <circle cx="10" cy="10" fill="none" r="8.5" stroke="var(--canvas-ink-casing)" strokeWidth="3" />
    <circle cx="10" cy="10" fill={READOUT.fill} r="8.5" stroke="var(--canvas-ink)" strokeWidth="1.25" />
    <g transform={orientation === 'horizontal' ? 'rotate(90 10 10)' : undefined}>
      <rect fill="none" height="5" rx="1" stroke={READOUT.text} width="11" x="4.5" y="7.5" />
      <rect fill={READOUT.text} height="6" rx="1" width={PART_FILL[part]} x="4" y="7" />
    </g>
  </svg>;
}
