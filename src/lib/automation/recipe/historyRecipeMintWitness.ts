import type { AutomationRecipeStep } from './recipes';

const WITNESS = Symbol('operator-history-recipe-mint-witness');
const records = new WeakMap<object, HistoryRecipeMintWitnessRecord>();

export type HistoryRecipeMintProducerV1 =
  | 'agent-add-effect'
  | 'agent-add-adjustment'
  | 'agent-layer-properties'
  | 'agent-add-text'
  | 'agent-resize-canvas'
  | 'agent-portable-look'
  | 'minted-recipe-replay';

export interface HistoryRecipeMintLineageV1 {
  readonly parentRecipeDigest: string | null;
  readonly parentRecipeId: string | null;
  readonly producer: HistoryRecipeMintProducerV1;
  readonly stepIndex: number | null;
}

interface HistoryRecipeMintWitnessRecord {
  readonly lineage: HistoryRecipeMintLineageV1;
  readonly step: AutomationRecipeStep;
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

/** Only exact local executors call this after parsing their closed input. */
export function createHistoryRecipeMintWitnessV1(
  step: AutomationRecipeStep,
  lineage: HistoryRecipeMintLineageV1,
): HistoryRecipeMintWitnessV1 {
  const witness = Object.freeze({ [WITNESS]: true }) as HistoryRecipeMintWitnessV1;
  records.set(witness, deepFreeze({ step: clone(step), lineage: deepFreeze(clone(lineage)) }));
  return witness;
}

/** Commit boundary clone: later caller mutation cannot alter retained history evidence. */
export function cloneHistoryRecipeMintWitnessV1(witness: HistoryRecipeMintWitnessV1): HistoryRecipeMintWitnessV1 | null {
  const record = records.get(witness);
  return record ? createHistoryRecipeMintWitnessV1(record.step, record.lineage) : null;
}

export function readHistoryRecipeMintWitnessV1(witness: unknown): HistoryRecipeMintWitnessRecord | null {
  if (!witness || typeof witness !== 'object') return null;
  const record = records.get(witness);
  return record ? deepFreeze({ step: clone(record.step), lineage: deepFreeze(clone(record.lineage)) }) : null;
}
