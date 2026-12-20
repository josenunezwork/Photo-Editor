import type { Dispatch, SetStateAction } from 'react';
import { Checkbox, Select } from '@/ui/primitives';
import { DRAFT_ACTIVE_ATTRIBUTE } from '@/ui/primitives/draftInput';
import { EXPORT_BYTE_LIMIT_COPY as COPY, exportByteLimitSummary } from './exportByteLimitCopy';
import {
  EXPORT_BYTE_LIMIT_DRAFT_LENGTH, exportByteLimitPreviewGuidance,
  type ExportByteLimitDraft, type ExportByteLimitUnit,
} from './exportByteLimitModel';

/**
 * What ticking the limit fills into an empty field: the measured file size rounded UP to a round
 * number, so the export the person is looking at still fits and Export stays enabled. With no
 * measurement yet, 1 MB.
 */
export function exportByteLimitDefault(previewBytes: number | null): { value: string; unit: ExportByteLimitUnit } {
  if (previewBytes === null || !Number.isFinite(previewBytes) || previewBytes <= 0) return { value: '1', unit: 'MB' };
  const kilobytes = previewBytes / 1_000;
  const step = kilobytes >= 100 ? 100 : kilobytes >= 10 ? 10 : 1;
  const roundedKilobytes = Math.max(1, Math.ceil(kilobytes / step) * step);
  if (roundedKilobytes < 1_000) return { value: String(roundedKilobytes), unit: 'kB' };
  return { value: String(Math.ceil(previewBytes / 1_000_000)), unit: 'MB' };
}

export function ExportByteLimitPanel({ draft, onDraftChange, maxBytes, error, previewBytes, previewEstimated = false, disabled }: {
  draft: ExportByteLimitDraft;
  onDraftChange: Dispatch<SetStateAction<ExportByteLimitDraft>>;
  maxBytes: number | undefined;
  error: string | null;
  previewBytes: number | null;
  /** previewBytes is an estimate from a reduced preview, not the encoded file. */
  previewEstimated?: boolean;
  disabled: boolean;
}) {
  const guidance = exportByteLimitPreviewGuidance(maxBytes, previewBytes, previewEstimated);
  return <section aria-labelledby="export-byte-limit-title" className="space-y-2">
    <h3 className="text-[11px] font-semibold uppercase tracking-wide text-muted" id="export-byte-limit-title">{COPY.title}</h3>
    <span title={COPY.presets}>
      <Checkbox checked={draft.enabled} disabled={disabled} aria-description={COPY.presets} label={COPY.enable}
        onChange={(event) => {
          const enabled = event.currentTarget.checked;
          // An empty field would disable Export the moment the limit is ticked; a value already there (the last one used) stays.
          onDraftChange((current) => ({
            ...current,
            ...(enabled && current.value.trim() === '' ? exportByteLimitDefault(previewBytes) : {}),
            enabled, composing: false, editing: false,
          }));
        }} />
    </span>
    {draft.enabled ? <>
      <div className="grid grid-cols-2 gap-2">
        <label className="min-w-0 text-[12px] text-secondary">
          <span className="mb-1 block">{COPY.value}</span>
          <input type="text" inputMode="numeric" maxLength={EXPORT_BYTE_LIMIT_DRAFT_LENGTH}
            value={draft.value} disabled={disabled} title={COPY.hint} aria-invalid={error !== null && !draft.composing}
            aria-describedby="export-byte-limit-error export-byte-limit-summary export-byte-limit-hint"
            {...{ [DRAFT_ACTIVE_ATTRIBUTE]: draft.editing || draft.composing ? 'true' : undefined }}
            className="focus-ring numeric h-7 w-full rounded border-0 bg-control-fill px-2.5 text-[13px] text-primary transition-colors duration-150 ease-pro hover:bg-control-fill-hover disabled:cursor-default disabled:bg-[var(--button-disabled-fill)] disabled:text-[var(--button-disabled-text)] disabled:hover:bg-[var(--button-disabled-fill)] [@media(pointer:coarse)]:h-11"
            onChange={(event) => {
              const value = event.currentTarget.value.slice(0, EXPORT_BYTE_LIMIT_DRAFT_LENGTH);
              onDraftChange((current) => ({ ...current, value, editing: true }));
            }}
            onFocus={() => onDraftChange((current) => ({ ...current, editing: true }))}
            onBlur={() => onDraftChange((current) => ({ ...current, editing: false }))}
            onCompositionStart={() => onDraftChange((current) => ({ ...current, composing: true }))}
            onCompositionEnd={(event) => {
              const value = event.currentTarget.value.slice(0, EXPORT_BYTE_LIMIT_DRAFT_LENGTH);
              onDraftChange((current) => ({ ...current, value, composing: false }));
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || draft.composing || event.keyCode === 229) {
                if (event.key === 'Enter' || event.key === 'Escape') event.preventDefault();
                return;
              }
              if (event.key === 'Escape') {
                event.preventDefault();
                onDraftChange((current) => ({ ...current, editing: false }));
              }
            }} />
        </label>
        <div className="min-w-0 text-[12px] text-secondary">
          <span className="mb-1 block">{COPY.unit}</span>
          <Select className="w-full" disabled={disabled} label={COPY.unit} value={draft.unit}
            options={[
              { value: 'bytes', label: COPY.bytes },
              { value: 'kB', label: COPY.kilobytes },
              { value: 'MB', label: COPY.megabytes },
            ]}
            onChange={(unit) => {
              if (unit === 'bytes' || unit === 'kB' || unit === 'MB') onDraftChange((current) => ({ ...current, unit }));
            }} />
        </div>
      </div>
      <p id="export-byte-limit-error" className="text-[11px] leading-4 text-primary">{draft.composing ? null : error}</p>
      <p id="export-byte-limit-summary" className="break-words text-[11px] leading-4 text-muted">{error === null ? exportByteLimitSummary(maxBytes) : null}</p>
      {guidance ? <p className="text-[11px] leading-4 text-muted">{guidance}</p> : null}
      {/* Longer than one sentence, so it is the field's description and tooltip, not a paragraph. */}
      <p id="export-byte-limit-hint" className="sr-only">{COPY.hint} {COPY.presets} {COPY.memory}</p>
    </> : <p className="text-[11px] leading-4 text-muted">{COPY.unlimited}</p>}
  </section>;
}
