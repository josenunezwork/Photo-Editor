import type { MutableRefObject } from 'react';

import type { TextDraftSession } from '@/lib/text/textDraft';
import { findLayerById } from '@/model/Layer';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';

import { loadCrashDraftForRecoveredDocument, rememberRestoredInlineTextDraftSource, sameTextContentSnapshot } from './inlineTextDraftStore';
import type { InlineTextEditState } from './interactionTypes';

interface Ports {
  readonly borrowTextTool: () => void;
  /** Photos already looked at. It outlives one watch, so a photo's words are offered once. */
  readonly checked: Set<string>;
  readonly editRef: MutableRefObject<InlineTextEditState | null>;
  readonly reopen: (edit: InlineTextEditState, session: TextDraftSession) => void;
}

/** When a crash-recovered photo opens, reopens any typed-words draft saved for it as an uncommitted draft. Returns the stop. */
export function watchRecoveredPhotos({ borrowTextTool, checked, editRef, reopen }: Ports): () => void {
  let active = true;
  let dialogObserver: MutationObserver | null = null;
  const stopDialogObserver = () => {
    dialogObserver?.disconnect();
    dialogObserver = null;
  };
  const hasOpenDialog = () => Boolean(globalThis.document?.querySelector?.('[role="dialog"]'));
  const tryRestore = () => {
    if (!active) return;
    const editor = useEditorStore.getState();
    const tabs = useDocumentTabsStore.getState();
    const doc = editor.document;
    if (!doc || editor.hubOpen || tabs.busy || tabs.transitioning || editRef.current) return;
    if (checked.has(doc.id)) return;
    const activeTab = tabs.tabs.find((tab) => tab.id === tabs.activeTabId);
    if (activeTab?.origin?.kind !== 'recovered') return;
    if (hasOpenDialog()) {
      if (!dialogObserver && typeof MutationObserver !== 'undefined' && globalThis.document?.body) {
        dialogObserver = new MutationObserver(() => {
          if (!hasOpenDialog()) {
            stopDialogObserver();
            tryRestore();
          }
        });
        dialogObserver.observe(globalThis.document.body, { childList: true });
      }
      return;
    }
    stopDialogObserver();
    checked.add(doc.id);
    void loadCrashDraftForRecoveredDocument(doc).then((recovered) => {
      if (!active || !recovered) return;
      const live = useEditorStore.getState();
      const liveTabs = useDocumentTabsStore.getState();
      if (
        editRef.current
        || live.hubOpen
        || live.document?.id !== doc.id
        || liveTabs.busy
        || liveTabs.transitioning
        || hasOpenDialog()
      ) {
        checked.delete(doc.id);
        return;
      }
      if (recovered.targetLayerId) {
        live.setActiveLayer(recovered.targetLayerId);
      }
      const fenced = useEditorStore.getState().document;
      if (!active || !fenced || fenced.id !== doc.id || editRef.current) return;
      const liveLayer = recovered.targetLayerId ? findLayerById(fenced.layers, recovered.targetLayerId) : null;
      if (recovered.targetLayerId && (!liveLayer?.text || liveLayer.locked || !sameTextContentSnapshot(liveLayer.text, recovered.edit.baseText))) return;
      if (!recovered.targetLayerId && (fenced.width !== doc.width || fenced.height !== doc.height)) return;
      const fencedEdit: InlineTextEditState = {
        ...recovered.edit,
        baseRevision: fenced.revision,
        expectedDocument: fenced,
        ...(liveLayer?.text ? { baseText: liveLayer.text } : {}),
      };
      rememberRestoredInlineTextDraftSource(fenced.id, fencedEdit.layerId, recovered.sourceKey);
      borrowTextTool();
      reopen(fencedEdit, recovered.session);
    });
  };
  const unsubEditor = useEditorStore.subscribe((state, previous) => {
    if (state.document !== previous.document || state.hubOpen !== previous.hubOpen) tryRestore();
  });
  const unsubTabs = useDocumentTabsStore.subscribe((state, previous) => {
    if (state.tabs !== previous.tabs || state.activeTabId !== previous.activeTabId
      || state.busy !== previous.busy || state.transitioning !== previous.transitioning) tryRestore();
  });
  tryRestore();
  return () => {
    active = false;
    stopDialogObserver();
    unsubEditor();
    unsubTabs();
  };
}
