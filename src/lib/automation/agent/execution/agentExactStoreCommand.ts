import type { Document } from '@/model/Document';
import type { MaskOrigin } from '@/state/maskOrigins';
import {
  useEditorStore,
  type CompletedDocumentResourceReplayRecovery,
  type DocumentIsolationToken,
} from '@/state/editorStore';
import { bindHistoryRecipeMintWitnessPlanV1, type HistoryRecipeMintWitnessV1 } from '@/lib/automation/recipe/historyRecipeMintWitness';
import { binaryViewKind, isCanonicalAgentDocumentAfter } from './agentCanonicalDocumentAfter';
import { EXACT_AGENT_DOCUMENT_FINGERPRINT_MAX_BYTES } from './agentExactDocumentFingerprintBudget';

import { isExactAgentCommitWitnessV1 } from './agentCommitWitness';
import { AutomationExecutionUnavailableError, automationExecutionGate, type AutomationExecutionAlreadyExclusive, type AutomationExecutionGate } from '@/lib/automation/recipe/executionGate';

export const EXACT_AGENT_DOCUMENT_COMMAND_CODES = [
  'committed', 'document-missing', 'document-changed', 'cancelled', 'plan-rejected',
  'no-op', 'lock-unavailable', 'commit-failed', 'commit-state-uncertain',
] as const;
export type ExactAgentDocumentCommandCode = typeof EXACT_AGENT_DOCUMENT_COMMAND_CODES[number];
export type ExactAgentPublication = Readonly<{
  before: Document;
  after: Document;
  published: Document;
  historyBefore: ReturnType<typeof useEditorStore.getState>['history'];
  historyAfter: ReturnType<typeof useEditorStore.getState>['history'];
  label: string;
}>;

/** The receipt is copied into inert JSON-like data; it can never carry local model or command authority. */
export interface ExactAgentDocumentCommandResult<TReceipt extends object, TRejection extends string = never> {
  readonly code: ExactAgentDocumentCommandCode | TRejection;
  readonly receipt?: Readonly<TReceipt>;
}

export type ExactAgentDocumentBuildResult<TReceipt extends object, TRejection extends string = 'plan-rejected'> =
  | Readonly<{ ok: true; after: Document; receipt: TReceipt }>
  | Readonly<{ ok: false; code: TRejection }>;

export interface ExecuteExactAgentDocumentCommandOptions<TReceipt extends object = object, TRejection extends string = 'plan-rejected'> {
  readonly expectedDocument: Document;
  readonly label: string;
  /** Trusted local host budget; omitted transports retain the default binary-field ceiling. */
  readonly maximumFingerprintBytes?: number;
  /** Must be a pure, synchronous model transformation. It may not touch store, resources, network, or UI APIs. */
  /** A closed rejection code is returned unchanged; arbitrary strings are never widened into authority. */
  readonly build: (current: Document) => ExactAgentDocumentBuildResult<TReceipt, TRejection>;
  readonly gate?: Pick<AutomationExecutionGate, 'runExclusive'>;
  /** Explicit proof that the caller already owns `gate`; avoids non-reentrant nested Web Locks. */
  readonly executionAuthority?: AutomationExecutionAlreadyExclusive;
  readonly signal?: AbortSignal;
  /** Checked before queueing and immediately before the one permitted publication. */
  readonly assertActive?: () => boolean | void;
  /** Operation-specific canonicality proof for bounded model commands (for example Canvas resize). */
  readonly validateAfter?: (before: Document, after: Document) => boolean;
  /** Trusted run lease token, forwarded only to the one store publication. */
  readonly isolationToken?: DocumentIsolationToken;
  /** Canonical renderer work paired with the same native document command. */
  readonly resourceRedo?: () => void;
  readonly resourceUndo?: () => void;
  /** Checked direction-specific rollback for token-bound resource replay. */
  readonly resourceReplayRecovery?: CompletedDocumentResourceReplayRecovery;
  /** CPU data retained only for this resource command's Undo/Redo lifetime. */
  readonly resourceMemoryBytes?: number;
  /** Releases retained data only; never dispose live document resources here. */
  readonly resourceDisposeRetainedData?: () => void;
  /**
   * Trusted local-only notification. It runs synchronously only after the
   * exact document/history witness proves publication, before this command
   * returns to any async successor or digest work. It is never provider data.
   */
  readonly onExactPublication?: (publication: ExactAgentPublication) => void;
  /**
   * Trusted local final-boundary wrapper. It must call the supplied synchronous action while
   * its own external-context transaction is active. Returned values never prove publication.
   * The execution gate remains held until the wrapper settles; the action is then closed.
   */
  readonly withPublication?: (action: () => ExactAgentDocumentCommandResult<TReceipt, TRejection>) => unknown | Promise<unknown>;

