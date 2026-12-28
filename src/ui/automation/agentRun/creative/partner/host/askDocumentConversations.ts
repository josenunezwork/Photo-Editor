import { blurToUndo } from '@/lib/automation/agent/creativePartner/photoSharpness';
import { readAskPhotoConversation } from '@/lib/library/askPhotoConversations';
import { askAdjustmentPrint, readAskPhotoEditMemory, type StoredAskKeep, type StoredAskKeptEffect } from '@/lib/library/askPhotoEditMemory';
import type { CreativeAssignmentRestorableKeepV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import type { CreativeAssignmentGraphV1, CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { parseCreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentValidation';
import { creativeAssignmentFollowUpV1, creativeAssignmentUndoWordsV1, type CreativeAssignmentEarlierKeepV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { readTakeBackFollowUp } from '@/lib/command/steps/takeBackFollowUp';
import { isAskRepeatOnOtherPhotos } from '@/lib/automation/agent/creativePartner/steeringPhrases';
import { layerWithoutKeepV1 } from '@/lib/automation/agent/creativePartner/keptLookMemory';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import type { Document } from '@/model/Document';
import { readBackgroundReplacementRequestV1 } from '@/lib/automation/agent/creativePartner/regions/backgroundReplacement';
import { isBackgroundBlurOnlyRequestV1 } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundRequest';
import type { GeneralImageKeptUndoMemory } from '@/ui/automation/agentRun/generalImage/useGeneralImageKeptUndo';
import type { AskHandMemory } from '@/ui/automation/agentRun/creative/partner/askHandControl';
import type { AskMessage } from '@/ui/automation/agentRun/creative/partner/askPresentationTypes';
import { askTurnKey, type AskKeepStanding } from '@/ui/automation/agentRun/creative/partner/askTurnFate';
import type { CreativePartnerCanvasSessionV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import type { Command, HistoryState } from '@/state/history';
import { commandPublishedForDocument, useEditorStore } from '@/state/editorStore';
import { projectAskPhotoBakeScopes } from '@/ui/projects/projectAskPhotoMemory';

/** Bound to the Keep's own Undo offer so paging retains it and offer retirement or tab close releases it. */
export interface AskKeptUndoReceipt {
  /** Null when the Keep cannot come back as a draft exactly, for example because an earlier Keep sits beneath it. */
  readonly restorable: CreativeAssignmentRestorableKeepV1 | null;
  readonly requests: readonly string[];
  /** The `askTurnKey` of each thread turn this Keep settled; without it no turn is marked Kept by this Keep. */
  readonly turns?: readonly string[];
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

export function isAskKeepCommand(command: Command | null): boolean {
  return command !== null && askKeepCommands.has(command);
}

/** Each Keep's Undo receipt by its command, so an Undo from Cmd+Z or the History panel restores as Ask's own Undo does. */
const askKeepReceipts = new WeakMap<Command, AskKeptUndoReceipt>();

/**
 * Bumped each time a receipt is remembered. A Keep publishes its History command before its receipt is written, so a
 * reader keyed only on the History stacks would miss the receipt until History next changed (a kept turn read
 * `said` until a later Keep); readers subscribe here too.
 */
let askKeepReceiptVersion = 0;
const askKeepReceiptListeners = new Set<() => void>();

export function rememberAskKeepReceipt(command: Command, receipt: AskKeptUndoReceipt): void {
  askKeepReceipts.set(command, receipt);
  askKeepReceiptVersion++;
  for (const listener of [...askKeepReceiptListeners]) listener();
}

export function subscribeAskKeepReceipts(listener: () => void): () => void {
  askKeepReceiptListeners.add(listener);
  return () => { askKeepReceiptListeners.delete(listener); };
}

export function askKeepReceiptsVersion(): number {
  return askKeepReceiptVersion;
}

export function askKeepReceipt(command: Command | null): AskKeptUndoReceipt | undefined {
  return command ? askKeepReceipts.get(command) : undefined;
}

/** Tracks a draft reopened by Undo of an Ask Keep so edits to it end Redo across tab switches and Bring back. */
export interface AskRestoredKeepDraftState {
  readonly command: Command;
  /** Canonical JSON of the reopened draft's graph (sourceDigest normalized) when known from `receipt.restorable.graph`. */
  expectedCanonicalGraph: string | null;
  /** First observed `currentDraft.graphDigest` for that restored draft. */
  initialGraphDigest: string | null;
  /** True once a live draft for this restored Keep has been seen on the session. */
  seenLiveDraft: boolean;
}

export interface AskDocumentConversation {
  strength: number | null;
  generation: number;
  readonly keptUndo: AskDocumentKeptUndoMemory;
  /** The Ask Keep an Undo moved to the top of Redo for this photo, kept across photo tab switches. */
  redoableKeep: Readonly<{ command: Command; documentId: string }> | null;
  /** The reopened draft currently standing for an undone Ask Keep, kept across photo tab switches. */
  restoredKeepDraft: AskRestoredKeepDraftState | null;
  /** Last History snapshot Ask already settled for external Undo/Redo on this photo, kept across photo tab switches. */
  settledUndoCursor: HistoryState | null;
  text: string;
  messages: readonly AskMessage[];
  sequence: readonly string[];
  candidate: readonly string[];
  pending: readonly string[];
  /** Both lists as they were with the request Stop cut short, for Continue. */
  interrupted: Readonly<{ candidate: readonly string[]; pending: readonly string[] }> | null;
  draftLook: AskBoundPhotoLook | null;
  /** What Ask did by hand on this photo and nobody kept yet, while another photo is in front (`useAskHand`). */
  hand?: AskHandMemory | null;
  readonly keptLooks: WeakMap<Command, AskBoundPhotoLook>;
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

export interface AskReusablePhotoLook {
  readonly sourceDocumentId: string;
  readonly sourceName: string;
  readonly kind: 'draft' | 'kept';
  readonly requests: readonly string[];
  readonly operations: readonly CreativeAssignmentOperationValueV1[];
  readonly portable: boolean;
  readonly requiresMarkedArea?: true;
}

interface AskBoundPhotoLook {
  readonly document: WeakRef<Document>;
  readonly look: AskReusablePhotoLook;
}

export function askWholePhotoOperations(graph: CreativeAssignmentGraphV1): readonly CreativeAssignmentOperationValueV1[] {
  return graph.operations.flatMap(({ scope, instanceId: _id, ...operation }) => scope.kind === 'whole-photo' ? [operation] : []);
}

export function bindAskPhotoLook(
  document: Document,
  kind: AskReusablePhotoLook['kind'],
  requests: readonly string[],
  operations: readonly CreativeAssignmentOperationValueV1[],
  allWholePhoto: boolean,
  requiresMarkedArea = false,
): AskBoundPhotoLook | null {
  const words = collapseAskPhotoRequests(requests);
  if (!words.length && !operations.length) return null;
  return {
    document: new WeakRef(document),
    look: Object.freeze({ sourceDocumentId: document.id, sourceName: document.name, kind,
      requests: Object.freeze([...words]), operations: Object.freeze(structuredClone(operations)),
      ...(requiresMarkedArea ? { requiresMarkedArea: true as const } : {}),
      portable: allWholePhoto && operations.length > 0 && new Set(operations.map(operation => operation.kind)).size === operations.length
        && operations.every(operation => formatAskOperationsAsWords([operation]).length > 0) }),
  };
}

/**
 * A photo's stored turns, marked as read back. The mark sits on the turn itself: ids start again on every photo, so a
 * list of ids and words would also mark another photo's new turn with the same words.
 */
export function restoreAskPhotoMessages(storageKey: string): readonly AskMessage[] {
  return readAskPhotoConversation(storageKey).map(message => ({ ...message, restored: true as const }));
}

export function isAskRestoredTurn(message: Pick<AskMessage, 'restored'>): boolean {
  return message.restored === true;
}

/** Only words and control values survive paging. Native frames, reviews and provider grants belong to the active photo. */
export class AskDocumentConversations {
  private readonly documents = new Map<string, AskDocumentConversation>();
  private readonly restoredKeys = new Map<string, string>();
  private active: string | null = null;
  private previous: string | null = null;

  visit(id: string, storageKey: string | null = null, trackPrevious = true): AskDocumentConversation {
    if (this.active === '' && id && !this.documents.has(id)) {
      const unbound = this.documents.get('');
      if (unbound) this.documents.set(id, unbound);
      this.documents.delete('');
    }
    if (id !== this.active) {
      if (trackPrevious) this.previous = this.active;
      this.active = id;
    }
    let conversation = this.documents.get(id);
    if (!conversation) {
      conversation = { strength: null, generation: 0, keptUndo: { offer: null }, redoableKeep: null, restoredKeepDraft: null, settledUndoCursor: null, text: '', messages: [], sequence: [], candidate: [], pending: [], interrupted: null,
        draftLook: null, keptLooks: new WeakMap() };
      this.documents.set(id, conversation);
    }
    if (storageKey && this.restoredKeys.get(id) !== storageKey) {
      if (!conversation.messages.length) {
        conversation.messages = restoreAskPhotoMessages(storageKey);
      }
      this.restoredKeys.set(id, storageKey);
    }
    return conversation;
  }

  previousPhotoId(): string | null {
    return this.previous;
  }

  reusableLook(document: Document, undo: readonly Command[], storageKey: string | null): AskReusablePhotoLook | null {
    const entry = this.documents.get(document.id);
    if (entry?.draftLook?.document.deref() === document) return entry.draftLook.look;
    for (let index = undo.length - 1; index >= 0; index--) {
      const command = undo[index]!;
      const kept = entry?.keptLooks.get(command);
      if (kept && (kept.document.deref() === document || commandPublishedForDocument(document) === command)) return kept.look;
    }
    const earlier = readAskEarlierKeep(storageKey, document);
    return earlier?.onPhoto ? bindAskPhotoLook(document, 'kept', earlier.wordings, earlier.operations, true)?.look ?? null : null;
  }

  closeExcept(ids: ReadonlySet<string>): void {
    for (const [id, conversation] of this.documents) if (!ids.has(id)) {
      conversation.keptUndo.offer = null;
      conversation.redoableKeep = null;
      conversation.restoredKeepDraft = null;
      conversation.settledUndoCursor = null;
      conversation.draftLook = null;
      this.documents.delete(id);
      this.restoredKeys.delete(id);
    }
    if (this.previous && !ids.has(this.previous)) this.previous = null;
  }
}

let activeAskDocumentConversations: AskDocumentConversations | null = null;

/** Binds the mounted workspace conversation store so whole-set requests can read the active photo's reusable look. */
export function bindActiveAskDocumentConversations(store: AskDocumentConversations | null): void {
  activeAskDocumentConversations = store;
}

/** The set planner can reuse only the explicit current photo's look. */
export function peekReusablePhotoLook(
  documentId: string | null,
  storageKey: string | null = null,
  document: Document | null = null,
): AskReusablePhotoLook | null {
  const editor = useEditorStore.getState();
  if (!document || document.id !== documentId || editor.document !== document) return null;
  if (activeAskDocumentConversations) {
    return activeAskDocumentConversations.reusableLook(document, editor.history.undoStack, storageKey);
  }
  const earlier = readAskEarlierKeep(storageKey, document);
  return earlier?.onPhoto ? bindAskPhotoLook(document, 'kept', earlier.wordings, earlier.operations, true)?.look ?? null : null;
}

export function askPhotoReuseRequest(text: string): 'previous' | 'all' | 'others' | 'next' | null {
  const words = text.toLowerCase().trim().replace(/[.!?]+$/u, '').replace(/\s+/gu, ' ');
  if (/^(?:apply (?:this|that|the same(?: edit)?) to|(?:the )?same(?: (?:edit|look|changes?|adjustments?|treatment|thing))? (?:to|on|for)) all (?:the )?open photos$/u.test(words)) return 'all';
  if (isAskRepeatOnOtherPhotos(words)) return 'others';
  if (
    /^(?:do|apply|try|use|repeat|copy) (?:this|that|it|the same(?: (?:edit|look|changes?|adjustments?|treatment))?) (?:to|on|for) the next (?:photo|image|picture|shot|tab|one)$/u.test(words)
    || /^next (?:photo|image|tab|one)[,:]?\s*(?:do |apply |try |use )?(?:this|that|it|the same(?: (?:edit|look|changes?))?|same(?: (?:edit|look))?)$/u.test(words)
    || /^(?:same(?: (?:edit|look))?|do the same) (?:on|for|to) the next (?:photo|image|tab|one)$/u.test(words)
  ) {
    return 'next';
  }
  return /^(?:same for (?:the other photo|this one)|do the same here|apply that to this one|same edit|same as before|copy the look from the last photo)$/u.test(words) ? 'previous' : null;
}

function formatSafeMilliDecimal(milli: number): string | null {
  const rounded = Math.round(milli);
  if (rounded === 0) return null;
  const sign = rounded > 0 ? '+' : '-';
  const abs = Math.abs(rounded);
  for (const delta of [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 10, -10]) {
    const candidate = abs + delta;
    if (candidate <= 0) continue;
    const text = (candidate / 1000).toFixed(3).replace(/0+$/u, '').replace(/\.$/u, '');
    const parsed = Number(`${sign}${text}`) * 1000;
    if (Number.isSafeInteger(parsed) && parsed !== 0) return `${sign}${text}`;
  }
  const step = Math.round(abs / 25) * 25;
  if (step > 0) {
    const text = (step / 1000).toFixed(3).replace(/0+$/u, '').replace(/\.$/u, '');
    if (Number.isSafeInteger(Number(`${sign}${text}`) * 1000)) return `${sign}${text}`;
  }
  return null;
}

function formatSignedPercent(permille: number): string | null {
  if (permille === 0) return null;
  const pct = permille / 10;
  if (pct * 10 !== permille) return formatSafeMilliDecimal(permille);
  return `${pct > 0 ? '+' : ''}${pct}%`;
}

/**
 * Formats concrete whole-photo operations as explicit numeric Ask clauses accepted by the local
 * compiler, bypassing relative "already bright enough" guards when the person explicitly replays an edit.
 * Two-field operations (temperature/tint, brightness/contrast, vibrance/saturation, shadows/highlights)
 * emit their second field in a follow-up step because numeric clauses on the same operation kind do not
 * merge inside one submission.
 */
export function formatAskOperationsAsWords(operations: readonly CreativeAssignmentOperationValueV1[]): readonly string[] {
  const primary: string[] = [];
  const secondary: string[] = [];
  const pushPair = (first: string | null, second: string | null) => {
    if (first && second) {
      primary.push(first);
      secondary.push(second);
    } else if (first) {
      primary.push(first);
    } else if (second) {
      primary.push(second);
    }
  };
  for (const op of operations) {
    switch (op.kind) {
      case 'exposure': {
        const val = formatSafeMilliDecimal(op.exposureMilliEv);
        if (val) primary.push(`exposure ${val} ev`);
        break;
      }
      case 'brightness-contrast': {
        const br = formatSignedPercent(op.brightnessPermille);
        const co = formatSignedPercent(op.contrastPermille);
        pushPair(br ? `brightness ${br}` : null, co ? `contrast ${co}` : null);
        break;
      }
      case 'temperature': {
        const temp = formatSignedPercent(op.temperaturePermille);
        const tint = formatSignedPercent(op.tintPermille);
        // The local grammar names the tint axis via `magenta` (+1) rather than the bare noun `tint`.
        pushPair(temp ? `temperature ${temp}` : null, tint ? `magenta ${tint}` : null);
        break;
      }
      case 'vibrance': {
        const vib = formatSignedPercent(op.vibrancePermille);
        const sat = formatSignedPercent(op.saturationPermille);
        pushPair(vib ? `vibrance ${vib}` : null, sat ? `saturation ${sat}` : null);
        break;
      }
      case 'clarity': {
        const amt = formatSignedPercent(op.amountPermille);
        if (amt) primary.push(`clarity ${amt}`);
        break;
      }
      case 'sharpen': {
        const amt = formatSignedPercent(op.scalePermille);
        if (amt) primary.push(`sharpen ${amt}`);
        break;
      }
      case 'shadows-highlights': {
        const sh = formatSignedPercent(op.shadowsPermille);
        const hi = formatSignedPercent(op.highlightsPermille);
        pushPair(sh ? `shadows ${sh}` : null, hi ? `highlights ${hi}` : null);
        break;
      }
      case 'vignette': {
        const vig = formatSignedPercent(op.vignettePermille);
        if (vig) primary.push(`vignette ${vig}`);
        break;
      }
      case 'film-grain': {
        const grain = formatSignedPercent(op.grainPermille);
        if (grain) primary.push(`grain ${grain}`);
        break;
      }
      case 'sepia': {
        const sep = formatSignedPercent(op.sepiaPermille);
        if (sep) primary.push(`sepia ${sep}`);
        break;
      }
      case 'glow': {
        const gl = formatSignedPercent(op.glowPermille);
        if (gl) primary.push(`glow ${gl}`);
        break;
      }
      case 'gaussian-blur': {
        const px = formatSafeMilliDecimal(op.stdDevMilliPixels);
        if (px) primary.push(`blur ${px.replace(/^\+/u, '')} px`);
        break;
      }
      default:
        break;
    }
  }
  const chunks: string[] = [];
  for (const list of [primary, secondary]) {
    for (let i = 0; i < list.length; i += 6) {
      chunks.push(list.slice(i, i + 6).join(' and '));
    }
  }
  return chunks;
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

async function dispatchAskReplaySteps(
  session: CreativePartnerCanvasSessionV1,
  steps: readonly string[],
  signal: AbortSignal,
  current: () => boolean,
  onRequest?: (text: string) => void,
): Promise<boolean> {
  for (const text of steps) {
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
  return current();
}

/**
 * Every step enters the ordinary planner again so normal replays adapt to the target photo's
 * measurements. When explicit `fallbackOperations` are supplied and relative wording hits an
 * "already satisfied" no-op on a bright-backdrop photo (or when no words are given), concrete
 * numeric deltas replay through the same planner so Keep stays unchanged.
 */
export async function replayAskPhotoRequests(
  session: CreativePartnerCanvasSessionV1,
  requests: readonly string[],
  signal: AbortSignal,
  isCurrent: () => boolean,
  onRequest?: (text: string) => void,
  strength: number | null = null,
  fallbackOperations?: readonly CreativeAssignmentOperationValueV1[],
): Promise<boolean> {
  const current = () => !signal.aborted && isCurrent();
  let succeeded = false;
  if (requests.length > 0) {
    succeeded = await dispatchAskReplaySteps(session, requests, signal, current, onRequest);
  }
  if (!succeeded && fallbackOperations && fallbackOperations.length > 0 && current()) {
    const view = session.client.getView();
    const canFallback = Boolean(
      view.source
      && view.sourceStatus === 'current'
      && view.currentDraft === null
      && (requests.length === 0 || !view.refusal),
    );
    if (canFallback) {
      const explicitSteps = formatAskOperationsAsWords(fallbackOperations);
      if (explicitSteps.length > 0) {
        succeeded = await dispatchAskReplaySteps(session, explicitSteps, signal, current, onRequest);
      }
    }
  }
  if (!succeeded) return false;
  if (strength !== null && current()) {
    const view = session.client.getView();
    if (!view.inputContext) return false;
    const result = session.client.dispatch({ type: 'set-strength', percent: strength, context: view.inputContext });
    if (result.code === 'refused' || !await waitForAskPhotoDraft(session, signal, current)) return false;
  }
  return current();
}

// ── Edit memory: what a Keep left on the photo, for the next visit ──────────

/** Keep can replay remembered adjustment nodes. Pixel edits have their own History resources. */
const UNREMEMBERED_KINDS: ReadonlySet<string> = new Set(['crop', 'straighten', 'denoise', 'invert', 'mark-removal']);
const MEMORY_WORDING_LIMIT = 8;
const MEMORY_EFFECT_LIMIT = 24;

/** Pixel-writing Keeps start a new memory visit so later Keeps carry only editable adjustments. */
export function askKeepBakesPixels(graph: CreativeAssignmentGraphV1): boolean {
  return graph.operations.some(operation => operation.kind === 'crop' || operation.kind === 'straighten' || operation.kind === 'denoise' || blurToUndo(operation) !== null);
}

function documentEffects(document: Document): ReadonlyMap<string, AdjustmentNode> {
  const effects = new Map<string, AdjustmentNode>();
  for (const layer of document.layers) for (const node of layer.effects) effects.set(node.id, node);
  return effects;
}

/**
 * The record of one Keep: the kept whole-photo amounts, the words that asked, and the adjustment nodes the
 * Keep wrote or changed, the changed ones with the settings they had. A later Keep in the same visit also carries the nodes the visit's earlier Keep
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
    if (operation.scope.kind !== 'whole-photo' || UNREMEMBERED_KINDS.has(operation.kind) || blurToUndo(operation) !== null) return [];
    const { kind, instanceId: _instance, scope: _scope, ...values } = operation;
    return [{ kind, values: values as Readonly<Record<string, number>> }];
  });
  if (operations.length === 0) return null;
  const before: ReadonlyMap<string, AdjustmentNode> = input.before ? documentEffects(input.before) : new Map();
  const bakeScopes = projectAskPhotoBakeScopes(input.after.id);
  const carried = new Map(readAskPhotoEditMemory(input.storageKey)
    .find(keep => keep.visit === input.visit && !keep.bakedIn?.some(scope => bakeScopes.includes(scope)))
    ?.effects.map(effect => [effect.id, effect]) ?? []);
  const effects: StoredAskKeptEffect[] = [];
  for (const [id, node] of documentEffects(input.after)) {
    const print = askAdjustmentPrint(node), was = before.get(id), wasPrint = was && askAdjustmentPrint(was);
    if (wasPrint === print && !carried.has(id)) continue;
    // Within a visit the value to go back to is the one the visit began with.
    const earlier = carried.has(id) ? carried.get(id)!.earlier : was && wasPrint ? { params: structuredClone(was.params), print: wasPrint } : undefined;
    effects.push({ id, type: node.type, print, ...(earlier ? { earlier } : {}) });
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
  return keep ? earlierKeepOn(keep, document) : null;
}

function earlierKeepOn(keep: StoredAskKeep, document: Document): CreativeAssignmentEarlierKeepV1 | null {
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

/** Whether the photo carries this Keep now: every node it wrote is there unchanged, or its pixels were baked in. */
function photoCarriesKeep(keep: StoredAskKeep, document: Document): boolean {
  const found = keptNodesOnPhoto(keep, document);
  return found !== 'altered' && found.length > 0
    || keep.bakedIn?.some(scope => projectAskPhotoBakeScopes(document.id).includes(scope)) === true;
}

/**
 * `keeps` with the restored turns whose Keep the photo still carries, so a reopened thread can say Kept for them. The
 * stored turns name no Keep, so a turn is matched to one by its words, and only where that is certain: words asked
 * once in the thread, in a Keep whose requests were never stepped back. Anything else stays without a state.
 */
export function withAskRestoredKeeps(keeps: AskKeepStanding, messages: readonly AskMessage[], stored: readonly StoredAskKeep[], document: Document | null): AskKeepStanding {
  if (!document || !stored.length || !messages.some(isAskRestoredTurn)) return keeps;
  const asked = new Map<string, AskMessage | null>();
  for (const message of messages) if (message.role === 'user') {
    const words = message.text.trim();
    asked.set(words, asked.has(words) ? null : message);
  }
  const standing = new Set(keeps.standing);
  for (const keep of stored) {
    if (keep.wordings.some(words => ['undo', 'reset', 'first'].includes(creativeAssignmentFollowUpV1(words)?.kind ?? '')) || !photoCarriesKeep(keep, document)) continue;
    for (const words of collapseAskPhotoRequests(keep.wordings)) {
      const turn = asked.get(words);
      if (turn && isAskRestoredTurn(turn)) standing.add(askTurnKey(turn));
    }
  }
  return standing.size === keeps.standing.size ? keeps : { ...keeps, standing };
}

/** What taking an earlier visit's Keep off does to the photo: `nodes` go, and `changed` nodes stay with these settings. */
export type AskEarlierKeepRemoval = Readonly<{
  nodes: readonly Readonly<{ layerId: string; nodeId: string }>[];
  changed: readonly Readonly<{ layerId: string; node: AdjustmentNode }>[];
}>;

/**
 * How to take the newest Keep still standing off exactly, when the photo carries all of it unchanged. A node it added
 * goes; a node of an earlier visit that it changed gets that visit's settings back. A Keep Ask already took off is
 * passed over. Null when the photo does not carry the Keep as kept, or its earlier settings cannot be trusted.
 */
function askEarlierKeepRemoval(storageKey: string | null, document: Document | null): (AskEarlierKeepRemoval & Readonly<{ keep: StoredAskKeep }>) | null {
  const keep = storageKey && document ? [...readAskPhotoEditMemory(storageKey)].reverse()
    .find(value => !value.takenOff || photoCarriesKeep(value, document)) : undefined;
  if (!keep || !document) return null;
  const found = keptNodesOnPhoto(keep, document);
  if (found === 'altered' || found.length === 0) return null;
  const off = new Set<string>(), back = new Map<string, AdjustmentNode['params']>(), before = documentEffects(document);
  for (const [index, { nodeId }] of found.entries()) {
    const earlier = keep.effects[index]!.earlier;
    if (!earlier) { off.add(nodeId); continue; }
    const params = structuredClone(earlier.params);
    if (askAdjustmentPrint({ ...before.get(nodeId)!, params }) !== earlier.print) return null;
    back.set(nodeId, params);
  }
  const touched = new Set(found.map(({ layerId }) => layerId));
  const changed = document.layers.flatMap((layer, index) => touched.has(layer.id)
    ? layerWithoutKeepV1(layer, index === 0 && layer.type === 'raster', off, back).effects
      .flatMap(node => node === before.get(node.id) ? [] : [{ layerId: layer.id, node }]) : []);
  return { keep, nodes: found.filter(({ nodeId }) => off.has(nodeId)), changed };
}

/** The nodes an earlier visit's Keep left, under any ids, while Ask can take that Keep off exactly. */
export function askEarlierKeepNodes(storageKey: string | null, document: Document | null): AskEarlierKeepRemoval['nodes'] | null {
  return askEarlierKeepRemoval(storageKey, document)?.nodes ?? null;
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
}>): (AskEarlierKeepRemoval & Readonly<{ visit: string; words: string | null }>) | null {
  if (input.keptUndoAvailable || input.hasDraft || askKeepInHistory(input.undoStack)) return null;
  const removal = askEarlierKeepRemoval(input.storageKey, input.document);
  const earlier = removal && input.document ? earlierKeepOn(removal.keep, input.document) : null;
  const takeBack = readTakeBackFollowUp(input.text);
  const isTakeBack = takeBack?.kind === 'take-back' && takeBack.keepOpen === null;
  if (!removal || !earlier?.onPhoto || (!isTakeBack && !creativeAssignmentUndoWordsV1(input.text, { lastChange: null, lastStep: null, earlierKeep: earlier }))) return null;
  return { nodes: removal.nodes, changed: removal.changed, visit: removal.keep.visit, words: earlier.wordings.at(-1) ?? null };
}
