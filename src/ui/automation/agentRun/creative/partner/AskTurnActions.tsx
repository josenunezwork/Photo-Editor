import type { ReactNode } from 'react';
import { usePrefersReducedMotion } from '@/ui/hooks/usePrefersReducedMotion';
import { ASK_TURN_ACTIONS_COPY } from './askTurnActionsCopy';

/** Motion tokens this file uses; a later lane swaps this const for the shared motion module. */
const MO = { press: 90, swap: 160, exit: 120 } as const;
/** The *launch* press: the bubble dips to this scale and back. */
const PRESS_SCALE = 0.97;

/**
 * The row around a request bubble. It is the hover/focus group that reveals the action, and the positioning box the
 * action sits outside of, in the bubble's left margin, so showing it never moves the bubble. The row carries the
 * bubble's own 85% cap; the bubble inside it is uncapped (`ASK_TURN_BUBBLE_STYLE`) or the two caps would multiply.
 */
export const ASK_TURN_ROW_CLASS = 'group/askturn relative min-w-0 max-w-[85%] justify-self-end';
/** Inline, so it beats the bubble class's own `max-w-[85%]` whatever order Tailwind emits them in. */
export const ASK_TURN_BUBBLE_STYLE = { maxWidth: '100%' } as const;

/**
 * "Ask this again": the shared again arc with the corner spark as its head, on the 16-unit family grid at 14 px.
 * Hand-drawn so a later lane can swap it for the shared glyph by its `data-ask-turn-action` hook.
 */
function AskAgainGlyph({ still }: Readonly<{ still: boolean }>): ReactNode {
  // 1.5 screen px at 14 px: strokeWidth = px * 16 / size.
  return <svg data-ask-turn-action="again" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor"
    strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5 * 16 / 14} aria-hidden="true" focusable="false">
    <path d="M7.25 4.25A4.75 4.75 0 1 0 11.98 9.41" />
    {/* The spark twinkles when its button is hovered or focused; under reduced motion it stays put. */}
    <path d="M12 1.5Q12.39 3.61 14.5 4Q12.39 4.39 12 6.5Q11.61 4.39 9.5 4Q11.61 3.61 12 1.5Z" fill="currentColor" strokeWidth={0.5}
      className={still ? undefined : 'origin-center transition-transform duration-[240ms] ease-[var(--ease-out)] [transform-box:fill-box] group-hover/askagain:rotate-45 group-focus-visible/askagain:rotate-45'} />
  </svg>;
}

export interface AskTurnAgainProps {
  readonly messageId: string;
  /** The same path More Options' Use as Draft calls, with its guards and refusals; this control adds none. */
  readonly onUseRequestAsDraft: (messageId: string, owner: HTMLButtonElement) => void;
  /** Why reuse is refused right now; the button is then disabled and described by `reasonId`. */
  readonly disabledReason?: string | null;
  /** The id of the element that already says `disabledReason` (in More Options). */
  readonly reasonId?: string | undefined;
  /** The button's name and tooltip; the review path while the box holds unsent words names itself. */
  readonly label?: string;
}

/**
 * Hover an earlier request and one click puts its words back in the box. Hidden (but in the tab order) until its row
 * is hovered or holds focus; Tab from the bubble's row reaches it. The press dips the bubble once (*launch*), played
 * beside the call, never before it, so the words land at once.
 */
export function AskTurnAgain({ messageId, onUseRequestAsDraft, disabledReason = null, reasonId, label = ASK_TURN_ACTIONS_COPY.again }: AskTurnAgainProps) {
  const still = usePrefersReducedMotion();
  const disabled = disabledReason !== null;
  return <button type="button" data-ask-turn-again="true" aria-label={label} title={label}
    disabled={disabled} aria-describedby={disabled ? reasonId : undefined}
    onClick={event => {
      const owner = event.currentTarget;
      onUseRequestAsDraft(messageId, owner);
      if (still) return;
      const bubble = owner.closest('[data-ask-turn-row]')?.querySelector<HTMLElement>('[data-ask-turn-bubble]');
      if (bubble && typeof bubble.animate === 'function') {
        bubble.animate([{ transform: 'scale(1)' }, { transform: `scale(${PRESS_SCALE})`, offset: MO.press / MO.swap }, { transform: 'scale(1)' }],
          { duration: MO.swap, easing: 'cubic-bezier(0.2, 0, 0, 1)' });
      }
    }}
    className={`group/askagain focus-ring absolute right-full top-1.5 mr-1 inline-flex h-6 w-6 items-center justify-center rounded-md text-secondary opacity-0 transition-opacity duration-[120ms] ease-[var(--ease-out)] hover:bg-hover hover:text-primary focus-visible:opacity-100 group-hover/askturn:opacity-100 group-focus-within/askturn:opacity-100 disabled:cursor-not-allowed disabled:text-muted disabled:hover:bg-transparent [@media(hover:none)]:opacity-100`}>
    <AskAgainGlyph still={still} />
  </button>;
}