  /** Exact local step retained with the command for the operator-only history recorder. */
  readonly historyRecipeMintWitness?: HistoryRecipeMintWitnessV1;
  /** Trusted local origin for the one mask this command creates from an area. */
  readonly maskOrigin?: MaskOrigin;
}

function frozen<T extends object>(value: T): Readonly<T> {
  return Object.freeze(Object.assign(Object.create(null), value)) as Readonly<T>;
}

function result<TReceipt extends object, TRejection extends string = never>(code: ExactAgentDocumentCommandCode | TRejection, receipt?: TReceipt): ExactAgentDocumentCommandResult<TReceipt, TRejection> {
  return frozen({ code, ...(receipt ? { receipt } : {}) });
}

function active<TReceipt extends object, TRejection extends string>(options: ExecuteExactAgentDocumentCommandOptions<TReceipt, TRejection>): boolean {
  try { return options.assertActive?.() !== false && options.signal?.aborted !== true; } catch { return false; }
}

function abortError(error: unknown): boolean {
  try { return error instanceof Error && error.name === 'AbortError'; } catch { return false; }
}

/** Only built-in, non-shared numeric view prototypes are admitted into document fingerprints. */
const MAX_FINGERPRINT_NODES = 10_000;
// 4K selection masks are ~64 MiB of Float32 data. The streaming hash keeps
// memory constant while preserving a practical model-only command envelope.
const MAX_FINGERPRINT_DEPTH = 128;
interface FingerprintView { readonly view: ArrayBufferView; readonly kind: string; readonly length: number; readonly hash?: string | null; }
/** One hashed field: the byte length its hash covers, so a later sighting at another length is refused. */
interface HashedView { readonly length: number; readonly hash: string | null; }
interface FingerprintBudget {
  nodes: number; bytes: number; maximumBytes: number; readonly views: FingerprintView[];
  /** Set for a baseline: each field is hashed the moment the walk reaches it, before any later caller code runs. */
  readonly hashed?: Map<ArrayBufferView, HashedView>;
}

// Read through the built-in accessors: an own `buffer`/`byteOffset`/`byteLength` property on a view cannot redirect the hash.
const typedArrayPrototype = Object.getPrototypeOf(Uint8Array.prototype) as object;
function viewBytes(entry: FingerprintView): Uint8Array {
  const field = (key: string) => Reflect.get(entry.kind === 'dv' ? DataView.prototype : typedArrayPrototype, key, entry.view) as number;
  return new Uint8Array(field('buffer') as unknown as ArrayBuffer, field('byteOffset'), field('byteLength'));
}

