import { useCallback, useEffect, useRef, useState } from 'react';
import { openTextEditRefusesUndo } from '@/lib/shell/canvasDraftHistory';
import type { Document } from '@/model/Document';
import { findLayerById } from '@/model/Layer';
import { commandPublishedForDocument, documentMatchesHistoryCheckpoint, flushPendingRasterCommit, newestCommandForDocument, useEditorStore, type ExpectedCommandUndoSettledOutcome } from '@/state/editorStore';
import type { Command } from '@/state/history';

type EditorState = ReturnType<typeof useEditorStore.getState>;

/** The history stacks as they stood before a Keep, so the command it adds can be told apart from any other. */
export interface GeneralImageKeptUndoBefore { readonly undo: readonly Command[]; readonly redo: readonly Command[] }

export interface KeptUndoOffer<TPayload = undefined> {
  readonly documentId: string;
  readonly layerId: string;
  readonly command: WeakRef<Command>;
  readonly payload?: TPayload;
  /**
   * The photo the editor's Redo of `command` published, when the caller's own Redo put the Keep back. Redo publishes a
   * new document object that no command owns, so without this the offer could never stand again after Keep again.
   */
  readonly redone?: WeakRef<Document>;
}

export interface GeneralImageKeptUndoMemory<TPayload = undefined> { offer: KeptUndoOffer<TPayload> | null }

export type GeneralImageKeptUndoSettled<TPayload = undefined> =
  | Readonly<{ code: 'undone'; preimage: Document | null; payload: TPayload | undefined }>
  | Extract<ExpectedCommandUndoSettledOutcome, { code: 'refused' }>;

export type GeneralImageKeptUndoOutcome<TPayload = undefined> =
  | GeneralImageKeptUndoSettled<TPayload>
  | Readonly<{ code: 'hydrating'; settled: Promise<GeneralImageKeptUndoSettled<TPayload>> }>;

/** The offer stands only while the Keep's own command is the newest thing in History for the same open photo; showing or hiding a layer adds none. */
function offerAvailable<TPayload>(offer: KeptUndoOffer<TPayload>, state: EditorState): boolean {
  const command = offer.command.deref();
  return command !== undefined && state.document?.id === offer.documentId
    && state.history.undoStack[state.history.undoStack.length - 1] === command
    && (newestCommandForDocument(state.document) === command || documentMatchesHistoryCheckpoint(state.document, offer.redone?.deref() ?? null))
    && Boolean(findLayerById(state.document.layers, offer.layerId))
    && !state.automationDocumentIsolationActive && !state.automationIsolationQuarantine;
}

/**
 * MAGIC1 E4: Undo beside "Kept." is the editor's own Undo of that one History command, as the Inspector's effect
 * Undo is (`useInspectorEffectUndo`). It holds a weak reference to the command the Keep added and retires for good the
 * moment that command is no longer the newest in History, so a Redo never brings it back. Optional photo-owned
 * memory carries the offer across paging; without it, switching photos retires the offer. Only the caller's own Redo
 * of that command (`admitCommand` with `redone`) offers it again.
 */
export function useGeneralImageKeptUndo<TPayload = undefined>(memory?: GeneralImageKeptUndoMemory<TPayload>) {
  const currentDocumentId = useEditorStore(state => state.document?.id);
  const history = useEditorStore(state => state.history);
  const [publication, setPublication] = useState<KeptUndoOffer<TPayload> | null>(memory?.offer ?? null);
  const offerRef = useRef<KeptUndoOffer<TPayload> | null>(memory?.offer ?? null);
  const [offer, setOffer] = useState<KeptUndoOffer<TPayload> | null>(memory?.offer ?? null);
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

  /** `redone`: the caller has just run the editor's Redo of `command` itself, so the open photo is that Redo's. */
  const admitCommand = useCallback((command: Command, layerId: string, payload?: TPayload, redone = false): boolean => {
    retire();
    const state = useEditorStore.getState();
    if (!state.document) return false;
    const next: KeptUndoOffer<TPayload> = { documentId: state.document.id, layerId, command: new WeakRef(command), ...(payload !== undefined ? { payload } : {}),
      ...(redone ? { redone: new WeakRef(state.document) } : {}) };
    if (!offerAvailable(next, state)) return false;
    offerRef.current = next;
    setPublication(next);
    if (memory) memory.offer = next;
    setOffer(next);
    return true;
  }, [retire, memory]);

  /**
   * When a Keep has no command receipt, offer Undo only if it added exactly one new command to the open photo.
   */
  const admit = useCallback((previous: GeneralImageKeptUndoBefore, layerId: string, payload?: TPayload): boolean => {
    const state = useEditorStore.getState();
    const command = commandPublishedForDocument(state.document);
    if (!command || previous.undo.includes(command) || previous.redo.includes(command)
      || state.history.undoStack.filter(entry => !previous.undo.includes(entry)).length !== 1) {
      retire();
      return false;
    }
    return admitCommand(command, layerId, payload);
  }, [admitCommand, retire]);

  /**
   * Expected-command Undo: flushes pending raster or slider work first, verifies `command` still owns the top of
   * History at replay, and carries back the verified preimage and offer payload only when that exact Keep was undone.
   */
  const undoOutcome = useCallback((): GeneralImageKeptUndoOutcome<TPayload> => {
    // The offer stays: it is good again as soon as the text is applied or canceled.
    if (openTextEditRefusesUndo()) return Object.freeze({ code: 'refused', reason: 'unavailable' });
    const current = offerRef.current;
    const state = useEditorStore.getState();
    retire();
    const command = current?.command.deref();
    if (!current || !command || !offerAvailable(current, state)) {
      return Object.freeze({ code: 'refused', reason: 'not-top' });
    }
    const payload = current.payload;
    if (current.redone && newestCommandForDocument(state.document) !== command) {
      // The editor's own Undo of that top command, as Edit > Undo takes it: the expected-command Undo proves a command
      // by the photo it first published, which the photo its Redo published never is. A stroke still pending lands on
      // History first, and then the Keep is no longer the top: refused, as the expected-command Undo refuses.
      flushPendingRasterCommit();
      const flushed = useEditorStore.getState();
      if (!offerAvailable(current, flushed)) return Object.freeze({ code: 'refused', reason: 'not-top' });
      flushed.undo();
      const after = useEditorStore.getState();
      if (after.history.redoStack.at(-1) !== command || after.history.undoStack.includes(command)) return Object.freeze({ code: 'refused', reason: 'unavailable' });
      return Object.freeze({ code: 'undone', preimage: after.document, payload });
    }
    const outcome = state.undoExpectedCommand(command);
    if (outcome.code === 'refused') return outcome;
    if (outcome.code === 'hydrating') {
      return Object.freeze({
        code: 'hydrating',
        settled: outcome.settled.then(settled =>
          settled.code === 'undone'
            ? Object.freeze({ code: 'undone', preimage: settled.preimage, payload })
            : settled,
        ),
      });
    }
    return Object.freeze({ code: 'undone', preimage: outcome.preimage, payload });
  }, [retire]);

  /** The editor's Undo, only while the offer still names the newest command; true when it ran. */
  const undo = useCallback((): boolean => undoOutcome().code !== 'refused', [undoOutcome]);

  const available = offer !== null && currentDocumentId === offer.documentId && offerRef.current === offer && offerAvailable(offer, useEditorStore.getState());
  const command = publication?.command.deref();
  const undone = publication?.documentId === currentDocumentId && command !== undefined && history.redoStack.includes(command);
  return { available, undone, before, admit, admitCommand, undo, undoOutcome, retire };
}
