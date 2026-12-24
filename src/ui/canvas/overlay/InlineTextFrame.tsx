import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

import { measureTextEditingLayout, textFrameBox, type TextFrameBox } from '@/lib/text/textFrame';
import type { TextDraftLayout } from '@/lib/text/textDraft';
import { dimensionText } from '@/lib/shell/copyFormat';
import type { TextContent } from '@/model/Layer';
import type { Point } from '@/model/types';
import { scaleTextContentUniformly } from '@/state/textStateHelpers';
import { cursorClassForTransformHandle, type TransformCorners } from '@/ui/canvas/geometry/rectTransform';
import type { TextBoxDragMark } from '@/ui/canvas/hooks/useInlineTextBox';
import { inlineTextBoxCopy } from '@/ui/canvas/textEditCopy';

import { HANDLE_FILL, readCanvasInk } from './canvasInk';
import { READOUT_TEXT, crispLine, handleSize } from './markPainters';

/** Which edges a handle takes: -1 the left or top one, 1 the right or bottom one. */
interface FrameHandle { readonly kind: 'corner' | 'edge'; readonly index: number; readonly sx: -1 | 0 | 1; readonly sy: -1 | 0 | 1; readonly label: string }
const CORNERS: readonly FrameHandle[] = [
  { kind: 'corner', index: 0, sx: -1, sy: -1, label: inlineTextBoxCopy.topLeft },
  { kind: 'corner', index: 1, sx: 1, sy: -1, label: inlineTextBoxCopy.topRight },
  { kind: 'corner', index: 3, sx: -1, sy: 1, label: inlineTextBoxCopy.bottomLeft },
  { kind: 'corner', index: 2, sx: 1, sy: 1, label: inlineTextBoxCopy.resize },
];
const SIDES: readonly FrameHandle[] = [
  { kind: 'edge', index: 0, sx: 0, sy: -1, label: inlineTextBoxCopy.top },
  { kind: 'edge', index: 3, sx: -1, sy: 0, label: inlineTextBoxCopy.left },
  { kind: 'edge', index: 2, sx: 0, sy: 1, label: inlineTextBoxCopy.bottom },
  { kind: 'edge', index: 1, sx: 1, sy: 0, label: inlineTextBoxCopy.width },
];
/** Under this on screen a side has no room for a handle between its corners. */
const SIDE_MARK_PX = 40;
/** A press reaches further out than in, so one on the last letters of a line still places the caret. */
const REACH_OUT_PX = 9;
const REACH_IN_PX = 3;

/** Where the text's own origin may go, in layer pixels. */
export interface TextOriginRoom { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }

interface Held {
  readonly handle: FrameHandle;
  readonly pointerId: number;
  readonly text: TextContent;
  /** In layer pixels, like every point here: the origin moves under the pointer when a left or top handle is held. */
  readonly box: TextFrameBox;
  readonly grab: Point;
  moved: boolean;
}

interface Props {
  readonly box: TextFrameBox;
  readonly overflowing: boolean;
  /** From a point round the text's origin to the screen pixels the frame is drawn in. */
  readonly project: (point: Point) => Point | null;
  readonly pointAt: (event: Pick<PointerEvent, 'clientX' | 'clientY'>) => Point | null;
  readonly room: TextOriginRoom;
  /** The draft as it is painted: its placeholder while it has no words. */
  readonly shown: (text: TextContent) => TextContent;
  readonly text: TextContent;
  readonly onLayoutChange: (patch: TextDraftLayout, drag?: TextBoxDragMark) => void;
  /** Without it click-made text keeps its size: only a box has handles. */
  readonly onScale?: (text: TextContent, drag?: TextBoxDragMark) => void;
}

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(Math.max(low, high), value));

/** The edges this handle moves, as the draft states them. */
function edgePatch({ sx, sy }: FrameHandle, { x, y, w, h }: TextFrameBox): TextDraftLayout {
  return {
    ...(sx < 0 ? { x } : {}), ...(sx ? { boxWidth: w } : {}),
    ...(sy < 0 ? { y } : {}), ...(sy ? { boxHeight: h } : {}),
  };
}

