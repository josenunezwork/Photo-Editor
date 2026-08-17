import type { AutomationRecipeStep } from './recipes';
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
  readonly before: Document;
  readonly revisionBefore: number;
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

/** Only exact local executors call this after parsing their closed input. */
function producerAllowsStep(producer: HistoryRecipeMintProducerV1, step: AutomationRecipeStep): boolean {
  return (producer === 'agent-add-effect' || producer === 'minted-recipe-replay') && step.type === 'minted-effect-add'
    || (producer === 'agent-add-adjustment' || producer === 'minted-recipe-replay') && step.type === 'minted-adjustment-add'
    || (producer === 'agent-layer-properties' || producer === 'minted-recipe-replay') && step.type === 'minted-layer-property'
    || producer === 'agent-add-text' && step.type === 'add-text-layer'
    || producer === 'agent-resize-canvas' && step.type === 'resize-canvas'
    || producer === 'agent-portable-look' && step.type === 'apply-look-preset';
}

/** Closed executor-only capability factory. Provider/import paths never receive this symbol-backed proof. */
export function createExactHistoryRecipeMintWitnessV1(
  step: AutomationRecipeStep,
  lineage: HistoryRecipeMintLineageV1,
  before: Document,
): HistoryRecipeMintWitnessV1 {
  if (!producerAllowsStep(lineage.producer, step)) throw new Error('History recipe witness producer cannot mint this step type.');
  const witness = Object.freeze({ [WITNESS]: true }) as HistoryRecipeMintWitnessV1;
  records.set(witness, { step: deepFreeze(clone(step)), lineage: deepFreeze(clone(lineage)), before, revisionBefore: before.revision, consumedBy: null });
  return witness;
}

/** Single-use commit proof, bound to the exact predecessor/successor and retained command identity. */
export function consumeHistoryRecipeMintWitnessV1(witness: HistoryRecipeMintWitnessV1, before: Document, after: Document, command: Command): HistoryRecipeMintWitnessV1 | null {
  const record = records.get(witness);
  if (!record || record.consumedBy || record.before !== before || record.revisionBefore !== before.revision || after.revision !== before.revision + 1) return null;
  record.consumedBy = command;
  return witness;
}

export function readHistoryRecipeMintWitnessV1(witness: unknown): Pick<HistoryRecipeMintWitnessRecord, 'step' | 'lineage'> | null {
  if (!witness || typeof witness !== 'object') return null;
  const record = records.get(witness);
  return record?.consumedBy ? deepFreeze({ step: clone(record.step), lineage: deepFreeze(clone(record.lineage)) }) : null;
}
