import { scrubMultiplier, stepNumericValue, type ScrubModifiers } from '@/lib/shell/scrub';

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

function normalizeExportByteLimitInput(raw: string): string {
  const typed = raw.trim();
  // `1,500` is how the app writes fifteen hundred; `1,5` is one and a half.
  return /^[1-9]\d{0,2}(,\d{3})+(\.\d*)?$/.test(typed) ? typed.replaceAll(',', '') : typed.replace(',', '.');
}

export function parseExportByteLimit(draft: ExportByteLimitDraft): { maxBytes: number | undefined; error: string | null } {
  if (draft.composing) return { maxBytes: undefined, error: COPY.composing };
  const value = normalizeExportByteLimitInput(draft.value);
  if (value === '') return { maxBytes: undefined, error: null };
  const maxBytes = Math.round(Number(value) * UNIT_BYTES[draft.unit]);
  if (value.length > EXPORT_BYTE_LIMIT_DRAFT_LENGTH || !/^(\d+\.?\d*|\.\d+)$/.test(value)
    || !Number.isSafeInteger(maxBytes) || maxBytes < 1) return { maxBytes: undefined, error: COPY.invalid };
  return { maxBytes, error: null };
}

/** Steps a draft by ArrowUp/ArrowDown without losing comma-formatted input or 3-decimal stored precision. */
export function stepExportByteLimitDraft(
  draft: ExportByteLimitDraft,
  direction: 1 | -1,
  modifiers: ScrubModifiers = {},
): ExportByteLimitDraft {
  if (draft.composing) return draft;
  const normalized = normalizeExportByteLimitInput(draft.value);
  const parsed = normalized !== '' && /^(\d+\.?\d*|\.\d+)$/.test(normalized) ? Number(normalized) : Number.NaN;
  const from = Number.isFinite(parsed) ? parsed : 0;
  const baseStep = draft.unit === 'MB' ? 0.1 : 1;
  const delta = baseStep * scrubMultiplier(modifiers) * direction;
  const floorStep = Math.min(baseStep, Math.abs(delta));
  const min = from > 0 ? Math.min(from, floorStep) : floorStep;
  const next = stepNumericValue(from, delta, { min, decimals: 3 });
  return { ...draft, value: String(next) };
}

/** A stored limit as a person would type it: every byte of it is kept (`123.456` KB). */
export function exportByteLimitDraftFor(maxBytes: number | undefined): ExportByteLimitDraft {
  if (maxBytes === undefined) return INITIAL_EXPORT_BYTE_LIMIT_DRAFT;
  const unit = maxBytes >= UNIT_BYTES.MB ? 'MB' : 'kB';
  return { ...INITIAL_EXPORT_BYTE_LIMIT_DRAFT, value: (maxBytes / UNIT_BYTES[unit]).toString(), unit };
}
