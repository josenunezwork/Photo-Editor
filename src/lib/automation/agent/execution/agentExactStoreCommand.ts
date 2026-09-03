import type { Document } from '@/model/Document';
import { useEditorStore, type DocumentIsolationToken } from '@/state/editorStore';
import { bindHistoryRecipeMintWitnessPlanV1, type HistoryRecipeMintWitnessV1 } from '@/lib/automation/recipe/historyRecipeMintWitness';
import { normalizeLayerClipping, normalizeLayerParentage } from '@/model/LayerClipping';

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
  /**
   * Trusted local-only notification. It runs synchronously only after the
   * exact document/history witness proves publication, before this command
   * returns to any async successor or digest work. It is never provider data.
   */
  readonly onExactPublication?: (publication: ExactAgentPublication) => void;
  /** Exact local step retained with the command for the operator-only history recorder. */
  readonly historyRecipeMintWitness?: HistoryRecipeMintWitnessV1;
}

function frozen<T extends object>(value: T): Readonly<T> {
  return Object.freeze(Object.assign(Object.create(null), value)) as Readonly<T>;
}

function result<TReceipt extends object, TRejection extends string = never>(code: ExactAgentDocumentCommandCode | TRejection, receipt?: TReceipt): ExactAgentDocumentCommandResult<TReceipt, TRejection> {
  return frozen({ code, ...(receipt ? { receipt } : {}) });
}

function active<TReceipt extends object, TRejection extends string>(options: ExecuteExactAgentDocumentCommandOptions<TReceipt, TRejection>): boolean {
  try { return options.signal?.aborted !== true && options.assertActive?.() !== false; } catch { return false; }
}

function abortError(error: unknown): boolean {
  try { return error instanceof Error && error.name === 'AbortError'; } catch { return false; }
}

/** Only built-in, non-shared numeric view prototypes are admitted into document fingerprints. */
const MAX_FINGERPRINT_NODES = 10_000;
// 4K selection masks are ~64 MiB of Float32 data. The streaming hash keeps
// memory constant while preserving a practical model-only command envelope.
const MAX_FINGERPRINT_BYTES = 64 * 1024 * 1024;
const MAX_FINGERPRINT_DEPTH = 128;
interface FingerprintBudget { nodes: number; bytes: number; }
function binaryViewKind(value: object): string | null | undefined {
  try {
    const prototype = Object.getPrototypeOf(value);
    const kinds: readonly [object, string][] = [
      [Uint8Array.prototype, 'u8'], [Uint8ClampedArray.prototype, 'u8c'], [Int8Array.prototype, 'i8'],
      [Uint16Array.prototype, 'u16'], [Int16Array.prototype, 'i16'], [Uint32Array.prototype, 'u32'],
      [Int32Array.prototype, 'i32'], [Float32Array.prototype, 'f32'], [Float64Array.prototype, 'f64'],
      [BigInt64Array.prototype, 'bi64'], [BigUint64Array.prototype, 'bu64'], [DataView.prototype, 'dv'],
    ];
    const kind = kinds.find(([candidate]) => candidate === prototype)?.[1];
    if (!kind) return undefined;
    const view = value as ArrayBufferView;
    const buffer = view.buffer;
    return Object.getPrototypeOf(buffer) === ArrayBuffer.prototype && Number.isSafeInteger(view.byteOffset) && Number.isSafeInteger(view.byteLength) ? kind : null;
  } catch { return null; }
}
function binaryViewFingerprint(value: object, budget: FingerprintBudget): string | null | undefined {
  try {
    const kind = binaryViewKind(value);
    if (!kind) return kind;
    const view = value as ArrayBufferView;
    const buffer = view.buffer;
    const bytes = new Uint8Array(buffer, view.byteOffset, view.byteLength);
    budget.bytes += bytes.length;
    if (budget.bytes > MAX_FINGERPRINT_BYTES) return null;
    // Two independent 32-bit rolling hashes keep the fingerprint fixed-size;
    // the budget bounds CPU work without allocating a byte-derived string.
    let first = 0x811c9dc5; let second = 0x9e3779b9;
    for (const byte of bytes) { first = Math.imul(first ^ byte, 0x01000193); second = Math.imul(second ^ byte, 0x85ebca6b); }
    return `${kind}:${bytes.length}:${first >>> 0}:${second >>> 0}`;
  } catch { return null; }
}

/**
 * A descriptor-only fingerprint catches builders that mutate the current document.
 * It deliberately never evaluates a getter, so hostile proxy/getter input fails closed.
 */
