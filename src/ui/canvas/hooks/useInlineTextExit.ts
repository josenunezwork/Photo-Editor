import { useCallback, useEffect, useRef, type MutableRefObject, type RefObject } from 'react';

import type { TextDraftSession } from '@/lib/text/textDraft';
import { ACTION_NOTIFICATION_DELAY_MS, operationNotificationPolicy, type ShowNotification } from '@/lib/platform/notifications';
import type { Document } from '@/model/Document';
import { findLayerById, type TextContent } from '@/model/Layer';
import type { ToolId } from '@/model/toolRegistry';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { inlineTextExitCopy, textPlacementCopy } from '@/ui/canvas/textEditCopy';

import type { InlineTextEditState } from './interactionTypes';
import { CANVAS_PRESS_FOCUS } from './useStraightPaintGesture';

type InlineTextDraftStoreModule = typeof import('./inlineTextDraftStore');
let cachedDraftStore: InlineTextDraftStoreModule | null = null;
function loadInlineTextDraftStore(): Promise<InlineTextDraftStoreModule> {
  return cachedDraftStore ? Promise.resolve(cachedDraftStore) : import('./inlineTextDraftStore').then((mod) => {
    cachedDraftStore = mod;
    return mod;
  });
}

/** A cancelled edit, kept only as long as its notice so one press can reopen it. */
interface CancelledInlineText {
  readonly edit: InlineTextEditState;
  /** The layer's own text when the edit was cancelled; null for text that had not been placed. */
  readonly openedText: TextContent | null;
  readonly session: TextDraftSession;
}

/** The cancelled edit fenced against today's document, or null once the text or the canvas it was written for has changed. */
export function reopenedInlineText({ edit, openedText }: CancelledInlineText, document: Document | null): InlineTextEditState | null {
  if (!document || document.id !== edit.documentId) return null;
  if (edit.newLayer) {
    const { w, h } = edit.newLayer.sourceSize;
    if (w !== document.width || h !== document.height) return null;
  } else {
    const layer = findLayerById(document.layers, edit.layerId);
    if (!layer?.text || layer.locked || layer.text !== openedText) return null;
  }
  return { ...edit, baseRevision: document.revision, expectedDocument: document };
}

interface Ports {
  readonly containerRef: RefObject<HTMLElement | null>;
  readonly editRef: MutableRefObject<InlineTextEditState | null>;
  readonly reopen: (edit: InlineTextEditState, session: TextDraftSession) => void;
  readonly showToast: ShowNotification;
}

