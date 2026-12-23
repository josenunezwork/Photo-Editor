/**
 * Which taught steps changed a result's pixels, each named by the digest its run's saved plan gives it. Pure, and read
 * through structural shapes as the adapter does: nothing here is imported from a file under the look digest guard.
 */
import type { Sha256Hex } from '@/lib/automation/core/digest';
import { isRecordHash, isRecordText } from './recordPrimitives';
import { MAX_ACTED_STEPS, type ActedStepV1, type ResultEvidenceV1 } from './resultEvidence';

/** The parts of a step the look's saved version binds (`GeneralImageMethodCapabilityBinding`) that the record reads. */
export interface LookStepLike {
  readonly capabilityId: string;
  readonly outputKind: string;
  readonly contentDigest: Sha256Hex;
}

/** The part of a stored run item read here: the receipt of the result it holds. */
export interface ReceiptItemLike {
  readonly ordinal: number;
  readonly methodResult?: { readonly executionJson: string };
}

export interface StoredReceiptLike {
  readonly appliedCapabilities?: unknown;
  readonly outputPixelDigest?: unknown;
  readonly failures?: unknown;
}

/** Steps that read the photo and can only hold its result back. The runner marks one that passed `acted` all the same. */
const CHECKING_KINDS: ReadonlySet<unknown> = new Set(['verdict', 'measurement']);

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> => !!value && typeof value === 'object' && !Array.isArray(value);

/**
 * The ids in a receipt's `appliedCapabilities` whose step changed the picture: not a check, and not a mask that removed
 * nothing (`acted: false`). An entry that does not say, as an older receipt's, counts as a change.
 */
export function changingStepIds(applied: unknown): readonly string[] {
  if (!Array.isArray(applied)) return [];
  return [...new Set(applied.flatMap(entry =>
    isObject(entry) && typeof entry.capabilityId === 'string' && entry.acted !== false && !CHECKING_KINDS.has(entry.outputKind) ? [entry.capabilityId] : []))];
}

/** The steps a parsed saved look version (`GeneralImageMethodVersion`) binds; none for a look without taught steps. */
export function lookStepsOf(version: unknown): readonly LookStepLike[] {
  const artifact = isObject(version) && isObject(version.definition) ? version.definition.artifact : null;
  const bound = isObject(artifact) ? artifact.capabilities : null;
  return Array.isArray(bound) ? bound.filter((step): step is LookStepLike =>
    isObject(step) && isRecordText(step.capabilityId) && typeof step.outputKind === 'string' && isRecordHash(step.contentDigest)) : [];
}

const digestIn = (steps: readonly LookStepLike[], stepId: string): Sha256Hex | null =>
  steps.find(step => step.capabilityId === stepId)?.contentDigest ?? null;

/** What a new evidence row stores. A step `steps` does not name gets a null digest, which "Keep N" never takes. */
export function actedStepsOf(applied: unknown, steps: readonly LookStepLike[]): ActedStepV1[] {
  return changingStepIds(applied).filter(id => isRecordText(id)).slice(0, MAX_ACTED_STEPS)
    .map(stepId => ({ stepId, stepDigest: digestIn(steps, stepId) }));
}

export function storedReceiptOf(item: ReceiptItemLike): StoredReceiptLike | null {
  const json = item.methodResult?.executionJson;
  if (!json) return null;
  try {
    const receipt: unknown = JSON.parse(json);
    return receipt && typeof receipt === 'object' ? receipt : null;
  } catch { return null; /* An unreadable receipt names nothing. */ }
}

const lacksDigest = (row: ResultEvidenceV1): boolean => row.actedSteps.some(step => step.stepDigest === null);
/** Whether any row was written before step digests were, so `withStepDigests` has something to fill in. */
export const lackStepDigests = (rows: readonly ResultEvidenceV1[]): boolean => rows.some(lacksDigest);

/**
 * One run's rows as they would be written now. Rows from before step digests were recorded name every step that ran,
 * checks included, with a null digest; the digest comes from the run's own saved plan (`steps`) and whether a mask
 * removed anything from the item's receipt. The full-size row follows its draft: finishing a draft at full size runs
 * no step again. A mask nothing vouches for (another picture is stored now, or the item is gone) keeps its null
 * digest, so its result is still opened to be kept and no look at it counts for the step. In memory only: a stored row is
 * written once and never rewritten.
 */
export function withStepDigests(rows: readonly ResultEvidenceV1[], steps: readonly LookStepLike[], items: readonly ReceiptItemLike[]): readonly ResultEvidenceV1[] {
  if (!lackStepDigests(rows)) return rows;
  const wanted = new Set(rows.flatMap(row => (row.ordinal !== null && lacksDigest(row) ? [row.ordinal] : [])));
  const drafts = new Map(rows.flatMap(row => (row.stage === 'draft' && row.ordinal !== null ? [[row.ordinal, row.outputDigest] as const] : [])));
  const changed = new Map<number, ReadonlySet<string>>();
  for (const item of items) {
    if (!wanted.has(item.ordinal)) continue;
    const receipt = storedReceiptOf(item);
    const draft = drafts.get(item.ordinal);
    if (receipt && draft && receipt.outputPixelDigest === draft) changed.set(item.ordinal, new Set(changingStepIds(receipt.appliedCapabilities)));
  }
  return rows.map(row => {
    if (!lacksDigest(row)) return row;
    const known = row.ordinal === null ? undefined : changed.get(row.ordinal);
    const actedSteps = row.actedSteps.flatMap((step): readonly ActedStepV1[] => {
      if (step.stepDigest !== null) return [step];
      const bound = steps.find(entry => entry.capabilityId === step.stepId);
      if (bound && CHECKING_KINDS.has(bound.outputKind)) return [];
      if (!bound || !known) return [step];
      return known.has(step.stepId) ? [{ stepId: step.stepId, stepDigest: bound.contentDigest }] : [];
    });
    return { ...row, resultClass: actedSteps.length > 0 ? row.resultClass : 'computed', actedSteps };
  });
}
