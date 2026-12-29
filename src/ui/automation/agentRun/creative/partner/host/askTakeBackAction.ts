import { OP_PRESETS } from '@/engine/ops/presets';
import { resolveAskBackReferenceV1 } from '@/lib/automation/agent/creativePartner/backReference';
import type { CreativeAssignmentRestorableKeepV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import { creativeAssignmentFollowUpV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { namesMissingFromUndoneKeepV1 } from '@/lib/automation/agent/creativePartner/undoneKeepNames';
import { CREATIVE_ASSIGNMENT_REPLY_COPY_V1 } from '@/lib/automation/agent/creativePartner/replyLine';
import { readHistoryRecipeMintWitnessV1 } from '@/lib/automation/recipe/historyRecipeMintWitness';
import { lastCommand, lastCommandIsNewestHistory, pressedCommandMovedLast, askedForStep, recordAskHistoryFollowUpCommand, type MadeStep, type PressedCommand } from '@/lib/command/commandFollowUp';
import { sayFollowUpInFull } from '@/lib/command/steps/sayFollowUpInFull';
import { findNamedStep, namesOldBackground, nameSteps, readNamedTakeBack, NAMED_TAKE_BACK_COPY } from '@/lib/command/steps/namedTakeBack';
import { ASK_TAKE_BACK_COPY, isOnDeviceFollowUpSentence, readTakeBackFollowUp, takeBackStepName } from '@/lib/command/steps/takeBackFollowUp';
import { withPartsInFigures } from '@/lib/command/values/spokenFigures';
import { effectName } from '@/lib/effect/effectName';
import { openTextEditRefusesUndo } from '@/lib/shell/canvasDraftHistory';
import { currentAppliedEffect } from '@/lib/shell/lastAppliedEffect';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { findLayerById } from '@/model/Layer';
import {
  hasActiveMaskPropertiesDraft,
  hasLiveRasterGesture,
  hasPendingRasterCommit,
  settlePendingEditsForUndo,
  useEditorStore,
  type ExpectedCommandUndoSettledOutcome,
} from '@/state/editorStore';
import type { Command } from '@/state/history';
import type { GeneralImageKeptUndoOutcome, GeneralImageKeptUndoSettled } from '@/ui/automation/agentRun/generalImage/useGeneralImageKeptUndo';
import type { AskMessage } from '@/ui/automation/agentRun/creative/partner/askPresentationTypes';
import { findAskedStep } from '@/ui/automation/agentRun/creative/partner/askNamedStep';
import { askKeepInHistory } from './askDocumentConversations';
import { CREATIVE_PARTNER_HOST_COPY } from './creativePartnerHostCopy';
import { hasEngineKeepCommand } from './useAskTakesUpPhoto';

interface StrengthTarget {
  readonly layerId: string;
  readonly nodes: readonly Readonly<{ id: string; baseOpacity: number }>[];
  readonly name: string;
  readonly currentStrength: number;
}

/** Tracks effects and Look presets lowered by "too much" so repeated "too much" keeps the clean name and targets. */
const halvedStrengthTargets = new WeakMap<Command, StrengthTarget>();

export type AskTakeBackState = 'changed' | 'dropped-draft' | 'no-change';

export type AskTakeBackOutcome =
  | Readonly<{ kind: 'drop-draft'; reply: string }>
  /** One wish leaves the draft; the others are drafted anew without it. */
  | Readonly<{ kind: 'redraft'; requests: readonly string[]; reply: string }>
  | Readonly<{ kind: 'undo-keep'; name: string; showUndoHistory: boolean; keepOpen: string | null; /** Named beside it, and never on the photo. */ missing?: readonly string[] }>
  | Readonly<{ kind: 'history-undo'; reply: string; showUndoHistory: boolean }>
  | Readonly<{ kind: 'hydrating-undo'; command: Command; name: string; showUndoHistory: boolean; keepOpen: string | null; settled: Promise<ExpectedCommandUndoSettledOutcome> }>
  | Readonly<{ kind: 'go-back'; reply: string; goBack: NonNullable<AskMessage['goBack']>; /** Nobody else's step lies above it, so it goes at once. */ atOnce: boolean }>
  | Readonly<{ kind: 'halve-effect'; reply: string }>
  | Readonly<{ kind: 'plain-reply'; reply: string }>;

export interface AskTakeBackInput {
  readonly text: string;
  readonly hasOpenDraft: boolean;
  readonly openDraftPendingSteps: readonly string[];
  readonly keptUndoAvailable: boolean;
  readonly hasEarlierKeep: boolean;
  readonly lastPressed?: PressedCommand | null;
  /** What the newest step of History kept, when that is a Keep of Ask's. */
  readonly newestKeep?: CreativeAssignmentRestorableKeepV1 | null;
}

/**
 * True when a sentence is a follow-up that stays on this device: take-back / mistake words, "too much",
 * or a place/value/steering continuation of the last button or open draft. None of these may start an engine send.
 */
export function isOnDeviceFollowUp(
  text: string,
  hasOpenDraft: boolean,
  openDraftPendingSteps: readonly string[],
): boolean {
  if (isOnDeviceFollowUpSentence(text) || findAskedStep(text) !== null || namesOldBackground(text) !== null) return true;
  const pressed = lastCommand();
  if (pressed && sayFollowUpInFull(text, pressed.words) !== null) return true;
  if (hasOpenDraft && openDraftPendingSteps.length > 0) {
    return resolveAskBackReferenceV1(text, [...openDraftPendingSteps].reverse(), { unkeptCount: openDraftPendingSteps.length }) !== text;
  }
  return false;
}

function findLookPresetNodes(
  layer: NonNullable<ReturnType<typeof useEditorStore.getState>['document']>['layers'][number],
  lookName: string,
): readonly AdjustmentNode[] {
  const builtin = OP_PRESETS.find(preset => preset.label === lookName);
  if (builtin && builtin.nodes.length > 0 && layer.effects.length >= builtin.nodes.length) {
    const tail = layer.effects.slice(-builtin.nodes.length);
    if (tail.every(node => node.id.startsWith('node-preset-'))) return tail;
  }
  const trailing: AdjustmentNode[] = [];
  for (let i = layer.effects.length - 1; i >= 0 && layer.effects[i]!.id.startsWith('node-preset-'); i -= 1) {
    trailing.unshift(layer.effects[i]!);
  }
  return trailing;
}

function findStrengthTargetForCommand(
  store: ReturnType<typeof useEditorStore.getState>,
  top: Command,
): StrengthTarget | null {
  const doc = store.document;
  if (!doc) return null;

  const previous = halvedStrengthTargets.get(top);
  if (previous) {
    const layer = findLayerById(doc.layers, previous.layerId);
    if (layer && previous.nodes.every(entry => layer.effects.some(effect => effect.id === entry.id))) return previous;
  }

  const witnessKey = readHistoryRecipeMintWitnessV1(top.recipeMintWitness, top)?.lineage.supersedesKey;
  if (witnessKey) {
    for (const layer of doc.layers) {
      const node = layer.effects.find(effect => effect.id === witnessKey);
      if (node) return { layerId: layer.id, nodes: [{ id: node.id, baseOpacity: 1 }], name: effectName(node), currentStrength: node.opacity ?? 1 };
    }
  }

  const applied = currentAppliedEffect(store);
  if (applied && (applied.addition.deref() === top || applied.steps.at(-1)?.deref() === top)) {
    const layer = findLayerById(doc.layers, applied.layerId);
    const liveNodes = applied.effects.map(entry => ({ entry, node: layer?.effects.find(effect => effect.id === entry.nodeId) }));
    const anchor = liveNodes.find(({ entry, node }) => entry.opacity > 0 && node !== undefined);
    if (layer && anchor && liveNodes.every(({ node }) => node !== undefined)) {
      const currentStrength = (anchor.node!.opacity ?? 1) / anchor.entry.opacity;
      if (Number.isFinite(currentStrength) && currentStrength > 0) {
        return { layerId: layer.id, nodes: applied.effects.map(entry => ({ id: entry.nodeId, baseOpacity: entry.opacity })), name: applied.label, currentStrength };
      }
    }
  }

  const activeLayer = doc.layers.find(entry => entry.id === doc.activeLayerId) ?? doc.layers[0];
  if (!activeLayer) return null;

  if (top.label.startsWith('Apply ')) {
    const lookName = top.label.slice('Apply '.length).trim();
    const lookNodes = findLookPresetNodes(activeLayer, lookName);
    if (lookNodes.length > 0 && lookNodes.some(node => (node.opacity ?? 1) > 0)) {
      return { layerId: activeLayer.id, nodes: lookNodes.map(node => ({ id: node.id, baseOpacity: node.opacity ?? 1 })), name: lookName || 'the look', currentStrength: 1 };
    }
  }

  if (top.icon === 'adjustment') {
    const expected = top.label.trim().replace(/^Change\s+(.+?)\s+opacity$/u, '$1').replace(/^(?:Add|Apply|Reset|Show|Hide)\s+/u, '').replace(/:\s+.*$/u, '').trim();
    const matching = [...activeLayer.effects].reverse().find(effect => effectName(effect) === expected);
    if (matching) return { layerId: activeLayer.id, nodes: [{ id: matching.id, baseOpacity: 1 }], name: effectName(matching), currentStrength: matching.opacity ?? 1 };
  }
  return null;
}

/** A kept draft stays in the session once a later step has changed the photo, and `publication` forgets its Keep then: only the messages know that it is no draft any more. */
export const hasDraftOnPhoto = (view: Readonly<{ currentDraft: object | null; publication: string; sourceStatus: string }>, messages: readonly AskMessage[]): boolean =>
  view.currentDraft !== null && view.publication !== 'committed' && (view.sourceStatus !== 'changed' || messages.some(message => message.unkept === true));

const madeStep = (step: Command): MadeStep => ({ label: step.label, thing: askedForStep(step)?.thing });

/** A step named by its words or its name, with others above it (or a draft): Ask says what goes along and waits for the press. */
function runNamedTakeBack(input: AskTakeBackInput, asked: ReturnType<typeof findAskedStep>): AskTakeBackOutcome | null {
  const named = readNamedTakeBack(input.text);
  // The draft on the photo is what was named: it goes as "undo that" would take it.
  const pending = input.openDraftPendingSteps, at = named && input.hasOpenDraft ? findNamedStep(named, pending.map(words => ({ label: '', words: [words] }))) : -1;
  if (named && at >= 0) {
    if (pending.length === 1) return { kind: 'drop-draft', reply: ASK_TAKE_BACK_COPY.droppedDraft };
    const requests = pending.filter((_, index) => index !== at);
    // "A bit more" after the named wish spoke of that wish: without it the words mean something else.
    const speaksOfIt = pending.slice(at + 1).some(words => creativeAssignmentFollowUpV1(words) !== null || resolveAskBackReferenceV1(words, [pending[at]!], { unkeptCount: 1 }) !== words);
    return speaksOfIt ? null : { kind: 'redraft', requests, reply: NAMED_TAKE_BACK_COPY.leftDraft(named, requests) };
  }
  const top = asked?.all[0];
  const gone = asked ? null : namesOldBackground(input.text);
  if (gone !== null) return { kind: 'plain-reply', reply: NAMED_TAKE_BACK_COPY.noStepFor(gone) };
  if (!asked || !top || openTextEditRefusesUndo()) return null;
  if (asked.stays && asked.others.includes(asked.stays)) return { kind: 'plain-reply', reply: NAMED_TAKE_BACK_COPY.cannotStay(madeStep(asked.from), madeStep(asked.stays)) };
  const steps = asked.all.map(madeStep), others = [...(input.hasOpenDraft ? [{ label: NAMED_TAKE_BACK_COPY.theDraft }] : []), ...asked.others.map(madeStep)];
  return { kind: 'go-back', atOnce: others.length === 0, goBack: { to: new WeakRef(asked.from), top: new WeakRef(top), steps },
    reply: others.length === 0 ? NAMED_TAKE_BACK_COPY.tookBack(steps) : NAMED_TAKE_BACK_COPY.alsoTakesBack(asked.named, others) };
}

const hasPendingEdit = (store: ReturnType<typeof useEditorStore.getState>): boolean =>
  hasPendingRasterCommit() || hasLiveRasterGesture() || Boolean(store.opacityDraft || store.effectDraft) || hasActiveMaskPropertiesDraft();

/** Takes back every step down to `goBack.to`, as History does when an earlier step is clicked. `settled` hears once whether it came about. */
export function goBackInHistory(goBack: NonNullable<AskMessage['goBack']>, settled: (done: boolean) => void): void {
  const store = useEditorStore.getState(), { undoStack } = store.history, to = goBack.to.deref(), at = to ? undoStack.indexOf(to) : -1;
  if (!to || at < 0 || undoStack.at(-1) !== goBack.top.deref() || openTextEditRefusesUndo() || hasPendingEdit(store)) { settled(false); return; }
  const finish = () => {
    const isDone = !useEditorStore.getState().history.undoStack.includes(to);
    if (isDone) recordAskHistoryFollowUpCommand(to);
    settled(isDone);
  };
  try { if (store.jumpToHistory(at - 1, finish) === 'ran') finish(); } catch { settled(false); }
}

/** "Never mind" with nothing done asks for nothing, so no suggestion follows. */
const nothingToTakeBack = (text: string, keepOpen: string | null): string =>
  ASK_TAKE_BACK_COPY.withOpen(/\bnever ?mind\b/iu.test(text) ? CREATIVE_ASSIGNMENT_REPLY_COPY_V1.leftAsIs : ASK_TAKE_BACK_COPY.nothingToTakeBack, keepOpen);

const tookBackReply = (name: string, keepOpen: string | null): string =>
  ASK_TAKE_BACK_COPY.withOpen(ASK_TAKE_BACK_COPY.tookBack(name), keepOpen);

/**
 * Executes an everyday take-back ("no wait, the blue was right", "the first one was nicer", "change it back",
 * "I liked it before", "Undo that, but keep the cake brighter") or strength complaint ("too much") directly on
 * the open draft or editor History. Returns null when the coordinator or tool offer should handle the turn instead.
 */
export function runAskTakeBackAction(input: AskTakeBackInput): AskTakeBackOutcome | null {
  const asked = findAskedStep(input.text), named = readTakeBackFollowUp(input.text) === null ? asked : null;
  const follow = readTakeBackFollowUp(input.text) ?? (named?.all.length === 1 && !input.hasOpenDraft ? { kind: 'take-back' as const, keepOpen: null } : null);
  if (!follow) {
    const missing = input.newestKeep && input.keptUndoAvailable && !input.hasOpenDraft && !openTextEditRefusesUndo() ? namesMissingFromUndoneKeepV1(input.text, input.newestKeep) : null;
    const steps = useEditorStore.getState().history.undoStack;
    if (missing && steps.length > 0) return { kind: 'undo-keep', name: takeBackStepName(steps.at(-1)!.label), showUndoHistory: steps.length > 1, keepOpen: null, missing };
    return runNamedTakeBack(input, named);
  }

  const store = useEditorStore.getState();
  const pressed = input.lastPressed === undefined ? lastCommand() : input.lastPressed;

  if (follow.kind === 'too-much') {
    // Open drafts and live Ask Keeps halve their strength through back-reference -> "half as much".
    if (input.hasOpenDraft || input.keptUndoAvailable) return null;
    // A numeric command button (e.g. "gaussian blur 40 px") offers the halved button only when it is still the newest step.
    const pressedIsCurrent = input.lastPressed !== undefined ? store.history.undoStack.length === 0 : pressed !== null && lastCommandIsNewestHistory();
    if (pressed && pressedIsCurrent) {
      // "A third brighter" has a number too, only not in figures.
      const full = sayFollowUpInFull(input.text, withPartsInFigures(pressed.words));
      if (full !== null && full !== 'half as much') return null;
    }
    const top = store.history.undoStack.at(-1);
    const target = top ? findStrengthTargetForCommand(store, top) : null;
    if (top && target && target.currentStrength > 0.05) {
      const nextStrength = Math.max(0.05, Math.round(target.currentStrength * 50) / 100);
      const scale = (base: number) => (base > 0 ? Math.max(0.01, Math.round(base * nextStrength * 1000) / 1000) : 0);
      if (target.nodes.length === 1) store.setEffectOpacity(target.layerId, target.nodes[0]!.id, scale(target.nodes[0]!.baseOpacity));
      else store.setEffectsOpacity(target.layerId, target.nodes.map(entry => ({ nodeId: entry.id, opacity: scale(entry.baseOpacity) })));
      const pushed = useEditorStore.getState().history.undoStack.at(-1);
      if (pushed && pushed !== top) {
        halvedStrengthTargets.set(pushed, { ...target, currentStrength: nextStrength });
        recordAskHistoryFollowUpCommand(pushed);
        return { kind: 'halve-effect', reply: ASK_TAKE_BACK_COPY.loweredStrength(target.name, Math.round(nextStrength * 100)) };
      }
    }
    // Only words about a mistake take back a step without a strength.
    return { kind: 'plain-reply', reply: store.history.undoStack.length > 0 ? ASK_TAKE_BACK_COPY.noStrengthToLower : ASK_TAKE_BACK_COPY.nothingToToneDown };
  }

  // Open unkept draft: drop the draft and touch nothing in History.
  if (input.hasOpenDraft) {
    if (follow.keepOpen !== null && input.openDraftPendingSteps.length > 0) {
      const resolved = resolveAskBackReferenceV1(input.text, [...input.openDraftPendingSteps].reverse(), { unkeptCount: input.openDraftPendingSteps.length });
      if (resolved !== input.text && /^undo that and /iu.test(resolved)) return null;
    }
    // "Back to the first one" keeps the first of several drafted steps.
    if (input.openDraftPendingSteps.length > 1 && creativeAssignmentFollowUpV1(input.text)?.kind === 'first') return null;
    const lastWasStrength = input.openDraftPendingSteps.length > 0 && readTakeBackFollowUp(input.openDraftPendingSteps.at(-1)!)?.kind === 'too-much';
    if (input.openDraftPendingSteps.length > 1 && !lastWasStrength && follow.keepOpen === null && /^(?:undo(?: (?:that|it|this))?|step back)$/iu.test(input.text.trim())) {
      return null;
    }
    return { kind: 'drop-draft', reply: ASK_TAKE_BACK_COPY.withOpen(ASK_TAKE_BACK_COPY.droppedDraft, follow.keepOpen) };
  }

  const undoStack = store.history.undoStack;
  // Live Ask/Engine Keep on top of History: delegate to keptUndo.undoOutcome() so draft-revival and hydration stay intact.
  if (input.keptUndoAvailable) {
    if (follow.keepOpen === null && creativeAssignmentFollowUpV1(input.text)?.kind === 'undo') return null;
    if (undoStack.length > 0 && !openTextEditRefusesUndo()) {
      return { kind: 'undo-keep', name: takeBackStepName(undoStack.at(-1)!.label), showUndoHistory: undoStack.length > 1, keepOpen: follow.keepOpen };
    }
  }

  // Reloaded tab with an earlier visit's Keep: let takeOffEarlierKeep handle pure take-back. It leaves a Keep that History still holds.
  if (!named && input.hasEarlierKeep && follow.keepOpen === null && !askKeepInHistory(undoStack)) return null;

  const pendingBefore = hasPendingEdit(store);
  // "That" may be the Keep or the step made by hand above it: neither goes on a guess, and the words get an answer.
  const isKept = (steps: readonly Command[]) => !input.keptUndoAvailable && (askKeepInHistory(steps) || hasEngineKeepCommand(steps));
  const leftToKeep = (steps: readonly Command[]): AskTakeBackOutcome | null => isKept(steps.slice(-1)) ? null
    : { kind: 'plain-reply', reply: ASK_TAKE_BACK_COPY.newestIsYours(takeBackStepName(steps.at(-1)!.label)) };
  if (undoStack.length > 0 || pendingBefore) {
    if (!named && !pendingBefore && isKept(undoStack) && !pressedCommandMovedLast()) return leftToKeep(undoStack);
    if (openTextEditRefusesUndo()) {
      return { kind: 'plain-reply', reply: nothingToTakeBack(input.text, follow.keepOpen) };
    }
    // Settle an open stroke, slider, or mask draft into History before reading `top` so "undo that" names and undoes it.
    if (!settlePendingEditsForUndo()) return { kind: 'plain-reply', reply: ASK_TAKE_BACK_COPY.undoFailed };
    const settled = useEditorStore.getState(), settledUndoStack = settled.history.undoStack;
    if (settledUndoStack.length === 0) return { kind: 'plain-reply', reply: nothingToTakeBack(input.text, follow.keepOpen) };
    const top = settledUndoStack.at(-1)!;
    if (!named && top === undoStack.at(-1) && isKept(settledUndoStack) && !pressedCommandMovedLast()) return leftToKeep(settledUndoStack);
    if (named && top !== named.from) return runNamedTakeBack(input, findAskedStep(input.text));
    const stepsBefore = settledUndoStack.length, name = nameSteps([madeStep(top)])[0] ?? '';
    if (top.spill?.needsHydration()) {
      const outcome = settled.undoExpectedCommand(top);
      if (outcome.code === 'hydrating') return { kind: 'hydrating-undo', command: top, name, showUndoHistory: stepsBefore > 1, keepOpen: follow.keepOpen, settled: outcome.settled };
      if (outcome.code === 'undone') { recordAskHistoryFollowUpCommand(top); return { kind: 'history-undo', reply: tookBackReply(name, follow.keepOpen), showUndoHistory: stepsBefore > 1 }; }
      return { kind: 'plain-reply', reply: ASK_TAKE_BACK_COPY.undoFailed };
    }
    try { settled.undo(); } catch { return { kind: 'plain-reply', reply: ASK_TAKE_BACK_COPY.undoFailed }; }
    const after = useEditorStore.getState().history;
    if (after.redoStack.at(-1) !== top || after.undoStack.includes(top)) return { kind: 'plain-reply', reply: ASK_TAKE_BACK_COPY.undoFailed };
    recordAskHistoryFollowUpCommand(top);
    return { kind: 'history-undo', reply: tookBackReply(name, follow.keepOpen), showUndoHistory: stepsBefore > 1 };
  }

  return { kind: 'plain-reply', reply: nothingToTakeBack(input.text, follow.keepOpen) };
}

/** Runs take-back / tone-down directly from the workspace host, keeping the host's own `onInput` compact. */
export function tryAskTakeBackTurn<TPayload>(
  input: AskTakeBackInput,
  hooks: Readonly<{
    isMounted: () => boolean;
    dropDraft: () => boolean;
    /** Drafts these wishes anew, under the person's words and with this answer. */
    redraft: (requests: readonly string[], reply: string) => void;
    startKeepUndo: () => GeneralImageKeptUndoOutcome<TPayload> | null;
    onKeepUndone: (command: Command | null, documentId: string | null) => void;
    setFailure: (message: string | null) => void;
    recordTurn: (preserveDiscarded?: boolean) => void;
    attachReply: (reply: string, showUndoHistory: boolean, state: AskTakeBackState, goBack?: AskMessage['goBack']) => void;
  }>,
): boolean {
  const outcome = runAskTakeBackAction(input);
  if (!outcome) return false;
  if (outcome.kind === 'undo-keep') {
    const before = useEditorStore.getState();
    const keepCommand = before.history.undoStack.at(-1) ?? null, keepDocumentId = before.document?.id ?? null;
    let keepOutcome: GeneralImageKeptUndoOutcome<TPayload> | null = null;
    try { keepOutcome = hooks.startKeepUndo(); } catch { /* reported below */ }
    hooks.recordTurn();
    const settleKeep = (settled: GeneralImageKeptUndoSettled<TPayload>) => {
      if (!hooks.isMounted()) return;
      if (settled.code === 'refused') {
        const answer = settled.reason === 'pending-edit-saved' ? CREATIVE_ASSIGNMENT_REPLY_COPY_V1.pendingEditSaved(settled.redoChanged)
          : settled.reason === 'unavailable' ? CREATIVE_PARTNER_HOST_COPY.undoUnavailable : CREATIVE_ASSIGNMENT_REPLY_COPY_V1.alreadyKept;
        hooks.setFailure(answer); hooks.attachReply(answer, false, 'no-change'); return;
      }
      hooks.onKeepUndone(keepCommand, keepDocumentId);
      recordAskHistoryFollowUpCommand(keepCommand ?? undefined);
      hooks.attachReply(ASK_TAKE_BACK_COPY.withMissing(tookBackReply(outcome.name, outcome.keepOpen), outcome.missing ?? []), outcome.showUndoHistory, 'changed');
    };
    const failKeep = () => { if (!hooks.isMounted()) return; hooks.setFailure(ASK_TAKE_BACK_COPY.undoFailed); hooks.attachReply(ASK_TAKE_BACK_COPY.undoFailed, false, 'no-change'); };
    if (!keepOutcome) failKeep();
    else if (keepOutcome.code === 'hydrating') void keepOutcome.settled.then(settleKeep, failKeep);
    else settleKeep(keepOutcome);
    return true;
  }
  if (outcome.kind === 'drop-draft') {
    const dropped = hooks.dropDraft();
    hooks.recordTurn(dropped);
    hooks.attachReply(dropped ? outcome.reply : ASK_TAKE_BACK_COPY.dropDraftFailed, false, dropped ? 'dropped-draft' : 'no-change');
    return true;
  }
  if (outcome.kind === 'redraft') { hooks.redraft(outcome.requests, outcome.reply); return true; }
  hooks.recordTurn();
  if (outcome.kind === 'go-back') {
    if (!outcome.atOnce) { hooks.attachReply(outcome.reply, false, 'no-change', outcome.goBack); return true; }
    goBackInHistory(outcome.goBack, done => { if (hooks.isMounted()) hooks.attachReply(done ? outcome.reply : ASK_TAKE_BACK_COPY.undoFailed, done, done ? 'changed' : 'no-change'); });
    return true;
  }
  if (outcome.kind === 'hydrating-undo') {
    void outcome.settled.then(
      settled => {
        if (!hooks.isMounted()) return;
        if (settled.code === 'undone') { recordAskHistoryFollowUpCommand(outcome.command); hooks.attachReply(tookBackReply(outcome.name, outcome.keepOpen), outcome.showUndoHistory, 'changed'); }
        else hooks.attachReply(ASK_TAKE_BACK_COPY.undoFailed, false, 'no-change');
      },
      () => { if (hooks.isMounted()) hooks.attachReply(ASK_TAKE_BACK_COPY.undoFailed, false, 'no-change'); },
    );
    return true;
  }
  hooks.attachReply(outcome.reply, outcome.kind === 'history-undo' && outcome.showUndoHistory, outcome.kind === 'history-undo' || outcome.kind === 'halve-effect' ? 'changed' : 'no-change');
  return true;
}
