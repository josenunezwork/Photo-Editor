/** Every bar and note laid over the photo is made of this one material, so a new bar needs no line here. */
const PHOTO_BARS = 'main .floating-material';
const GAP = 8;

/**
 * Notices and the bars on the photo share its top edge. While a notice is up, its seat stands below every bar in its way,
 * whichever of the two came first: this writes `--notice-clear`, which `.editor-notice-seat` adds to its place.
 * Nothing is watched while the seat is empty.
 */
export function keepNoticesClearOfBars(seat: HTMLElement): () => void {
  const page = seat.parentElement;
  if (!page) return () => undefined;
  let frame = 0, down = 0;

  const place = () => {
    frame = 0;
    // The stack around the cards has no box of its own (`contents`), so the cards inside it are measured.
    const cards = [...seat.children].flatMap((child) => child.matches('.contents') ? [...child.children] : [child]).filter((card) => !card.matches('.sr-only, .mo-ghost')).map((card) => card.getBoundingClientRect()).filter((card) => card.height > 0);
    let next = 0;
    // Projects has its own foot-of-page seat, over a canvas that keeps its bars.
    if (cards.length > 0 && page.dataset.hubOpen !== 'true') {
      const box = seat.getBoundingClientRect(), top = box.top - down;
      const left = Math.min(...cards.map((card) => card.left)) - GAP, right = Math.max(...cards.map((card) => card.right)) + GAP;
      const bars = [...page.querySelectorAll(PHOTO_BARS)].map((bar) => bar.getBoundingClientRect())
        .filter((bar) => bar.height > 0 && bar.left < right && bar.right > left).sort((a, b) => a.top - b.top);
      for (const bar of bars) if (bar.top < top + next + box.height + GAP && bar.bottom + GAP > top + next) next = Math.ceil(bar.bottom + GAP - top);
      // No room under the bars: the notice keeps its usual place, in front of them.
      if (top + next + box.height > window.innerHeight) next = 0;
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
  const notices = new MutationObserver(place);
  notices.observe(seat, { characterData: true, childList: true, subtree: true });
  place();
  return () => {
    cancelAnimationFrame(frame);
    notices.disconnect();
    watch(false);
  };
}
