import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { findLayerById } from '@/model/Layer';
import { commandPublishedForDocument, useEditorStore } from '@/state/editorStore';
import type { Command } from '@/state/history';

type EditorSnapshot = ReturnType<typeof useEditorStore.getState>;

/**
 * "The newest change is effect X on layer Y, and here is how to step it."
 *
 * Contract (MAGIC2 I4; the instant-effect pill reads it, and the Next strip
 * may read it to offer the same Less / More / Undo):
 *
 * - {@link subscribeAppliedEffects} (or {@link appliedEffectFromChange}
 *   against the store as of the previous History change) yields an offer only
 *   when History gained ONE new command (not a redo: the command was in
 *   neither stack before) whose whole effect on the document is to append
 *   exactly one adjustment node to one layer — Image >
 *   Auto Levels / Auto Color / Auto Contrast / Auto White Balance, a menu
 *   filter or adjustment (`addEffectToActiveLayer`), a one-node look. Nothing
 *   else in the layer list may have changed, and no draft, isolation or
 *   quarantine may be live. Everything is derived from History; no command
 *   announces itself.
 * - {@link appliedEffectStatus} says whether an offer still describes the
 *   newest change, and the strength it is at. An offer stays current only
 *   while History's undo stack ends with its addition followed by the steps it
 *   published itself, in order, on the same document and replacement epoch.
 *   The live document must also be the one that newest command published, so
 *   an unrecorded document change hides it too.
 *   Any other edit, an Undo, a document switch or a draft retires it — the
 *   caller drops the offer when this returns `null`, and must never revive it.
 * - Strength is the effect's own opacity (0..1, the Inspector's effect
 *   opacity). It moves in {@link APPLIED_EFFECT_STRENGTH_STEP} steps between
 *   {@link APPLIED_EFFECT_STRENGTH_FLOOR} and 1. An effect cannot exceed 100 %,
 *   so More is unavailable at the top — for an auto correction that is where it
 *   starts.
 * - {@link stepAppliedEffect} publishes one `Change effect opacity` History
 *   command per press through the store's `setEffectOpacity` — the same command
 *   one drag of the Inspector's opacity slider commits; History does not
 *   coalesce them. It returns the extended offer, or `null` when the step was
 *   refused or did not publish exactly one new command.
 * - {@link undoAppliedEffect} undoes the offer's own steps and then the
 *   addition, newest first, checking before each Undo that the command on top
 *   is the one expected, so it can never undo an edit the offer does not own.
 *   The document returns to exactly what it was before the effect was added.
 *
 * Offers hold their commands weakly: a command trimmed out of History cannot
 * be kept alive by an offer, and an offer whose command is gone is not current.
 */
export interface AppliedEffectOfferV1 {
  readonly documentId: string;
  readonly replacementEpoch: number;
  readonly layerId: string;
  readonly nodeId: string;
  /** What the person ran, as History names it ("Auto Contrast", "Gaussian Blur"). */
  readonly label: string;
  readonly addition: WeakRef<Command>;
  /** Strength steps this offer published, oldest first. */
  readonly steps: readonly WeakRef<Command>[];
}

export interface AppliedEffectStatusV1 {
  /** The effect's opacity as a whole percentage, 0..100. */
  readonly strengthPercent: number;
  readonly canLess: boolean;
  readonly canMore: boolean;
}

export type AppliedEffectStepDirection = 'less' | 'more';

export const APPLIED_EFFECT_STRENGTH_STEP = 0.2;
export const APPLIED_EFFECT_STRENGTH_FLOOR = 0.2;

const STEP_PERCENT = Math.round(APPLIED_EFFECT_STRENGTH_STEP * 100);
const FLOOR_PERCENT = Math.round(APPLIED_EFFECT_STRENGTH_FLOOR * 100);

function quiet(state: EditorSnapshot): boolean {
  return !state.effectDraft && !state.opacityDraft && !state.automationDocumentIsolationActive
    && !state.automationIsolationQuarantine;
}

function newestCommand(state: EditorSnapshot): Command | undefined {
  return state.history.undoStack[state.history.undoStack.length - 1];
}

