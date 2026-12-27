import { OP_PRESETS } from '@/engine/ops/presets';
import { resolveAskBackReferenceV1 } from '@/lib/automation/agent/creativePartner/backReference';
import { creativeAssignmentFollowUpV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { CREATIVE_ASSIGNMENT_REPLY_COPY_V1 } from '@/lib/automation/agent/creativePartner/replyLine';
import { readHistoryRecipeMintWitnessV1 } from '@/lib/automation/recipe/historyRecipeMintWitness';
import { lastCommand, lastCommandIsNewestHistory, pressedCommandMovedLast, recordAskHistoryFollowUpCommand, type PressedCommand } from '@/lib/command/commandFollowUp';
import { sayFollowUpInFull } from '@/lib/command/steps/sayFollowUpInFull';
import { ASK_TAKE_BACK_COPY, isOnDeviceFollowUpSentence, readTakeBackFollowUp, takeBackStepName } from '@/lib/command/steps/takeBackFollowUp';
import { effectName } from '@/lib/effect/effectName';
import { openTextEditRefusesUndo } from '@/lib/shell/canvasDraftHistory';
import { currentAppliedEffect } from '@/lib/shell/lastAppliedEffect';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { findLayerById } from '@/model/Layer';
import { useEditorStore, type ExpectedCommandUndoSettledOutcome } from '@/state/editorStore';
import type { Command } from '@/state/history';
import type { GeneralImageKeptUndoOutcome, GeneralImageKeptUndoSettled } from '@/ui/automation/agentRun/generalImage/useGeneralImageKeptUndo';
import { CREATIVE_PARTNER_HOST_COPY } from './creativePartnerHostCopy';
import { hasEngineKeepCommand } from './useAskTakesUpPhoto';

interface HalvedStrengthRecord {
  readonly layerId: string;
  readonly nodes: readonly Readonly<{ id: string; baseOpacity: number }>[];
  readonly name: string;
  readonly currentStrength: number;
}

/** Tracks effects and Look presets lowered by "too much" so repeated "too much" keeps the clean name and targets. */
const halvedStrengthTargets = new WeakMap<Command, HalvedStrengthRecord>();

export type AskTakeBackOutcome =
  | Readonly<{ kind: 'drop-draft'; reply: string }>
  | Readonly<{ kind: 'undo-keep'; name: string; showUndoHistory: boolean; keepOpen: string | null }>
  | Readonly<{ kind: 'history-undo'; reply: string; showUndoHistory: boolean }>
  | Readonly<{
      kind: 'hydrating-undo';
      command: Command;
      name: string;
      showUndoHistory: boolean;
      keepOpen: string | null;
      settled: Promise<ExpectedCommandUndoSettledOutcome>;
    }>
  | Readonly<{ kind: 'halve-effect'; reply: string }>
  | Readonly<{ kind: 'plain-reply'; reply: string }>;

export interface AskTakeBackInput {
  readonly text: string;
  readonly hasOpenDraft: boolean;
  readonly openDraftPendingSteps: readonly string[];
  readonly keptUndoAvailable: boolean;
  readonly hasEarlierKeep: boolean;
  readonly hasBuriedAskKeep: boolean;
  readonly lastPressed?: PressedCommand | null;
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
  if (isOnDeviceFollowUpSentence(text)) return true;
  const pressed = lastCommand();
  if (pressed && sayFollowUpInFull(text, pressed.words) !== null) return true;
  if (hasOpenDraft && openDraftPendingSteps.length > 0) {
    const resolved = resolveAskBackReferenceV1(text, [...openDraftPendingSteps].reverse(), { unkeptCount: openDraftPendingSteps.length });
    if (resolved !== text) return true;
  }
  return false;
}

function stripEffectCommandLabel(label: string): string {
  return label
    .trim()
    .replace(/^Change\s+(.+?)\s+opacity$/u, '$1')
    .replace(/^(?:Add|Apply|Reset|Show|Hide)\s+/u, '')
    .replace(/:\s+.*$/u, '')
    .trim();
}

function findNodeAcrossLayers(
  doc: NonNullable<ReturnType<typeof useEditorStore.getState>['document']>,
  nodeId: string,
): Readonly<{ layerId: string; node: AdjustmentNode }> | null {
  for (const layer of doc.layers) {
    const node = layer.effects.find(effect => effect.id === nodeId);
    if (node) return { layerId: layer.id, node };
  }
  return null;
}

function findLookPresetNodes(
  layer: NonNullable<ReturnType<typeof useEditorStore.getState>['document']>['layers'][number],
  lookName: string,
): readonly AdjustmentNode[] {
  const builtin = OP_PRESETS.find(preset => preset.label === lookName);
  if (builtin && builtin.nodes.length > 0 && layer.effects.length >= builtin.nodes.length) {
    const tail = layer.effects.slice(layer.effects.length - builtin.nodes.length);
    if (tail.every(node => node.id.startsWith('node-preset-'))) return tail;
  }
  const trailing: AdjustmentNode[] = [];
  for (let index = layer.effects.length - 1; index >= 0; index -= 1) {
    const node = layer.effects[index]!;
    if (!node.id.startsWith('node-preset-')) break;
    trailing.unshift(node);
  }
  return trailing;
}

interface StrengthTarget {
  readonly layerId: string;
  readonly nodes: readonly Readonly<{ id: string; baseOpacity: number }>[];
  readonly name: string;
  readonly currentStrength: number;
}

function findStrengthTargetForCommand(
  store: ReturnType<typeof useEditorStore.getState>,
  top: Command,
): StrengthTarget | null {
  const doc = store.document;
  if (!doc) return null;

  // 1. Chained "too much" on an effect or Look preset we already lowered.
  const previous = halvedStrengthTargets.get(top);
  if (previous) {
    const layer = findLayerById(doc.layers, previous.layerId);
    if (layer && previous.nodes.every(entry => layer.effects.some(effect => effect.id === entry.id))) {
      return previous;
    }
  }

  // 2. Exact node recorded by the command's recipe witness (Add Effect, Change Effect opacity, parameter edit).
  const witnessKey = readHistoryRecipeMintWitnessV1(top.recipeMintWitness, top)?.lineage.supersedesKey;
  if (witnessKey) {
    const found = findNodeAcrossLayers(doc, witnessKey);
    if (found) {
      return {
        layerId: found.layerId,
        nodes: [{ id: found.node.id, baseOpacity: 1 }],
        name: effectName(found.node),
        currentStrength: found.node.opacity ?? 1,
      };
    }
  }

  // 3. Live applied-effect tracker (covers Look presets, multi-node looks, and LUTs).
  const applied = currentAppliedEffect(store);
  if (applied && (applied.addition.deref() === top || applied.steps.at(-1)?.deref() === top)) {
    const layer = findLayerById(doc.layers, applied.layerId);
    const liveNodes = applied.effects.map(entry => ({
      entry,
      node: layer?.effects.find(effect => effect.id === entry.nodeId),
    }));
    const anchor = liveNodes.find(({ entry, node }) => entry.opacity > 0 && node !== undefined);
    if (layer && anchor && liveNodes.every(({ node }) => node !== undefined)) {
      const currentStrength = (anchor.node!.opacity ?? 1) / anchor.entry.opacity;
      if (Number.isFinite(currentStrength) && currentStrength > 0) {
        return {
          layerId: layer.id,
          nodes: applied.effects.map(entry => ({ id: entry.nodeId, baseOpacity: entry.opacity })),
          name: applied.label,
          currentStrength,
        };
      }
    }
  }

  const activeLayer = doc.layers.find(entry => entry.id === doc.activeLayerId) ?? doc.layers[0];
  if (!activeLayer) return null;

  // 4. Look preset command ("Apply <Look Name>") when the tracker was not running beforehand.
  if (top.label.startsWith('Apply ')) {
    const lookName = top.label.slice('Apply '.length).trim();
    const lookNodes = findLookPresetNodes(activeLayer, lookName);
    if (lookNodes.length > 0 && lookNodes.some(node => (node.opacity ?? 1) > 0)) {
      return {
        layerId: activeLayer.id,
        nodes: lookNodes.map(node => ({ id: node.id, baseOpacity: node.opacity ?? 1 })),
        name: lookName || 'the look',
        currentStrength: 1,
      };
    }
  }

  // 5. Fallback for adjustment commands without a witness: match by effect name against top.label, never an unrelated selection.
  if (top.icon === 'adjustment') {
    const expectedName = stripEffectCommandLabel(top.label);
    const matching = [...activeLayer.effects].reverse().find(effect => effectName(effect) === expectedName);
    if (matching) {
      return {
        layerId: activeLayer.id,
        nodes: [{ id: matching.id, baseOpacity: 1 }],
        name: effectName(matching),
        currentStrength: matching.opacity ?? 1,
      };
    }
  }

  return null;
}

function tookBackReply(name: string, keepOpen: string | null): string {
  return keepOpen ? ASK_TAKE_BACK_COPY.tookBackWithOpen(name, keepOpen) : ASK_TAKE_BACK_COPY.tookBack(name);
}

export { tookBackReply };

/**
 * Executes an everyday take-back ("no wait, the blue was right", "the first one was nicer", "change it back",
 * "I liked it before", "Undo that, but keep the cake brighter") or strength complaint ("too much") directly on
 * the open draft or editor History. Returns null when the coordinator or tool offer should handle the turn instead.
 */
export function runAskTakeBackAction(input: AskTakeBackInput): AskTakeBackOutcome | null {
  const follow = readTakeBackFollowUp(input.text);
  if (!follow) return null;

  const store = useEditorStore.getState();
  const pressed = input.lastPressed === undefined ? lastCommand() : input.lastPressed;

  if (follow.kind === 'too-much') {
    // Open drafts and live Ask Keeps halve their strength through back-reference -> "half as much".
    if (input.hasOpenDraft || input.keptUndoAvailable) return null;
    // A numeric command button (e.g. "gaussian blur 40 px") offers the halved button only when it is still the newest step.
    const pressedIsCurrent = input.lastPressed !== undefined
      ? store.history.undoStack.length === 0
      : pressed !== null && lastCommandIsNewestHistory();
    if (pressed && pressedIsCurrent) {
      const full = sayFollowUpInFull(input.text, pressed.words);
      if (full !== null && full !== 'half as much') return null;
    }
    const top = store.history.undoStack.at(-1);
    if (top) {
      const target = findStrengthTargetForCommand(store, top);
      if (target && target.currentStrength > 0.05) {
        const nextStrength = Math.max(0.05, Math.round(target.currentStrength * 50) / 100);
        const nextPercent = Math.round(nextStrength * 100);
        if (target.nodes.length === 1) {
          const single = target.nodes[0]!;
          const nextOpacity = Math.max(0.01, Math.round(single.baseOpacity * nextStrength * 1000) / 1000);
          store.setEffectOpacity(target.layerId, single.id, nextOpacity);
        } else {
          store.setEffectsOpacity(
            target.layerId,
            target.nodes.map(entry => ({
              nodeId: entry.id,
              opacity: entry.baseOpacity > 0
                ? Math.max(0.01, Math.round(entry.baseOpacity * nextStrength * 1000) / 1000)
                : 0,
            })),
          );
        }
        const pushed = useEditorStore.getState().history.undoStack.at(-1);
        if (pushed && pushed !== top) {
          halvedStrengthTargets.set(pushed, {
            layerId: target.layerId,
            nodes: target.nodes,
            name: target.name,
            currentStrength: nextStrength,
          });
          recordAskHistoryFollowUpCommand(pushed);
          return { kind: 'halve-effect', reply: ASK_TAKE_BACK_COPY.loweredStrength(target.name, nextPercent) };
        }
      }
    }
    // Only words about a mistake take back a step without a strength.
    return {
      kind: 'plain-reply',
      reply: store.history.undoStack.length > 0 ? ASK_TAKE_BACK_COPY.noStrengthToLower : ASK_TAKE_BACK_COPY.nothingToToneDown,
    };
  }

  // Open unkept draft: drop the draft and touch nothing in History.
  if (input.hasOpenDraft) {
    // A compound draft that actually contains the kept part ("warmer and crop it square" + "undo that but keep the crop")
    // stays with the coordinator's compound pruner.
    if (follow.keepOpen !== null && input.openDraftPendingSteps.length > 0) {
      const resolved = resolveAskBackReferenceV1(input.text, [...input.openDraftPendingSteps].reverse(), { unkeptCount: input.openDraftPendingSteps.length });
      if (resolved !== input.text && /^undo that and /iu.test(resolved)) return null;
    }
    // Explicit "undo that" / "step back" on a multi-step draft (not just a strength tweak) steps back the latest draft step.
    const literalStepUndo = /^(?:undo(?: (?:that|it|this))?|step back)$/iu.test(input.text.trim());
    const lastWasStrength = input.openDraftPendingSteps.length > 0
      && readTakeBackFollowUp(input.openDraftPendingSteps.at(-1)!)?.kind === 'too-much';
    if (input.openDraftPendingSteps.length > 1 && !lastWasStrength && follow.keepOpen === null && literalStepUndo) {
      return null;
    }
    return {
      kind: 'drop-draft',
      reply: follow.keepOpen ? ASK_TAKE_BACK_COPY.droppedDraftWithOpen(follow.keepOpen) : ASK_TAKE_BACK_COPY.droppedDraft,
    };
  }

  // Live Ask/Engine Keep on top of History: plain "undo" / "undo that" keeps Ask's existing Keep-Undo flow;
  // everyday take-backs delegate to the host's expected-command Keep undo so draft-revival and hydration stay intact.
  if (input.keptUndoAvailable) {
    if (follow.keepOpen === null && creativeAssignmentFollowUpV1(input.text)?.kind === 'undo') return null;
    const undoStack = store.history.undoStack;
    if (undoStack.length > 0 && !openTextEditRefusesUndo()) {
      return {
        kind: 'undo-keep',
        name: takeBackStepName(undoStack.at(-1)!.label),
        showUndoHistory: undoStack.length > 1,
        keepOpen: follow.keepOpen,
      };
    }
  }

  // Reloaded tab with an earlier visit's Keep: let takeOffEarlierKeep handle pure take-back.
  if (input.hasEarlierKeep && follow.keepOpen === null) return null;

  // History has something to take back (e.g. a button, menu command, or prior edit).
  const undoStack = store.history.undoStack;
  if (undoStack.length > 0) {
    // Preserve refusal when a manual edit sits above an Ask/Engine Keep.
    const buriedEngineKeep = !input.keptUndoAvailable && hasEngineKeepCommand(undoStack);
    if ((input.hasBuriedAskKeep || buriedEngineKeep) && !pressedCommandMovedLast()) return null;
    if (openTextEditRefusesUndo()) {
      return {
        kind: 'plain-reply',
        reply: follow.keepOpen ? ASK_TAKE_BACK_COPY.nothingToTakeBackWithOpen(follow.keepOpen) : ASK_TAKE_BACK_COPY.nothingToTakeBack,
      };
    }
    const top = undoStack.at(-1)!;
    const stepsBefore = undoStack.length;
    const name = takeBackStepName(top.label);
    if (top.spill?.needsHydration()) {
      const outcome = store.undoExpectedCommand(top);
      if (outcome.code === 'hydrating') {
        return {
          kind: 'hydrating-undo',
          command: top,
          name,
          showUndoHistory: stepsBefore > 1,
          keepOpen: follow.keepOpen,
          settled: outcome.settled,
        };
      }
      if (outcome.code === 'undone') {
        recordAskHistoryFollowUpCommand(top);
        return { kind: 'history-undo', reply: tookBackReply(name, follow.keepOpen), showUndoHistory: stepsBefore > 1 };
      }
      return { kind: 'plain-reply', reply: ASK_TAKE_BACK_COPY.undoFailed };
    }
    try {
      store.undo();
    } catch {
      return { kind: 'plain-reply', reply: ASK_TAKE_BACK_COPY.undoFailed };
    }
    const after = useEditorStore.getState().history;
    if (after.redoStack.at(-1) !== top || after.undoStack.includes(top)) {
      return { kind: 'plain-reply', reply: ASK_TAKE_BACK_COPY.undoFailed };
    }
    recordAskHistoryFollowUpCommand(top);
    return {
      kind: 'history-undo',
      reply: tookBackReply(name, follow.keepOpen),
      showUndoHistory: stepsBefore > 1,
    };
  }

  // Nothing to take back: one plain line, no button.
  return {
    kind: 'plain-reply',
    reply: follow.keepOpen ? ASK_TAKE_BACK_COPY.nothingToTakeBackWithOpen(follow.keepOpen) : ASK_TAKE_BACK_COPY.nothingToTakeBack,
  };
}

/** Runs take-back / tone-down directly from the workspace host, keeping the host's own `onInput` compact. */
export function tryAskTakeBackTurn<TPayload>(
  input: AskTakeBackInput,
  hooks: Readonly<{
    isMounted: () => boolean;
    dropDraft: () => boolean;
    startKeepUndo: () => GeneralImageKeptUndoOutcome<TPayload> | null;
    onKeepUndone: (command: Command | null, documentId: string | null) => void;
    setFailure: (message: string | null) => void;
    recordTurn: () => void;
    attachReply: (reply: string, showUndoHistory: boolean, changed: boolean) => void;
  }>,
): boolean {
  const outcome = runAskTakeBackAction(input);
  if (!outcome) return false;
  if (outcome.kind === 'undo-keep') {
    const before = useEditorStore.getState();
    const keepCommand = before.history.undoStack.at(-1) ?? null;
    const keepDocumentId = before.document?.id ?? null;
    let keepOutcome: GeneralImageKeptUndoOutcome<TPayload> | null = null;
    try { keepOutcome = hooks.startKeepUndo(); } catch { /* reported below */ }
    hooks.recordTurn();
    const settleKeep = (settled: GeneralImageKeptUndoSettled<TPayload>) => {
      if (!hooks.isMounted()) return;
      if (settled.code === 'refused') {
        const answer = settled.reason === 'pending-edit-saved'
          ? CREATIVE_ASSIGNMENT_REPLY_COPY_V1.pendingEditSaved(settled.redoChanged)
          : settled.reason === 'unavailable' ? CREATIVE_PARTNER_HOST_COPY.undoUnavailable : CREATIVE_ASSIGNMENT_REPLY_COPY_V1.alreadyKept;
        hooks.setFailure(answer);
        hooks.attachReply(answer, false, false);
        return;
      }
      hooks.onKeepUndone(keepCommand, keepDocumentId);
      recordAskHistoryFollowUpCommand(keepCommand ?? undefined);
      hooks.attachReply(tookBackReply(outcome.name, outcome.keepOpen), outcome.showUndoHistory, true);
    };
    const failKeep = () => {
      if (!hooks.isMounted()) return;
      hooks.setFailure(ASK_TAKE_BACK_COPY.undoFailed);
      hooks.attachReply(ASK_TAKE_BACK_COPY.undoFailed, false, false);
    };
    if (!keepOutcome) failKeep();
    else if (keepOutcome.code === 'hydrating') void keepOutcome.settled.then(settleKeep, failKeep);
    else settleKeep(keepOutcome);
    return true;
  }
  if (outcome.kind === 'drop-draft') {
    const dropped = hooks.dropDraft();
    hooks.recordTurn();
    hooks.attachReply(dropped ? outcome.reply : ASK_TAKE_BACK_COPY.dropDraftFailed, false, dropped);
    return true;
  }
  hooks.recordTurn();
  if (outcome.kind === 'hydrating-undo') {
    void outcome.settled.then(
      settled => {
        if (!hooks.isMounted()) return;
        if (settled.code === 'undone') {
          recordAskHistoryFollowUpCommand(outcome.command);
          hooks.attachReply(tookBackReply(outcome.name, outcome.keepOpen), outcome.showUndoHistory, true);
        } else {
          hooks.attachReply(ASK_TAKE_BACK_COPY.undoFailed, false, false);
        }
      },
      () => { if (hooks.isMounted()) hooks.attachReply(ASK_TAKE_BACK_COPY.undoFailed, false, false); },
    );
    return true;
  }
  hooks.attachReply(
    outcome.reply,
    outcome.kind === 'history-undo' && outcome.showUndoHistory,
    outcome.kind === 'history-undo' || outcome.kind === 'halve-effect',
  );
  return true;
}