function binaryViewFingerprint(value: object, budget: FingerprintBudget): string | null | undefined {
  try {
    const kind = binaryViewKind(value);
    if (!kind) return kind;
    const view = value as ArrayBufferView;
    const length = viewBytes({ view, kind, length: 0 }).length;
    budget.bytes += length;
    if (budget.bytes > budget.maximumBytes) return null;
    let entry: FingerprintView = { view, kind, length };
    if (budget.hashed) {
      // A baseline hashes the field now. A field already hashed in this check keeps that hash only at the same length.
      let hashed = budget.hashed.get(view);
      if (!hashed) { hashed = { length, hash: hashBinaryView(entry) }; budget.hashed.set(view, hashed); }
      if (hashed.length !== length) return null;
      entry = { ...entry, hash: hashed.hash };
    }
    // Otherwise the bytes are hashed after every walk of this check has finished (`documentFingerprints`).
    return `${kind}:${length}:#${budget.views.push(entry) - 1}`;
  } catch { return null; }
}

// One step of a 32-bit lane (MurmurHash3's block mix, two constant sets). For a fixed input the step is a bijection
// of the lane, and for a fixed lane it is injective in the input, so changing any one byte of a field always changes
// both lanes; every input bit reaches the whole lane.
const firstLaneStep = (lane: number, input: number): number => {
  let k = Math.imul(input, 0xcc9e2d51); k = Math.imul((k << 15) | (k >>> 17), 0x1b873593);
  lane ^= k; lane = (lane << 13) | (lane >>> 19);
  return (Math.imul(lane, 5) + 0xe6546b64) | 0;
};
const secondLaneStep = (lane: number, input: number): number => {
  let k = Math.imul(input, 0x85ebca6b); k = Math.imul((k << 16) | (k >>> 16), 0xc2b2ae35);
  lane ^= k; lane = (lane << 17) | (lane >>> 15);
  return (Math.imul(lane, 9) + 0x7f4a7c15) | 0;
};

/**
 * Four independent 32-bit lanes over one binary field: its kind and byte length first, then every byte. Bytes are
 * taken four at a time as words at 4-byte-aligned buffer offsets (platform byte order; the value is only ever
 * compared within this page), and the bytes before the first and after the last aligned word one at a time. The
 * field must still have the length the walk recorded (a resizable buffer can change it): otherwise it is refused.
 */
function hashBinaryView(entry: FingerprintView): string | null {
  try {
    const bytes = viewBytes(entry);
    const length = bytes.length;
    if (length !== entry.length) return null;
    const head = Math.min(length, (4 - (bytes.byteOffset & 3)) & 3);
    const wordCount = (length - head) >>> 2;
    let first = 0x811c9dc5 | 0; let second = 0x9e3779b9 | 0;
    const prefix = [...Array.from(entry.kind, character => character.charCodeAt(0)), 0, length >>> 0, Math.floor(length / 0x1_0000_0000)];
    for (const value of prefix) { first = firstLaneStep(first, value); second = secondLaneStep(second, value); }
    for (let index = 0; index < head; index += 1) { first = firstLaneStep(first, bytes[index]!); second = secondLaneStep(second, bytes[index]!); }
    if (wordCount > 0) {
      const words = new Uint32Array(bytes.buffer, bytes.byteOffset + head, wordCount);
      // Even words feed lanes first/second, odd words feed third/fourth, so every word reaches 64 bits of state (as in
      // the two-lane walk) while two independent chains still overlap their multiplies. The odd chains are seeded from
      // the prefix state, so they depend on the field's kind and length too.
      let third = (first ^ 0x85ebca77) | 0; let fourth = (second ^ 0xc2b2ae3d) | 0;
      const pairs = wordCount & ~1;
      let index = 0;
      for (; index < pairs; index += 2) {
        const even = words[index]!; const odd = words[index + 1]!;
        first = firstLaneStep(first, even); second = secondLaneStep(second, even);
        third = firstLaneStep(third, odd); fourth = secondLaneStep(fourth, odd);
      }
      for (; index < wordCount; index += 1) { const word = words[index]!; first = firstLaneStep(first, word); second = secondLaneStep(second, word); }
      for (let tail = head + wordCount * 4; tail < length; tail += 1) { first = firstLaneStep(first, bytes[tail]!); second = secondLaneStep(second, bytes[tail]!); }
      return `${first >>> 0}:${second >>> 0}:${third >>> 0}:${fourth >>> 0}`;
    }
    for (let index = head; index < length; index += 1) { first = firstLaneStep(first, bytes[index]!); second = secondLaneStep(second, bytes[index]!); }
    return `${first >>> 0}:${second >>> 0}:0:0`;
  } catch { return null; }
}

