import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react';

import { openTextEditRefusesUndo } from '@/lib/shell/canvasDraftHistory';
import { markInspectorEffectCommand } from '@/lib/shell/lastAppliedEffect';
import { findLayerById } from '@/model/Layer';
import { commandPublishedForDocument, useEditorStore } from '@/state/editorStore';
import type { Command } from '@/state/history';
import { inspectorNumericDraftActive } from './effectStackBrowserModel';

type InspectorState = ReturnType<typeof useEditorStore.getState>;

interface InspectorUndoOffer {
  readonly documentId: string;
  readonly layerId: string;
  readonly label: string;
  readonly command: WeakRef<Command>;
}

interface InspectorUndoContext {
  readonly active: boolean;
  readonly documentId: string | null;
  readonly layerId: string | null;
  readonly rootRef: RefObject<HTMLDivElement>;
}

function contextAvailable(context: InspectorUndoContext, state: InspectorState): boolean {
  return context.active && context.documentId !== null && context.layerId !== null
    && state.document?.id === context.documentId && state.activeLayerId === context.layerId
    && Boolean(findLayerById(state.document.layers, context.layerId))
    && !state.effectDraft && !state.opacityDraft && !state.automationDocumentIsolationActive
    && !state.automationIsolationQuarantine && !inspectorNumericDraftActive(context.rootRef.current);
}

function offerAvailable(offer: InspectorUndoOffer, context: InspectorUndoContext, state: InspectorState): boolean {
  const command = offer.command.deref();
  return contextAvailable(context, state) && offer.documentId === context.documentId && offer.layerId === context.layerId
    && command !== undefined && state.history.undoStack[state.history.undoStack.length - 1] === command
    && commandPublishedForDocument(state.document) === command;
}

/** Hold only a weak command offer; synchronous subscriptions prevent Undo→Redo from reviving it. */
export function useInspectorEffectUndo(context: InspectorUndoContext) {
  const contextRef = useRef(context);
  contextRef.current = context;
  const offerRef = useRef<InspectorUndoOffer | null>(null);
  const [offer, setOffer] = useState<InspectorUndoOffer | null>(null);
  const retire = useCallback(() => {
    offerRef.current = null;
    setOffer(null);
  }, []);
  const validate = useCallback(() => {
    const current = offerRef.current;
    if (current && !offerAvailable(current, contextRef.current, useEditorStore.getState())) retire();
  }, [retire]);

  useLayoutEffect(() => {
    validate();
    if (!context.active || !context.documentId || !context.layerId) return;
    const unsubscribe = useEditorStore.subscribe(validate);
    const root = context.rootRef.current;
    const retireNumericInput = (event: Event) => {
      const target = event.target;
      if (target instanceof HTMLInputElement && target.type === 'number') retire();
    };
    root?.addEventListener('input', retireNumericInput, true);
    root?.addEventListener('change', retireNumericInput, true);
    const observer = root ? new MutationObserver(validate) : null;
    if (root) observer?.observe(root, { attributes: true, attributeFilter: ['data-draft-active'], childList: true, subtree: true });
    return () => {
      unsubscribe();
      observer?.disconnect();
      root?.removeEventListener('input', retireNumericInput, true);
      root?.removeEventListener('change', retireNumericInput, true);
      retire();
    };
  }, [context.active, context.documentId, context.layerId, context.rootRef, retire, validate]);

  const settle = useCallback(() => {
    const root = contextRef.current.rootRef.current;
    const focused = globalThis.document.activeElement;
    if (focused instanceof HTMLElement && root?.querySelector('[data-effect-editor]')?.contains(focused)) focused.blur();
    const admitted = contextAvailable(contextRef.current, useEditorStore.getState());
    if (!admitted) retire();
    return admitted;
  }, [retire]);

  const observeMutation = useCallback((operation: () => void, label: string): boolean => {
    retire();
    const owner = contextRef.current;
    const before = useEditorStore.getState();
    if (!contextAvailable(owner, before)) return false;
    let historyTransitions = 0;
    let documentTransitions = 0;
    let interrupted = false;
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (state.history !== previous.history) historyTransitions += 1;
      if (state.document !== previous.document) documentTransitions += 1;
      if (state.document?.id !== owner.documentId || state.activeLayerId !== owner.layerId
        || state.effectDraft || state.opacityDraft || state.automationDocumentIsolationActive
        || state.automationIsolationQuarantine) interrupted = true;
    });
    try {
      operation();
    } finally {
      unsubscribe();
    }
    const after = useEditorStore.getState();
    const command = commandPublishedForDocument(after.document);
    if (interrupted || historyTransitions !== 1 || documentTransitions !== 1
      || !contextAvailable(owner, after) || !contextAvailable(contextRef.current, after)
      || !command || after.history.undoStack[after.history.undoStack.length - 1] !== command
      || before.history.undoStack.includes(command) || before.history.redoStack.includes(command)
      || !owner.documentId || !owner.layerId) return false;
    const next: InspectorUndoOffer = { documentId: owner.documentId, layerId: owner.layerId, label, command: new WeakRef(command) };
    markInspectorEffectCommand(command);
    offerRef.current = next;
    setOffer(next);
    return true;
  }, [retire]);

  const undo = useCallback(() => {
    if (openTextEditRefusesUndo()) return;
    const current = offerRef.current;
    if (!current || !offerAvailable(current, contextRef.current, useEditorStore.getState())) {
      retire();
      return;
    }
    retire();
    useEditorStore.getState().undo();
  }, [retire]);

  return { offerLabel: offer && offerRef.current === offer && offerAvailable(offer, context, useEditorStore.getState()) ? offer.label : null, observeMutation, retire, settle, undo };
}
