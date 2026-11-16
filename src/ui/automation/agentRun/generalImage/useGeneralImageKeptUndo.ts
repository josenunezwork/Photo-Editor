import { useCallback, useEffect, useRef, useState } from 'react';
import { findLayerById } from '@/model/Layer';
import { commandPublishedForDocument, useEditorStore } from '@/state/editorStore';
import type { Command } from '@/state/history';

type EditorState = ReturnType<typeof useEditorStore.getState>;

/** The history stacks as they stood before a Keep, so the command it adds can be told apart from any other. */
export interface GeneralImageKeptUndoBefore { readonly undo: readonly Command[]; readonly redo: readonly Command[] }

interface KeptUndoOffer { readonly documentId: string; readonly layerId: string; readonly command: WeakRef<Command> }

export interface GeneralImageKeptUndoMemory { offer: KeptUndoOffer | null }

/** The offer stands only while the Keep's own command is the newest thing in History for the same open photo. */
function offerAvailable(offer: KeptUndoOffer, state: EditorState): boolean {
  const command = offer.command.deref();
  return command !== undefined && state.document?.id === offer.documentId
    && state.history.undoStack[state.history.undoStack.length - 1] === command
    && commandPublishedForDocument(state.document) === command
    && Boolean(findLayerById(state.document.layers, offer.layerId))
    && !state.automationDocumentIsolationActive && !state.automationIsolationQuarantine;
}

/**
 * MAGIC1 E4: Undo beside "Kept." is the editor's own Undo of that one History command, as the Inspector's effect
 * Undo is (`useInspectorEffectUndo`). It holds a weak reference to the command the Keep added and retires for good the
 * moment that command is no longer the newest in History, so a Redo never brings it back. Optional photo-owned
 * memory carries the offer across paging; without it, switching photos retires the offer.
 */
export function useGeneralImageKeptUndo(memory?: GeneralImageKeptUndoMemory) {
  const currentDocumentId = useEditorStore(state => state.document?.id);
  const history = useEditorStore(state => state.history);
  const [publication, setPublication] = useState<KeptUndoOffer | null>(null);
  const offerRef = useRef<KeptUndoOffer | null>(memory?.offer ?? null);
  const [offer, setOffer] = useState<KeptUndoOffer | null>(memory?.offer ?? null);
  const retire = useCallback(() => { offerRef.current = null; setOffer(null); if (memory) memory.offer = null; }, [memory]);
  useEffect(() => {
    if (memory) offerRef.current = memory.offer;
    return () => { offerRef.current = null; };
  }, [memory]);
  useEffect(() => {
    if (!offer) return undefined;
    const validate = () => {
      const current = offerRef.current, state = useEditorStore.getState();
      if (memory && state.document?.id !== current?.documentId) return;
      if (current && !offerAvailable(current, state)) retire();
    };
    validate();
    return useEditorStore.subscribe(validate);
  }, [offer, retire, memory]);

  /** Read before Keep is asked for. */
  const before = useCallback((): GeneralImageKeptUndoBefore => {
    const history = useEditorStore.getState().history;
    return { undo: [...history.undoStack], redo: [...history.redoStack] };
  }, []);

  /**
   * After a Keep that published `layerId`: offer Undo only when exactly one new command sits on top of History and
   * the kept layer is in the open photo. Anything less certain offers nothing (History still has it).
   */
  const admit = useCallback((previous: GeneralImageKeptUndoBefore, layerId: string): boolean => {
    retire();
    const state = useEditorStore.getState();
    const command = commandPublishedForDocument(state.document);
    const stack = state.history.undoStack;
    if (!state.document || !command || stack[stack.length - 1] !== command || previous.undo.includes(command) || previous.redo.includes(command)
      || stack.filter(entry => !previous.undo.includes(entry)).length !== 1 || !findLayerById(state.document.layers, layerId)) return false;
    const next: KeptUndoOffer = { documentId: state.document.id, layerId, command: new WeakRef(command) };
    if (!offerAvailable(next, state)) return false;
    offerRef.current = next;
    setPublication(next);
    if (memory) memory.offer = next;
    setOffer(next);
    return true;
  }, [retire, memory]);

  /** The editor's Undo, only while the offer still names the newest command; true when it ran. */
  const undo = useCallback((): boolean => {
    const current = offerRef.current;
    const state = useEditorStore.getState();
    retire();
    if (!current || !offerAvailable(current, state)) return false;
    state.undo();
    return true;
  }, [retire]);

  const available = offer !== null && currentDocumentId === offer.documentId && offerRef.current === offer && offerAvailable(offer, useEditorStore.getState());
  const command = publication?.command.deref();
  const undone = publication?.documentId === currentDocumentId && command !== undefined && history.redoStack.includes(command);
  return { available, undone, before, admit, undo, retire };
}
