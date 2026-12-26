import { splitOpVersionedParams } from '@/engine/ops/registry';
import { patternGrowth } from '@/lib/effect/patternSize';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { findLayerById } from '@/model/Layer';
import { commandPublishedForDocument, useEditorStore } from '@/state/editorStore';
import type { Command } from '@/state/history';

import { effectStrengthControl, effectStrengthText, steppedEffectParams } from './effectStrength';

type EditorSnapshot = ReturnType<typeof useEditorStore.getState>;

/**
 * An offer owns one new History command that only appends effects to one layer.
 * Strength adjusts a filter's main parameter, or a look's application opacity; each press publishes one
 * native command, and Undo checks the owned chain before removing it.
 * Commands are weakly held so an offer cannot retain trimmed History.
 */
export interface AppliedEffectOfferV1 {
  readonly documentId: string;
  readonly replacementEpoch: number;
  readonly layerId: string;
  readonly nodeId: string;
  readonly strengthParams?: readonly string[];
  readonly strengthDirections: Readonly<Record<string, number>>;
  readonly effects: readonly { nodeId: string; opacity: number }[];
  /** What the person ran, as History names it ("Auto Contrast", "Gaussian Blur"). */
  readonly label: string;
  readonly originatingCommandLabel: string;
  readonly addition: WeakRef<Command>;
  /** Strength steps this offer published, oldest first. */
  readonly steps: readonly WeakRef<Command>[];
}

export interface AppliedEffectStatusV1 {
  /** Main parameter relative to its range, or opacity relative to the applied look. */
  readonly strengthPercent: number;
  readonly valueText: string;
  readonly canLess: boolean;
  readonly canMore: boolean;
}

export type AppliedEffectStepDirection = 'less' | 'more';

export const APPLIED_EFFECT_STRENGTH_STEP = 0.2;
export const APPLIED_EFFECT_STRENGTH_FLOOR = 0.2;

const inspectorCommands = new WeakSet<Command>();

/** Inspector-owned changes already offer Undo beside the effect controls. */
export function markInspectorEffectCommand(command: Command): void {
  inspectorCommands.add(command);
}

const STEP_PERCENT = Math.round(APPLIED_EFFECT_STRENGTH_STEP * 100);
const FLOOR_PERCENT = Math.round(APPLIED_EFFECT_STRENGTH_FLOOR * 100);

function quiet(state: EditorSnapshot): boolean {
  return !state.effectDraft && !state.opacityDraft && !state.automationDocumentIsolationActive
    && !state.automationIsolationQuarantine;
}

function newestCommand(state: EditorSnapshot): Command | undefined {
  return state.history.undoStack[state.history.undoStack.length - 1];
}

/** Other document and layer fields must be unchanged to offer a strength-only control. */
function appendedNodes(before: EditorSnapshot['document'], after: EditorSnapshot['document']): { layerId: string; nodes: AdjustmentNode[] } | null {
  if (!before || !after || before === after || before.id !== after.id || before.layers.length !== after.layers.length
    || Object.keys({ ...before, ...after }).some((key) => key !== 'layers' && key !== 'revision'
      && before[key as keyof typeof before] !== after[key as keyof typeof after])) return null;
  let found: { layerId: string; nodes: AdjustmentNode[] } | null = null;
  for (let index = 0; index < after.layers.length; index += 1) {
    const was = before.layers[index];
    const now = after.layers[index];
    if (was === now) continue;
    if (!was || !now || found || was.id !== now.id || now.effects.length <= was.effects.length
      || Object.keys({ ...was, ...now }).some((key) => key !== 'effects'
        && was[key as keyof typeof was] !== now[key as keyof typeof now])
      || was.effects.some((effect, at) => now.effects[at] !== effect)) return null;
    const nodes = now.effects.slice(was.effects.length);
    if (new Set(now.effects.map((node) => node.id)).size !== now.effects.length
      || nodes.some((node) => !Number.isFinite(node.opacity ?? 1) || (node.opacity ?? 1) < 0 || (node.opacity ?? 1) > 1)
      || nodes.every((node) => (node.opacity ?? 1) === 0)) return null;
    found = { layerId: now.id, nodes };
  }
  return found;
}

/** What {@link appliedEffectFromChange} compares against: the store before the next observed change. */
export interface AppliedEffectBaselineV1 {
  readonly document: EditorSnapshot['document'];
  readonly history: EditorSnapshot['history'];
  readonly documentReplacementEpoch: number;
}

export function appliedEffectBaseline(state: EditorSnapshot): AppliedEffectBaselineV1 {
  return { document: state.document, history: state.history, documentReplacementEpoch: state.documentReplacementEpoch };
}

/**
 * A candidate offer for the change from `baseline` (the store before the change) to `next`, or null. A candidate is not yet an offer: the
 * store records which command published a document only after it returns, so
 * a caller confirms it with {@link appliedEffectStatus} once the action that
 * caused it has finished — {@link subscribeAppliedEffects} does that for you.
 */
