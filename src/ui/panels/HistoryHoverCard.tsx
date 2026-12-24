import { useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';

import { MOTION_EASE, MOTION_MS, MOTION_RISE_PX, motionStill, usePresence } from '@/ui/primitives/motion';
import { TOOLTIP_GROUP_WINDOW_MS } from '@/ui/primitives/Tooltip';

export interface HistoryHoverStep {
  name: string;
  /** What a click does. */
  detail: string;
  /** When the step was made; null for the opening state. */
  time: string | null;
  /** The row's own thumbnail; null while there is none, and the card is then words only. */
  picture: string | null;
}

interface HistoryHoverCardProps {
  /** False while the panel is behind another tab: no pointer event says so. */
  active: boolean;
  currentIndex: number;
  /** Null for a step that is gone or filtered out. */
  stepAt: (index: number) => HistoryHoverStep | null;
  timelineRef: RefObject<HTMLElement | null>;
}

/** `--mo-wait`: how long the pointer rests on a row before the card arrives. */
const REST_MS = 300;
const GAP_PX = 8;
const ROW = '[data-history-index]';

function rowOf(target: EventTarget | null): HTMLElement | null {
  return target instanceof Element ? target.closest<HTMLElement>(ROW) : null;
}

/**
 * A step's small picture and name beside the panel, for the row under the pointer or the keyboard focus. It listens on
 * the timeline rather than through row props, so moving the pointer re-renders this card and never the rows. The photo
 * itself stays as it is: a 112 px thumbnail stretched over it read as damage.
 */
export function HistoryHoverCard({ active, currentIndex, stepAt, timelineRef }: HistoryHoverCardProps) {
  const id = useId();
  const [target, setTarget] = useState<{ index: number; keyboard: boolean } | null>(null);
  const placeRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const currentRef = useRef(currentIndex);
  currentRef.current = currentIndex;

  useEffect(() => {
    const timeline = timelineRef.current;
    if (!timeline || !active) return undefined;
    let timer = 0;
    let resting: number | null = null;
    let open = false;
    let closedAt = -Infinity;
    const show = (index: number, keyboard: boolean) => { open = true; setTarget({ index, keyboard }); };
    const hide = () => {
      window.clearTimeout(timer);
      resting = null;
      if (open) closedAt = performance.now();
      open = false;
      setTarget(null);
    };
    const over = (event: PointerEvent) => {
      const row = event.pointerType === 'touch' ? null : rowOf(event.target);
      if (!row) return;
      const index = Number(row.dataset.historyIndex);
      if (index === currentRef.current) { hide(); return; }
      if (index === resting) return;
      window.clearTimeout(timer);
      resting = index;
      if (open || performance.now() - closedAt < TOOLTIP_GROUP_WINDOW_MS) show(index, false);
      else timer = window.setTimeout(() => show(index, false), REST_MS);
    };
    const focus = (event: FocusEvent) => {
      const row = rowOf(event.target);
      if (!row?.matches(':focus-visible')) return;
      window.clearTimeout(timer);
      const index = Number(row.dataset.historyIndex);
      if (index === currentRef.current) hide(); else show(index, true);
    };
    const blur = (event: FocusEvent) => { if (!rowOf(event.relatedTarget)) hide(); };
    // A press is about to jump. The row it lands on becomes the current one, which has no card.
    const press = () => { hide(); closedAt = -Infinity; };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') hide(); };
    timeline.addEventListener('pointerover', over);
    timeline.addEventListener('pointerleave', hide);
    timeline.addEventListener('pointerdown', press);
    timeline.addEventListener('focusin', focus);
    timeline.addEventListener('focusout', blur);
    window.addEventListener('keydown', key, true);
    return () => {
      hide();
      timeline.removeEventListener('pointerover', over);
      timeline.removeEventListener('pointerleave', hide);
      timeline.removeEventListener('pointerdown', press);
      timeline.removeEventListener('focusin', focus);
      timeline.removeEventListener('focusout', blur);
      window.removeEventListener('keydown', key, true);
    };
    // Undo and Redo move the current step under a pointer at rest: start over, or a card would name a step that moved.
  }, [active, currentIndex, timelineRef]);

  const step = target === null ? null : stepAt(target.index);
  const shown = step !== null;
  const { mounted } = usePresence(shown, MOTION_MS.exit);
  const last = useRef<{ index: number; step: HistoryHoverStep } | null>(null);
  if (target !== null && step !== null) last.current = { index: target.index, step };
  const index = last.current?.index ?? null;
  // Read at the arrival only: a pointer taking over from the keys is no new entrance.
  const keyboardRef = useRef(false);
  keyboardRef.current = target?.keyboard ?? false;

  useLayoutEffect(() => {
    const place = placeRef.current;
    const row = shown ? timelineRef.current?.querySelector<HTMLElement>(`[data-history-index="${String(index)}"]`) : null;
    if (!place || !row) return undefined;
    const settle = () => {
      const rowBox = row.getBoundingClientRect();
      const panelLeft = (row.closest('aside') ?? timelineRef.current ?? row).getBoundingClientRect().left;
      const height = place.offsetHeight;
      const top = Math.max(GAP_PX, Math.min(window.innerHeight - height - GAP_PX, rowBox.top + rowBox.height / 2 - height / 2));
      const left = Math.max(GAP_PX, panelLeft - GAP_PX - place.offsetWidth);
      place.style.transform = `translate(${String(Math.round(left))}px, ${String(Math.round(top))}px)`;
    };
    settle();
    row.setAttribute('aria-describedby', id);
    // The picture gives the card its height only once it has loaded.
    const resize = new ResizeObserver(settle);
    resize.observe(place);
    window.addEventListener('scroll', settle, true);
    window.addEventListener('resize', settle);
    return () => {
      row.removeAttribute('aria-describedby');
      resize.disconnect();
      window.removeEventListener('scroll', settle, true);
      window.removeEventListener('resize', settle);
    };
  }, [id, index, shown, timelineRef]);

  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!card || !mounted || motionStill() || typeof card.animate !== 'function') return;
    if (!shown) {
      const opacity = getComputedStyle(card).opacity;
      for (const running of card.getAnimations()) running.cancel();
      card.animate([{ opacity }, { opacity: 0 }], { duration: MOTION_MS.exit, easing: MOTION_EASE.in, fill: 'forwards' });
      return;
    }
    for (const running of card.getAnimations()) running.cancel();
    if (keyboardRef.current) return;
    card.animate([{ opacity: 0, transform: `translateX(${String(MOTION_RISE_PX)}px)` }, { opacity: 1, transform: 'none' }], { duration: MOTION_MS.enter, easing: MOTION_EASE.out });
  }, [mounted, shown]);

  if (!mounted || !last.current) return null;
  const { detail, name, picture, time } = last.current.step;
  return createPortal(
    <div className="pointer-events-none fixed left-0 top-0 z-notice" ref={placeRef}>
      <div className="w-32 rounded-floating border border-hairline bg-panel-raised p-1.5 text-primary shadow-floating"
        data-history-hover-card="" id={id} ref={cardRef} role="tooltip">
        {/* No size on the picture: its own pixels are the largest it is ever drawn. */}
        {picture ? <img alt="" className="mx-auto mb-1.5 block rounded-sm bg-canvas" src={picture} /> : null}
        <p className="break-words px-0.5 text-[12px] font-medium leading-4">{name}</p>
        <p className="px-0.5 text-[11px] leading-4 text-secondary">{detail}</p>
        {time ? <p className="numeric px-0.5 text-[11px] leading-4 text-muted">{time}</p> : null}
      </div>
    </div>,
    document.body,
  );
}