/**
 * A descriptor-only fingerprint catches builders that mutate the current document.
 * It deliberately never evaluates a getter, so hostile proxy/getter input fails closed.
 */
function fingerprint(value: unknown, seen: Map<object, number>, budget: FingerprintBudget, depth = 0): string | null {
  try {
    if (value === null) return 'null';
    switch (typeof value) {
      case 'string': return `s:${value}`;
      case 'number': return `n:${Object.is(value, -0) ? '-0' : String(value)}`;
      case 'boolean': return `b:${value}`;
      case 'undefined': return 'u';
      case 'bigint': return `i:${String(value)}`;
      case 'symbol': case 'function': return null;
      case 'object': break;
      default: return null;
    }
    const object = value as object;
    if (depth > MAX_FINGERPRINT_DEPTH) return null;
    budget.nodes += 1;
    if (budget.nodes > MAX_FINGERPRINT_NODES) return null;
    const binary = binaryViewFingerprint(object, budget);
    if (binary !== undefined) return binary;
    const prior = seen.get(object);
    if (prior !== undefined) return `@${prior}`;
    const index = seen.size;
    seen.set(object, index);
    if (Object.getOwnPropertySymbols(object).length !== 0) return null;
    const prototype = Object.getPrototypeOf(object);
    if (prototype !== Object.prototype && prototype !== null && prototype !== Array.prototype) return null;
    const keys = Object.keys(object);
    const parts: string[] = [Array.isArray(object) ? 'a' : 'o', String(index)];
    for (const key of keys) {
      const descriptor = Object.getOwnPropertyDescriptor(object, key);
      if (!descriptor || !descriptor.enumerable || !('value' in descriptor)) return null;
      const child = fingerprint(descriptor.value, seen, budget, depth + 1);
      if (child === null) return null;
      parts.push(`${key}:${child}`);
    }
    return parts.join('|');
  } catch { return null; }
}

/**
 * Fingerprints documents that are checked at the same point. A field object shared by two of them (the selection
 * mask an edit leaves alone) is hashed once per check, and each document keeps its own byte and node budget.
 *
 * - `baseline`: each binary field is hashed the moment the walk reaches it, so caller code that runs later in the
 *   walk (a proxy trap) cannot make its own edit part of the baseline.
 * - `final`: the structure is walked twice and the two walks must agree, then every binary field is hashed with no
 *   caller code in between. An edit made during the first walk shows up in the second walk or in the bytes.
 */
function documentFingerprints(documents: readonly Document[], maximumBytes: number, mode: 'baseline' | 'final'): (string | null)[] {
  const hashed = new Map<ArrayBufferView, HashedView>();
  const walk = () => documents.map(document => {
    const budget: FingerprintBudget = { nodes: 0, bytes: 0, maximumBytes, views: [], ...(mode === 'baseline' ? { hashed } : {}) };
    return { structure: fingerprint(document, new Map(), budget), views: budget.views };
  });
  const walked = walk();
  if (mode === 'final') {
    const again = walk();
    if (again.some((second, index) => second.structure !== walked[index]!.structure)) return documents.map(() => null);
  }
  return walked.map(({ structure, views }) => {
    if (structure === null) return null;
    const parts: string[] = [];
    for (const entry of views) {
      let hash = entry.hash;
      if (hash === undefined) {
        let prior = hashed.get(entry.view);
        if (!prior) { prior = { length: entry.length, hash: hashBinaryView(entry) }; hashed.set(entry.view, prior); }
        hash = prior.length === entry.length ? prior.hash : null;
      }
      if (hash === null) return null;
      parts.push(hash);
    }
    return `${parts.length}:${parts.join(',')}|${structure}`;
  });
}

