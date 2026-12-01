import type { AutomationRecipeStep } from './recipeTypes';
import type { Document } from '@/model/Document';
import type { Command } from '@/state/history';

const WITNESS = Symbol('operator-history-recipe-mint-witness');
const records = new WeakMap<object, HistoryRecipeMintWitnessRecord>();

export type HistoryRecipeMintProducerV1 =
  | 'agent-add-effect'
  | 'agent-add-adjustment'
  | 'agent-layer-properties'
  | 'agent-add-text'
  | 'agent-resize-canvas'
  | 'agent-portable-look'
  | 'minted-recipe-replay'
  | 'operator-add-adjustment'
  | 'operator-add-effect'
  | 'operator-layer-properties';

export interface HistoryRecipeMintLineageV1 {
  readonly parentRecipeDigest: string | null;
  readonly parentRecipeId: string | null;
  readonly producer: HistoryRecipeMintProducerV1;
  readonly stepIndex: number | null;
  /** Local-only node identity used to retain the final value in a tuning run. */
  readonly supersedesKey: string | null;
}

type HistoryRecipeMintLineageInputV1 = Omit<HistoryRecipeMintLineageV1, 'supersedesKey'> & {
  readonly supersedesKey?: string | null;
};

interface HistoryRecipeMintWitnessRecord {
  readonly lineage: HistoryRecipeMintLineageV1;
  readonly step: AutomationRecipeStep;
  readonly before: Document;
  readonly revisionBefore: number;
  plannedAfter: Document | null;
  successor: Document | null;
  consumedBy: Command | null;
}

/** Opaque branded local proof. Its values are held in a module-private WeakMap. */
export interface HistoryRecipeMintWitnessV1 {
  readonly [WITNESS]: true;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.freeze(value);
    Object.values(value as Record<string, unknown>).forEach(deepFreeze);
  }
  return value;
}

function cloneLineage(lineage: HistoryRecipeMintLineageV1): HistoryRecipeMintLineageV1 {
  const cloned = clone({
    parentRecipeDigest: lineage.parentRecipeDigest,
    parentRecipeId: lineage.parentRecipeId,
    producer: lineage.producer,
    stepIndex: lineage.stepIndex,
  }) as HistoryRecipeMintLineageV1;
  // Supersession is recorder-local coordination metadata, not serialized
  // recipe lineage. Keeping it non-enumerable also preserves the exact legacy
  // lineage shape for every existing agent producer whose key is null.
  Object.defineProperty(cloned, 'supersedesKey', {
    configurable: false,
    enumerable: false,
    value: lineage.supersedesKey,
    writable: false,
  });
  return deepFreeze(cloned);
}

/** Only exact local executors call this after parsing their closed input. */
function producerAllowsStep(producer: HistoryRecipeMintProducerV1, step: AutomationRecipeStep): boolean {
  return (producer === 'agent-add-effect' || producer === 'minted-recipe-replay') && step.type === 'minted-effect-add'
    || (producer === 'agent-add-adjustment' || producer === 'minted-recipe-replay') && step.type === 'minted-adjustment-add'
    || (producer === 'agent-layer-properties' || producer === 'minted-recipe-replay') && step.type === 'minted-layer-property'
    || producer === 'operator-add-effect' && step.type === 'minted-effect-add'
    || producer === 'operator-add-adjustment' && step.type === 'minted-adjustment-add'
    || producer === 'operator-layer-properties' && step.type === 'minted-layer-property'
    || producer === 'agent-add-text' && step.type === 'add-text-layer'
    || producer === 'agent-resize-canvas' && step.type === 'resize-canvas'
    || producer === 'agent-portable-look' && step.type === 'apply-look-preset' && step.snapshot !== undefined && step.snapshotDigest !== undefined;
}

/** Closed executor-only capability factory. Provider/import paths never receive this symbol-backed proof. */
export function createExactHistoryRecipeMintWitnessV1(
  step: AutomationRecipeStep,
  lineage: HistoryRecipeMintLineageInputV1,
  before: Document,
): HistoryRecipeMintWitnessV1 {
  if (!producerAllowsStep(lineage.producer, step)) throw new Error('History recipe witness producer cannot mint this step type.');
  const witness = Object.freeze({ [WITNESS]: true }) as HistoryRecipeMintWitnessV1;
  const exactLineage: HistoryRecipeMintLineageV1 = { ...lineage, supersedesKey: lineage.supersedesKey ?? null };
  records.set(witness, { step: deepFreeze(clone(step)), lineage: cloneLineage(exactLineage), before, revisionBefore: before.revision, plannedAfter: null, successor: null, consumedBy: null });
  return witness;
}

