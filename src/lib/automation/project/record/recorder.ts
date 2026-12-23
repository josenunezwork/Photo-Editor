/**
 * Writes a look run's stored results into the project record (ADR 0298): one 'draft' evidence row
 * per stored result or failure, the 'full-size' row when Keep's full-size pass measured one, and the kept and undone
 * events from each photo's keep journal. Every function swallows its own errors: a record write never blocks Keep,
 * Undo or a run. Catching up twice writes nothing new.
 */
import type { ProjectAdjustmentOutcome } from '@/lib/automation/project/context/projectInference';
import type { ProjectMethodSourceHead } from '@/lib/automation/project/jobs/projectMethodTypes';
import { lookStepsOf, type LookStepLike } from './actedSteps';
import { sourceWitnessKeyFromTarget } from './photoIdentity';
import type { ProjectRecordDb } from './projectRecordDb';
import type { RecordEventV1 } from './recordEvents';
import { isRecordHash, type ProjectKeyV1 } from './recordPrimitives';
import type { BasisCodeV1, BasisLookV1 } from './resultBasis';
import type { ResultEvidenceV1 } from './resultEvidence';
import {
  lookEvidenceFrom, lookResultId, resolveLookParameters, type LookBasisFactsV1, type LookCheckLike, type LookReceiptLike,
} from './lookEvidenceAdapter';

/** One run item, in the shape of `AutomationJobItem`. */
export interface LookRunItemLike {
  readonly ordinal: number;
  readonly documentRefId: string;
  readonly methodResult?: { readonly executionJson: string; readonly sourceHead?: ProjectMethodSourceHead };
  readonly methodFailureJson?: string;
  readonly methodFailureSourceHead?: ProjectMethodSourceHead;
  readonly methodKeep?: { readonly operationId: string; readonly state: string };
}

/** One run target, in the shape of `ProjectMethodTarget`. */
export interface LookRunTargetLike {
  readonly headTileDocumentId: string | null;
  readonly revisionAtAdd: number | null;
  readonly versionCount: number;
  readonly sourceJson: string;
}

/** What the run was asked to do, read from its job by the source. */
export interface LookRunFactsV1 {
  readonly checks: readonly LookCheckLike[];
  readonly parameters: Readonly<Record<string, unknown>> | null;
  /** The taught steps the saved look binds; a result a step outside this list changed is never part of "Keep N". */
  readonly steps?: readonly LookStepLike[];
  readonly look: BasisLookV1;
  readonly code: BasisCodeV1;
  /** By ordinal. */
  readonly targets: readonly LookRunTargetLike[];
}

/** Where catch-up reads a run. Tests pass plain data; the page passes the jobs database. */
export interface LookRunSource {
  readRun(jobId: string): Promise<LookRunFactsV1 | null>;
  listItems(jobId: string): Promise<readonly LookRunItemLike[]>;
  /** One item, for a catch-up of one photo; null when the run has none at that ordinal. */
  readItem(jobId: string, ordinal: number): Promise<LookRunItemLike | null>;
  /** The photo's current replacement epoch, or null when the photo is no longer in the project. */
  replacementEpochOf(refId: string): number | null;
  /**
   * Whether the item's stored result was made from the photo as it is now. A draft row carries the photo's current
   * epoch, so a result made before the photo was replaced or edited gets no draft row.
   */
  resultIsCurrent(item: LookRunItemLike): boolean;
}

export interface CatchUpCounts { readonly wrote: number; readonly skipped: number; readonly failed: number }

export interface FullSizeResultInput {
  readonly project: ProjectKeyV1;
  readonly refId: string;
  readonly jobId: string;
  readonly ordinal: number;
  readonly receipt: LookReceiptLike;
  readonly checks: readonly LookCheckLike[];
  readonly replacementEpoch: number;
  /** The run's resolved parameters, for checks whose limit is a parameter. */
  readonly parameters?: Readonly<Record<string, unknown>> | null;
  /** The run's `LookRunFactsV1.steps`. */
  readonly steps?: readonly LookStepLike[];
  /** The review choice the full-size result was made with, when it differs from the draft's. */
  readonly override?: ProjectAdjustmentOutcome | null;
}

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> => !!value && typeof value === 'object' && !Array.isArray(value);