function safeBuildResult<TReceipt extends object, TRejection extends string>(value: unknown, rejectionCodes: readonly TRejection[]): ExactAgentDocumentBuildResult<TReceipt, TRejection> | null {
  try {
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getOwnPropertySymbols(value).length !== 0) return null;
    const keys = Object.keys(value); const ok = Object.getOwnPropertyDescriptor(value, 'ok');
    if (!ok || !('value' in ok) || typeof ok.value !== 'boolean') return null;
    if (ok.value === false) {
      const code = Object.getOwnPropertyDescriptor(value, 'code');
      return keys.length === 2 && !!code && 'value' in code && typeof code.value === 'string' && rejectionCodes.includes(code.value as TRejection) ? { ok: false, code: code.value as TRejection } : null;
    }
    const after = Object.getOwnPropertyDescriptor(value, 'after'); const receipt = Object.getOwnPropertyDescriptor(value, 'receipt');
    if (keys.length !== 3 || !after || !receipt || !('value' in after) || !('value' in receipt)) return null;
    if (!after.value || typeof after.value !== 'object' || Array.isArray(after.value)) return null;
    // A thenable builder/output is asynchronous work disguised as a synchronous plan.
    if (Object.getOwnPropertyDescriptor(value, 'then') || Object.getOwnPropertyDescriptor(after.value, 'then')) return null;
    return { ok: true, after: after.value as Document, receipt: receipt.value as TReceipt };
  } catch { return null; }
}

function inertReceipt<TReceipt extends object>(receipt: TReceipt, before: Document, after: Document): Readonly<TReceipt> | null {
  const clone = (value: unknown, seen = new Map<object, unknown>()): unknown => {
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (!value || typeof value !== 'object' || value === before || value === after) throw new Error('unsafe receipt');
    const object = value as object;
    if (seen.has(object)) throw new Error('cyclic receipt');
    if (Object.getOwnPropertySymbols(object).length !== 0) throw new Error('unsafe receipt');
    const prototype = Object.getPrototypeOf(object);
    if (prototype !== Object.prototype && prototype !== null && prototype !== Array.prototype) throw new Error('unsafe receipt');
    const copy: Record<string, unknown> | unknown[] = Array.isArray(object) ? [] : Object.create(null) as Record<string, unknown>;
    seen.set(object, copy);
    for (const key of Object.keys(object)) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') throw new Error('unsafe receipt');
      const descriptor = Object.getOwnPropertyDescriptor(object, key);
      if (!descriptor || !descriptor.enumerable || !('value' in descriptor)) throw new Error('unsafe receipt');
      (copy as Record<string, unknown>)[key] = clone(descriptor.value, seen);
    }
    return Object.freeze(copy);
  };
  try {
    if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt)) return null;
    return clone(receipt) as Readonly<TReceipt>;
  } catch { return null; }
}

function publicationMayHaveOccurred(before: Document, historyBefore: ReturnType<typeof useEditorStore.getState>['history']): boolean {
  try {
    const state = useEditorStore.getState();
    return state.document !== before || state.history !== historyBefore;
  } catch { return true; }
}

/**
 * Runs one pure synchronous plan under the automation lock and grants a receipt
 * only after the exact local document/history witness proves publication.
 */
