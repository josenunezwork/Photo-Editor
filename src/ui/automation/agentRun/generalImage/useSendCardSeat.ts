import { useEffect, useLayoutEffect, type RefObject } from 'react';
import { scrollOnTo, scrollTaskToStart } from './generalImageScrollport';

/**
 * A send card's place in the thread. It opens on its first lines, or a little further down where its button would be out of
 * sight, and it holds keyboard focus while it sends: sending greys the pressed button and then takes the card away, and the
 * browser would drop focus to the page. `grown` is another value each time something makes the card grow after it opened.
 * Returns what the press calls first.
 */
export function useSendCardSeat(cardRef: RefObject<HTMLElement | null>, grown: string | boolean): () => void {
  useLayoutEffect(() => {
    const card = cardRef.current;
    const turn = () => card?.closest<HTMLElement>('[data-ask-now-turn]') ?? null;
    // Once the engine answers, one send card may take another's place. The leaving one hands focus to the turn, this one takes it.
    if (card && turn() !== null && document.activeElement === turn()) card.focus({ preventScroll: true });
    // Looked up as it leaves: the panel is moved to its turn after the card is first built.
    return () => { if (card && document.activeElement === card) turn()?.focus({ preventScroll: true }); };
  }, [cardRef]);
  // In a short window the sticky footer covers most of the card: open on its first lines, where the cost and limit are.
  // The card is built before its place in the thread is laid out, so this waits until it is on screen; it looks again
  // when the card grows: left where it was, its button slid under Ask's box and the "Latest" button took the presses.
  useEffect(() => {
    const card = cardRef.current;
    if (!card || typeof IntersectionObserver === 'undefined') return undefined;
    const shown = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      shown.disconnect();
      scrollTaskToStart(card);
      // What goes and the button that sends it belong together on the screen.
      const goes = card.querySelector<HTMLElement>('[data-one-picture-goes]'), send = card.querySelector<HTMLElement>('[data-general-image-send-primary]');
      if (goes && send) scrollOnTo(goes, send);
    });
    shown.observe(card);
    return () => shown.disconnect();
  }, [cardRef, grown]);
  return () => {
    const card = cardRef.current;
    if (card?.contains(document.activeElement)) card.focus({ preventScroll: true });
  };
}
