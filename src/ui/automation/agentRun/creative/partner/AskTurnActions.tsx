import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, Copy } from 'lucide-react';
import { usePrefersReducedMotion } from '@/ui/hooks/usePrefersReducedMotion';
import { ASK_QUIET_ACTION_CLASS } from './askConversationStyle';
import { ASK_STEP_COPY } from './askStepCopy';

/** How long a turn's Copy button shows "Copied" (or that it could not) before returning to "Copy". */
export const ASK_TURN_COPY_CONFIRM_MS = 1_500;

/** True when the browser exposes the async Clipboard API for copying a request's words. */
export function canCopyAskTurn(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.clipboard?.writeText === 'function';
}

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
      className={still ? undefined : 'origin-center transition-transform duration-[var(--mo-enter)] ease-[var(--ease-out)] [transform-box:fill-box] group-hover/askagain:rotate-45 group-focus-visible/askagain:rotate-45'} />
  </svg>;
}

export interface AskTurnAgainProps {
  readonly messageId: string;
  /** The same path More Options' Put in Box calls, with its guards and refusals; this control adds none. */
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

/**
 * Ask Again as an icon at a closed step row's edge, so a request is reused in one click without opening the row. It
 * shows on hover and focus (always on a coarse pointer) and keeps its seat, so nothing in the row shifts.
 */
export function AskTurnReuse({ messageId, words, onUseRequestAsDraft, disabledReason = null, reasonId, label = ASK_STEP_COPY.askAgainMeaning }: AskTurnAgainProps & { readonly words: string }) {
  const still = usePrefersReducedMotion();
  const refused = disabledReason !== null;
  return <button type="button" data-ask-step-reuse="true" aria-label={`${label}: “${words}”`} title={disabledReason ?? label}
    aria-disabled={refused ? 'true' : undefined} aria-describedby={refused ? reasonId : undefined}
    onClick={event => { if (!refused) onUseRequestAsDraft(messageId, event.currentTarget); }}
    className="group/askagain btn btn-ghost focus-ring inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-secondary opacity-0 transition-[color,background-color,opacity] duration-150 ease-pro hover:bg-button-fill hover:text-primary focus-visible:opacity-100 group-hover/step:opacity-100 aria-disabled:cursor-not-allowed aria-disabled:text-muted aria-disabled:hover:bg-transparent [@media(pointer:coarse)]:opacity-100">
    <AskAgainGlyph still={still} />
  </button>;
}

export interface AskTurnCopyProps {
  /** The person's exact request words to write to the clipboard. */
  readonly text: string;
}

/**
 * Copies a request's exact words to the clipboard and briefly confirms with "Copied", or says it could not.
 * Omitted when the browser's Clipboard API is unavailable.
 */
export function AskTurnCopy({ text }: AskTurnCopyProps) {
  const [result, setResult] = useState<'copied' | 'failed' | null>(null);
  const copied = result === 'copied';
  const timer = useRef<number | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (timer.current !== null) window.clearTimeout(timer.current);
    };
  }, []);
  if (!canCopyAskTurn()) return null;
  const Icon = copied ? Check : Copy;
  const say = (next: 'copied' | 'failed') => {
    if (!mounted.current) return;
    if (timer.current !== null) window.clearTimeout(timer.current);
    setResult(next);
    timer.current = window.setTimeout(() => {
      timer.current = null;
      if (mounted.current) setResult(null);
    }, ASK_TURN_COPY_CONFIRM_MS);
  };
  const onCopy = () => {
    const writeText = navigator.clipboard?.writeText;
    if (typeof writeText !== 'function') { say('failed'); return; }
    let pending: unknown;
    try {
      pending = writeText.call(navigator.clipboard, text);
    } catch {
      say('failed');
      return;
    }
    void Promise.resolve(pending).then(() => { say('copied'); }, () => { say('failed'); });
  };
  return <button type="button" data-ask-turn-copy="true" data-ask-turn-copied={copied ? 'true' : undefined}
    onClick={onCopy} className={`${ASK_QUIET_ACTION_CLASS} gap-1`}>
    <Icon data-ask-turn-action="copy" aria-hidden="true" strokeWidth={1.5} absoluteStrokeWidth className="h-3.5 w-3.5 shrink-0" />
    {copied ? ASK_STEP_COPY.copied : result === 'failed' ? ASK_STEP_COPY.copyFailed : ASK_STEP_COPY.copy}
  </button>;
}
