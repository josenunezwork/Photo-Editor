import { readAskPhotoConversation } from '@/lib/library/askPhotoConversations';
import { askAdjustmentPrint, readAskPhotoEditMemory, type StoredAskKeep, type StoredAskKeptEffect } from '@/lib/library/askPhotoEditMemory';
import type { CreativeAssignmentRestorableKeepV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import type { CreativeAssignmentGraphV1, CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { parseCreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentValidation';
import { creativeAssignmentFollowUpV1, creativeAssignmentUndoWordsV1, type CreativeAssignmentEarlierKeepV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import type { Document } from '@/model/Document';
import { readBackgroundReplacementRequestV1 } from '@/lib/automation/agent/creativePartner/regions/backgroundReplacement';
import { isBackgroundBlurOnlyRequestV1 } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundRequest';
import type { GeneralImageKeptUndoMemory } from '@/ui/automation/agentRun/generalImage/useGeneralImageKeptUndo';
import type { AskMessage } from '@/ui/automation/agentRun/creative/partner/askPresentationTypes';
import type { CreativePartnerCanvasSessionV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import type { Command } from '@/state/history';
import { projectAskPhotoBakeScopes } from '@/ui/projects/projectAskPhotoMemory';

/** Bound to the Keep's own Undo offer so paging retains it and offer retirement or tab close releases it. */
export interface AskKeptUndoReceipt {
  /** Null when the Keep cannot come back as a draft exactly, for example because an earlier Keep sits beneath it. */
  readonly restorable: CreativeAssignmentRestorableKeepV1 | null;
  readonly requests: readonly string[];
}

export type AskDocumentKeptUndoMemory = GeneralImageKeptUndoMemory<AskKeptUndoReceipt>;

/**
 * Every History command an Ask Keep added. Whether a Keep is the first over the photo is read from the History
 * stack itself, so Undo and Redo from anywhere (Ask, Cmd+Z, the History panel) can never leave a stale count.
 */
const askKeepCommands = new WeakSet<Command>();

/** Remembers the exact command published by a Keep. */
export function recordAskKeepCommand(command: Command): void {
  askKeepCommands.add(command);
}

/** True when an Ask Keep stands in this Undo stack, so the photo already carries a kept Ask edit. */
export function askKeepInHistory(undoStack: readonly Command[]): boolean {
  return undoStack.some(command => askKeepCommands.has(command));
}

export interface AskDocumentConversation {
  strength: number | null;
  generation: number;
  readonly keptUndo: AskDocumentKeptUndoMemory;
  text: string;
  messages: readonly AskMessage[];
  sequence: readonly string[];
  candidate: readonly string[];
  pending: readonly string[];
}

/** Drops steps later undone, reset, or completely covered by an opaque background replacement. */
export function collapseAskPhotoRequests(requests: readonly string[]): readonly string[] {
  const effective: string[] = [];
  for (const text of requests) {
    const follow = creativeAssignmentFollowUpV1(text);
    if (follow?.kind === 'undo') {
      effective.pop();
      continue;
    }
    if (follow?.kind === 'reset') {
      effective.length = 0;
      continue;
    }
    if (follow?.kind === 'first') {
      effective.splice(1);
      continue;
    }
    const bgReplacement = readBackgroundReplacementRequestV1(text);
    if (bgReplacement) {
      for (let index = effective.length - 1; index >= 0; index -= 1) {
        const earlier = effective[index]!;
        if (isBackgroundBlurOnlyRequestV1(earlier, 'local') || readBackgroundReplacementRequestV1(earlier) !== null) {
          effective.splice(index, 1);
        }
      }
    }
    effective.push(text);
  }
  return effective;
}

/** Only words and control values survive paging. Native frames, reviews and provider grants belong to the active photo. */
export class AskDocumentConversations {
  private readonly documents = new Map<string, AskDocumentConversation>();
  private readonly restoredKeys = new Map<string, string>();
  private active: string | null = null;
  private previous: string | null = null;

  visit(id: string, storageKey: string | null = null): AskDocumentConversation {
    if (this.active === '' && id && !this.documents.has(id)) {
      const unbound = this.documents.get('');
      if (unbound) this.documents.set(id, unbound);
      this.documents.delete('');
    }
    if (id !== this.active) { this.previous = this.active; this.active = id; }
    let conversation = this.documents.get(id);
    if (!conversation) {
      conversation = { strength: null, generation: 0, keptUndo: { offer: null }, text: '', messages: [], sequence: [], candidate: [], pending: [] };
      this.documents.set(id, conversation);
    }
    if (storageKey && this.restoredKeys.get(id) !== storageKey) {
      if (!conversation.messages.length) conversation.messages = readAskPhotoConversation(storageKey);
      this.restoredKeys.set(id, storageKey);
    }
    return conversation;
  }

  previousSequence(): readonly string[] {
    return this.previous ? collapseAskPhotoRequests(this.documents.get(this.previous)?.sequence ?? []) : [];
  }

  closeExcept(ids: ReadonlySet<string>): void {
    for (const [id, conversation] of this.documents) if (!ids.has(id)) {
      conversation.keptUndo.offer = null;
      this.documents.delete(id);
      this.restoredKeys.delete(id);
    }
    if (this.previous && !ids.has(this.previous)) this.previous = null;
  }
}

export function askPhotoReuseRequest(text: string): 'previous' | 'all' | null {
  const words = text.toLowerCase().trim().replace(/[.!?]+$/u, '').replace(/\s+/gu, ' ');
  if (/^apply (?:this|that|the same(?: edit)?) to all (?:the )?open photos$/u.test(words)) return 'all';
  return /^(?:same for (?:the other photo|this one)|do the same here|apply that to this one|same edit|same as before|copy the look from the last photo)$/u.test(words) ? 'previous' : null;
}

function waitForAskPhotoDraft(session: CreativePartnerCanvasSessionV1, signal: AbortSignal, current: () => boolean): Promise<boolean> {
  return new Promise<boolean>(resolve => {
    let unsubscribe = () => {};
    const timeout: { id?: ReturnType<typeof setTimeout> } = {};
    const finish = (success: boolean) => { unsubscribe(); clearTimeout(timeout.id); signal.removeEventListener('abort', cancel); resolve(success); };
    const cancel = () => finish(false);
    const inspect = () => {
      if (!current()) { finish(false); return; }
      const next = session.client.getView();
      if (next.sourceStatus !== 'current' || next.refusal || next.execution === 'stopped') finish(false);
      else if (next.execution === 'idle' || next.execution === 'awaiting-choice') finish(next.currentDraft !== null);
    };
    unsubscribe = session.client.subscribe(inspect);
    signal.addEventListener('abort', cancel, { once: true });
    timeout.id = setTimeout(cancel, 120_000);
    inspect();
  });
}

/** Every step enters the ordinary planner again; no graph or photo measurements transfer. */
export async function replayAskPhotoRequests(
  session: CreativePartnerCanvasSessionV1,
  requests: readonly string[],
  signal: AbortSignal,
  isCurrent: () => boolean,
  onRequest?: (text: string) => void,
  strength: number | null = null,
): Promise<boolean> {
  const current = () => !signal.aborted && isCurrent();
  for (const text of requests) {
    if (!current()) return false;
    const view = session.client.getView();
    if (!view.source || view.sourceStatus !== 'current') return false;
    const result = session.client.dispatch(view.currentDraft && view.inputContext
      ? { type: 'steer', text, context: view.inputContext } : { type: 'submit', text, context: view.inputContext });
    if (result.code === 'refused') return false;
    onRequest?.(text);
    const settled = await waitForAskPhotoDraft(session, signal, current);
    if (!settled) return false;
  }
  if (strength !== null && current()) {
    const view = session.client.getView();
    if (!view.inputContext) return false;
    const result = session.client.dispatch({ type: 'set-strength', percent: strength, context: view.inputContext });
    if (result.code === 'refused' || !await waitForAskPhotoDraft(session, signal, current)) return false;
  }
  return current();
}

// ── Edit memory: what a Keep left on the photo, for the next visit ──────────

/** Steps a Keep bakes into pixels or only toggles: the next visit cannot stack on or take back those. */
const UNREMEMBERED_KINDS: ReadonlySet<string> = new Set(['crop', 'straighten', 'denoise', 'invert']);
const MEMORY_WORDING_LIMIT = 8;
const MEMORY_EFFECT_LIMIT = 24;

/** Pixel-writing Keeps start a new memory visit so later Keeps carry only editable adjustments. */
export function askKeepBakesPixels(graph: CreativeAssignmentGraphV1): boolean {
  return graph.operations.some(operation => operation.kind === 'crop' || operation.kind === 'straighten' || operation.kind === 'denoise');
}

function documentEffects(document: Document): ReadonlyMap<string, AdjustmentNode> {
  const effects = new Map<string, AdjustmentNode>();
  for (const layer of document.layers) for (const node of layer.effects) effects.set(node.id, node);
  return effects;
}

/**
 * The record of one Keep: the kept whole-photo amounts, the words that asked, and the adjustment nodes the
 * Keep wrote or changed. A later Keep in the same visit also carries the nodes the visit's earlier Keep
 * wrote, because the visit's graph holds both. Null when the Keep left no node the next visit can find,
 * such as a crop without an editable adjustment.
 */
export function askPhotoKeepMemory(input: Readonly<{
  visit: string;
  graph: CreativeAssignmentGraphV1;
  wordings: readonly string[];
  before: Document | null;
  after: Document;
  storageKey: string;
}>): StoredAskKeep | null {
  const operations = input.graph.operations.flatMap(operation => {
    if (operation.scope.kind !== 'whole-photo' || UNREMEMBERED_KINDS.has(operation.kind)) return [];
    const { kind, instanceId: _instance, scope: _scope, ...values } = operation;
    return [{ kind, values: values as Readonly<Record<string, number>> }];
  });
  if (operations.length === 0) return null;
  const earlier = new Map((input.before ? [...documentEffects(input.before)] : []).map(([id, node]) => [id, askAdjustmentPrint(node)]));
  const bakeScopes = projectAskPhotoBakeScopes(input.after.id);
  const carried = new Set(readAskPhotoEditMemory(input.storageKey)
    .find(keep => keep.visit === input.visit && !keep.bakedIn?.some(scope => bakeScopes.includes(scope)))
    ?.effects.map(effect => effect.id) ?? []);
  const effects: StoredAskKeptEffect[] = [];
  for (const [id, node] of documentEffects(input.after)) {
    const print = askAdjustmentPrint(node);
    if (earlier.get(id) !== print || carried.has(id)) effects.push({ id, type: node.type, print });
  }
  if (effects.length === 0 || effects.length > MEMORY_EFFECT_LIMIT) return null;
  const wordings = [...new Set(input.wordings.map(wording => wording.trim()).filter(Boolean))].slice(-MEMORY_WORDING_LIMIT).map(wording => wording.slice(0, 2000));
  return { visit: input.visit, operations, wordings, effects };
}

/**
 * The newest Keep remembered for this photo, read against the photo as it is now. Nodes are matched by
 * type and settings, not id, because reopening a saved photo gives its nodes new ids. The photo carries
 * the Keep when every node it wrote is there unchanged. If History retired some of those nodes
 * with a pixel change, the missing nodes never authorize replay of the remembered amounts.
 */
export function readAskEarlierKeep(storageKey: string | null, document: Document | null): CreativeAssignmentEarlierKeepV1 | null {
  if (!storageKey || !document) return null;
  const keep = readAskPhotoEditMemory(storageKey).at(-1);
  if (!keep) return null;
  const operations: CreativeAssignmentOperationValueV1[] = [];
  for (const operation of keep.operations) {
    const value = parseCreativeAssignmentOperationValueV1({ kind: operation.kind, ...operation.values });
    if (!value || UNREMEMBERED_KINDS.has(value.kind)) return null;
    operations.push(value);
  }
  const found = keptNodesOnPhoto(keep, document);
  if ((found === 'altered' || found.length === 0)
    && keep.bakedIn?.some(scope => projectAskPhotoBakeScopes(document.id).includes(scope))) {
    return Object.freeze({ operations: Object.freeze(operations), wordings: Object.freeze([...keep.wordings]), onPhoto: true, baked: true });
  }
  if (found === 'altered') return null;
  return Object.freeze({ operations: Object.freeze(operations), wordings: Object.freeze([...keep.wordings]), onPhoto: found.length > 0 });
}

/**
 * Where the remembered Keep's nodes sit on the photo now, matched by type and settings, not id. 'altered' when
 * only some are there, or a node of a kept type has other settings: it may be the kept one edited by hand.
 */
function keptNodesOnPhoto(keep: StoredAskKeep, document: Document): readonly Readonly<{ layerId: string; nodeId: string }>[] | 'altered' {
  const unmatched = document.layers.flatMap(layer => layer.effects.map(node => ({ layerId: layer.id, node, print: askAdjustmentPrint(node) })));
  const found: { layerId: string; nodeId: string }[] = [];
  for (const effect of keep.effects) {
    const index = unmatched.findIndex(entry => entry.print === effect.print);
    if (index >= 0) { found.push({ layerId: unmatched[index]!.layerId, nodeId: unmatched[index]!.node.id }); unmatched.splice(index, 1); }
  }
  if (found.length > 0 && found.length < keep.effects.length) return 'altered';
  if (found.length === 0 && keep.effects.some(effect => unmatched.some(entry => entry.node.type === effect.type))) return 'altered';
  return found;
}

/**
 * The nodes an earlier visit's Keep wrote, when the photo still carries all of them unchanged, so Ask can take
 * that Keep off exactly. Null when the photo does not carry it as kept.
 */
export function askEarlierKeepNodes(storageKey: string | null, document: Document | null): readonly Readonly<{ layerId: string; nodeId: string }>[] | null {
  const keep = storageKey && document ? readAskPhotoEditMemory(storageKey).at(-1) : undefined;
  if (!keep || !document) return null;
  const found = keptNodesOnPhoto(keep, document);
  return found === 'altered' || found.length === 0 ? null : found;
}

/**
 * What "undo" or "undo the warm look" takes off when an earlier visit's Keep is still on the photo and this visit
 * has no draft of its own to step back. A request that drafted nothing (a question, a refusal) does not count. Null whenever History still holds an Ask Keep: that one is undone exactly
 * through History, before anything remembered is considered.
 */
export function askEarlierKeepUndoTarget(input: Readonly<{
  text: string;
  keptUndoAvailable: boolean;
  hasDraft: boolean;
  undoStack: readonly Command[];
  storageKey: string | null;
  document: Document | null;
}>): Readonly<{ nodes: readonly Readonly<{ layerId: string; nodeId: string }>[]; words: string | null }> | null {
  if (input.keptUndoAvailable || input.hasDraft || askKeepInHistory(input.undoStack)) return null;
  const earlier = readAskEarlierKeep(input.storageKey, input.document);
  if (!earlier?.onPhoto || !creativeAssignmentUndoWordsV1(input.text, { lastChange: null, lastStep: null, earlierKeep: earlier })) return null;
  const nodes = askEarlierKeepNodes(input.storageKey, input.document);
  return nodes ? { nodes, words: earlier.wordings.at(-1) ?? null } : null;
}
