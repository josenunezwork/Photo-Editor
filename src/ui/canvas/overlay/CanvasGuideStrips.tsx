import { useEffect, useRef, useState, type Dispatch, type PointerEvent, type SetStateAction } from 'react';

import { DEFAULT_GUIDE_SNAP_THRESHOLD_PX as REACH } from '@/lib/shell/guides';
import type { Document } from '@/model/Document';
import type { CanvasSize, Viewport } from '@/model/EditorValueTypes';
import type { Guide } from '@/model/Guide';
import { guidePositionText } from '@/ui/canvas/photoReadoutText';
import { canvasCursor } from '@/ui/canvas/cursors/canvasCursors';
import type { GuideDragSession } from '@/ui/canvas/hooks/interactionTypes';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';

import { GuideDragMarks } from './GuideDragMarks';
import { guideAccessibleLabel } from './overlayPainters';
import { PhotoPlate } from './PhotoPlate';

/** The line lights at once; its plate waits for a hand that stops there, so crossing the photo flashes nothing. */
const PLATE_REST_MS = 220;
/** How long the plate stays after an arrow key has moved a guide. */
const PLATE_NUDGE_MS = 900;
const PLATE_GAP = 14;
/** Room the plate and its hint need before they flip to the pointer's other side. */
const PLATE_ROOM = { width: 230, height: 40 };
/** Clear of the ruler and the photo's corner. */
const KEYBOARD_PLATE_INSET = 40;

export interface GuideStripsProps {
  canvasSize: CanvasSize;
  document: Document;
  draft: GuideDragSession | null;
  /** Only Move takes hold of a guide; under any other tool the strips let the press through. */
  grabbable: boolean;
  select: Dispatch<SetStateAction<string | null>>;
  selectedId: string | null;
  viewport: Viewport;
}

/**
 * One transparent strip per guide, as wide as its snap distance: the hover, the keyboard focus and the position plate.
 * The lines themselves are painted by the overlay. The strips must stay direct children of the canvas surface: that is
 * how they step aside while it is pressed, so a layer dragged across a guide keeps the Move cursor.
 */