/** Binds an opaque local witness to the exact pure plan object before it crosses
 * into the store. This is intentionally identity based: re-inference from a
 * subset of user-visible fields cannot prove a compound successor. */
export function bindHistoryRecipeMintWitnessPlanV1(witness: HistoryRecipeMintWitnessV1, before: Document, after: Document): HistoryRecipeMintWitnessV1 | null {
  const record = records.get(witness);
  if (!record || record.consumedBy || record.plannedAfter || record.before !== before || after === before) return null;
  record.plannedAfter = after;
  return witness;
}

function sameModelValue(left: unknown, right: unknown, depth = 0): boolean {
  // Immutable document updates share all untouched fields, including selection data.
  if (Object.is(left, right)) return true;
  if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object') return false;
  if (depth > 256) return false;

  const prototype: unknown = Object.getPrototypeOf(left);
  if (prototype !== Object.getPrototypeOf(right)) return false;

  // Compare copied binary views without allocating a property or string per pixel.
  if (ArrayBuffer.isView(left) || ArrayBuffer.isView(right)) {
    if (!ArrayBuffer.isView(left) || !ArrayBuffer.isView(right) || left.byteLength !== right.byteLength) return false;
    const leftBytes = new Uint8Array(left.buffer, left.byteOffset, left.byteLength);
    const rightBytes = new Uint8Array(right.buffer, right.byteOffset, right.byteLength);
    for (let index = 0; index < leftBytes.length; index += 1) {
      if (leftBytes[index] !== rightBytes[index]) return false;
    }
    return true;
  }

  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
  } else if (prototype !== Object.prototype && prototype !== null) {
    // Opaque model values such as embedded source Blobs require shared identity.
    return false;
  }

  const leftFields = left as Record<string, unknown>;
  const rightFields = right as Record<string, unknown>;
  // The store owns the top-level revision. Treat missing optional fields like undefined.
  const comparable = (key: string, value: unknown) => value !== undefined && (depth !== 0 || key !== 'revision');
  const leftKeys = Object.keys(leftFields).filter(key => comparable(key, leftFields[key]));
  const rightKeys = Object.keys(rightFields).filter(key => comparable(key, rightFields[key]));
  return leftKeys.length === rightKeys.length && leftKeys.every(key =>
    Object.prototype.propertyIsEnumerable.call(rightFields, key) && sameModelValue(leftFields[key], rightFields[key], depth + 1));
}

function committedSuccessorMatchesPlan(plan: Document, committed: Document): boolean {
  try {
    return sameModelValue(plan, committed);
  } catch { return false; }
}

export function consumeHistoryRecipeMintWitnessV1(witness: HistoryRecipeMintWitnessV1, before: Document, after: Document, command: Command): HistoryRecipeMintWitnessV1 | null {
  const record = records.get(witness);
  if (!record || record.consumedBy || record.before !== before || record.revisionBefore !== before.revision || !record.plannedAfter || after.revision !== before.revision + 1 || !committedSuccessorMatchesPlan(record.plannedAfter, after)) return null;
  record.consumedBy = command;
  record.successor = after;
  return witness;
}

export function readHistoryRecipeMintWitnessV1(witness: unknown, command: Command): Pick<HistoryRecipeMintWitnessRecord, 'step' | 'lineage'> | null {
  if (!witness || typeof witness !== 'object') return null;
  const record = records.get(witness);
  return record?.consumedBy === command && command.recipeMintWitness === witness && record.successor
    ? deepFreeze({ step: clone(record.step), lineage: cloneLineage(record.lineage) }) : null;
}

/** Private native host inspection for an explicitly selected settled history
 * span. These exact document references stay local; this does not mint a
 * replay, operation, publication ticket, or serializable proof. */
export function readHistoryRecipeMintTransitionV1(witness: unknown, command: Command): Readonly<{
  before: Document;
  successor: Document;
  lineage: HistoryRecipeMintLineageV1;
  step: AutomationRecipeStep;
}> | null {
  if (!witness || typeof witness !== 'object') return null;
  const record = records.get(witness);
  if (!record || record.consumedBy !== command || command.recipeMintWitness !== witness || !record.successor
    || record.before.revision !== record.revisionBefore || record.successor.revision !== record.revisionBefore + 1) return null;
  return Object.freeze({ before: record.before, successor: record.successor,
    lineage: cloneLineage(record.lineage), step: deepFreeze(clone(record.step)) });
}
