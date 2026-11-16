import type { Document } from '@/model/Document';
import type { EffectDraft } from '@/state/effectDraft';

/** Only the current native gesture uses reduced display resources; other previews keep their own renderer. */
export function usesAdjustmentDragPreview(draft: EffectDraft | null, document: Document | null, rendered: Document): boolean {
  return rendered === document && draft?.phase === 'active' && draft.document?.deref() === document;
}
