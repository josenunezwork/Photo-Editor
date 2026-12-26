import { CANVAS_SEAT_GAP, seatsTouch, type CanvasSeatRect } from '@/lib/shell/canvasFitInsets';
import { selectedAreaOnScreen } from '@/ui/canvas/overlay/selectedAreaOnScreen';

/** Every bar and note laid over the photo is made of this one material, plus the active calendar page bar. */
const PHOTO_BARS = 'main .floating-material, main [data-calendar-workspace-bar]';

/** The tool's hint hides while a notice is up, and a hidden bar takes no room. */
const isShown = (bar: Element) => typeof bar.checkVisibility !== 'function' || bar.checkVisibility({ visibilityProperty: true });

/**
 * The top of the notices whose usual place is `usual`: below every bar in their way. Where that lies on the selected
 * area, which they mostly speak of, they stand at the photo's foot instead, above the bars there. An area under both
 * places leaves them at the top.
 */
export function noticeTop(usual: CanvasSeatRect, bars: readonly CanvasSeatRect[], foot: number, area: CanvasSeatRect | null): number {
  const height = usual.bottom - usual.top, inOrder = [...bars].sort((a, b) => a.top - b.top);
  const at = (top: number): CanvasSeatRect => ({ ...usual, top, bottom: top + height });
  let high = usual.top, low = foot - height;
  for (const bar of inOrder) if (seatsTouch(at(high), bar)) high = Math.ceil(bar.bottom + CANVAS_SEAT_GAP);
  for (const bar of inOrder.reverse()) if (seatsTouch(at(low), bar)) low = Math.floor(bar.top - CANVAS_SEAT_GAP - height);
  // No room under the bars: the notice keeps its usual place, in front of them.
  if (high + height > window.innerHeight) high = usual.top;
  return area && low > high && seatsTouch(at(high), area) && !seatsTouch(at(low), area) ? low : high;
}

/**
 * Notices and the bars on the photo share its top edge. While a notice is up, its seat stands below every bar in its way,
 * whichever of the two came first: this writes `--notice-clear`, which `.editor-notice-seat` adds to its place.
 * Nothing is watched while the seat is empty.
 */
export function keepNoticesClearOfBars(seat: HTMLElement): () => void {
  const page = seat.parentElement;
  if (!page) return () => undefined;
  let frame = 0, down = 0;
  /** As it lay when the notices came, so one that is being read does not move with the view. */
  let area: CanvasSeatRect | null = null;

  const place = () => {
    frame = 0;
    // The stack around the cards has no box of its own (`contents`), so the cards inside it are measured.
    const cards = [...seat.children].flatMap((child) => child.matches('.contents') ? [...child.children] : [child]).filter((card) => !card.matches('.sr-only, .mo-ghost')).map((card) => card.getBoundingClientRect()).filter((card) => card.height > 0);
    let next = 0;
    // Projects has its own foot-of-page seat, over a canvas that keeps its bars.
    if (cards.length > 0 && page.dataset.hubOpen !== 'true') {
      const box = seat.getBoundingClientRect(), top = box.top - down;
      const usual = { left: Math.min(...cards.map((card) => card.left)), right: Math.max(...cards.map((card) => card.right)), top, bottom: top + box.height };
      const bars = [...page.querySelectorAll(PHOTO_BARS)].filter(isShown).map((bar) => bar.getBoundingClientRect()).filter((bar) => bar.height > 0);
      const foot = (document.getElementById('canvas-workspace')?.getBoundingClientRect().bottom ?? window.innerHeight) - CANVAS_SEAT_GAP;
      next = Math.round(noticeTop(usual, bars, foot, area) - top);
    }
    if (next !== down) {
      down = next;
      seat.style.setProperty('--notice-clear', next.toString() + 'px');
    }
    watch(cards.length > 0);
  };
  const soon = () => { frame ||= requestAnimationFrame(place); };

  const bars = new MutationObserver(soon);
  let watching = false;
  const watch = (on: boolean) => {
    if (on === watching) return;
    watching = on;
    // A bar slides in, so its last place is known when the slide ends.
    if (on) {
      bars.observe(page, { attributeFilter: ['class', 'data-hub-open', 'style'], attributes: true, childList: true, subtree: true });
      page.addEventListener('animationend', soon);
      window.addEventListener('resize', soon);
    } else {
      bars.disconnect();
      page.removeEventListener('animationend', soon);
      window.removeEventListener('resize', soon);
    }
  };
  // Not a frame later: a new notice must not be painted over a bar first.
  const notices = new MutationObserver(() => {
    area = selectedAreaOnScreen();
    place();
  });
  notices.observe(seat, { characterData: true, childList: true, subtree: true });
  place();
  return () => {
    cancelAnimationFrame(frame);
    notices.disconnect();
    watch(false);
  };
}