/**
 * Reads the run facts from a look job's stored scope (`ProjectMethodScope`). The scope was checked when the run was
 * submitted, so this reads only the fields it needs and gives null for anything else. `implementationDigest` is the
 * build's `LOCAL_METHOD_IMPLEMENTATION_DIGEST`, passed in because this folder does not import it.
 */
export function lookRunFactsFromScope(scope: {
  readonly versionJson: string; readonly proofJson: string; readonly targets: readonly LookRunTargetLike[];
}, implementationDigest: string): LookRunFactsV1 | null {
  try {
    const version: unknown = JSON.parse(scope.versionJson);
    const proof: unknown = JSON.parse(scope.proofJson);
    if (!isObject(version) || !isObject(proof) || !isObject(version.definition) || !isObject(version.definition.artifact)) return null;
    const { methodId, contentDigest, definition } = version;
    const checks = (definition.artifact as Readonly<Record<string, unknown>>).checks;
    const declared = definition.parameters;
    if (typeof methodId !== 'string' || !isRecordHash(contentDigest) || !Array.isArray(checks) || !Array.isArray(declared)
      || !isRecordHash(proof.invocationDigest) || !isRecordHash(proof.catalogDigest) || !isRecordHash(implementationDigest)
      || (proof.parameters !== undefined && !isObject(proof.parameters))) return null;
    return {
      checks: checks.filter((c): c is LookCheckLike => isObject(c) && typeof c.metric === 'string'),
      parameters: resolveLookParameters(declared.filter(isObject).filter((p): p is { name: string; default: unknown } => typeof p.name === 'string'),
        proof.parameters as Readonly<Record<string, unknown>> | undefined),
      steps: lookStepsOf(version),
      look: { lookMethodId: methodId, lookContentDigest: contentDigest, invocationDigest: proof.invocationDigest },
      code: { implementationDigest, catalogDigest: proof.catalogDigest },
      targets: scope.targets,
    };
  } catch { return null; }
}

/** Catch-up works through a run in slices this size and yields between them, so a long run never holds the page. */
export const CATCH_UP_SLICE = 50;
const NO_SET_INPUTS = { photoSetDigest: null, markSetDigest: null, setSummaryDigest: null } as const;

const yieldToPage = (): Promise<void> => new Promise(resolve => { setTimeout(resolve, 0); });

/**
 * One queue per record handle. "Once" is a read of the photo's events followed by an append in its own transaction,
 * so two writers that overlap would both see an event missing and both add it. Every write in this file waits its turn.
 */
const queues = new WeakMap<ProjectRecordDb, Promise<unknown>>();
function inTurn<T>(db: ProjectRecordDb, work: () => Promise<T>): Promise<T> {
  const next = (queues.get(db) ?? Promise.resolve()).then(work, work);
  queues.set(db, next.catch(() => undefined));
  return next;
}

/** A stored receipt, read structurally. Null for anything that is not one. */
function parseReceipt(json: string | undefined): LookReceiptLike | null {
  if (!json) return null;
  try {
    const value = JSON.parse(json) as Partial<LookReceiptLike> | null;
    return value && typeof value === 'object' && Array.isArray(value.checks) && Array.isArray(value.failures) ? value as LookReceiptLike : null;
  } catch { return null; }
}

function hasEvent(events: readonly RecordEventV1[], type: 'result-kept' | 'result-undone', operationId: string): boolean {
  return events.some(e => e.type === type && e.operationId === operationId);
}

