import { useId, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react';

import * as Popover from '@radix-ui/react-popover';

import { linearToSrgbChannel, rgbaToHex } from '@/lib/color/color';
import type { ToolOptionsState, Viewport } from '@/model/EditorValueTypes';
import type { GradientStop } from '@/model/ToolValueTypes';
import { normalizeGradientStops, sampleGradientStops, type GradientLine } from '@/tools/paint/gradient';
import { gradientOffsetAt, gradientStopPoint, STOP_REMOVE_DISTANCE_PX } from '@/ui/canvas/geometry/gradientLine';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';
import { snapAngleEndpoint } from '@/ui/canvas/hooks/gestureGeometry';
import type { GradientEditControls } from '@/ui/canvas/hooks/useGradientEdit';
import { ColorPickerPanel, rememberPickerColor } from '@/ui/primitives/ColorPickerPopover';
import { escapeBelongsToActiveDraft } from '@/ui/primitives/draftInput';

import { gradientLineCopy as COPY } from './gradientLineCopy';

/** A press that travels less than this opens the handle's color instead of moving it. */
const HANDLE_DRAG_MIN_PX = 3;
const HANDLE_CLASS = 'focus-ring pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 touch-none rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.35),0_1px_3px_rgba(0,0,0,0.35)]';

type LineEnd = 'start' | 'end';

interface HandleDrag {
  readonly pointerId: number;
  readonly press: LocalPoint;
  /** From the pointer to the handle's middle, so the handle never jumps under the pointer. */
  readonly grab: LocalPoint;
  moved: boolean;
}

/** The stop being dragged, over the stops the drag began with: a stop pulled off the ramp keeps its handle until the release. */
interface HeldStop {
  readonly id: string;
  readonly stops: readonly GradientStop[];
  readonly offset: number;
  readonly pulledTo: LocalPoint | null;
}

interface GradientLineOverlayProps {
  readonly line: GradientLine;
  readonly viewport: Viewport;
  readonly options: Pick<ToolOptionsState, 'gradientShape' | 'gradientColorMode' | 'gradientStops' | 'gradientReverse' | 'gradientBlendSpace'>;
  readonly foregroundColor: string;
  readonly backgroundColor: string;
  readonly controls: GradientEditControls;
  readonly onStops: (stops: GradientStop[]) => void;
  /** Absent on a mask, where the ends are always white and black. */
  readonly onForegroundColor?: (color: string) => void;
  readonly onBackgroundColor?: (color: string) => void;
}

const alphaHex = (opacity: number): string => Math.round(opacity * 255).toString(16).padStart(2, '0');

/**
 * The last gradient's line, left on the canvas after the drag. Its ends move the gradient, its color
 * stops slide along it, and a click on either opens its color. Every change replaces the gradient's
 * one History step (`useGradientEdit`).
 */
export function GradientLineOverlay({
  backgroundColor, controls, foregroundColor, line, onBackgroundColor, onForegroundColor, onStops, options, viewport,
}: GradientLineOverlayProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<HandleDrag | null>(null);
  const suppressClickRef = useRef(false);
  const instructionsId = useId();
  const [heldStop, setHeld] = useState<HeldStop | null>(null);
  const held = controls.isDragging() ? heldStop : null;
  const { gradientColorMode: colorMode, gradientReverse: reverse, gradientShape: shape } = options;
  const custom = colorMode === 'custom';
  const optionStops = normalizeGradientStops(options.gradientStops);
  const stops = held ? held.stops : optionStops;

  const toScreen = (point: LocalPoint): LocalPoint => ({
    x: point.x * viewport.zoom + viewport.panX, y: point.y * viewport.zoom + viewport.panY,
  });
  const toDocument = (point: LocalPoint): LocalPoint => ({
    x: (point.x - viewport.panX) / viewport.zoom, y: (point.y - viewport.panY) / viewport.zoom,
  });
  const screen: GradientLine = { start: toScreen(line.start), end: toScreen(line.end) };
  /** A reversed gradient paints offset 0 at the line's end; handles sit where their color shows. */
  const along = (offset: number): number => reverse ? 1 - offset : offset;

  const localPoint = (event: { clientX: number; clientY: number }): LocalPoint => {
    const bounds = rootRef.current?.getBoundingClientRect();
    return { x: event.clientX - (bounds?.left ?? 0), y: event.clientY - (bounds?.top ?? 0) };
  };

  const press = (event: PointerEvent<HTMLElement>, center: LocalPoint): boolean => {
    event.stopPropagation();
    if (event.button !== 0 || dragRef.current) return false;
    suppressClickRef.current = false;
    const point = localPoint(event);
    if (!controls.beginDrag(event.pointerId)) return false;
    dragRef.current = { pointerId: event.pointerId, press: point, grab: { x: center.x - point.x, y: center.y - point.y }, moved: false };
    event.currentTarget.setPointerCapture?.(event.pointerId);
    return true;
  };
  /** The handle's new middle, or null while the press is still a click. */
  const pull = (event: PointerEvent<HTMLElement>): LocalPoint | null => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return null;
    if (!controls.isDragging()) {
      dragRef.current = null;
      suppressClickRef.current = true;
      setHeld(null);
      return null;
    }
    const point = localPoint(event);
    if (!drag.moved && Math.hypot(point.x - drag.press.x, point.y - drag.press.y) < HANDLE_DRAG_MIN_PX) return null;
    drag.moved = true;
    suppressClickRef.current = true;
    return { x: point.x + drag.grab.x, y: point.y + drag.grab.y };
  };
  const release = (event: PointerEvent<HTMLElement>, keep: boolean) => {
    event.stopPropagation();
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setHeld(null);
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (keep) controls.endDrag();
    else controls.cancelDrag();
  };
  const dragEvents = {
    onPointerUp: (event: PointerEvent<HTMLElement>) => release(event, true),
    onPointerCancel: (event: PointerEvent<HTMLElement>) => release(event, false),
    onLostPointerCapture: (event: PointerEvent<HTMLElement>) => release(event, false),
  };
  const openOnClick = (event: MouseEvent, open: () => void) => {
    event.stopPropagation();
    if (suppressClickRef.current) suppressClickRef.current = false;
    else open();
  };

  const moveEnd = (event: PointerEvent<HTMLElement>, end: LineEnd) => {
    event.stopPropagation();
    const point = pull(event);
    if (!point) return;
    const fixed = end === 'start' ? line.end : line.start;
    const next = snapAngleEndpoint(fixed, toDocument(point), event.shiftKey);
    // A line with no length has no direction to paint along.
    if (next.x !== fixed.x || next.y !== fixed.y) controls.dragLine({ ...line, [end]: next });
  };
  const nudgeEnd = (event: KeyboardEvent, end: LineEnd) => {
    if (isPlainDelete(event)) {
      // Removing a stop moves focus here; a second press must not go on to clear the selected pixels.
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const step = arrowStep(event);
    if (!step) return;
    event.preventDefault();
    event.stopPropagation();
    const fixed = end === 'start' ? line.end : line.start;
    const next = { x: line[end].x + step.x, y: line[end].y + step.y };
    if (next.x !== fixed.x || next.y !== fixed.y) controls.setLine({ ...line, [end]: next });
  };

  const withStop = (source: readonly GradientStop[], id: string, patch: Partial<GradientStop>): GradientStop[] =>
    normalizeGradientStops(source.map((stop) => stop.id === id ? { ...stop, ...patch } : stop));
  const moveStop = (event: PointerEvent<HTMLElement>, id: string) => {
    event.stopPropagation();
    const point = pull(event);
    if (!point) return;
    const source = held?.stops ?? optionStops;
    const found = gradientOffsetAt(screen, shape, point);
    const removing = source.length > 2 && found.distance > STOP_REMOVE_DISTANCE_PX;
    const offset = Math.round(along(found.offset) * 1000) / 1000;
    setHeld({ id, stops: source, offset, pulledTo: removing ? point : null });
    controls.dragStops(removing ? source.filter((stop) => stop.id !== id) : withStop(source, id, { offset }));
  };
  const stopKeys = (event: KeyboardEvent, stop: GradientStop) => {
    if (isPlainDelete(event)) {
      event.preventDefault();
      event.stopPropagation();
      if (optionStops.length <= 2) return;
      onStops(optionStops.filter((candidate) => candidate.id !== stop.id));
      rootRef.current?.querySelector<HTMLElement>('[data-gradient-handle="start"]')?.focus();
      return;
    }
    const step = arrowStep(event);
    if (!step) return;
    event.preventDefault();
    event.stopPropagation();
    onStops(withStop(optionStops, stop.id, { offset: Math.min(1, Math.max(0, stop.offset + (step.x || -step.y) / 100)) }));
  };
  const addStop = (event: MouseEvent) => {
    event.stopPropagation();
    // The second click of a double-click would stack another stop on the one just added.
    if (event.detail > 1) return;
    const offset = Math.round(along(gradientOffsetAt(screen, shape, localPoint(event)).offset) * 1000) / 1000;
    // The color the ramp already shows there, so adding a stop changes nothing until it is edited.
    const { a, b, g, r } = sampleGradientStops(optionStops, offset, options.gradientBlendSpace);
    const color = rgbaToHex({ r: linearToSrgbChannel(r), g: linearToSrgbChannel(g), b: linearToSrgbChannel(b), a: 1 });
    onStops(normalizeGradientStops([...optionStops, { id: crypto.randomUUID(), offset, color, opacity: a }]));
  };

  const endHandle = (end: LineEnd) => {
    const isFirst = (end === 'start') !== reverse;
    const label = COPY[end](shape);
    const color = custom ? null : isFirst ? foregroundColor : colorMode === 'fg-bg' ? backgroundColor : null;
    const clear = !custom && !isFirst && colorMode === 'fg-transparent';
    const handle = (open?: () => void) => (
      <button
        aria-describedby={instructionsId}
        aria-label={label}
        className={`${HANDLE_CLASS} h-4 w-4 cursor-move bg-panel ${clear ? 'checkerboard' : ''}`}
        data-gradient-handle={end}
        onClick={(event) => openOnClick(event, open ?? (() => {}))}
        onKeyDown={(event) => nudgeEnd(event, end)}
        onPointerDown={(event) => press(event, screen[end])}
        onPointerMove={(event) => moveEnd(event, end)}
        style={{ left: screen[end].x, top: screen[end].y, ...(color ? { backgroundColor: color } : {}) }}
        type="button"
        {...dragEvents}
      />
    );
    const onColor = isFirst ? onForegroundColor : onBackgroundColor;
    if (color === null || !onColor) return handle();
    return (
      <HandleColor label={label} onChange={onColor} value={color}>
        {handle}
      </HandleColor>
    );
  };

  return (
    <div
      aria-label={COPY.region}
      className="pointer-events-none absolute inset-0 z-[8] overflow-hidden"
      data-gradient-line=""
      ref={rootRef}
      role="group"
    >
      <p className="sr-only" id={instructionsId}>{COPY.instructions}</p>
      <svg aria-hidden="true" className="absolute inset-0 h-full w-full" fill="none">
        {[{ stroke: 'var(--canvas-ink-casing)', className: '[stroke-width:3] [[data-theme=light]_&]:[stroke-width:4]' }, { stroke: 'var(--canvas-ink)', className: '[stroke-width:1] [[data-theme=light]_&]:[stroke-width:2]' }].map((ink) => (
          <g key={ink.stroke} {...ink}>
            <line x1={screen.start.x} x2={screen.end.x} y1={screen.start.y} y2={screen.end.y} />
            {custom && shape === 'conical' ? <circle cx={screen.start.x} cy={screen.start.y} r={lineLength(screen) / 2} /> : null}
          </g>
        ))}
        {custom && !held ? (
          <g className="pointer-events-auto cursor-copy" data-gradient-add-stop="" onClick={addStop}
            onPointerDown={(event) => event.stopPropagation()} pointerEvents="stroke" stroke="transparent" strokeWidth={12}>
            <title>{COPY.addStop}</title>
            {shape === 'conical'
              ? <circle cx={screen.start.x} cy={screen.start.y} r={lineLength(screen) / 2} />
              : <line x1={screen.start.x} x2={screen.end.x} y1={screen.start.y} y2={screen.end.y} />}
          </g>
        ) : null}
      </svg>
      {custom ? stops.map((stop, index) => {
        const isHeld = held?.id === stop.id;
        const offset = isHeld ? held.offset : stop.offset;
        const at = isHeld && held.pulledTo ? held.pulledTo : gradientStopPoint(screen, shape, along(offset));
        const label = COPY.stop(index + 1, offset);
        return (
          <HandleColor
            alpha
            key={stop.id}
            label={label}
            onChange={(value) => onStops(withStop(optionStops, stop.id, {
              color: value.slice(0, 7), opacity: value.length === 9 ? parseInt(value.slice(7), 16) / 255 : 1,
            }))}
            value={stop.color + alphaHex(stop.opacity)}
          >
            {(open) => (
              <button
                aria-describedby={instructionsId}
                aria-label={label}
                className={`${HANDLE_CLASS} checkerboard h-[18px] w-[18px] cursor-grab overflow-hidden active:cursor-grabbing ${isHeld && held.pulledTo ? 'opacity-40' : ''}`}
                data-gradient-handle="stop"
                onClick={(event) => openOnClick(event, open)}
                onKeyDown={(event) => stopKeys(event, stop)}
                onPointerDown={(event) => press(event, at)}
                onPointerMove={(event) => moveStop(event, stop.id)}
                style={{ left: at.x, top: at.y }}
                type="button"
                {...dragEvents}
              >
                <span aria-hidden="true" className="block h-full w-full" style={{ backgroundColor: stop.color + alphaHex(stop.opacity) }} />
              </button>
            )}
          </HandleColor>
        );
      }) : null}
      {endHandle('start')}
      {endHandle('end')}
    </div>
  );
}

function lineLength(line: GradientLine): number {
  return Math.hypot(line.end.x - line.start.x, line.end.y - line.start.y);
}

/** Cmd, Ctrl or Alt with Backspace is one of the editor's fill chords and is left to it. */
function isPlainDelete(event: KeyboardEvent): boolean {
  return (event.key === 'Delete' || event.key === 'Backspace') && !event.altKey && !event.ctrlKey && !event.metaKey;
}

/** One arrow press in document pixels, ten with Shift; y points down. */
function arrowStep(event: KeyboardEvent): LocalPoint | null {
  if (event.altKey || event.ctrlKey || event.metaKey) return null;
  const size = event.shiftKey ? 10 : 1;
  switch (event.key) {
    case 'ArrowLeft': return { x: -size, y: 0 };
    case 'ArrowRight': return { x: size, y: 0 };
    case 'ArrowUp': return { x: 0, y: -size };
    case 'ArrowDown': return { x: 0, y: size };
    default: return null;
  }
}

/** The app's color picker, hung on a handle that also drags, so the handle decides when a press was a click. */
function HandleColor({ alpha = false, children, label, onChange, value }: {
  alpha?: boolean;
  children: (open: () => void) => ReactNode;
  label: string;
  onChange: (value: string) => void;
  value: string;
}) {
  const [open, setOpen] = useState(false);
  const openedWith = useRef(value);
  const openedFrom = useRef<Element | null>(null);
  const eyedropping = useRef(false);
  return (
    <Popover.Root
      onOpenChange={(next) => {
        if (!next && value !== openedWith.current) rememberPickerColor(value);
        setOpen(next);
      }}
      open={open}
    >
      <Popover.Anchor asChild>
        {children(() => {
          openedWith.current = value;
          openedFrom.current = document.activeElement;
          setOpen(true);
        })}
      </Popover.Anchor>
      <Popover.Portal>
        <Popover.Content
          aria-label={COPY.colorPicker(label)}
          className="z-dialog origin-[var(--radix-popover-content-transform-origin)] rounded-floating border border-hairline bg-elevated p-3 text-primary shadow-floating data-[state=closed]:animate-pop-out data-[state=open]:animate-pop-in"
          collisionPadding={12}
          onCloseAutoFocus={(event) => {
            // The popover has an anchor, not a trigger, so it cannot find its way back alone.
            event.preventDefault();
            if (openedFrom.current instanceof HTMLElement) openedFrom.current.focus();
          }}
          onEscapeKeyDown={(event) => { if (eyedropping.current || escapeBelongsToActiveDraft(event.target)) event.preventDefault(); }}
          onFocusOutside={(event) => { if (eyedropping.current) event.preventDefault(); }}
          onInteractOutside={(event) => { if (eyedropping.current) event.preventDefault(); }}
          side="right"
          sideOffset={10}
        >
          <ColorPickerPanel
            alpha={alpha}
            onChange={onChange}
            onEyedroppingChange={(active) => { eyedropping.current = active; }}
            value={value}
          />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