export function appliedEffectFromChange(next: EditorSnapshot, baseline: AppliedEffectBaselineV1): AppliedEffectOfferV1 | null {
  if (next.history === baseline.history || !quiet(next) || !next.document
    || next.documentReplacementEpoch !== baseline.documentReplacementEpoch) return null;
  const command = newestCommand(next);
  if (!command || baseline.history.undoStack.includes(command) || baseline.history.redoStack.includes(command)) return null;
  const added = appendedNodes(baseline.document, next.document);
  if (!added) return null;
  const strengthParams = added.nodes.length === 1 ? effectStrengthControl(added.nodes[0]!)?.params : undefined;
  return {
    documentId: next.document.id,
    replacementEpoch: next.documentReplacementEpoch,
    layerId: added.layerId,
    nodeId: added.nodes[0]!.id,
    ...(strengthParams ? { strengthParams } : {}),
    strengthDirections: Object.fromEntries(Object.entries(added.nodes[0]!.params)
      .filter(([, value]) => typeof value === 'number').map(([name, value]) => [name, (value as number) < 0 ? -1 : 1])),
    effects: added.nodes.map((node) => ({ nodeId: node.id, opacity: node.opacity ?? 1 })),
    label: command.label.replace(/^(?:Add |Apply )/, ''),
    originatingCommandLabel: command.label,
    addition: new WeakRef(command),
    steps: [],
  };
}

let currentOffer: AppliedEffectOfferV1 | null = null;
let tracking = false;
const offerListeners = new Set<(offer: AppliedEffectOfferV1) => void>();

// One observer follows the store lifetime; offers retain only weak command identities.
function trackAppliedEffects(): void {
  if (tracking) return;
  tracking = true;
  let baseline = appliedEffectBaseline(useEditorStore.getState());
  useEditorStore.subscribe((next, previous) => {
    if (next.history === baseline.history) {
      if (next.document !== previous.document || !quiet(next)) currentOffer = null;
      // Active-layer wrappers write no History; a command publishes its document before its History entry.
      if (next.document && previous.document && next.document.activeLayerId !== previous.document.activeLayerId
        && Object.keys({ ...previous.document, ...next.document }).every((key) => key === 'activeLayerId'
          || previous.document![key as keyof typeof previous.document] === next.document![key as keyof typeof next.document])) {
        baseline = appliedEffectBaseline(next);
      } else if (next.document !== previous.document) {
        // A command publishes its document and then its History entry inside one synchronous call. A document
        // change still without History once that call has returned (an opened file hydrating its remaining
        // layers) is the starting point for the next offer; comparing against the older document refuses it.
        const pending = baseline;
        queueMicrotask(() => {
          const live = useEditorStore.getState();
          if (baseline === pending && live.history === pending.history) baseline = appliedEffectBaseline(live);
        });
      }
      return;
    }
    const candidate = appliedEffectFromChange(next, baseline);
    baseline = appliedEffectBaseline(next);
    currentOffer = candidate;
    if (!candidate) return;
    queueMicrotask(() => {
      if (currentOffer !== candidate) return;
      if (!appliedEffectStatus(candidate, useEditorStore.getState())) {
        currentOffer = null;
        return;
      }
      offerListeners.forEach((listener) => listener(candidate));
    });
  });
}

/** The validated latest addition and its owned steps, with the original History label. */
export function currentAppliedEffect(state: EditorSnapshot): AppliedEffectOfferV1 | null {
  trackAppliedEffects();
  return currentOffer && appliedEffectStatus(currentOffer, state) ? currentOffer : null;
}

/** Announce additions only after their command has finished publishing. */
export function subscribeAppliedEffects(listener: (offer: AppliedEffectOfferV1) => void): () => void {
  trackAppliedEffects();
  offerListeners.add(listener);
  return () => { offerListeners.delete(listener); };
}

function chainIsNewest(offer: AppliedEffectOfferV1, state: EditorSnapshot): boolean {
  const chain = [offer.addition, ...offer.steps].map((ref) => ref.deref());
  const stack = state.history.undoStack;
  if (stack.length < chain.length) return false;
  const tail = stack.slice(stack.length - chain.length);
  return chain.every((command, index) => command !== undefined && tail[index] === command);
}

