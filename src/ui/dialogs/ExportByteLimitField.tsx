import type { Dispatch, SetStateAction } from 'react';

import { arrowStepDelta } from '@/lib/shell/scrub';
import { Select } from '@/ui/primitives';
import { FIELD_CLASS, FIELD_FIGURE_CLASS } from '@/ui/primitives/textFieldClass';
import { EXPORT_BYTE_LIMIT_COPY as COPY } from './exportByteLimitCopy';
import { EXPORT_BYTE_LIMIT_DRAFT_LENGTH, stepExportByteLimitDraft, type ExportByteLimitDraft } from './exportByteLimitModel';

/** The largest file a person accepts: a number and its unit. */
export function ExportByteLimitField({ draft, onDraftChange, hint, invalid, describedBy, disabled }: {
  draft: ExportByteLimitDraft;
  onDraftChange: Dispatch<SetStateAction<ExportByteLimitDraft>>;
  /** What the limit does here. */
  hint: string;
  invalid: boolean;
  describedBy?: string;
  disabled: boolean;
}) {
  return <>
    <label className="flex shrink-0 items-center gap-2">
      <span className="w-[4.5rem] text-[12px] text-secondary">{COPY.value}</span>
      <input type="text" inputMode="decimal" maxLength={EXPORT_BYTE_LIMIT_DRAFT_LENGTH} placeholder={COPY.none}
        value={draft.value} disabled={disabled} title={hint} aria-invalid={invalid && !draft.composing}
        aria-describedby={describedBy} className={FIELD_CLASS.dialog + FIELD_FIGURE_CLASS + ' w-20'}
        onChange={(event) => {
          const { value } = event.currentTarget;
          onDraftChange((current) => ({ ...current, value }));
        }}
        onFocus={(event) => event.currentTarget.select()}
        onCompositionStart={() => onDraftChange((current) => ({ ...current, composing: true }))}
        onCompositionEnd={(event) => {
          const { value } = event.currentTarget;
          onDraftChange((current) => ({ ...current, value, composing: false }));
        }}
        onKeyDown={(event) => {
          // Enter takes the number; it must not export before the quality for it is known.
          if (event.key === 'Enter') { event.preventDefault(); return; }
          if (disabled) return;
          const delta = arrowStepDelta(event, 1, draft.composing);
          if (delta === null) return;
          event.preventDefault();
          const modifiers = { alt: event.altKey, shift: event.shiftKey };
          onDraftChange((current) => stepExportByteLimitDraft(current, delta > 0 ? 1 : -1, modifiers));
        }} />
    </label>
    <Select className="w-[4.25rem] shrink-0" disabled={disabled} label={COPY.unit} value={draft.unit}
      options={[{ value: 'kB', label: COPY.kilobytes }, { value: 'MB', label: COPY.megabytes }]}
      onChange={(unit) => {
        if (unit === 'kB' || unit === 'MB') onDraftChange((current) => ({ ...current, unit }));
      }} />
  </>;
}
