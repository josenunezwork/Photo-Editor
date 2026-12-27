import { useCallback, useState, type MutableRefObject } from 'react';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import type { CreativePartnerCanvasSessionV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import type { AskKeptUndoReceipt } from './askDocumentConversations';

/**
 * Tracks Undo's photo re-admission and undone-Keep draft restore so Ask holds sends across the gap between
 * `reconcile-source` and `restoreUndoneKeep` settling (including async marked-area restores).
 */
export function useAskUndoRenewal(mounted: MutableRefObject<boolean>, currentDocument: Document | null) {
  const [undoDocument, setUndoDocument] = useState<Document | null>(null);
  const begin = useCallback((doc: Document) => {
    setUndoDocument(doc);
    return () => { if (mounted.current) setUndoDocument(current => current === doc ? null : current); };
  }, [mounted]);
  const restore = useCallback((
    live: CreativePartnerCanvasSessionV1 | null,
    receipt: AskKeptUndoReceipt | undefined,
    onRestored: () => void,
    onSettled?: () => void,
  ): void => {
    const onlyKeepUndone = useEditorStore.getState().history.redoStack.length === 1;
    const finish = (restored: boolean) => { if (restored && mounted.current) onRestored(); };
    const result = live?.restoreUndoneKeep?.(onlyKeepUndone ? receipt?.restorable ?? null : null) ?? false;
    if (typeof result === 'boolean') { finish(result); onSettled?.(); }
    else void result.then(restored => { finish(restored); onSettled?.(); }, () => { onSettled?.(); });
  }, [mounted]);
  return { active: undoDocument !== null, restoring: undoDocument !== null && undoDocument === currentDocument, begin, restore };
}
