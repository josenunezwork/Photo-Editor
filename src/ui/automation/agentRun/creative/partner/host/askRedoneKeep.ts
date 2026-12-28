import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import { CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1 } from '@/lib/automation/agent/creativePartner/assignmentValidation';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import type { CreativeAssignmentInputV1 } from '@/lib/automation/agent/creativePartner/assignmentEvents';
import type { CreativeAssignmentGraphV1, CreativeAssignmentScopeV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { endDocumentRedoForCommand, isDocumentRedoEnded } from '@/lib/shell/canvasDraftUndo';
import type { Document } from '@/model/Document';
import { documentStandsAtCommandResult, useEditorStore } from '@/state/editorStore';
import type { Command, HistoryState } from '@/state/history';
import type { AskMessage } from '@/ui/automation/agentRun/creative/partner/askPresentationTypes';
import { askTurnKey } from '@/ui/automation/agentRun/creative/partner/askTurnFate';
import type { CreativePartnerCanvasSessionV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import { askKeepReceipt, isAskKeepCommand, type AskDocumentConversation, type AskKeptUndoReceipt, type AskRestoredKeepDraftState } from './askDocumentConversations';
import { UNDO_ADMISSION_DELAY_MS } from './useAskTakesUpPhoto';

export type RedoableAskKeep = Readonly<{ command: Command; documentId: string; commands?: readonly Command[] }>;

export interface AskHeldRedoneDraft {
  readonly requests: readonly string[];
  readonly strength: number | null;
  readonly turns: readonly string[];
}

export interface AskRedoAdmissionTracker {
  timer: number | null;
  token: number;
  document: Document | null;
}

/**
 * Semantic fingerprint of a draft graph, normalizing transient bindings (`sourceDigest`, re-bound `regionId` /
 * `acceptanceId` / `source` / `referenceBranchId` / `referenceFrameId` when Undo restores a marked-area Keep).
 */
function canonicalDraftGraphKey(graph: CreativeAssignmentGraphV1 | null | undefined): string | null {
  if (!graph) return null;
  const regionIndex = new Map(graph.regions.map((region, index) => [region.regionId, index]));
  const mapScope = (scope: CreativeAssignmentScopeV1) => scope.kind === 'region'
    ? { kind: 'region' as const, regionIndex: regionIndex.get(scope.regionId) ?? -1 }
    : { kind: 'whole-photo' as const };
  return canonicalStableJson({
    operationOrder: graph.operationOrder ?? null,
    operations: graph.operations.map(({ scope, ...rest }) => ({ ...rest, scope: mapScope(scope) })),
    regions: graph.regions.map(region => ({
      width: region.width, height: region.height, maskDigest: region.maskDigest,
      provenance: region.provenance, polarity: region.polarity,
    })),
    protection: graph.protection ? { regionIndex: regionIndex.get(graph.protection.regionId) ?? -1 } : null,
  }, CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1);
}

function scopesMatch(left: CreativeAssignmentScopeV1 | undefined, right: CreativeAssignmentScopeV1 | undefined): boolean {
  if (!left || !right) return left === right;
  return left.kind === right.kind && (left.kind === 'whole-photo' || (right.kind === 'region' && left.regionId === right.regionId));
}

/** Ref-shaped view onto `conversation.settledUndoCursor` so settled Undo/Redo survives photo tab switches. */
export function settledUndoCursorRef(conversation: AskDocumentConversation): MutableRefObject<HistoryState | null> {
  return {
    get current() { return conversation.settledUndoCursor; },
    set current(value) { conversation.settledUndoCursor = value; },
  };
}

export function trackRestoredKeepDraft(
  conversation: AskDocumentConversation,
  live: CreativePartnerCanvasSessionV1 | null,
  receipt?: AskKeptUndoReceipt,
): void {
  const command = useEditorStore.getState().history.redoStack.at(-1) ?? null;
  if (!command) {
    conversation.restoredKeepDraft = null;
    return;
  }
  const liveView = live?.client.getView();
  const liveDraft = liveView?.currentDraft && liveView.publication !== 'committed' ? liveView.currentDraft : null;
  // Record the restored Keep's expected graph synchronously so a steer/submit arriving during a slow 24 MP restore
  // cannot supersede it and have the changed draft latched as the baseline.
  const expectedCanonicalGraph = canonicalDraftGraphKey(receipt?.restorable?.graph ?? liveDraft?.graph);
  conversation.restoredKeepDraft = {
    command,
    expectedCanonicalGraph,
    initialGraphDigest: liveDraft?.graphDigest ?? null,
    seenLiveDraft: liveDraft !== null,
  };
}

export function reattachRestoredKeepDraft(
  conversation: AskDocumentConversation,
  saved: AskRestoredKeepDraftState | undefined,
  history: HistoryState,
): void {
  if (!saved || history.redoStack.at(-1) !== saved.command || isDocumentRedoEnded(saved.command)) return;
  conversation.restoredKeepDraft = { ...saved, initialGraphDigest: null, seenLiveDraft: false };
}

export function syncRestoredKeepDraftBaseline(
  conversation: AskDocumentConversation,
  view: CreativeAssignmentViewV1 | null,
): void {
  const state = conversation.restoredKeepDraft;
  if (!state) return;
  const liveDraft = view?.currentDraft && view.publication !== 'committed' ? view.currentDraft : null;
  if (!liveDraft) return;
  state.expectedCanonicalGraph = canonicalDraftGraphKey(liveDraft.graph) ?? state.expectedCanonicalGraph;
  state.initialGraphDigest = liveDraft.graphDigest;
  state.seenLiveDraft = true;
}

export function endRestoredKeepRedo(conversation: AskDocumentConversation): void {
  const state = conversation.restoredKeepDraft;
  if (!state) return;
  conversation.restoredKeepDraft = null;
  if (conversation.redoableKeep?.command === state.command) conversation.redoableKeep = null;
  endDocumentRedoForCommand(state.command);
}

export function noteRestoredKeepDraftInput(
  conversation: AskDocumentConversation,
  input: CreativeAssignmentInputV1,
  beforeStrength: number | undefined,
  beforeScope: CreativeAssignmentScopeV1 | undefined,
  resultCode: string,
): void {
  if (!conversation.restoredKeepDraft) return;
  if ((input.type === 'steer' || input.type === 'submit') && (resultCode === 'accepted' || resultCode === 'queued')) {
    endRestoredKeepRedo(conversation);
    return;
  }
  if (resultCode !== 'accepted') return;
  if (input.type === 'set-strength' && input.percent !== beforeStrength) {
    endRestoredKeepRedo(conversation);
    return;
  }
  if (input.type === 'set-scope' && !scopesMatch(input.scope, beforeScope)) {
    endRestoredKeepRedo(conversation);
    return;
  }
  if (
    input.type === 'withdraw-clause'
    || input.type === 'choose-direction'
    || input.type === 'accept-region'
    || input.type === 'accept-demonstration'
    || input.type === 'answer-taste'
    || input.type === 'finish-taste'
  ) {
    endRestoredKeepRedo(conversation);
  }
}

export function observeRestoredKeepDraft(
  conversation: AskDocumentConversation,
  history: HistoryState,
  view: CreativeAssignmentViewV1 | null,
  replaying = false,
): void {
  const state = conversation.restoredKeepDraft;
  if (!state) return;
  if (history.redoStack.at(-1) !== state.command) {
    conversation.restoredKeepDraft = null;
    return;
  }
  if (replaying) return;
  const liveDraft = view?.currentDraft && view.publication !== 'committed' ? view.currentDraft : null;
  if (liveDraft) {
    if (state.expectedCanonicalGraph !== null) {
      const actualKey = canonicalDraftGraphKey(liveDraft.graph);
      if (actualKey !== null && actualKey !== state.expectedCanonicalGraph) {
        endRestoredKeepRedo(conversation);
        return;
      }
    }
    if (state.initialGraphDigest === null) {
      state.initialGraphDigest = liveDraft.graphDigest;
      state.seenLiveDraft = true;
    } else if (liveDraft.graphDigest !== state.initialGraphDigest) {
      endRestoredKeepRedo(conversation);
    }
    return;
  }
  // Draft dismissed without changing (e.g. Discard): leave Redo available, stop watching while no draft is staged.
  if (state.seenLiveDraft && view?.execution === 'idle' && conversation.pending.length === 0) {
    conversation.restoredKeepDraft = null;
  }
}

export type AskRedoAdmissionState = Readonly<{ document: Document; token: number }>;

type EditorStoreState = ReturnType<typeof useEditorStore.getState>;

/** Cancels any queued Redo admission timer and invalidates an in-flight Redo admission token. */
export function cancelAskRedoAdmission(
  tracker: AskRedoAdmissionTracker,
  setRedoAdmission: Dispatch<SetStateAction<AskRedoAdmissionState | null>>,
  mounted: MutableRefObject<boolean>,
): void {
  if (tracker.timer !== null) {
    window.clearTimeout(tracker.timer);
    tracker.timer = null;
  }
  tracker.token += 1;
  tracker.document = null;
  if (mounted.current) setRedoAdmission(null);
}

/**
 * Reconciles an external History/document change: settles an external Redo of an Ask Keep (dismissing the live preview
 * and holding any separate unkept draft), or cancels stale Redo admissions and clears stale redoableKeep entries.
 */
export function reconcileExternalRedoneAskKeep(input: Readonly<{
  active: boolean;
  session: CreativePartnerCanvasSessionV1 | null;
  currentDocumentId: string | null;
  currentDocumentRevision: Document | null | undefined;
  undoHistory: HistoryState;
  conversation: AskDocumentConversation;
  messages: readonly AskMessage[];
  settledUndoCursor: MutableRefObject<HistoryState | null>;
  redoAdmissionTracker: MutableRefObject<AskRedoAdmissionTracker>;
  setRedoAdmission: Dispatch<SetStateAction<AskRedoAdmissionState | null>>;
  mounted: MutableRefObject<boolean>;
  sessionRef: MutableRefObject<CreativePartnerCanvasSessionV1 | null>;
  settle: (after: EditorStoreState, target: RedoableAskKeep, held: AskHeldRedoneDraft | null) => void;
}>): void {
  const { active, session, currentDocumentId, currentDocumentRevision, undoHistory, conversation, messages,
    settledUndoCursor, redoAdmissionTracker, setRedoAdmission, mounted, sessionRef, settle } = input;
  const after = useEditorStore.getState();
  const hasLiveSession = Boolean(active && session && mounted.current && sessionRef.current === session);
  const target = hasLiveSession && currentDocumentId && currentDocumentRevision && after.document === currentDocumentRevision && after.history === undoHistory
    ? findExternalRedoneAskKeep({ active, hasSession: true, document: after.document, history: after.history, settledUndoCursor: settledUndoCursor.current, redoable: conversation.redoableKeep, store: after })
    : null;
  if (!target) {
    if (redoAdmissionTracker.current.document && redoAdmissionTracker.current.document !== after.document) {
      cancelAskRedoAdmission(redoAdmissionTracker.current, setRedoAdmission, mounted);
    }
    if (hasLiveSession && conversation.redoableKeep && after.document?.id === conversation.redoableKeep.documentId
      && after.history.redoStack.at(-1) !== conversation.redoableKeep.command) {
      conversation.redoableKeep = null;
    }
    return;
  }
  const live = sessionRef.current;
  const held = holdRedoneDraft(live, target, conversation, messages);
  if (live?.client.getView().currentDraft) live.client.dispatch({ type: 'dismiss-preview' });
  settle(after, target, held);
}

/**
 * Matches an external Redo (Cmd+Shift+Z, Edit > Redo, or a click in History) that returned an undone Ask Keep to the
 * top of Undo for the open photo, while rejecting outside document replacements and non-Ask edits.
 */
export function findExternalRedoneAskKeep(input: Readonly<{
  active: boolean;
  hasSession: boolean;
  document: Document | null | undefined;
  history: HistoryState;
  settledUndoCursor: HistoryState | null;
  redoable: RedoableAskKeep | null;
  store?: Pick<EditorStoreState, 'effectDraft' | 'opacityDraft' | 'automationDocumentIsolationActive' | 'automationIsolationQuarantine'>;
}>): RedoableAskKeep | null {
  const { active, hasSession, document, history, settledUndoCursor, redoable } = input;
  if (!active || !hasSession || !document?.activeLayerId || settledUndoCursor === history || !redoable || document.id !== redoable.documentId) {
    return null;
  }
  const store = input.store ?? useEditorStore.getState();
  if (store.effectDraft || store.opacityDraft || store.automationDocumentIsolationActive || store.automationIsolationQuarantine) {
    return null;
  }
  const undoTop = history.undoStack.at(-1) ?? null;
  if (!undoTop) return null;
  const redoableIndex = history.undoStack.indexOf(redoable.command);
  if (redoableIndex < 0) return null;
  // Require every command stepped over (including across a forward History jump) to be an Ask Keep.
  const steppedStart = settledUndoCursor && settledUndoCursor.undoStack.length < redoableIndex
    && settledUndoCursor.undoStack.every((command, index) => history.undoStack[index] === command)
    ? settledUndoCursor.undoStack.length
    : redoableIndex;
  const steppedCommands = history.undoStack.slice(steppedStart);
  if (!steppedCommands.every(command => isAskKeepCommand(command))) return null;
  if (!documentStandsAtCommandResult(document, undoTop)) return null;
  return { command: undoTop, documentId: document.id, commands: steppedCommands };
}

/**
 * Distinguishes a restored draft of the Keep itself (which is dismissed without holding so the Keep is never doubled)
 * from a separate unkept draft or follow-up steer made after Undo (which is held and re-drafted on the redone photo).
 */
export function holdRedoneDraft(
  live: CreativePartnerCanvasSessionV1 | null,
  target: RedoableAskKeep,
  conversation: AskDocumentConversation,
  messages: readonly AskMessage[],
): AskHeldRedoneDraft | null {
  if (conversation.pending.length === 0) return null;
  const receipt = askKeepReceipt(target.command);
  const keepTurns = new Set(receipt?.turns ?? []);
  const unkeptMessages = messages.filter(message => message.unkept);
  const nonKeepTurns = unkeptMessages.filter(message => !keepTurns.has(askTurnKey(message))).map(message => message.id);
  const hasUnkeptKeepTurn = unkeptMessages.some(message => keepTurns.has(askTurnKey(message)));
  const receiptRequests = receipt?.requests ?? [];
  const startsWithKeepRequests = receiptRequests.length > 0
    && conversation.pending.length >= receiptRequests.length
    && receiptRequests.every((request, index) => conversation.pending[index] === request);
  if (hasUnkeptKeepTurn && startsWithKeepRequests) {
    const remainingRequests = conversation.pending.slice(receiptRequests.length);
    if (remainingRequests.length === 0) return null;
    return { requests: remainingRequests, strength: conversation.strength, turns: nonKeepTurns };
  }
  if (!live?.client.getView().currentDraft && nonKeepTurns.length === 0) return null;
  return {
    requests: [...conversation.pending],
    strength: conversation.strength,
    turns: nonKeepTurns.length > 0 ? nonKeepTurns : unkeptMessages.map(message => message.id),
  };
}

export interface SettleAskRedoneKeepDeps {
  readonly live: CreativePartnerCanvasSessionV1 | null;
  readonly settledUndoCursor: MutableRefObject<HistoryState | null>;
  readonly admittedDocument: MutableRefObject<Document | null>;
  readonly conversation: AskDocumentConversation;
  readonly setFailure: (value: null) => void;
  readonly setUndone: Dispatch<SetStateAction<boolean>>;
  readonly admitKeptUndo: (command: Command, layerId: string, payload?: AskKeptUndoReceipt, redone?: boolean) => boolean;
  readonly setMessages: Dispatch<SetStateAction<readonly AskMessage[]>>;
  readonly requestSeq: number;
  readonly setRedoneKeep: Dispatch<SetStateAction<Readonly<{ command: Command; requestSeq: number }> | null>>;
  readonly setRedoAdmission: Dispatch<SetStateAction<AskRedoAdmissionState | null>>;
  readonly redoAdmissionTracker: MutableRefObject<AskRedoAdmissionTracker>;
  readonly admitInFlight: MutableRefObject<Promise<unknown> | null>;
  readonly mounted: MutableRefObject<boolean>;
  readonly sessionRef: MutableRefObject<CreativePartnerCanvasSessionV1 | null>;
  readonly admitSource: (requestText?: string, expectedDocument?: Document, preserveDraftContext?: boolean) => Promise<boolean>;
  readonly restageHeldDraft: (live: CreativePartnerCanvasSessionV1 | null, held: AskHeldRedoneDraft) => void;
  readonly giveBackHeldDraft: (live: CreativePartnerCanvasSessionV1 | null, held: AskHeldRedoneDraft) => void;
}

/**
 * Settles a Redo of an Ask Keep (from Keep again, Cmd+Shift+Z, Edit > Redo or the History panel): updates Undo/Redo
 * cursors, marks the Keep's own turns kept again, and admits the redone photo as Ask's own change.
 */
export function settleAskRedoneKeep(
  after: EditorStoreState,
  target: RedoableAskKeep,
  held: AskHeldRedoneDraft | null,
  deps: SettleAskRedoneKeepDeps,
): void {
  const redoneDocument = after.document;
  if (!redoneDocument?.activeLayerId) return;
  const {
    live, settledUndoCursor, admittedDocument, conversation, setFailure, setUndone, admitKeptUndo,
    setMessages, requestSeq, setRedoneKeep, setRedoAdmission, redoAdmissionTracker, admitInFlight,
    mounted, sessionRef, admitSource, restageHeldDraft, giveBackHeldDraft,
  } = deps;
  // Several Keeps undone in turn: the next one down Redo is what Keep again puts back next.
  const nextRedo = after.history.redoStack.at(-1) ?? null;
  conversation.redoableKeep = nextRedo && isAskKeepCommand(nextRedo) ? { command: nextRedo, documentId: target.documentId } : null;
  conversation.restoredKeepDraft = null;
  settledUndoCursor.current = after.history;
  admittedDocument.current = redoneDocument;
  conversation.generation++;
  conversation.pending = []; conversation.candidate = []; conversation.sequence = [];
  conversation.strength = null; conversation.draftLook = null; conversation.interrupted = null;
  setFailure(null);
  setUndone(false);
  const receipt = askKeepReceipt(target.command);
  admitKeptUndo(target.command, redoneDocument.activeLayerId, receipt ? { restorable: receipt.restorable, requests: receipt.requests } : undefined, true);
  // Only the Keep's own turns read Kept again (even if their restored draft was discarded after Undo);
  // a draft held across the Redo stays a draft, and an unheld non-Keep draft drops cleanly.
  const heldTurns = new Set(held?.turns ?? []);
  const redoneKeepTurns = new Set<string>();
  for (const command of target.commands ?? [target.command]) {
    for (const turn of askKeepReceipt(command)?.turns ?? []) redoneKeepTurns.add(turn);
  }
  const keepTurns = held === null && redoneKeepTurns.size > 0 ? redoneKeepTurns : null;
  setMessages(current => current.map(message => {
    if (heldTurns.has(message.id)) return message;
    const key = askTurnKey(message);
    if (message.discarded && redoneKeepTurns.has(key)) return { ...message, unkept: false, discarded: undefined };
    if (!message.unkept) return message;
    return keepTurns && !keepTurns.has(key) ? { ...message, unkept: false, discarded: true } : { ...message, unkept: false };
  }));
  setRedoneKeep({ command: target.command, requestSeq });
  // The Redo changed the photo under the session as Undo did, so Ask reads the photo again itself, as after Undo.
  // Without it the session saw an outside change: "The photo changed" and Continue From This Photo, and no Kept.
  const tracker = redoAdmissionTracker.current;
  if (tracker.timer !== null) {
    window.clearTimeout(tracker.timer);
    tracker.timer = null;
  }
  const token = ++tracker.token;
  tracker.document = redoneDocument;
  setRedoAdmission({ document: redoneDocument, token });
  const endAdmission = () => {
    if (tracker.token === token) tracker.document = null;
    if (mounted.current) setRedoAdmission(current => current?.token === token ? null : current);
  };
  tracker.timer = window.setTimeout(() => {
    tracker.timer = null;
    void (async () => {
      if (tracker.token !== token || !mounted.current || sessionRef.current !== live) { endAdmission(); return; }
      // Wait for any earlier admission (such as an Undo read still running on a 24 MP photo) instead of dropping Redo.
      while (admitInFlight.current) {
        await admitInFlight.current;
        if (tracker.token !== token || !mounted.current || sessionRef.current !== live) { endAdmission(); return; }
      }
      if (useEditorStore.getState().document !== redoneDocument) { endAdmission(); if (held) giveBackHeldDraft(live, held); return; }
      const admitted = await admitSource(undefined, redoneDocument, true);
      if (tracker.token !== token) return;
      endAdmission();
      if (!held) return;
      if (admitted && useEditorStore.getState().document === redoneDocument) restageHeldDraft(live, held);
      else giveBackHeldDraft(live, held);
    })();
  }, UNDO_ADMISSION_DELAY_MS);
}