/** The one node `next` appends to `previous`, or null when the change is anything else. */
function singleAppendedNode(before: EditorSnapshot['document'], after: EditorSnapshot['document']): { layerId: string; node: AdjustmentNode } | null {
  if (!before || !after || before === after || before.id !== after.id || before.layers.length !== after.layers.length) return null;
  let found: { layerId: string; node: AdjustmentNode } | null = null;
  for (let index = 0; index < after.layers.length; index += 1) {
    const was = before.layers[index];
    const now = after.layers[index];
    if (was === now) continue;
    if (!was || !now || found || was.id !== now.id || now.effects.length !== was.effects.length + 1
      || was.effects.some((effect, at) => now.effects[at] !== effect)) return null;
    const node = now.effects[now.effects.length - 1];
    if (!node) return null;
    found = { layerId: now.id, node };
  }
  return found;
}

/** What {@link appliedEffectFromChange} compares against: the store as of the last History change. */
export interface AppliedEffectBaselineV1 {
  readonly document: EditorSnapshot['document'];
  readonly history: EditorSnapshot['history'];
  readonly documentReplacementEpoch: number;
}

export function appliedEffectBaseline(state: EditorSnapshot): AppliedEffectBaselineV1 {
  return { document: state.document, history: state.history, documentReplacementEpoch: state.documentReplacementEpoch };
}

/**
 * A candidate offer for the change from `baseline` (the store at the previous
 * History change) to `next`, or null. A candidate is not yet an offer: the
 * store records which command published a document only after it returns, so
 * a caller confirms it with {@link appliedEffectStatus} once the action that
 * caused it has finished — {@link subscribeAppliedEffects} does that for you.
 */
export function appliedEffectFromChange(next: EditorSnapshot, baseline: AppliedEffectBaselineV1): AppliedEffectOfferV1 | null {
  if (next.history === baseline.history || !quiet(next) || !next.document
    || next.documentReplacementEpoch !== baseline.documentReplacementEpoch) return null;
  const command = newestCommand(next);
  if (!command || baseline.history.undoStack.includes(command) || baseline.history.redoStack.includes(command)) return null;
  const added = singleAppendedNode(baseline.document, next.document);
  if (!added) return null;
  return {
    documentId: next.document.id,
    replacementEpoch: next.documentReplacementEpoch,
    layerId: added.layerId,
    nodeId: added.node.id,
    label: command.label.replace(/^Add /, ''),
    addition: new WeakRef(command),
    steps: [],
  };
}

/**
 * Calls `listener` with each new offer, after the action that caused it has
 * finished publishing (one microtask later). Returns the unsubscribe.
 */
export function subscribeAppliedEffects(listener: (offer: AppliedEffectOfferV1) => void): () => void {
  let baseline = appliedEffectBaseline(useEditorStore.getState());
  let live = true;
  const unsubscribe = useEditorStore.subscribe((next) => {
    if (next.history === baseline.history) return;
    const candidate = appliedEffectFromChange(next, baseline);
    baseline = appliedEffectBaseline(next);
    if (!candidate) return;
    queueMicrotask(() => {
      if (live && appliedEffectStatus(candidate, useEditorStore.getState())) listener(candidate);
    });
  });
  return () => {
    live = false;
    unsubscribe();
  };
}

function liveNode(offer: AppliedEffectOfferV1, state: EditorSnapshot): AdjustmentNode | undefined {
  return findLayerById(state.document?.layers, offer.layerId)?.effects.find((effect) => effect.id === offer.nodeId);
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
  const node = liveNode(offer, state);
  if (!node || !quiet(state) || state.document?.id !== offer.documentId
    || state.documentReplacementEpoch !== offer.replacementEpoch || !chainIsNewest(offer, state)
    || commandPublishedForDocument(state.document) !== newestCommand(state)) return null;
  const strengthPercent = Math.round((node.opacity ?? 1) * 100);
  return { strengthPercent, canLess: strengthPercent > FLOOR_PERCENT, canMore: strengthPercent < 100 };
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
  before.setEffectOpacity(offer.layerId, offer.nodeId, steppedStrength(status.strengthPercent, direction));
  const after = useEditorStore.getState();
  const command = newestCommand(after);
  if (!command || after.history.undoStack.length !== before.history.undoStack.length + 1
    || before.history.undoStack.includes(command) || commandPublishedForDocument(after.document) !== command) return null;
  const next: AppliedEffectOfferV1 = { ...offer, steps: [...offer.steps, new WeakRef(command)] };
  return appliedEffectStatus(next, after) ? next : null;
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