/** The offer's live strength, or null once it no longer describes the newest change. */
export function appliedEffectStatus(offer: AppliedEffectOfferV1, state: EditorSnapshot): AppliedEffectStatusV1 | null {
  const layer = findLayerById(state.document?.layers, offer.layerId);
  const nodes = offer.effects.map((effect) => layer?.effects.find((node) => node.id === effect.nodeId));
  if (inspectorCommands.has(offer.addition.deref()!) || nodes.some((node) => !node || !Number.isFinite(node.opacity ?? 1) || (node.opacity ?? 1) < 0 || (node.opacity ?? 1) > 1) || !quiet(state) || state.document?.id !== offer.documentId
    || state.documentReplacementEpoch !== offer.replacementEpoch || !chainIsNewest(offer, state)
    || commandPublishedForDocument(state.document) !== newestCommand(state)) return null;
  const node = nodes.length === 1 ? nodes[0] : null;
  const control = node ? effectStrengthControl(node, offer.strengthParams) : null;
  if (node && control) {
    const changes = (direction: AppliedEffectStepDirection) => Object.entries(steppedEffectParams(node, control, direction, offer.strengthDirections))
      .some(([name, value]) => value !== node.params[name]);
    return { strengthPercent: Math.round(Math.abs(node.params[control.params[0]!] as number) / control.max * 100), valueText: effectStrengthText(node, control), canLess: changes('less'), canMore: changes('more') };
  }
  const anchor = offer.effects.findIndex((effect) => effect.opacity > 0);
  if (anchor < 0) return null;
  const strength = (nodes[anchor]!.opacity ?? 1) / offer.effects[anchor]!.opacity;
  if (!Number.isFinite(strength) || strength < 0 || strength > 1
    || offer.effects.some((effect, index) => Math.abs((nodes[index]!.opacity ?? 1) - effect.opacity * strength) > 1e-8)) return null;
  const strengthPercent = Math.round(strength * 100);
  // Every setting still at zero (a new Lens Correction): there is nothing yet to have less of.
  const settings = node ? Object.values(splitOpVersionedParams(node.type, node.params).settings) : [];
  const idle = settings.length > 0 && settings.every((value) => value === 0);
  return { strengthPercent, valueText: 'Strength ' + strengthPercent.toString() + '%', canLess: !idle && strengthPercent > FLOOR_PERCENT, canMore: strengthPercent < 100 };
}

/** The strength one press of Less or More moves to, on the step grid, as 0..1. */
export function steppedStrength(strengthPercent: number, direction: AppliedEffectStepDirection): number {
  const percent = direction === 'less'
    ? Math.max(FLOOR_PERCENT, (Math.ceil(strengthPercent / STEP_PERCENT) - 1) * STEP_PERCENT)
    : Math.min(100, (Math.floor(strengthPercent / STEP_PERCENT) + 1) * STEP_PERCENT);
  return percent / 100;
}

/** One press of Less or More: one History command, or null when it was refused. */
export function stepAppliedEffect(offer: AppliedEffectOfferV1, direction: AppliedEffectStepDirection): AppliedEffectOfferV1 | null {
  const before = useEditorStore.getState();
  const status = appliedEffectStatus(offer, before);
  if (!status || !(direction === 'less' ? status.canLess : status.canMore)) return null;
  const node = findLayerById(before.document?.layers, offer.layerId)?.effects.find((effect) => effect.id === offer.nodeId);
  const control = offer.effects.length === 1 && node ? effectStrengthControl(node, offer.strengthParams) : null;
  if (node && control) {
    const values = Object.entries(steppedEffectParams(node, control, direction, offer.strengthDirections, before.document ? patternGrowth(before.document) : 1));
    if (values.length === 1) {
      before.setEffectParam(offer.layerId, node.id, values[0]![0], values[0]![1]);
    } else {
      // Linked axes use the Inspector's owned transaction so one press has one Undo step.
      const draft = before.beginEffectParamChange(offer.layerId, node.id);
      if (draft.status !== 'started') return null;
      for (const [name, value] of values) {
        if (useEditorStore.getState().previewEffectParam(draft.token, name, value).status !== 'previewed') {
          useEditorStore.getState().cancelEffectParamChange(draft.token);
          return null;
        }
      }
      if (useEditorStore.getState().commitEffectParamChange(draft.token).status !== 'committed') {
        useEditorStore.getState().cancelEffectParamChange(draft.token);
        return null;
      }
    }
  } else {
    const strength = steppedStrength(status.strengthPercent, direction);
    before.setEffectsOpacity(offer.layerId, offer.effects.map((effect) => ({ nodeId: effect.nodeId, opacity: effect.opacity * strength })));
  }
  const after = useEditorStore.getState();
  const command = newestCommand(after);
  // Identity, not length: at the History depth or memory cap the push trims old entries.
  if (!command || after.history.undoStack.at(-2) !== before.history.undoStack.at(-1)
    || before.history.undoStack.includes(command) || commandPublishedForDocument(after.document) !== command) return null;
  const next: AppliedEffectOfferV1 = { ...offer, steps: [...offer.steps, new WeakRef(command)] };
  currentOffer = appliedEffectStatus(next, after) ? next : null;
  return currentOffer;
}

/** Undo the offer's steps and its addition, newest first. True when the addition itself was undone. */
export function undoAppliedEffect(offer: AppliedEffectOfferV1): boolean {
  if (!appliedEffectStatus(offer, useEditorStore.getState())) return false;
  const chain = [offer.addition, ...offer.steps].map((ref) => ref.deref()).reverse();
  for (const command of chain) {
    const state = useEditorStore.getState();
    if (!command || newestCommand(state) !== command || !quiet(state)) return false;
    state.undo();
    if (useEditorStore.getState().history.redoStack[useEditorStore.getState().history.redoStack.length - 1] !== command) return false;
  }
  return true;
}