export async function executeExactAgentDocumentCommand<TReceipt extends object, TRejection extends string = 'plan-rejected'>(
  options: ExecuteExactAgentDocumentCommandOptions<TReceipt, TRejection> & { readonly rejectionCodes?: readonly TRejection[] },
): Promise<ExactAgentDocumentCommandResult<TReceipt, TRejection>> {
  if (!active(options)) return result('cancelled');
  if (options.resourceMemoryBytes !== undefined && (!Number.isSafeInteger(options.resourceMemoryBytes) || options.resourceMemoryBytes < 0)) return result('plan-rejected');
  if ((options.resourceMemoryBytes !== undefined || options.resourceDisposeRetainedData !== undefined) && (!options.resourceRedo || !options.resourceUndo)) return result('plan-rejected');
  if (options.resourceReplayRecovery && (!options.resourceRedo || !options.resourceUndo || !options.isolationToken)) return result('plan-rejected');
  let observed: Document | null;
  try { observed = useEditorStore.getState().document; } catch { return result('commit-failed'); }
  if (!observed) return result('document-missing');
  if (observed !== options.expectedDocument) return result('document-changed');
  try {
    if (options.executionAuthority?.kind === 'automation-execution-already-exclusive-v1') {
      return await executeExactAgentDocumentCommandWhileExclusive(options);
    }
    return await (options.gate ?? automationExecutionGate).runExclusive(() => executeExactAgentDocumentCommandWhileExclusive(options), { signal: options.signal });
  } catch (error) {
    if (!active(options) || abortError(error)) return result('cancelled');
    return error instanceof AutomationExecutionUnavailableError ? result('lock-unavailable') : result('commit-failed');
  }
}