function stretched(handle: FrameHandle, box: TextFrameBox, to: Point, room: TextOriginRoom): TextFrameBox {
  const right = box.x + box.w, bottom = box.y + box.h;
  const x = handle.sx < 0 ? clamp(Math.round(to.x), room.left, right - 1) : box.x;
  const y = handle.sy < 0 ? clamp(Math.round(to.y), room.top, bottom - 1) : box.y;
  return {
    x, y,
    w: handle.sx < 0 ? right - x : handle.sx > 0 ? clamp(Math.round(to.x) - box.x, 1, room.right - box.x) : box.w,
    h: handle.sy < 0 ? bottom - y : handle.sy > 0 ? clamp(Math.round(to.y) - box.y, 1, room.bottom - box.y) : box.h,
  };
}

/** The same words larger or smaller, with the corner across from the held one staying where it is. */
function scaled(handle: FrameHandle, text: TextContent, box: TextFrameBox, scale: number, room: TextOriginRoom, shown: Props['shown']): TextContent | null {
  // Type sizes are stored whole, so the frame only stops where the applied text will.
  const next = scaleTextContentUniformly(text, Math.round(text.fontSize * scale) / text.fontSize);
  if (!next) return null;
  // Applying a text edit keeps these as they are, so the draft may not show them scaled.
  const { baselineShift, firstLineIndent, paragraphs, spaceAfter, spaceBefore } = text;
  const sized: TextContent = { ...next,
    ...(baselineShift === undefined ? {} : { baselineShift }), ...(firstLineIndent === undefined ? {} : { firstLineIndent }),
    ...(paragraphs === undefined ? {} : { paragraphs }), ...(spaceAfter === undefined ? {} : { spaceAfter }), ...(spaceBefore === undefined ? {} : { spaceBefore }) };
  const own = textFrameBox(sized, measureTextEditingLayout(shown(sized)));
  const x = handle.sx < 0 ? box.x + box.w - own.w - own.x : box.x - own.x;
  const y = handle.sy < 0 ? box.y + box.h - own.h - own.y : box.y - own.y;
  return { ...sized, x: clamp(Math.round(x), room.left, room.right - 1), y: clamp(Math.round(y), room.top, room.bottom - 1) };
}

