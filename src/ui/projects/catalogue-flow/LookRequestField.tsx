import { useEffect, useRef, useState, type RefObject } from 'react';
import { AskMark } from '@/ui/primitives/AskMark';
import { usePrefersReducedMotion } from '@/ui/hooks/usePrefersReducedMotion';
import { CATALOGUE_LOOK_PROPOSAL_COPY as COPY } from './catalogueLookProposalCopy';

/**
 * Motion tokens this field uses; a later lane swaps this const for the shared motion module. Tailwind only sees
 * literal class names, so the classes below spell the same numbers out (press 90 ms, exit 120 ms).
 */
const MO = { exit: 120 } as const;
/** How long a typed change's answer stays under the field before it leaves. */
export const LOOK_REQUEST_ECHO_MS = 4000;

/**
 * The send glyph on the 16 grid at 14 px (1.5 px stroke): the Ask "show" arrow, and the corner spark in the gap the
 * frame rules keep clear above the arrow head. `data-look-request-send` lets the shared glyph module replace it.
 */
function SendGlyph({ reduced }: { readonly reduced: boolean }) {
  return <svg aria-hidden="true" data-look-request-send fill="none" focusable="false" height="14" stroke="currentColor"
    strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5 * 16 / 14} viewBox="0 0 16 16" width="14">
    <path d="M7 13.75V5.5" />
    <path d="M3.5 8.5L7 5L10.5 8.5" />
    <path className={reduced ? undefined : 'origin-center transition-transform duration-[240ms] ease-pro [transform-box:fill-box] group-hover:rotate-45 group-focus-visible:rotate-45'}
      d="M12 1.5Q12.39 3.61 14.5 4Q12.39 4.39 12 6.5Q11.61 4.39 9.5 4Q11.61 3.61 12 1.5Z" fill="currentColor" strokeWidth={0.75} />
  </svg>;
}

/**
 * The look's "tell it what to change" field, drawn as Ask: the spark inside its left edge and a round send button at
 * its right that turns coral once there are words. Enter and the button run the same `onSubmit`; the field is never
 * disabled, so focus stays in it while the samples are tried again. `echo` is the answer to the last typed change:
 * it shows on its own reserved line under the field for a few seconds, a copy for the eye only (`aria-hidden`), because the panel's reply line,
 * far to the left, is the one assistive tech hears.
 */
export function LookRequestField({ inputRef, words, onWords, onSubmit, echo }: {
  readonly inputRef: RefObject<HTMLInputElement>;
  readonly words: string;
  readonly onWords: (words: string) => void;
  readonly onSubmit: (words: string) => void;
  /** A new object each time a typed change is answered; `null` takes the copy away at once. */
  readonly echo: { readonly reply: string } | null;
}) {
  const reduced = usePrefersReducedMotion();
  // Read when the answer leaves, not when it arrived: the preference resolves after the first render.
  const reducedNow = useRef(reduced);
  reducedNow.current = reduced;
  const [phase, setPhase] = useState<'shown' | 'leaving' | null>(null);
  useEffect(() => {
    if (!echo) { setPhase(null); return; }
    setPhase('shown');
    const leave = window.setTimeout(() => setPhase(reducedNow.current ? null : 'leaving'), LOOK_REQUEST_ECHO_MS);
    const gone = window.setTimeout(() => setPhase(null), LOOK_REQUEST_ECHO_MS + MO.exit);
    return () => { window.clearTimeout(leave); window.clearTimeout(gone); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- each answer object starts its own few seconds.
  }, [echo]);
  const sendable = Boolean(words.trim());
  const submit = () => { if (sendable) onSubmit(words); };
  const motion = reduced ? '' : 'transition-[background-color,color,transform] duration-[90ms] ease-pro active:scale-[0.97]';
  return <div className="relative" data-look-request-field>
    <div className="relative flex h-7 items-center">
      <AskMark className="pointer-events-none absolute left-2 h-3 w-3" size={14} />
      <input aria-label={COPY.wordsLabel} autoComplete="off"
        className="focus-ring ask-focus-ring h-7 w-full min-w-0 rounded border border-border bg-input pl-6 pr-8 text-[12px] text-primary placeholder:text-secondary"
        data-catalogue-look-words enterKeyHint="done" onChange={event => onWords(event.target.value)}
        onKeyDown={event => {
          if (event.key !== 'Enter' || event.nativeEvent.isComposing || !sendable) return;
          event.preventDefault();
          submit();
        }}
        placeholder={COPY.wordsPlaceholder} ref={inputRef} spellCheck={false} type="text" value={words} />
      {/* Clicking it hands focus back to the field, so a second change can be typed straight away, as after Enter. */}
      <button aria-label={COPY.wordsSend} className={`focus-ring ask-focus-ring group absolute right-[3px] inline-flex h-[22px] w-[22px] items-center justify-center rounded-full disabled:cursor-not-allowed ${motion} ${
        sendable ? 'bg-ask-action text-on-ask-action hover:bg-ask-action-hover' : 'bg-transparent text-muted'}`}
        data-look-request-send-button disabled={!sendable} onClick={() => { submit(); inputRef.current?.focus(); }} type="button">
        <SendGlyph reduced={reduced} />
      </button>
    </div>
    {/* Its own reserved line, always there while the field is: the answer covers nothing and nothing moves when it comes or goes. */}
    <div aria-hidden="true" className="mt-1 flex h-4 min-w-0 justify-end" data-look-request-echo-line>
      {phase && echo ? <p aria-hidden="true"
        className={`min-w-0 truncate text-[11px] leading-4 text-primary ${
          phase === 'leaving' ? 'translate-y-1 opacity-0 transition-[opacity,transform] duration-[120ms] ease-[var(--ease-in)]' : reduced ? '' : 'animate-slide-up-fade'}`}
        data-look-request-echo={phase} title={echo.reply}>{echo.reply}</p> : null}
    </div>
  </div>;
}
