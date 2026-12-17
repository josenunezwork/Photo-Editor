import { useEffect, useState } from 'react';

import {
  MAX_BATCH_EXPORT_FILE_KB,
  MIN_BATCH_EXPORT_FILE_KB,
  normalizeBatchExportMaxFileKb,
} from '@/lib/library/batchExportFileSize';
import type { BatchExportFormat } from '@/lib/library/batchExportSettings';

import { BATCH_EXPORT_REVIEW_COPY } from './batchExportReviewCopy';

const COPY = BATCH_EXPORT_REVIEW_COPY.fileSize;

export type ExportFileSizeInput = { readonly ok: true; readonly maxFileKb: number | undefined } | { readonly ok: false };

/** Empty text means no limit; anything but a whole number in range is refused rather than read as no limit. */
export function parseExportFileSizeInput(text: string): ExportFileSizeInput {
  const trimmed = text.trim().replaceAll(',', '');
  if (trimmed === '') return { ok: true, maxFileKb: undefined };
  if (!/^\d+$/u.test(trimmed)) return { ok: false };
  const maxFileKb = normalizeBatchExportMaxFileKb(Number(trimmed));
  return maxFileKb === undefined ? { ok: false } : { ok: true, maxFileKb };
}

/**
 * "Keep each file under N KB" for JPEG and WebP. A PNG export shows one line saying why there is no field.
 * Reports invalid text through `onInvalidChange` so the dialog can refuse to export.
 */
export function ExportFileSizeField({
  id, format, maxFileKb, onChange, onInvalidChange, labelClassName, fieldClassName, metaClassName, helpOutside = false,
}: {
  readonly id: string;
  readonly format: BatchExportFormat;
  readonly maxFileKb: number | undefined;
  readonly onChange: (maxFileKb: number | undefined) => void;
  readonly onInvalidChange: (invalid: boolean) => void;
  readonly labelClassName: string;
  readonly fieldClassName: string;
  readonly metaClassName: string;
  /**
   * The caller shows `COPY.help` itself with the id `${id}-help` (inside its Details), so the field drops its own
   * line; the input still names that paragraph in `aria-describedby`. A refusal always shows here.
   */
  readonly helpOutside?: boolean;
}) {
  const [text, setText] = useState(() => maxFileKb?.toString() ?? '');
  const parsed = parseExportFileSizeInput(text);
  const png = format === 'png';
  const invalid = !png && !parsed.ok;

  // A preset or a restored export can change the value from outside; valid text that already says it stays as typed.
  useEffect(() => {
    setText(current => {
      const own = parseExportFileSizeInput(current);
      return own.ok && own.maxFileKb === maxFileKb ? current : maxFileKb?.toString() ?? '';
    });
  }, [maxFileKb]);
  useEffect(() => { onInvalidChange(invalid); }, [invalid, onInvalidChange]);

  if (png) return <p className={metaClassName}>{COPY.pngNote}</p>;
  return (
    <div className="grid gap-1">
      <label className={labelClassName} htmlFor={id}>{COPY.label}</label>
      <input
        aria-describedby={`${id}-help`}
        aria-invalid={invalid ? true : undefined}
        className={`${fieldClassName} numeric`}
        id={id}
        inputMode="numeric"
        max={MAX_BATCH_EXPORT_FILE_KB}
        min={MIN_BATCH_EXPORT_FILE_KB}
        onChange={(event) => {
          const next = event.currentTarget.value;
          setText(next);
          const read = parseExportFileSizeInput(next);
          if (read.ok) onChange(read.maxFileKb);
        }}
        placeholder={COPY.placeholder}
        type="text"
        value={text}
      />
      {invalid
        ? <p className="text-[11px] leading-4 text-primary" id={`${id}-help`} role="alert">{COPY.invalid}</p>
        : helpOutside ? null : <p className={metaClassName} id={`${id}-help`}>{COPY.help}</p>}
    </div>
  );
}
