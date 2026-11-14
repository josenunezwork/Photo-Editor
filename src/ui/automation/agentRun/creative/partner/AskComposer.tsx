import { useId, useRef, useState, type Ref } from 'react';
import { CREATIVE_ASSIGNMENT_LIMITS_V1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { ASK_SHORT_CHROME } from './AskWorkspaceFrame';
import { ASK_CONTROL_CLASS, ASK_COPY, ASK_PRIMARY_CLASS, askCharacterCount, askComposerLabel } from './askCopy';

export interface AskComposerProps {
  readonly text: string;
  readonly continuation: boolean;
  readonly submitLabel: string;
  readonly canSubmit: boolean;
  readonly disabledReason: string | null;
  /** Id of an element that already states the reason, so the composer never repeats it. */
  readonly reasonId?: string;
  readonly onChange: (text: string) => void;
  readonly onSubmit: () => void;
  readonly onClear: (owner: HTMLButtonElement) => void;
  readonly composing: boolean;
  readonly onCompositionChange: (composing: boolean) => void;
  readonly inputRef?: Ref<HTMLTextAreaElement>;
  readonly primary?: boolean;
}

/** This component never becomes read-only merely because work is pending. */
export function AskComposer({ text, continuation, submitLabel, canSubmit, disabledReason, reasonId, onChange, onSubmit,
  onClear, composing: compositionActive, onCompositionChange, inputRef, primary = true }: AskComposerProps) {
  const id = useId();
  const composing = useRef(false);
  const [example, setExample] = useState(0);
  const describedReason = disabledReason ? `${id}-reason` : reasonId ?? null;
  return <form className={`grid shrink-0 gap-2 border-t border-border bg-panel px-3 pt-3 [padding-bottom:max(0.75rem,env(safe-area-inset-bottom))] ${ASK_SHORT_CHROME.stackGap} ${ASK_SHORT_CHROME.padTop}`}
    onSubmit={(event) => { event.preventDefault(); if (canSubmit && !composing.current) onSubmit(); }}>
    {/* The label keeps naming the field for assistive technology at every height; a
        short viewport just stops spending a visible line on it, and the placeholder
        carries the same words. The textarea also carries the SAME sentence as its
        own `aria-label` (one constant, two readers): a `<label for>` pointing at a
        textarea is honoured by browsers but not by every name resolver that reads
        this surface, and the field may never be the anonymous control. */}
    <label className={`text-[13px] font-medium text-primary ${ASK_SHORT_CHROME.hideLine}`} htmlFor={id}>{askComposerLabel(continuation)}</label>
    <textarea id={id} ref={inputRef} data-ask-composer="true" data-creative-session-composer="true" aria-label={askComposerLabel(continuation)}
      className={`focus-ring min-h-20 w-full resize-y rounded border border-control bg-input p-3 text-[13px] leading-5 text-primary placeholder:text-muted ${ASK_SHORT_CHROME.inputFloor} ${ASK_SHORT_CHROME.inputPadding}`}
      aria-describedby={`${id}-hint${describedReason ? ` ${describedReason}` : ''}`}
      maxLength={CREATIVE_ASSIGNMENT_LIMITS_V1.briefCharacters} value={text}
      placeholder={ASK_COPY.composerExamples[example]}
      onBlur={() => { if (!composing.current) setExample(index => (index + 1) % ASK_COPY.composerExamples.length); }}
      onChange={(event) => onChange(event.currentTarget.value)}
      onCompositionStart={() => { composing.current = true; onCompositionChange(true); }}
      onCompositionEnd={() => { composing.current = false; onCompositionChange(false); }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || composing.current || event.nativeEvent.keyCode === 229) return;
        if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return;
        event.preventDefault(); event.stopPropagation();
        if (canSubmit) onSubmit();
      }} />
    {disabledReason ? <p className="text-[12px] leading-5 text-secondary" id={`${id}-reason`}>{disabledReason}</p> : null}
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span aria-hidden="true" className="numeric text-[11px] text-muted">{askCharacterCount(text.length, CREATIVE_ASSIGNMENT_LIMITS_V1.briefCharacters)}</span>
      <div className="flex flex-wrap gap-2">
        {/* Offered only while there are words to clear; an empty box has nothing to undo. */}
        {text.length > 0 ? <button className={ASK_CONTROL_CLASS} type="button" disabled={compositionActive}
          onClick={event => { if (!composing.current) onClear(event.currentTarget); }}>{ASK_COPY.clearUnsentWords}</button> : null}
        <button className={primary ? ASK_PRIMARY_CLASS : ASK_CONTROL_CLASS} type="submit" disabled={!canSubmit}>{submitLabel}</button>
      </div>
    </div>
    <p id={`${id}-hint`} className={`text-[11px] text-muted ${ASK_SHORT_CHROME.hideLine}`}>{ASK_COPY.shortcut}</p>
  </form>;
}
