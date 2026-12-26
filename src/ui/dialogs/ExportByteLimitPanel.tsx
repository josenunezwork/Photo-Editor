import type { Dispatch, SetStateAction } from 'react';

import { BusyMark } from '@/ui/primitives/BusyMark';
import { EXPORT_BYTE_LIMIT_COPY as COPY, exportFittedQuality, exportFormatFits, exportFormatOver } from './exportByteLimitCopy';
import { ExportByteLimitField } from './ExportByteLimitField';
import type { ExportByteLimitDraft } from './exportByteLimitModel';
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
    <ExportByteLimitField describedBy="export-largest-file-status" disabled={disabled} draft={draft} hint={COPY.hint} invalid={error !== null} onDraftChange={onDraftChange} />
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 text-[11px] leading-4 text-secondary">
      <span id="export-largest-file-status" role="status">{busy
        ? <span className="inline-flex items-center gap-1.5"><BusyMark size={12} />{COPY.finding}</span> : status}</span>
      {!busy && !fit && over && percent !== null && error === null
        ? <button className={QUIET_LINK_CLASS} disabled={disabled} onClick={onFit} type="button">{COPY.fitQuality}</button> : null}
    </div>
  </div>;
}