/** @internal Call only while the supplied automation execution gate is exclusively held. */
async function executeExactAgentDocumentCommandWhileExclusive<TReceipt extends object, TRejection extends string = 'plan-rejected'>(
  options: ExecuteExactAgentDocumentCommandOptions<TReceipt, TRejection> & { readonly rejectionCodes?: readonly TRejection[] },
): Promise<ExactAgentDocumentCommandResult<TReceipt, TRejection>> {
  if (!active(options)) return result('cancelled');
  const maximumBytes = options.maximumFingerprintBytes ?? EXACT_AGENT_DOCUMENT_FINGERPRINT_MAX_BYTES;
  if (!Number.isSafeInteger(maximumBytes) || maximumBytes < 0) return result('plan-rejected');
  let before: Document | null;
  try { before = useEditorStore.getState().document; } catch { return result('commit-failed'); }
  if (!before) return result('document-missing');
  if (before !== options.expectedDocument) return result('document-changed');
  let historyBefore: ReturnType<typeof useEditorStore.getState>['history'];
  try { historyBefore = useEditorStore.getState().history; } catch { return result('commit-failed'); }
  const [beforeFingerprint] = documentFingerprints([before], maximumBytes, 'baseline');
  if (!beforeFingerprint) return result('plan-rejected');
  const rejectionCodes = options.rejectionCodes ?? (['plan-rejected'] as unknown as readonly TRejection[]);
  let plan: ExactAgentDocumentBuildResult<TReceipt, TRejection> | null;
  try { plan = safeBuildResult<TReceipt, TRejection>(options.build(before), rejectionCodes); } catch { return result('plan-rejected'); }
  // The builder has returned: `before` is re-checked and the proposed document's baseline taken at this one point.
  const proposed = plan?.ok && plan.after !== before ? plan.after : null;
  const [beforeRechecked, proposedFingerprint] = documentFingerprints(proposed ? [before, proposed] : [before], maximumBytes, 'baseline');
  if (beforeRechecked !== beforeFingerprint) return result('plan-rejected');
  try {
    const state = useEditorStore.getState();
    if (state.document !== before || state.history !== historyBefore) return result('document-changed');
  } catch { return result('commit-failed'); }
  if (!plan) return result('plan-rejected');
  if (!plan.ok) return result(plan.code);
  if (plan.after === before) return result('no-op');
  const afterFingerprint = proposedFingerprint;
  if (!afterFingerprint) return result('plan-rejected');
  if (!(options.validateAfter ?? isCanonicalAgentDocumentAfter)(before, plan.after)) return result('plan-rejected');
  if (options.historyRecipeMintWitness && !bindHistoryRecipeMintWitnessPlanV1(options.historyRecipeMintWitness, before, plan.after)) return result('plan-rejected');
  const receipt = inertReceipt(plan.receipt, before, plan.after);
  if (!receipt) return result('plan-rejected');
  let entered = false; let closed = false; let reentered = false;
  let observedOutcome: ExactAgentDocumentCommandResult<TReceipt, TRejection> | null = null;
  const publishNative = (): ExactAgentDocumentCommandResult<TReceipt, TRejection> => {
    if (!active(options)) return result('cancelled');
    // Every injected validator/predicate has returned. Re-read authoritative model
    // and history state without another caller callback before the one publication.
    if (reentered) return result('commit-failed');
    const finalState = useEditorStore.getState();
    if (finalState.document !== before || finalState.history !== historyBefore) return result('document-changed');
    const [beforeFinal, afterFinal] = documentFingerprints([before, plan.after], maximumBytes, 'final');
    if (beforeFinal !== beforeFingerprint || afterFinal !== afterFingerprint) return result('plan-rejected');
    try {
      const mutationOptions = options.isolationToken || options.historyRecipeMintWitness || options.maskOrigin || options.resourceDisposeRetainedData || options.resourceReplayRecovery
        ? {
          ...(options.isolationToken ? { isolationToken: options.isolationToken } : {}),
          ...(options.resourceDisposeRetainedData ? { disposeRetainedSnapshots: options.resourceDisposeRetainedData } : {}),
          ...(options.resourceReplayRecovery ? { resourceReplayRecovery: options.resourceReplayRecovery } : {}),
          ...(options.historyRecipeMintWitness ? {
            recipeMintWitness: options.historyRecipeMintWitness,
          } : {}),
          ...(options.maskOrigin ? { maskOrigin: options.maskOrigin } : {}),
        }
        : undefined;
      const witness = options.resourceRedo && options.resourceUndo
        ? useEditorStore.getState().commitCompletedDocumentResourceCommand(options.label, before, plan.after, options.resourceRedo, options.resourceUndo, undefined, options.resourceMemoryBytes, mutationOptions)
        : useEditorStore.getState().commitDocumentChange(options.label, before, plan.after, mutationOptions);
      const state = useEditorStore.getState();
      if (!isExactAgentCommitWitnessV1({ witness, before, after: plan.after, published: state.document, historyBefore, historyAfter: state.history, label: options.label })) {
        return result(publicationMayHaveOccurred(before, historyBefore) ? 'commit-state-uncertain' : 'commit-failed');
      }
      if (!state.document) return result('commit-state-uncertain');
      try {
        options.onExactPublication?.(Object.freeze({ before, after: plan.after, published: state.document, historyBefore, historyAfter: state.history, label: options.label }));
      } catch {
        // Publication has already been proven. A presentation observer cannot
        // retroactively turn that fact into a failed command.
      }
      return result('committed', receipt as TReceipt);
    } catch {
      return result(publicationMayHaveOccurred(before, historyBefore) ? 'commit-state-uncertain' : 'commit-failed');
    }
  };
  const publishOnce = (): ExactAgentDocumentCommandResult<TReceipt, TRejection> => {
    if (closed || entered) { if (entered) reentered = true; return result('commit-failed'); }
    entered = true; // Before predicates: a reentrant callback cannot enter the command twice.
    try { observedOutcome = publishNative(); }
    catch { observedOutcome = result(publicationMayHaveOccurred(before, historyBefore) ? 'commit-state-uncertain' : 'commit-failed'); }
    return observedOutcome;
  };
  if (!options.withPublication) return publishOnce();
  try {
    const returned: unknown = options.withPublication(publishOnce);
    // A wrapper that returns a non-thenable has already finished. Close synchronously, before
    // yielding to any microtask it queued: awaiting a plain value still runs that queued action
    // first, and a wrapper which returned without publishing must not publish afterwards.
    if (typeof (returned as { then?: unknown } | null | undefined)?.then === 'function') await returned;
  } catch { /* An external transaction failure cannot erase an observed native publication. */ }
  finally { closed = true; }
  return observedOutcome ?? result('commit-failed');
}
