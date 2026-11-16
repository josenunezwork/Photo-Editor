import { QUICK_EXPORT_PRESETS, type QuickExportPreset } from '@/lib/export/quickPresets';
import type { LibraryDocumentRef } from '@/lib/library/types';

export interface AskProjectExportRequest {
  readonly scope: 'all' | 'picks' | 'selection';
  readonly preset: QuickExportPreset;
}

/** Export intent is handled before image planning, including when no photo is open. */
export function askProjectExportRequest(text: string): AskProjectExportRequest | null {
  const words = text.toLowerCase();
  if (!/\bexport\b/u.test(words)) return null;
  const scope = /\b(?:picks|flagged)\b/u.test(words) ? 'picks'
    : /\b(?:these|selected|selection)\b/u.test(words) ? 'selection'
      : /\b(?:everything|all|project)\b/u.test(words) ? 'all' : null;
  if (!scope) return null;
  // Unsupported formats and conflicting dimensions must remain explicit rather than silently becoming JPEG.
  if (/\b(?:png|webp|avif|tiff|pdf|gif)\b/u.test(words)) return null;
  const square = /\b(?:square|shop|instagram)\b/u.test(words);
  const specified = /\b(\d{2,5})\s*(?:px|pixels?)\b/u.exec(words);
  const pixels = specified ? Number(specified[1]) : square ? /instagram/u.test(words) ? 1080 : 2000 : 2048;
  if (pixels < 16 || pixels > 8192) return null;
  const base = QUICK_EXPORT_PRESETS.find(preset => preset.id === (square ? 'shop' : 'web'))!;
  return { scope, preset: { ...base, size: { kind: square ? 'square' : 'long-edge', pixels } } };
}

export function askProjectExportPhotos(request: AskProjectExportRequest, documents: readonly LibraryDocumentRef[], selected: readonly string[]): readonly LibraryDocumentRef[] {
  const ids = new Set(selected);
  return documents.filter(ref => request.scope === 'all' || (request.scope === 'picks' ? ref.flag === 'pick' : ids.has(ref.id)));
}