async function catchUpItem(db: ProjectRecordDb, project: ProjectKeyV1, jobId: string, facts: LookRunFactsV1, item: LookRunItemLike,
  epoch: number, current: boolean, written: ReadonlySet<string>, counts: { wrote: number; skipped: number; failed: number },
  beforeEvents?: () => Promise<void>): Promise<void> {
  const resultId = lookResultId(jobId, item.ordinal);
  const refId = item.documentRefId;
  const receipt = parseReceipt(item.methodResult?.executionJson) ?? parseReceipt(item.methodFailureJson);
  if (receipt && !written.has(`${item.ordinal}:draft`) && current) {
    const target = facts.targets[item.ordinal];
    const source = target ? sourceWitnessKeyFromTarget(target) : null;
    if (!source) counts.failed += 1;
    else {
      const basis: LookBasisFactsV1 = { source, look: facts.look, override: null, setInputs: NO_SET_INPUTS, code: facts.code };
      const row = await lookEvidenceFrom({
        project, refId, jobId, ordinal: item.ordinal, stage: 'draft', receipt, checks: facts.checks, parameters: facts.parameters,
        ...(facts.steps ? { steps: facts.steps } : {}), basis, replacementEpoch: epoch, writtenAt: Date.now(),
      });
      const result = await db.writeResultEvidence(row);
      if (result.ok) counts.wrote += 1;
      else if (result.refusal === 'already-written') counts.skipped += 1;
      else counts.failed += 1;
    }
  } else if (receipt) counts.skipped += 1;
  await beforeEvents?.();

  const keep = item.methodKeep;
  if (!keep || (keep.state !== 'kept' && keep.state !== 'undone')) return;
  const events = (await db.readEventsOfPhoto(project, refId)).rows;
  const needKept = !hasEvent(events, 'result-kept', keep.operationId);
  const needUndone = keep.state === 'undone' && !hasEvent(events, 'result-undone', keep.operationId);
  if (!needKept && !needUndone) { counts.skipped += 1; return; }
  const base = { projectId: project.projectId, projectCreatedAt: project.projectCreatedAt, actor: 'person' as const, refId, jobId, resultId, operationId: keep.operationId };
  if (needKept) {
    const evidence = await db.readResultEvidence(project, refId, resultId);
    const row: ResultEvidenceV1 | null = evidence.fullSize ?? evidence.draft;
    const kept = await db.appendEvent({
      ...base, type: 'result-kept', basisDigest: row?.basisDigest ?? null, intentDigest: row?.intentDigest ?? null,
      // Only the full-size row names the kept picture; the draft's digest is of the preview.
      outputDigest: evidence.fullSize?.outputDigest ?? null, resultClass: row?.resultClass ?? 'computed', appliedFixIds: [],
    });
    if (kept.ok) counts.wrote += 1;
    else { counts.failed += 1; return; }
  }
  if (needUndone) {
    const undone = await db.appendEvent({ ...base, type: 'result-undone', cause: 'undo' });
    if (undone.ok) counts.wrote += 1;
    else counts.failed += 1;
  }
}

/** Writes what is missing from the record for one look run. Resolves with counts; never throws. */
export function catchUpLookRun(db: ProjectRecordDb, source: LookRunSource, project: ProjectKeyV1, jobId: string): Promise<CatchUpCounts> {
  return inTurn(db, () => catchUpInTurn(db, source, project, jobId));
}

async function catchUpInTurn(db: ProjectRecordDb, source: LookRunSource, project: ProjectKeyV1, jobId: string): Promise<CatchUpCounts> {
  const counts = { wrote: 0, skipped: 0, failed: 0 };
  try {
    const [facts, items] = await Promise.all([source.readRun(jobId), source.listItems(jobId)]);
    if (!facts) return counts;
    const existing = await db.readResultEvidenceOfJob(jobId);
    const written = new Set(existing.rows.filter(r => r.projectId === project.projectId && r.projectCreatedAt === project.projectCreatedAt)
      .map(r => `${r.ordinal}:${r.stage}`));
    for (let start = 0; start < items.length; start += CATCH_UP_SLICE) {
      if (start > 0) await yieldToPage();
      for (const item of items.slice(start, start + CATCH_UP_SLICE)) {
        try {
          const epoch = source.replacementEpochOf(item.documentRefId);
          if (epoch === null) { counts.skipped += 1; continue; }
          await catchUpItem(db, project, jobId, facts, item, epoch, source.resultIsCurrent(item), written, counts);
        } catch { counts.failed += 1; }
      }
    }
  } catch { counts.failed += 1; }
  return counts;
}

