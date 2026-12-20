import { EXPORT_BYTE_LIMIT_COPY as COPY, exportByteLimitEstimate, exportByteLimitPreview } from './exportByteLimitCopy';

export type ExportByteLimitUnit = 'bytes' | 'kB' | 'MB';
export interface ExportByteLimitDraft {
  readonly enabled: boolean;
  readonly value: string;
  readonly unit: ExportByteLimitUnit;
  readonly composing: boolean;
  readonly editing: boolean;
}

export const EXPORT_BYTE_LIMIT_DRAFT_LENGTH = 16;
export const INITIAL_EXPORT_BYTE_LIMIT_DRAFT: ExportByteLimitDraft = {
  enabled: false, value: '', unit: 'MB', composing: false, editing: false,
};

export function parseExportByteLimit(draft: ExportByteLimitDraft): { maxBytes: number | undefined; error: string | null } {
  if (!draft.enabled) return { maxBytes: undefined, error: null };
  if (draft.composing) return { maxBytes: undefined, error: COPY.composing };
  const value = draft.value.trim();
  const factor = draft.unit === 'MB' ? 1_000_000 : draft.unit === 'kB' ? 1_000 : 1;
  const maxBytes = Number(value) * factor;
  if (value.length > EXPORT_BYTE_LIMIT_DRAFT_LENGTH || !/^\d+$/.test(value)
    || !Number.isSafeInteger(maxBytes) || maxBytes < 1) return { maxBytes: undefined, error: COPY.invalid };
  return { maxBytes, error: null };
}

export function exportByteLimitPreviewGuidance(
  maxBytes: number | undefined, byteSize: number | null, estimated = false,
): string | null {
  if (maxBytes === undefined) return null;
  if (byteSize === null) return COPY.unknown;
  return estimated ? exportByteLimitEstimate(byteSize, maxBytes) : exportByteLimitPreview(byteSize, maxBytes);
}
