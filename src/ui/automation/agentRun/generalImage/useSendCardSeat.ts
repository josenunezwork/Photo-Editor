import { useEffect, useLayoutEffect, type RefObject } from 'react';
import { scrollTaskToStart } from './generalImageScrollport';

/**
 * A send card's place in the thread. It opens on its first lines, and it holds keyboard focus while it sends: sending greys
 * the pressed button and then takes the card away, and the browser would drop focus to the page. `tall` is what makes the
 * card grow after it opened. Returns what the press calls first.
 */
export function useSendCardSeat(cardRef: RefObject<HTMLElement | null>, tall: boolean): () => void {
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
  // when the connection answers, because the image service's lines are what make the card tall.
  useEffect(() => {
    const card = cardRef.current;
    if (!card || typeof IntersectionObserver === 'undefined') return undefined;
    const shown = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      shown.disconnect();
      scrollTaskToStart(card);
    });
    shown.observe(card);
    return () => shown.disconnect();
  }, [cardRef, tall]);
  return () => {
    const card = cardRef.current;
    if (card?.contains(document.activeElement)) card.focus({ preventScroll: true });
  };
}
