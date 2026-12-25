import { EXPORT_BYTE_LIMIT_COPY as COPY } from './exportByteLimitCopy';

export type ExportByteLimitUnit = 'kB' | 'MB';
/** An empty value is no limit. */
export interface ExportByteLimitDraft {
  readonly value: string;
  readonly unit: ExportByteLimitUnit;
  readonly composing: boolean;
}

export const EXPORT_BYTE_LIMIT_DRAFT_LENGTH = 16;
export const INITIAL_EXPORT_BYTE_LIMIT_DRAFT: ExportByteLimitDraft = { value: '', unit: 'kB', composing: false };
const UNIT_BYTES: Record<ExportByteLimitUnit, number> = { kB: 1_000, MB: 1_000_000 };

export function parseExportByteLimit(draft: ExportByteLimitDraft): { maxBytes: number | undefined; error: string | null } {
  if (draft.composing) return { maxBytes: undefined, error: COPY.composing };
  const typed = draft.value.trim();
  // `1,500` is how the app writes fifteen hundred; `1,5` is one and a half.
  const value = /^[1-9]\d{0,2}(,\d{3})+(\.\d*)?$/.test(typed) ? typed.replaceAll(',', '') : typed.replace(',', '.');
  if (value === '') return { maxBytes: undefined, error: null };
  const maxBytes = Math.round(Number(value) * UNIT_BYTES[draft.unit]);
  if (value.length > EXPORT_BYTE_LIMIT_DRAFT_LENGTH || !/^(\d+\.?\d*|\.\d+)$/.test(value)
    || !Number.isSafeInteger(maxBytes) || maxBytes < 1) return { maxBytes: undefined, error: COPY.invalid };
  return { maxBytes, error: null };
}

/** A stored limit as a person would type it: every byte of it is kept (`123.456` KB). */
export function exportByteLimitDraftFor(maxBytes: number | undefined): ExportByteLimitDraft {
  if (maxBytes === undefined) return INITIAL_EXPORT_BYTE_LIMIT_DRAFT;
  const unit = maxBytes >= UNIT_BYTES.MB ? 'MB' : 'kB';
  return { ...INITIAL_EXPORT_BYTE_LIMIT_DRAFT, value: (maxBytes / UNIT_BYTES[unit]).toString(), unit };
}