export function CanvasGuideStrips({ canvasSize, document, draft, grabbable, select, selectedId, viewport }: GuideStripsProps) {
  const [rest, setRest] = useState<{ id: string; at: LocalPoint } | null>(null);
  const [keyboardId, setKeyboardId] = useState<string | null>(null);
  const timer = useRef<number | null>(null);
  const clearTimer = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => clearTimer, []);
  // An arrow key moves the selected guide with no pointer near it, so its new place is said beside the line for a moment.
  const [nudgedId, setNudgedId] = useState<string | null>(null);
  const selectedPosition = document.guides.find(({ id }) => id === selectedId)?.position;
  const seen = useRef({ id: selectedId, position: selectedPosition, dragged: false });
  useEffect(() => {
    const last = seen.current;
    seen.current = { id: selectedId, position: selectedPosition, dragged: draft !== null };
    if (draft || last.dragged || !selectedId || last.id !== selectedId || last.position === selectedPosition) return;
    setNudgedId(selectedId);
  }, [draft, selectedId, selectedPosition]);
  useEffect(() => {
    if (!nudgedId) return;
    const done = window.setTimeout(() => setNudgedId(null), PLATE_NUDGE_MS);
    return () => window.clearTimeout(done);
  }, [nudgedId, selectedPosition]);
  const leave = () => {
    clearTimer();
    setRest(null);
  };
  const hover = (event: PointerEvent<HTMLButtonElement>, id: string) => {
    if (event.buttons !== 0 || event.pointerType === 'touch') return;
    const surface = event.currentTarget.parentElement?.getBoundingClientRect();
    if (!surface) return;
    const at = { x: event.clientX - surface.left, y: event.clientY - surface.top };
    clearTimer();
    if (rest?.id === id) setRest({ id, at });
    else timer.current = window.setTimeout(() => setRest({ id, at }), PLATE_REST_MS);
  };

  const span = {
    left: Math.max(0, viewport.panX), right: Math.min(canvasSize.width, viewport.panX + document.width * viewport.zoom),
    top: Math.max(0, viewport.panY), bottom: Math.min(canvasSize.height, viewport.panY + document.height * viewport.zoom),
  };
  if (span.right <= span.left || span.bottom <= span.top) return null;
  const onScreen = (guide: Guide) => (guide.orientation === 'vertical' ? viewport.panX : viewport.panY) + guide.position * viewport.zoom;

  const nudged = nudgedId !== null && nudgedId === selectedId;
  const shownId = nudged ? nudgedId : (rest && grabbable ? rest.id : keyboardId === selectedId ? keyboardId : null);
  const plateGuide = draft ? undefined : document.guides.find(({ id }) => id === shownId);
  const plate = plateGuide && (() => {
    const line = onScreen(plateGuide);
    const at = !nudged && rest?.id === plateGuide.id ? rest.at : plateGuide.orientation === 'vertical'
      ? { x: line, y: span.top + KEYBOARD_PLATE_INSET } : { x: span.left + KEYBOARD_PLATE_INSET, y: line };
    const flipX = at.x + PLATE_ROOM.width > canvasSize.width;
    const flipY = at.y + PLATE_ROOM.height > canvasSize.height;
    return (
      <PhotoPlate
        className="absolute left-0 top-0 z-[9]"
        data-guide-plate={plateGuide.id}
        hint={nudged ? undefined : rest ? 'Double-click to type' : 'Arrows move it'}
        style={{ transform: `translate(${Math.round(at.x + (flipX ? -PLATE_GAP : PLATE_GAP)).toString()}px, ${Math.round(at.y + (flipY ? -PLATE_GAP : PLATE_GAP)).toString()}px) translate(${flipX ? '-100%' : '0'}, ${flipY ? '-100%' : '0'})` }}
        text={guidePositionText(plateGuide.orientation, plateGuide.position)}
      />
    );
  })();

  return (
    <>
      {document.guides.map((stored) => {
        const guide = draft?.guideId === stored.id ? { ...stored, position: draft.position } : stored;
        const vertical = guide.orientation === 'vertical';
        const start = onScreen(guide) - REACH;
        // Whole pixels, over the painted line: the strip itself starts between two.
        const line = Math.round(onScreen(guide)) - 2 - start;
        return (
          <button
            aria-describedby="canvas-guide-instructions"
            aria-keyshortcuts={vertical ? 'ArrowLeft ArrowRight Shift+ArrowLeft Shift+ArrowRight Delete' : 'ArrowUp ArrowDown Shift+ArrowUp Shift+ArrowDown Delete'}
            aria-label={guideAccessibleLabel(guide)}
            // No ring: it boxed the whole height of the photo. A focused guide is painted heavy and shows its plate.
            className="group absolute z-[8] border-0 bg-transparent p-0 outline-none [:active>&:not(:active)]:!pointer-events-none"
            data-canvas-guide-id={guide.id}
            key={guide.id}
            onBlur={() => {
              setKeyboardId(null);
              select((current) => (current === guide.id ? null : current));
            }}
            onFocus={(event) => {
              if (event.currentTarget.matches(':focus-visible')) setKeyboardId(guide.id);
              select(guide.id);
            }}
            onPointerDown={leave}
            onPointerLeave={leave}
            onPointerMove={(event) => hover(event, guide.id)}
            style={{
              cursor: canvasCursor(vertical ? 'cursor-ew-resize' : 'cursor-ns-resize', { tool: null }),
              pointerEvents: grabbable ? 'auto' : 'none',
              ...(vertical ? { height: span.bottom - span.top, left: start, top: span.top, width: REACH * 2 }
                : { height: REACH * 2, left: span.left, top: start, width: span.right - span.left }),
            }}
            type="button"
          >
            {draft ? null : <span
              aria-hidden="true"
              // Transparent to the press: the canvas asks whether its target is the strip itself.
              className={'pointer-events-none absolute hidden group-hover:block ' + (vertical ? 'inset-y-0 w-[5px]' : 'inset-x-0 h-[5px]')}
              style={{
                ...(vertical ? { left: line } : { top: line }),
                background: vertical
                  ? 'repeating-linear-gradient(180deg, var(--canvas-ink) 0 8px, transparent 8px 12px) center / 3px 100% no-repeat, repeating-linear-gradient(180deg, var(--canvas-ink-casing) 0 8px, transparent 8px 12px) center / 5px 100% no-repeat'
                  : 'repeating-linear-gradient(90deg, var(--canvas-ink) 0 8px, transparent 8px 12px) center / 100% 3px no-repeat, repeating-linear-gradient(90deg, var(--canvas-ink-casing) 0 8px, transparent 8px 12px) center / 100% 5px no-repeat',
              }}
            />}
          </button>
        );
      })}
      {plate}
      <GuideDragMarks canvasSize={canvasSize} document={document} draft={draft} span={span} viewport={viewport} />
    </>
  );
}