/** A full-size measurement of one result, for {@link catchUpLookRunItem}. */
export interface ItemFullSize {
  readonly receipt: LookReceiptLike;
  readonly override?: ProjectAdjustmentOutcome | null;
  /**
   * Keep hands its measurement over before it decides. Set, the row is written only once the photo's keep journal
   * says kept; until then the answer carries `waiting` and nothing is written for it.
   */
  readonly onlyWhenKept?: boolean;
}

/**
 * Catch-up of one photo of a run: its draft row, then `fullSize` when given (so a kept event can name the kept
 * picture), then its kept and undone events. Reads only that item, not the whole run. Resolves with counts; never throws.
 */
export function catchUpLookRunItem(db: ProjectRecordDb, source: LookRunSource, project: ProjectKeyV1, jobId: string, ordinal: number,
  fullSize?: ItemFullSize): Promise<CatchUpCounts & { readonly waiting?: true }> {
  return inTurn(db, async () => {
    const counts: { wrote: number; skipped: number; failed: number; waiting?: true } = { wrote: 0, skipped: 0, failed: 0 };
    try {
      const [facts, item] = await Promise.all([source.readRun(jobId), source.readItem(jobId, ordinal)]);
      if (!facts || !item || item.ordinal !== ordinal) return counts;
      const epoch = source.replacementEpochOf(item.documentRefId);
      if (epoch === null) { counts.skipped += 1; return counts; }
      const existing = await db.readResultEvidence(project, item.documentRefId, lookResultId(jobId, ordinal));
      const written = new Set([existing.draft, existing.fullSize].flatMap(row => (row ? [`${row.ordinal}:${row.stage}`] : [])));
      if (fullSize?.onlyWhenKept && item.methodKeep?.state !== 'kept') counts.waiting = true;
      const measured = counts.waiting ? undefined : fullSize;
      await catchUpItem(db, project, jobId, facts, item, epoch, source.resultIsCurrent(item), written, counts, measured && (() => fullSizeInTurn(db, {
        project, refId: item.documentRefId, jobId, ordinal, receipt: measured.receipt, checks: facts.checks, parameters: facts.parameters,
        ...(facts.steps ? { steps: facts.steps } : {}), replacementEpoch: epoch, ...(measured.override !== undefined ? { override: measured.override } : {}),
      })));
    } catch { counts.failed += 1; }
    return counts;
  });
}

/**
 * Writes the 'full-size' row of one result. Its basis is the draft row's (the same result, measured again at full
 * size), so it writes nothing until catch-up has written that draft. Resolves; never throws.
 */
export function recordFullSizeResult(db: ProjectRecordDb, input: FullSizeResultInput): Promise<void> {
  return inTurn(db, () => fullSizeInTurn(db, input));
}

async function fullSizeInTurn(db: ProjectRecordDb, input: FullSizeResultInput): Promise<void> {
  try {
    const { project, refId, jobId, ordinal } = input;
    const read = await db.readResultEvidence(project, refId, lookResultId(jobId, ordinal));
    const draftBasis = read.draft?.basis;
    if (!read.draft || !draftBasis || read.fullSize) return;
    const { parts } = draftBasis;
    const row = await lookEvidenceFrom({
      project, refId, jobId, ordinal, stage: 'full-size', receipt: input.receipt, checks: input.checks, parameters: input.parameters ?? null,
      ...(input.steps ? { steps: input.steps } : {}),
      basis: { source: parts.source, look: parts.look, override: input.override !== undefined ? input.override : parts.override, setInputs: parts.setInputs, code: parts.code },
      replacementEpoch: input.replacementEpoch, writtenAt: Date.now(),
    });
    await db.writeResultEvidence(row);
  } catch { /* A record write never reaches the person. */ }
}
