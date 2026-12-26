import type { Dispatch, SetStateAction } from 'react';

import { arrowStepDelta } from '@/lib/shell/scrub';
import { Select } from '@/ui/primitives';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { FIELD_CLASS, FIELD_FIGURE_CLASS } from '@/ui/primitives/textFieldClass';
import { EXPORT_BYTE_LIMIT_COPY as COPY, exportFittedQuality, exportFormatFits, exportFormatOver } from './exportByteLimitCopy';
import { EXPORT_BYTE_LIMIT_DRAFT_LENGTH, stepExportByteLimitDraft, type ExportByteLimitDraft } from './exportByteLimitModel';
import { QUIET_LINK_CLASS } from './exportPreviewStatus';
import type { ExportSizeFit } from './exportSizeFit';

/** The largest file a person accepts: one field, and beside it what that did to Quality. */
export function ExportByteLimitPanel({ draft, onDraftChange, maxBytes, error, bytes, busy, fit, others, percent, onFit, disabled }: {
  draft: ExportByteLimitDraft;
  onDraftChange: Dispatch<SetStateAction<ExportByteLimitDraft>>;
  maxBytes: number | undefined;
  error: string | null;
  /** The size of the file as it is set now; null until it is known. */
  bytes: number | null;
  busy: boolean;
  fit: ExportSizeFit | null;
  /** With several formats: the name of the one that is fitted, and the others known to be over. */
  others: { chosen: string; over: readonly string[] } | null;
  /** The quality on screen; null for a format that has none. */
  percent: number | null;
  /** Looks for the quality again after it was set by hand. */
  onFit: () => void;
  disabled: boolean;
}) {
  const over = maxBytes !== undefined && bytes !== null && bytes > maxBytes;
  const status = draft.composing || error !== null ? error
    : maxBytes === undefined ? null
      : fit?.fits === false ? COPY.tooLarge
        : others && others.over.length > 0 ? exportFormatOver(others.over)
          : others && fit && percent !== null ? exportFormatFits(others.chosen, percent)
        : percent === null ? over ? COPY.exact : bytes === null ? null : COPY.fits
          : fit ? exportFittedQuality(percent)
            : over ? COPY.over : bytes === null ? null : COPY.fits;
  return <div className="flex min-h-8 items-center gap-2" data-export-largest-file="true">
    <label className="flex shrink-0 items-center gap-2">
      <span className="w-[4.5rem] text-[12px] text-secondary">{COPY.value}</span>
      <input type="text" inputMode="decimal" maxLength={EXPORT_BYTE_LIMIT_DRAFT_LENGTH} placeholder={COPY.none}
        value={draft.value} disabled={disabled} title={COPY.hint} aria-invalid={error !== null && !draft.composing}
        aria-describedby="export-largest-file-status" className={FIELD_CLASS.dialog + FIELD_FIGURE_CLASS + ' w-20'}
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
          if (delta !== null) {
            event.preventDefault();
            const direction = delta > 0 ? 1 : -1;
            const modifiers = { alt: event.altKey, shift: event.shiftKey };
            onDraftChange((current) => stepExportByteLimitDraft(current, direction, modifiers));
          }
        }} />
    </label>
    <Select className="w-[4.25rem] shrink-0" disabled={disabled} label={COPY.unit} value={draft.unit}
      options={[{ value: 'kB', label: COPY.kilobytes }, { value: 'MB', label: COPY.megabytes }]}
      onChange={(unit) => {
        if (unit === 'kB' || unit === 'MB') onDraftChange((current) => ({ ...current, unit }));
      }} />
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 text-[11px] leading-4 text-secondary">
      <span id="export-largest-file-status" role="status">{busy
        ? <span className="inline-flex items-center gap-1.5"><BusyMark size={12} />{COPY.finding}</span> : status}</span>
      {!busy && !fit && over && percent !== null && error === null
        ? <button className={QUIET_LINK_CLASS} disabled={disabled} onClick={onFit} type="button">{COPY.fitQuality}</button> : null}
    </div>
  </div>;
}
