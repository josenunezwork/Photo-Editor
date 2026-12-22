import { useCallback, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { GENERAL_IMAGE_FOLLOWUP_COPY as COPY } from '@/automationRuntime/generalImage/generalImageFollowupCopy';
import { prefersReducedMotionNow, usePrefersReducedMotion } from '@/ui/hooks/usePrefersReducedMotion';
import { GLIDE_TARGET_ATTRIBUTE, useGlidingMark } from '@/ui/primitives/useGlidingMark';
import { askSparkPath } from '@/ui/primitives/askSpark';
import { MOTION_EASE, MOTION_MS } from '@/ui/primitives/motion';

/** The full Ask spark on its 16-unit grid (identical to `AskMark`), drawn here at half scale. */
const SPARK_PATH = askSparkPath(8, 8, 5.75);

/**
 * On a lone first step the rail (and Undo) only lead back to the original, so they wait; they return once there is a
 * second step or the person has stepped back (for example by typing "undo that"), which keeps Step 1 one click away.
 */
export function generalImageStepRailHidden(count: number, selected: number): boolean {
  return count < 2 && selected === count;
}

/** Width of the faded edge on a side of the rail that has more steps past it; a step brought into view clears it. */
export const STEP_RAIL_FADE_PX = 20;

type RailOverflow = Readonly<{ before: boolean; after: boolean }>;

/** Which sides of a scrolling rail have steps hidden past them (1 px of slack absorbs sub-pixel scroll positions). */
export function stepRailOverflow(scrollLeft: number, scrollWidth: number, clientWidth: number): RailOverflow {
  return { before: scrollLeft > 1, after: scrollLeft + clientWidth < scrollWidth - 1 };
}

/**
 * The rail's edge mask: a 20 px fade on each side that hides steps, none where the rail ends. Without the flags a
 * fixed fade would dim the newest, selected step at the end of the rail; `undefined` leaves the rail unmasked.
 */
export function stepRailMask({ before, after }: RailOverflow): string | undefined {
  if (!before && !after) return undefined;
  const fade = `${String(STEP_RAIL_FADE_PX)}px`;
  return `linear-gradient(to right, ${before ? `transparent 0, #000 ${fade}` : '#000 0'}, ${after ? `#000 calc(100% - ${fade}), transparent 100%` : '#000 100%'})`;
}

function grow(node: Element | null | undefined): void {
  if (!node || prefersReducedMotionNow() || typeof (node as HTMLElement).animate !== 'function') return;
  (node as HTMLElement).animate([{ transform: 'scale(0.6)' }, { transform: 'scale(1)' }], { duration: MOTION_MS.swap, easing: MOTION_EASE.out });
}

type StepRailProps = Readonly<{ count: number; selected: number; busy: boolean; onSelect: (index: number) => void }>;

/**
 * The engine follow-up steps as a slim rail: one dot per step joined by a fine line, the line up to the selected step in
 * the Ask hue, and the Ask spark gliding onto the selected step. Selecting calls `onSelect(index)` exactly as the old
 * step buttons did. Arrow keys and Home/End move focus along the rail (one tab stop); Enter or Space selects.
 */
export function GeneralImageStepRail(props: StepRailProps) {
  // Mounted only while shown: `useGlidingMark` binds its container once, on mount.
  return generalImageStepRailHidden(props.count, props.selected) ? null : <StepRail {...props} />;
}

function StepRail({ count, selected, busy, onSelect }: StepRailProps) {
  const still = usePrefersReducedMotion();
  const rail = useRef<HTMLDivElement>(null);
  const mark = useRef<HTMLSpanElement>(null);
  const [focusIndex, setFocusIndex] = useState(selected);
  const [overflow, setOverflow] = useState<RailOverflow>({ before: false, after: false });
  const seenCount = useRef(count);
  const roving = Math.min(Math.max(focusIndex, 0), count);
  useGlidingMark(rail, mark, String(selected), String(count));

  // The tab stop returns to the selected step whenever the selection moves.
  useLayoutEffect(() => { setFocusIndex(selected); }, [selected]);

  // A step added while the rail is on screen grows its dot (or the spark, when it is the selected one) into place.
  useLayoutEffect(() => {
    const before = seenCount.current;
    seenCount.current = count;
    for (let index = before + 1; index <= count; index += 1) {
      grow(rail.current?.querySelector(`[data-step-rail-dot="${String(index)}"]`));
      if (index === selected) grow(mark.current?.firstElementChild);
    }
  }, [count, selected]);

  // Keeps the edge flags in step with the rail's scroll position; setState bails out when nothing changed.
  const measure = useCallback(() => {
    const container = rail.current;
    if (!container) return;
    const next = stepRailOverflow(container.scrollLeft, container.scrollWidth, container.clientWidth);
    setOverflow(previous => previous.before === next.before && previous.after === next.after ? previous : next);
  }, []);

  // A rail longer than the panel scrolls; the selected step stays in view and clear of the faded edge. The rail's
  // scroll-smooth makes these scrollLeft writes glide (instant under reduced motion); onScroll updates the flags.
  useLayoutEffect(() => {
    const container = rail.current;
    const target = container?.querySelector<HTMLElement>(`[${GLIDE_TARGET_ATTRIBUTE}="${String(selected)}"]`);
    if (container && target && container.scrollWidth > container.clientWidth) {
      const start = target.offsetLeft - STEP_RAIL_FADE_PX;
      const end = target.offsetLeft + target.offsetWidth + STEP_RAIL_FADE_PX;
      if (start < container.scrollLeft) container.scrollLeft = Math.max(0, start);
      else if (end > container.scrollLeft + container.clientWidth) container.scrollLeft = Math.min(container.scrollWidth - container.clientWidth, end - container.clientWidth);
    }
    measure();
  }, [selected, count, measure]);

  // The Ask panel's width can change under a still rail; the flags follow it.
  useLayoutEffect(() => {
    const container = rail.current;
    if (!container || typeof ResizeObserver !== 'function') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    return () => observer.disconnect();
  }, [measure]);

  const keyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? count
      : event.key === 'ArrowLeft' ? Math.max(0, roving - 1) : event.key === 'ArrowRight' ? Math.min(count, roving + 1) : null;
    if (next === null) return;
    // Handled here so an editor shortcut on the same key does not also run.
    event.preventDefault();
    event.stopPropagation();
    setFocusIndex(next);
    rail.current?.querySelector<HTMLElement>(`[${GLIDE_TARGET_ATTRIBUTE}="${String(next)}"]`)?.focus();
  };

  const segment = (on: boolean) => `absolute top-[13.5px] h-px ${on ? 'bg-ask-action' : 'bg-control-track'}`;
  const mask = stepRailMask(overflow);
  // The native scrollbar is hidden: the faded edges are the cue that more steps lie past them. The scroll padding keeps
  // a step that takes keyboard focus clear of a fade when the browser scrolls it into view.
  return <div ref={rail} role="group" aria-label={COPY.steps} data-general-image-step-rail="true" onKeyDown={keyDown} onScroll={measure}
    data-step-rail-more-before={overflow.before ? 'true' : undefined} data-step-rail-more-after={overflow.after ? 'true' : undefined}
    style={mask ? { maskImage: mask, WebkitMaskImage: mask } : undefined}
    className="relative flex items-start overflow-x-auto scroll-smooth scroll-px-5 pb-1 [scrollbar-width:none] motion-reduce:scroll-auto [&::-webkit-scrollbar]:hidden">
    {Array.from({ length: count + 1 }, (_, index) => {
      const chosen = selected === index;
      return <button key={index} type="button" aria-pressed={chosen} disabled={busy} tabIndex={index === roving ? 0 : -1}
        {...{ [GLIDE_TARGET_ATTRIBUTE]: String(index) }} onClick={() => onSelect(index)}
        className="focus-ring group relative flex w-12 shrink-0 flex-col items-center rounded transition-colors duration-150 ease-pro disabled:cursor-default disabled:text-muted">
        {index > 0 ? <span aria-hidden="true" className={`${segment(index <= selected)} left-0 right-1/2`} /> : null}
        {index < count ? <span aria-hidden="true" className={`${segment(index < selected)} left-1/2 right-0`} /> : null}
        <span aria-hidden="true" className="relative flex h-7 items-center justify-center">
          <span data-step-rail-dot={index} className={`block size-1.5 rounded-full transition-colors duration-150 ease-pro ${chosen ? 'opacity-0' : index < selected ? 'bg-ask-action' : 'bg-secondary group-enabled:group-hover:bg-primary'}`} />
        </span>
        <span className={`text-[11px] leading-4 ${chosen ? 'text-primary' : 'text-secondary'} group-disabled:text-muted`}>{index === 0 ? COPY.original : COPY.step(index)}</span>
      </button>;
    })}
    {/* After the steps so the spark paints over the rail line; it takes no pointer, so the step under it stays clickable. */}
    <span ref={mark} aria-hidden="true" data-step-rail-mark="true" data-motion={still ? 'still' : 'glide'}
      className={`pointer-events-none absolute left-0 top-0 opacity-0 ${still ? 'transition-none' : 'transition-transform duration-[var(--mo-swap)] ease-[var(--ease-out)]'}`}>
      <svg data-ask-glyph="spark" width="8" height="8" viewBox="0 0 16 16" focusable="false" aria-hidden="true" className="absolute left-1/2 top-2.5 -ml-1">
        <path d={SPARK_PATH} fill="var(--ask)" stroke="var(--ask)" strokeWidth={0.75} strokeLinejoin="round" />
      </svg>
    </span>
  </div>;
}