/** What happens around a canvas text edit: which tool it borrows, where the keyboard goes after it, and what its end offers. */
export function useInlineTextExit({ containerRef, editRef, reopen, showToast }: Ports) {
  const returnToolRef = useRef<ToolId | null>(null);

  /** An edit opened from another tool borrows Text, so its font, size and color are in the options bar while it is open. */
  const borrowTextTool = useCallback(() => {
    const state = useEditorStore.getState();
    returnToolRef.current = state.activeTool === 'text' ? null : state.activeTool;
    // Before the draft exists: choosing Text can settle the automatic size, which an open draft would take as its own.
    if (state.activeTool !== 'text') state.setActiveTool('text');
  }, []);

  const leave = useCallback(() => {
    if (cachedDraftStore) void cachedDraftStore.clearActiveInlineTextDraft();
    else void loadInlineTextDraftStore().then((store) => store.clearActiveInlineTextDraft());
    const focused = globalThis.document.activeElement;
    if (focused?.closest('[data-inline-text-editor]')) containerRef.current?.focus(CANVAS_PRESS_FOCUS);
    const tool = returnToolRef.current;
    returnToolRef.current = null;
    const state = useEditorStore.getState();
    // Another tool chosen meanwhile is the person's choice and stays.
    if (tool && state.activeTool === 'text') state.setActiveTool(tool);
  }, [containerRef]);

  // When a crash-recovered photo opens, reopen any typed-words draft saved for it as an uncommitted draft.
  const checkedRecoveredDocsRef = useRef(new Set<string>());
  useEffect(() => {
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
      if (checkedRecoveredDocsRef.current.has(doc.id)) return;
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
      checkedRecoveredDocsRef.current.add(doc.id);
      void loadInlineTextDraftStore().then(async (store) => {
        const recovered = await store.loadCrashDraftForRecoveredDocument(doc);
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
          checkedRecoveredDocsRef.current.delete(doc.id);
          return;
        }
        if (recovered.targetLayerId) {
          live.setActiveLayer(recovered.targetLayerId);
        }
        const fenced = useEditorStore.getState().document;
        if (!active || !fenced || fenced.id !== doc.id || editRef.current) return;
        const liveLayer = recovered.targetLayerId ? findLayerById(fenced.layers, recovered.targetLayerId) : null;
        if (recovered.targetLayerId && (!liveLayer?.text || liveLayer.locked || !store.sameTextContentSnapshot(liveLayer.text, recovered.edit.baseText))) return;
        if (!recovered.targetLayerId && (fenced.width !== doc.width || fenced.height !== doc.height)) return;
        const fencedEdit: InlineTextEditState = {
          ...recovered.edit,
          baseRevision: fenced.revision,
          expectedDocument: fenced,
          ...(liveLayer?.text ? { baseText: liveLayer.text } : {}),
        };
        store.rememberRestoredInlineTextDraftSource(fenced.id, fencedEdit.layerId, recovered.sourceKey);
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
  }, [borrowTextTool, editRef, reopen]);

  const offerBringBack = useCallback((edit: InlineTextEditState, session: TextDraftSession | null) => {
    // `past` is empty when nothing was changed, or when draft Undo already took it all back.
    if (!session || session.past.length === 0) return;
    const layer = findLayerById(useEditorStore.getState().document?.layers, edit.layerId);
    let broughtBack = false;
    const cancelled: CancelledInlineText = { edit, openedText: layer?.text ?? null, session };
    showToast(inlineTextExitCopy.cancelled, 'info', {
      label: inlineTextExitCopy.bringBack,
      run: () => {
        const state = useEditorStore.getState();
        if (editRef.current) { showToast(textPlacementCopy.finishCanvasDraft, 'info'); return; }
        const layerId = edit.newLayer ? null : edit.layerId;
        if (broughtBack || state.hubOpen || !reopenedInlineText(cancelled, state.document)) { showToast(inlineTextExitCopy.cannotBringBack, 'info'); return; }
        // Selecting the layer can publish a new document object, so the edit is fenced against the one after it.
        if (layerId) state.setActiveLayer(layerId);
        const next = reopenedInlineText(cancelled, useEditorStore.getState().document);
        if (!next) return;
        broughtBack = true;
        borrowTextTool();
        reopen({ ...next, initialSelection: session.current.selection, openedAt: undefined }, session);
      },
    }, undefined, {
      ...operationNotificationPolicy(edit.documentId, 'info'),
      ending: { kind: 'timed', delayMs: ACTION_NOTIFICATION_DELAY_MS },
      replaceKey: 'inline-text-cancelled',
    });
  }, [borrowTextTool, editRef, reopen, showToast]);

  /** Text applied empty draws nothing and cannot be clicked, so say where it went and offer the one useful next step. */
  const noticeEmptied = useCallback((documentId: string, layerId: string) => {
    const emptied = () => {
      const { document } = useEditorStore.getState();
      const layer = document?.id === documentId ? findLayerById(document.layers, layerId) : null;
      return layer?.text && !layer.text.content.trim() ? layer : null;
    };
    const layer = emptied();
    if (!layer) return;
    showToast(inlineTextExitCopy.emptied(layer.name), 'info', {
      label: inlineTextExitCopy.deleteLayer,
      run: () => {
        const live = emptied();
        if (!live || live.locked || editRef.current) return;
        useEditorStore.getState().setActiveLayer(layerId);
        useEditorStore.getState().deleteActiveLayer(false);
      },
    }, undefined, {
      ...operationNotificationPolicy(documentId, 'info'),
      ending: { kind: 'timed', delayMs: ACTION_NOTIFICATION_DELAY_MS },
      replaceKey: 'inline-text-emptied',
      untilNextEdit: true,
    });
  }, [editRef, showToast]);

  return { borrowTextTool, leave, noticeEmptied, offerBringBack };
}