/** The frame round text being typed. It is drawn like the canvas draws the finished text's, so the two look like one. */
export function InlineTextFrame({ box, onLayoutChange, onScale, overflowing, pointAt, project, room, shown, text }: Props) {
  const heldRef = useRef<Held | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const boxed = Boolean(text.boxWidth);
  // The Cancel and Apply strip steps aside while the frame is held.
  useLayoutEffect(() => {
    const editor = rootRef.current?.parentElement?.closest<HTMLElement>('[data-inline-text-editor]');
    if (!editor || !active) return undefined;
    editor.dataset['frameHeld'] = 'true';
    return () => { delete editor.dataset['frameHeld']; };
  }, [active]);

  const [pa, pb, pc, pd] = [
    { x: box.x, y: box.y }, { x: box.x + box.w, y: box.y }, { x: box.x + box.w, y: box.y + box.h }, { x: box.x, y: box.y + box.h },
  ].map(project);
  if (!pa || !pb || !pc || !pd) return null;
  const corners: TransformCorners = [pa, pb, pc, pd];
  const [a, b, c, d] = corners;
  const upright = Math.abs(a.y - b.y) < 0.01 && Math.abs(b.x - c.x) < 0.01 && Math.abs(c.y - d.y) < 0.01 && Math.abs(d.x - a.x) < 0.01;
  const ink = readCanvasInk();
  const at = (value: number) => (upright ? crispLine(value, ink) : value);
  const outline = 'M' + corners.map(corner => at(corner.x).toString() + ' ' + at(corner.y).toString()).join('L') + 'Z';
  const width = ink.light ? 2 : 1;
  const dash = overflowing ? '4 4' : undefined;
  const angle = upright ? 0 : Math.atan2(b.y - a.y, b.x - a.x);
  const across = Math.hypot(b.x - a.x, b.y - a.y), down = Math.hypot(d.x - a.x, d.y - a.y);
  const sides = boxed ? SIDES.filter(({ sx }) => (sx ? down : across) >= SIDE_MARK_PX) : [];
  // A click puts the frame's corner under the pointer; until there are words, a second press there is not a resize.
  const handles = [...sides, ...(boxed || (onScale && text.content !== '') ? CORNERS : [])];
  const labelOf = (handle: FrameHandle) => (boxed || handle.index !== 2 || handle.kind !== 'corner' ? handle.label : inlineTextBoxCopy.scale);

  const layerBox = (): TextFrameBox => ({ ...box, x: box.x + text.x, y: box.y + text.y });
  const layerPoint = (event: PointerEvent) => {
    const point = pointAt(event);
    return point && { x: point.x + text.x, y: point.y + text.y };
  };
  const begin = (event: PointerEvent<HTMLButtonElement>, handle: FrameHandle) => {
    if (event.button !== 0 || heldRef.current) return;
    event.preventDefault();
    event.stopPropagation();
    const point = layerPoint(event);
    if (!point) return;
    const start = layerBox();
    const edge = { x: handle.sx < 0 ? start.x : start.x + start.w, y: handle.sy < 0 ? start.y : start.y + start.h };
    heldRef.current = { handle, pointerId: event.pointerId, text, box: start, grab: { x: point.x - edge.x, y: point.y - edge.y }, moved: false };
    setActive(handle.label);
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };
  const drag = (event: PointerEvent<HTMLButtonElement>) => {
    const held = heldRef.current;
    if (held?.pointerId !== event.pointerId) return;
    event.stopPropagation();
    const point = layerPoint(event);
    if (!point) return;
    const to = { x: point.x - held.grab.x, y: point.y - held.grab.y };
    const mark = held.moved ? 'move' : 'start';
    if (boxed) onLayoutChange(edgePatch(held.handle, stretched(held.handle, held.box, to, room)), mark);
    else {
      const { sx, sy } = held.handle;
      const reach = { x: sx * held.box.w, y: sy * held.box.h };
      const anchor = { x: sx < 0 ? held.box.x + held.box.w : held.box.x, y: sy < 0 ? held.box.y + held.box.h : held.box.y };
      const scale = ((to.x - anchor.x) * reach.x + (to.y - anchor.y) * reach.y) / (reach.x ** 2 + reach.y ** 2);
      const next = scaled(held.handle, held.text, held.box, scale, room, shown);
      if (!next) return;
      onScale?.(next, mark);
    }
    held.moved = true;
  };
  const end = (event: PointerEvent<HTMLButtonElement>, cancelled: boolean) => {
    const held = heldRef.current;
    if (held?.pointerId !== event.pointerId) return;
    event.stopPropagation();
    heldRef.current = null;
    setActive(null);
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (!cancelled || !held.moved) return;
    if (boxed) onLayoutChange(edgePatch(held.handle, held.box), 'move');
    else onScale?.(held.text, 'move');
  };
  const step = (event: KeyboardEvent<HTMLButtonElement>, handle: FrameHandle) => {
    const by = event.shiftKey ? 10 : 1;
    const dx = event.key === 'ArrowRight' ? by : event.key === 'ArrowLeft' ? -by : 0;
    const dy = event.key === 'ArrowDown' ? by : event.key === 'ArrowUp' ? -by : 0;
    if (!dx && !dy) return;
    const start = layerBox();
    if (boxed) {
      const along: FrameHandle = { ...handle, sx: dx ? handle.sx : 0, sy: dy ? handle.sy : 0 };
      if (!along.sx && !along.sy) return;
      const to = { x: (along.sx < 0 ? start.x : start.x + start.w) + dx, y: (along.sy < 0 ? start.y : start.y + start.h) + dy };
      onLayoutChange(edgePatch(along, stretched(along, start, to, room)));
    } else {
      const next = scaled(handle, text, start, (text.fontSize + (dx || -dy)) / text.fontSize, room, shown);
      if (next) onScale?.(next);
    }
    event.preventDefault();
    event.stopPropagation();
  };

  const heldHandle = handles.find(handle => handle.label === active);
  const placeOf = ({ index, kind }: FrameHandle) => {
    const corner = corners[index]!, next = corners[(index + 1) % 4]!;
    return kind === 'corner' ? corner : { x: (corner.x + next.x) / 2, y: (corner.y + next.y) / 2 };
  };
  const readoutAt = heldHandle && placeOf(heldHandle);
  return <div className="absolute left-0 top-0" data-inline-text-frame="true" ref={rootRef}>
    <svg aria-hidden="true" className="pointer-events-none absolute left-0 top-0 h-px w-px overflow-visible" fill="none">
      <path d={outline} stroke="var(--canvas-ink-casing)" strokeDasharray={dash} strokeWidth={width + 2} />
      <path d={outline} stroke="var(--canvas-ink)" strokeDasharray={dash} strokeWidth={width} />
    </svg>
    {handles.map((handle) => {
      const place = placeOf(handle);
      const state = active === handle.label ? 'active' : !active && hovered === handle.label ? 'hover' : 'rest';
      const size = handleSize(handle.kind === 'corner' ? 'corner' : 'side', state) + 1;
      const point = { x: upright ? Math.round(place.x) + 0.5 : place.x, y: upright ? Math.round(place.y) + 0.5 : place.y };
      const reach = (away: boolean) => -(away ? REACH_OUT_PX : REACH_IN_PX);
      // Tab reaches the two that need a keyboard; the rest say the same things to a pointer.
      const tabbed = handle.sx >= 0 && handle.sy >= 0 && handle.label !== inlineTextBoxCopy.bottom;
      return <button aria-label={labelOf(handle)}
        className={'focus-ring absolute left-0 top-0 h-0 w-0 border-0 bg-transparent p-0 ' + (cursorClassForTransformHandle(handle, corners) ?? '')}
        key={handle.label} onBlur={() => setHovered(null)} onKeyDown={event => step(event, handle)}
        onLostPointerCapture={event => end(event, false)} onPointerCancel={event => end(event, true)}
        onPointerDown={event => begin(event, handle)} onPointerEnter={() => setHovered(handle.label)}
        onPointerLeave={() => setHovered(null)} onPointerMove={drag} onPointerUp={event => end(event, false)}
        style={{ transform: `translate(${point.x}px, ${point.y}px)${angle ? ` rotate(${angle}rad)` : ''}` }} tabIndex={tabbed ? 0 : -1} type="button">
        <span aria-hidden="true" className="absolute" style={{
          left: -4 + reach(handle.sx < 0), right: -4 + reach(handle.sx > 0), top: -4 + reach(handle.sy < 0), bottom: -4 + reach(handle.sy > 0),
        }} />
        <span aria-hidden="true" className="absolute" data-text-handle={state} style={{
          left: -size / 2, top: -size / 2, width: size, height: size, borderWidth: 1, borderStyle: 'solid',
          borderColor: state === 'active' ? HANDLE_FILL : 'var(--canvas-ink)',
          backgroundColor: state === 'active' ? 'var(--canvas-ink)' : state === 'hover' ? `color-mix(in srgb, var(--canvas-ink) 40%, ${HANDLE_FILL})` : HANDLE_FILL,
          boxShadow: '0 0 0 1px var(--canvas-ink-casing)', ...(handle.kind === 'edge' ? { transform: 'rotate(45deg)' } : {}),
        }} />
      </button>;
    })}
    {heldHandle && readoutAt ? <span aria-hidden="true" className="numeric pointer-events-none absolute left-0 top-0 whitespace-nowrap rounded-[5px] px-1.5 py-1 text-[11px] leading-3"
      data-text-frame-readout="true" style={{
        backgroundColor: 'rgba(31,31,34,0.94)', boxShadow: 'inset 0 0 0 1px rgba(255,255,255,0.16)', color: READOUT_TEXT,
        transform: `translate(${Math.round(readoutAt.x) + (heldHandle.sx < 0 ? -14 : 14)}px, ${Math.round(readoutAt.y) + (heldHandle.sy < 0 ? -14 : 14)}px) translate(${heldHandle.sx < 0 ? '-100%' : '0'}, ${heldHandle.sy < 0 ? '-100%' : '0'})`,
      }}>{boxed ? dimensionText(Math.round(box.w), Math.round(box.h)) : text.fontSize.toString() + ' px'}</span> : null}
  </div>;
}
