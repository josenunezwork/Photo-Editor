import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { seatsTouch, type CanvasSeatRect } from '@/lib/shell/canvasFitInsets';
import { useEditorStore } from '@/state/editorStore';
import { selectedAreaOnScreen } from '@/ui/canvas/overlay/selectedAreaOnScreen';

/** The cursor and what lies right beside it. */
const HAND_REACH = 28;
/** The hand, a zoom or a pan has come to rest. */
const REST_MS = 120;
/** `right-3` and `left-3`; past the ruler, `left-10`. */
const EDGE = 12;
const PAST_RULER = 40;

export type ToolHintEnd = 'left' | 'right';
export interface ToolHintPlace {
  /** Its end of the strip above the photo. */
  readonly end: ToolHintEnd;
  /** A photo zoomed in reaches under it. */
  readonly overPhoto: boolean;
}

/** The hint keeps its end `was` unless it covers something the person works on there, and nothing at the other end. */
export function toolHintPlace(was: ToolHintEnd, seats: Readonly<Record<ToolHintEnd, CanvasSeatRect>>, photo: CanvasSeatRect, workedOn: readonly CanvasSeatRect[]): ToolHintPlace {
  const covers = (end: ToolHintEnd) => seatsTouch(seats[end], photo) && workedOn.some((spot) => seatsTouch(seats[end], spot));
  const other = was === 'left' ? 'right' : 'left', end = covers(was) && !covers(other) ? other : was;
  return { end, overPhoto: seatsTouch(seats[end], photo) };
}

const AT_HOME: ToolHintPlace = { end: 'left', overPhoto: false };

/** Where the hint `card` stands for `tool`. Asked when the tool is picked, and when the hand, the view or the selection has come to rest. */
export function useToolHintPlace(card: HTMLElement | null, tool: string): ToolHintPlace {
  const [place, setPlace] = useState(AT_HOME);
  const hand = useRef<CanvasSeatRect | null>(null);
  const rested = useRef<() => void>(() => undefined);
  useEffect(() => {
    // Followed before there is a hint, so that a tool picked by its key knows where the hand is. A hand on the hint's own buttons means the hint.
    const follow = ({ clientX: x, clientY: y, target }: PointerEvent) => {
      hand.current = target instanceof Element && target.closest('[data-tool-hint]') ? null
        : { left: x - HAND_REACH, right: x + HAND_REACH, top: y - HAND_REACH, bottom: y + HAND_REACH };
      rested.current();
    };
    window.addEventListener('pointermove', follow, { passive: true });
    return () => { window.removeEventListener('pointermove', follow); };
  }, []);
  useLayoutEffect(() => {
    const room = card?.parentElement;
    if (!card || !room) return undefined;
    let timer = 0, end: ToolHintEnd = 'left';
    const decide = () => {
      const { document: photo, viewport: { panX, panY, zoom }, showRulers } = useEditorStore.getState();
      if (!photo) return;
      const space = room.getBoundingClientRect(), { width, height } = card.getBoundingClientRect(), top = space.top + card.offsetTop;
      const seat = (left: number): CanvasSeatRect => ({ left, right: left + width, top, bottom: top + height });
      const next = toolHintPlace(end, { left: seat(space.left + (showRulers ? PAST_RULER : EDGE)), right: seat(space.right - EDGE - width) },
        { left: space.left + panX, top: space.top + panY, right: space.left + panX + photo.width * zoom, bottom: space.top + panY + photo.height * zoom },
        [selectedAreaOnScreen(), hand.current].filter((spot) => spot !== null));
      ({ end } = next);
      setPlace((was) => was.end === next.end && was.overPhoto === next.overPhoto ? was : next);
    };
    decide();
    rested.current = () => { window.clearTimeout(timer); timer = window.setTimeout(decide, REST_MS); };
    const stop = useEditorStore.subscribe((state, before) => {
      if (state.viewport !== before.viewport || state.document?.selection !== before.document?.selection) rested.current();
    });
    return () => { stop(); window.clearTimeout(timer); rested.current = () => undefined; };
  }, [card, tool]);
  // Crop's hint stands at the foot, where the view bar has the other end.
  return tool === 'crop' ? AT_HOME : place;
}
