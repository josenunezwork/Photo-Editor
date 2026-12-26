import { useEffect, useLayoutEffect, type RefObject } from 'react';
import { ASK_PRIMARY_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { energyView } from '@/ui/primitives/energy';
import { EnergyMark } from '@/ui/primitives/energyMark';
import { scrollTaskToStart } from './generalImageScrollport';

const SPIN_WORKING = energyView('working');
/** The Send button while the card waits: flat and plainly disabled, not a dimmed orange. */
const FLAT_WAITING_CLASS = 'inline-flex min-h-7 w-full cursor-progress items-center justify-center gap-2 rounded border border-transparent bg-[var(--button-disabled-fill)] px-3 py-1 text-[12px] font-medium leading-4 text-secondary [@media(pointer:coarse)]:min-h-11';

/** A send card's one main button. `waitFor` says in its place what the card is waiting for, and then nothing can be pressed. */
export function SendCardButton({ label, waitFor, disabled, onPress }: Readonly<{
  label: string; waitFor: string | null; disabled: boolean; onPress: () => void;
}>) {
  return <>
    <button type="button" data-general-image-send-primary={waitFor === null ? 'ready' : 'waiting'} className={waitFor === null ? `${ASK_PRIMARY_CLASS} w-full` : FLAT_WAITING_CLASS} disabled={disabled || waitFor !== null} onClick={onPress}>
      {waitFor === null ? label : <>
        <span aria-hidden="true" className="inline-flex shrink-0"><EnergyMark view={SPIN_WORKING} ask={true} /></span>
        <span>{waitFor}</span>
      </>}
    </button>
    {/* The live region sits outside the disabled button so screen readers announce the wait once, reliably. */}
    <span role="status" data-general-image-send-wait-status="true" className="sr-only">{waitFor ?? ''}</span>
  </>;
}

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
