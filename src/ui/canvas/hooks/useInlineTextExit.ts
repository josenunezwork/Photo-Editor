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
    void import('./inlineTextDraftStore').then((store) => store.clearActiveInlineTextDraft()).catch(() => undefined);
    const focused = globalThis.document.activeElement;
    if (focused?.closest('[data-inline-text-editor]')) containerRef.current?.focus(CANVAS_PRESS_FOCUS);
    const tool = returnToolRef.current;
    returnToolRef.current = null;
    const state = useEditorStore.getState();
    // Another tool chosen meanwhile is the person's choice and stays.
    if (tool && state.activeTool === 'text') state.setActiveTool(tool);
  }, [containerRef]);

  // A crash-recovered photo reopens the words typed on it. The code for it loads with the first such photo.
  const checkedRef = useRef(new Set<string>());
  useEffect(() => {
    let isLoading = false, isOver = false;
    let stop: (() => void) | undefined;
    const look = () => {
      const { activeTabId, tabs } = useDocumentTabsStore.getState();
      if (isLoading || tabs.find((tab) => tab.id === activeTabId)?.origin?.kind !== 'recovered') return;
      isLoading = true;
      void import('./inlineTextDraftRestore').then(({ watchRecoveredPhotos }) => {
        if (!isOver) stop = watchRecoveredPhotos({ borrowTextTool, checked: checkedRef.current, editRef, reopen });
      }).catch(() => { isLoading = false; });
    };
    const unsubscribe = useDocumentTabsStore.subscribe(look);
    look();
    return () => { isOver = true; unsubscribe(); stop?.(); };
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
