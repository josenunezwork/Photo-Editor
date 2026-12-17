import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { REDUCED_MOTION_QUERY } from '@/ui/hooks/usePrefersReducedMotion';
import { AskGlyph } from '@/ui/primitives/askGlyphs';
import { ASK_CHIP_CLASS } from './askConversationStyle';
import { askNextWords } from './askNextWordsChoice';
import { ASK_NEXT_WORDS_COPY } from './askNextWordsCopy';

// Motion tokens this row uses; a later lane swaps this const for the shared motion module.
const MO = { swap: 160, stagger: 40, staggerSteps: 5, rise: 4, easeOut: 'cubic-bezier(0.2, 0, 0, 1)' } as const;

export type AskNextWordsProps = Readonly<{
  /** The turn these steps answer. The entrance plays when it changes, never on an ordinary re-render. */
  turnId: string;
  /** The newest result's graph; its kinds of change choose the steps (`askNextWords`). */
  graph: Parameters<typeof askNextWords>[0]['graph'];
  /** A discarded turn's words: the row offers Try Again and Edit Words instead. */
  discardedWords?: string | null;
  /** At most this many steps, after the ones already beside them. */
  limit?: number;
  /** "kept" leads the row with "Next"; the moment also names the row for tests and styling. */
  moment: 'draft' | 'kept' | 'discarded';
  disabled: boolean;
  describedBy?: string;
  onSend: (text: string) => void;
  onEdit: (text: string) => void;
  /** One more chip after the steps (Apply to other photos after Keep); it shows even when there are no steps. */
  trailing?: ReactNode;
}>;

/** Next steps under Ask's result, Keep or Discard: each chip sends its words through the box's own path. */
export function AskNextWords({ turnId, graph, discardedWords = null, limit, moment, disabled, describedBy, onSend, onEdit, trailing = null }: AskNextWordsProps) {
  const chips = askNextWords({ graph, kept: moment === 'kept', discardedWords: moment === 'discarded' ? discardedWords : null }).slice(0, limit);
  const row = useRef<HTMLDivElement | null>(null);
  const playedFor = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (playedFor.current === turnId) return;
    playedFor.current = turnId;
    // Reduced motion and a hidden tab get the end state: the chips are simply there.
    if (typeof document !== 'undefined' && document.hidden) return;
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(REDUCED_MOTION_QUERY).matches) return;
    const buttons = row.current ? [...row.current.querySelectorAll<HTMLElement>('[data-ask-next-word]')] : [];
    buttons.forEach((button, index) => {
      if (typeof button.animate !== 'function') return;
      button.animate([
        { opacity: 0, transform: `translateY(${MO.rise}px)` },
        { opacity: 1, transform: 'translateY(0)' },
      ], { duration: MO.swap, delay: Math.min(index, MO.staggerSteps - 1) * MO.stagger, easing: MO.easeOut, fill: 'backwards' });
    });
  }, [turnId]);
  if (chips.length === 0 && trailing === null) return null;
  return <div ref={row} role="group" aria-label={ASK_NEXT_WORDS_COPY.group} data-ask-next-words={moment} className="flex flex-wrap items-center gap-2 px-1">
    {moment === 'kept' && chips.length > 0 ? <span aria-hidden="true" className="text-[11px] text-muted">{ASK_NEXT_WORDS_COPY.keptLead}</span> : null}
    {chips.map(chip => <button type="button" key={chip.id} className={`${ASK_CHIP_CLASS} gap-1.5`} data-ask-next-word={chip.id}
      disabled={chip.id === 'edit-words' ? false : disabled} aria-describedby={chip.id === 'edit-words' ? undefined : describedBy}
      onClick={() => (chip.id === 'edit-words' ? onEdit : onSend)(chip.text)}>
      <span aria-hidden="true" data-ask-next-glyph={chip.glyph ?? undefined} className="inline-flex size-3 shrink-0 items-center justify-center">
        {chip.glyph ? <AskGlyph name={chip.glyph} size={12} /> : <span className="size-1 rounded-full bg-[var(--ask)]" />}
      </span>
      {chip.label}
    </button>)}
    {trailing}
  </div>;
}
