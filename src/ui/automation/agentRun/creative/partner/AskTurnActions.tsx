import type { ReactNode } from 'react';
import { usePrefersReducedMotion } from '@/ui/hooks/usePrefersReducedMotion';
import { ASK_QUIET_ACTION_CLASS } from './askConversationStyle';
import { ASK_STEP_COPY } from './askStepCopy';

/**
 * "Ask Again": the shared again arc with the corner spark as its head, on the 16-unit family grid at 14 px.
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
  /** Why reuse is refused right now; the button then does nothing and is described by `reasonId`. */
  readonly disabledReason?: string | null;
  /** The id of the element that already says `disabledReason` (in More Options). */
  readonly reasonId?: string | undefined;
  /** The button's full name and tooltip when it differs from its words; the review path names itself. */
  readonly label?: string;
}

/**
 * In an opened step row: one click puts that request's words back in the box. Always visible there, so it needs no
 * hover. While reuse is refused it stays focusable, says why in its tooltip, and does nothing.
 */
export function AskTurnAgain({ messageId, onUseRequestAsDraft, disabledReason = null, reasonId, label }: AskTurnAgainProps) {
  const still = usePrefersReducedMotion();
  const refused = disabledReason !== null;
  return <button type="button" data-ask-turn-again="true" aria-label={label} title={disabledReason ?? label}
    aria-disabled={refused ? 'true' : undefined} aria-describedby={refused ? reasonId : undefined}
    onClick={event => { if (!refused) onUseRequestAsDraft(messageId, event.currentTarget); }}
    className={`group/askagain ${ASK_QUIET_ACTION_CLASS} -ml-1.5 gap-1 aria-disabled:cursor-not-allowed aria-disabled:text-muted aria-disabled:hover:bg-transparent`}>
    <AskAgainGlyph still={still} />{ASK_STEP_COPY.askAgain}
  </button>;
}
