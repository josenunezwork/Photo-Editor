export type TooltipSide = 'top' | 'right' | 'bottom' | 'left';
export interface TooltipPlacement { side: TooltipSide; offset: number }

/** Between the trigger and its bubble. */
export const TOOLTIP_GAP = 6;
/** Further from its trigger than this, a bubble no longer reads as the trigger's own. */
const MAX_OFFSET = 56;
/** A control this close is one the pointer is likely to want next. */
const BESIDE = 12;
const EDGE = 8;
const OPPOSITE: Record<TooltipSide, TooltipSide> = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };
const CONTROLS = 'button, a[href], input, select, textarea, [role="slider"], [role="combobox"]';
const GROUPS = '[role="toolbar"], [role="radiogroup"], [role="group"], [role="tablist"], [role="row"], [role="listitem"], [role="option"]';

interface Box { left: number; top: number; right: number; bottom: number }

/**
 * The caller's side, unless the bubble would lie over a control beside the trigger: then past that control on the same
 * side, else on another side, if that covers no control at all; in a dense grid it stays where it was asked. In a vertical toolbar every bubble starts at the bar's edge, so
 * neither column of a two-column rail is ever covered and the bubbles line up on the way down.
 */
export function placeTooltip(trigger: HTMLElement, bubble: HTMLElement, side: TooltipSide): TooltipPlacement {
  const from = trigger.getBoundingClientRect();
  const preferred = { side, offset: TOOLTIP_GAP };
  const past = (box: Box) => side === 'right' ? box.right - from.right : side === 'left' ? from.left - box.left
    : side === 'bottom' ? box.bottom - from.bottom : from.top - box.top;

  const bar = trigger.closest('[role="toolbar"][aria-orientation="vertical"]');
  if (bar && (side === 'right' || side === 'left')) {
    const offset = past(bar.getBoundingClientRect()) + TOOLTIP_GAP;
    return offset > TOOLTIP_GAP && offset <= MAX_OFFSET ? { side, offset } : preferred;
  }

  const scope = trigger.closest(GROUPS) ?? trigger.parentElement?.parentElement;
  if (!scope || scope === document.body) return preferred;
  const beside = controlBoxes(scope, trigger).filter((box) =>
    box.left < from.right + BESIDE && box.right > from.left - BESIDE && box.top < from.bottom + BESIDE && box.bottom > from.top - BESIDE);
  const covers = (at: TooltipPlacement, boxes: Box[]) => {
    const box = bubbleBox(from, bubble.offsetWidth, bubble.offsetHeight, at);
    // Off-screen is no answer either; as asked, Radix flips it.
    return box ? boxes.some((other) => other.left < box.right - 1 && other.right > box.left + 1 && other.top < box.bottom - 1 && other.bottom > box.top + 1) : null;
  };
  if (!covers(preferred, beside)) return preferred;

  const everywhere = controlBoxes(document.body, trigger);
  const clear = Math.max(...beside.map(past)) + TOOLTIP_GAP;
  const candidates: TooltipPlacement[] = clear > TOOLTIP_GAP && clear <= MAX_OFFSET ? [{ side, offset: clear }] : [];
  for (const other of [OPPOSITE[side], 'top', 'bottom', 'right', 'left'] as const) {
    if (other !== side) candidates.push({ side: other, offset: TOOLTIP_GAP });
  }
  return candidates.find((at) => covers(at, everywhere) === false) ?? preferred;
}

function controlBoxes(scope: Element, trigger: HTMLElement): Box[] {
  return Array.from(scope.querySelectorAll<HTMLElement>(CONTROLS))
    .filter((control) => !control.contains(trigger) && !trigger.contains(control))
    .map((control) => control.getBoundingClientRect())
    .filter((box) => box.width > 0 && box.height > 0);
}

/** Centred on the trigger and pushed in from the window's edge along its side, as Radix does; null when it does not fit. */
function bubbleBox(from: Box, width: number, height: number, { side, offset }: TooltipPlacement): Box | null {
  const across = side === 'left' || side === 'right';
  const slide = (centre: number, size: number, limit: number) => Math.max(EDGE, Math.min(centre - size / 2, limit - EDGE - size));
  const left = across ? (side === 'right' ? from.right + offset : from.left - offset - width) : slide((from.left + from.right) / 2, width, window.innerWidth);
  const top = across ? slide((from.top + from.bottom) / 2, height, window.innerHeight) : (side === 'bottom' ? from.bottom + offset : from.top - offset - height);
  if (left < EDGE || top < EDGE || left + width > window.innerWidth - EDGE || top + height > window.innerHeight - EDGE) return null;
  return { left, top, right: left + width, bottom: top + height };
}