function fingerprint(value: unknown, seen = new Map<object, number>(), budget: FingerprintBudget = { nodes: 0, bytes: 0 }, depth = 0): string | null {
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

function isCanonicalAfter(before: Document, after: Document): boolean {
  try {
    if (after.id !== before.id || after.revision !== before.revision || after.width !== before.width || after.height !== before.height || after.dpi !== before.dpi) return false;
    if (!Number.isSafeInteger(after.width) || !Number.isSafeInteger(after.height) || after.width <= 0 || after.height <= 0 || !Number.isFinite(after.dpi) || after.dpi <= 0) return false;
    if (!Array.isArray(after.layers) || !Array.isArray(after.guides) || (after.embeddedColorProfile !== null && binaryViewKind(after.embeddedColorProfile) !== 'u8')) return false;
    if (after.selection !== null) {
      const selection = after.selection;
      if (!selection || selection.width !== after.width || selection.height !== after.height || selection.data.length !== after.width * after.height || binaryViewKind(selection.data) !== 'f32') return false;
    }
    const ids = new Set<string>();
    for (const layer of after.layers) {
      if (!layer || typeof layer.id !== 'string' || layer.id.length === 0 || ids.has(layer.id) || !['raster', 'group', 'adjustment'].includes(layer.type)) return false;
      ids.add(layer.id);
    }
    if (after.activeLayerId !== null && (!ids.has(after.activeLayerId) || typeof after.activeLayerId !== 'string')) return false;
    const parentNormalized = normalizeLayerParentage(after.layers);
    const clippingNormalized = normalizeLayerClipping(parentNormalized);
    return clippingNormalized.length === after.layers.length && clippingNormalized.every((layer, index) => layer === after.layers[index]);
  } catch { return false; }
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
  let observed: Document | null;
  try { observed = useEditorStore.getState().document; } catch { return result('commit-failed'); }
  if (!observed) return result('document-missing');
  if (observed !== options.expectedDocument) return result('document-changed');
  try {
    if (options.executionAuthority?.kind === 'automation-execution-already-exclusive-v1') {
      return executeExactAgentDocumentCommandWhileExclusive(options);
    }
    return await (options.gate ?? automationExecutionGate).runExclusive(() => executeExactAgentDocumentCommandWhileExclusive(options), { signal: options.signal });
  } catch (error) {
    if (!active(options) || abortError(error)) return result('cancelled');
    return error instanceof AutomationExecutionUnavailableError ? result('lock-unavailable') : result('commit-failed');
  }
}

/** @internal Call only while the supplied automation execution gate is exclusively held. */
function executeExactAgentDocumentCommandWhileExclusive<TReceipt extends object, TRejection extends string = 'plan-rejected'>(
  options: ExecuteExactAgentDocumentCommandOptions<TReceipt, TRejection> & { readonly rejectionCodes?: readonly TRejection[] },
): ExactAgentDocumentCommandResult<TReceipt, TRejection> {
  if (!active(options)) return result('cancelled');
  let before: Document | null;
  try { before = useEditorStore.getState().document; } catch { return result('commit-failed'); }
  if (!before) return result('document-missing');
  if (before !== options.expectedDocument) return result('document-changed');
  let historyBefore: ReturnType<typeof useEditorStore.getState>['history'];
  try { historyBefore = useEditorStore.getState().history; } catch { return result('commit-failed'); }
  const beforeFingerprint = fingerprint(before);
  if (beforeFingerprint === null) return result('plan-rejected');
  const rejectionCodes = options.rejectionCodes ?? (['plan-rejected'] as unknown as readonly TRejection[]);
  let plan: ExactAgentDocumentBuildResult<TReceipt, TRejection> | null;
  try { plan = safeBuildResult<TReceipt, TRejection>(options.build(before), rejectionCodes); } catch { return result('plan-rejected'); }
  if (fingerprint(before) !== beforeFingerprint) return result('plan-rejected');
  try {
    const state = useEditorStore.getState();
    if (state.document !== before || state.history !== historyBefore) return result('document-changed');
  } catch { return result('commit-failed'); }
  if (!plan) return result('plan-rejected');
  if (!plan.ok) return result(plan.code);
  if (plan.after === before) return result('no-op');
  if (!(options.validateAfter ?? isCanonicalAfter)(before, plan.after)) return result('plan-rejected');
  if (options.historyRecipeMintWitness && !bindHistoryRecipeMintWitnessPlanV1(options.historyRecipeMintWitness, before, plan.after)) return result('plan-rejected');
  const receipt = inertReceipt(plan.receipt, before, plan.after);
  if (!receipt) return result('plan-rejected');
  if (!active(options)) return result('cancelled');
  try {
    const mutationOptions = options.isolationToken || options.historyRecipeMintWitness
      ? {
        ...(options.isolationToken ? { isolationToken: options.isolationToken } : {}),
        ...(options.historyRecipeMintWitness ? {
          recipeMintWitness: options.historyRecipeMintWitness,
        } : {}),
      }
      : undefined;
    const witness = options.resourceRedo && options.resourceUndo
      ? useEditorStore.getState().commitCompletedDocumentResourceCommand(options.label, before, plan.after, options.resourceRedo, options.resourceUndo, undefined, undefined, mutationOptions)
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
}
