import { useId, type Ref } from 'react';
import { CREATIVE_MAX_INTENT_CHARACTERS_V1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { CREATIVE_CONTROL_CLASS, CREATIVE_PRIMARY_CLASS, CREATIVE_SESSION_COPY as COPY } from './creativeSessionCopy';

export interface CreativeSessionComposerProps {
  readonly draft: string;
  readonly correcting: boolean;
  readonly readOnly: boolean;
  readonly canSubmit: boolean;
  readonly stale: boolean;
  readonly disabledReason: string | null;
  readonly onChange: (text: string) => void;
  readonly onSubmit: () => void;
  readonly inputRef?: Ref<HTMLTextAreaElement>;
  readonly compact?: boolean;
}

/** One textarea survives every phase; the host owns its draft and original binding. */
export function CreativeSessionComposer({ draft, correcting, readOnly, canSubmit, stale, disabledReason, onChange, onSubmit, inputRef, compact = false }: CreativeSessionComposerProps) {
  const id = useId();
  const note = stale ? COPY.staleDraft : disabledReason;
  return (
    <form className="grid min-w-0 gap-2" onSubmit={(event) => { event.preventDefault(); if (canSubmit) onSubmit(); }}>
      <label htmlFor={id} className="text-[13px] font-medium text-primary">
        {correcting ? COPY.correctionLabel : COPY.initialLabel}
      </label>
      <textarea
        id={id}
        ref={inputRef}
        data-creative-session-composer="true"
        aria-describedby={note ? `${id}-note` : undefined}
        className={'focus-ring w-full rounded border border-control-border bg-input p-3 text-[13px] leading-5 text-primary placeholder:text-muted ' + (compact ? 'h-16 min-h-11 resize-none' : 'min-h-20 resize-y')}
        maxLength={CREATIVE_MAX_INTENT_CHARACTERS_V1}
        readOnly={readOnly}
        placeholder={correcting ? COPY.correctionPlaceholder : COPY.initialPlaceholder}
        value={draft}
        onChange={(event) => onChange(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return;
          event.preventDefault();
          event.stopPropagation();
          if (canSubmit) onSubmit();
        }}
      />
      {note ? <p id={`${id}-note`} className="text-[12px] leading-5 text-secondary">{note}</p> : null}
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" className={CREATIVE_PRIMARY_CLASS} disabled={!canSubmit}>
          {correcting ? COPY.submitCorrection : COPY.submitInitial}
        </button>
        {stale ? <button type="button" className={CREATIVE_CONTROL_CLASS} disabled={readOnly} onClick={() => onChange('')}>{COPY.clearDraft}</button> : null}
        <span className={compact ? 'sr-only' : 'text-[11px] text-muted'}>{COPY.shortcut}</span>
      </div>
    </form>
  );
}
