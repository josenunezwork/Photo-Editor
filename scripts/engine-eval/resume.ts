import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, mkdir, mkdtemp, readFile, realpath, rename } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { isRecord } from '@/lib/guards';
import { writeEvalJsonAtomic } from './budget';
import { hasQualificationEvidence, hasSingleJudgeGeminiEvidence } from './candidateJudge';
import type { EvalQueueItem } from './evalPlan';
import { matchesScoreTrialIdentity } from './scoreArchive';
import type { BudgetLedgerEntry, EvalTaskRunRecord } from './types';

export const EVAL_INTERRUPTED_EXIT_CODE = 75;
export const EVAL_CHECKPOINT = 'run-checkpoint.json';

export function watchEvalSignals() {
  const dispatch = new AbortController();
  const cancel = new AbortController();
  const stop = (signal: NodeJS.Signals) => {
    if (!dispatch.signal.aborted) {
      dispatch.abort(new Error(`Interrupted by ${signal}.`));
      process.stderr.write(`\n[eval] Received ${signal}. Finishing in-flight trials before checkpointing.\n`);
    } else if (!cancel.signal.aborted) {
      cancel.abort(new Error(`Cancellation requested by ${signal}.`));
      process.stderr.write(`\n[eval] Received a second signal (${signal}). Cancelling in-flight work and accounting for its reservations.\n`);
    }
  };
  const interrupt = () => stop('SIGINT');
  const terminate = () => stop('SIGTERM');
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', terminate);
  return {
    dispatch: dispatch.signal,
    cancel: cancel.signal,
    close() {
      process.off('SIGINT', interrupt);
      process.off('SIGTERM', terminate);
    },
  };
}

export type EvalSignals = ReturnType<typeof watchEvalSignals>;

export const evalDigest = (value: unknown): string =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');

export async function evalFileDigest(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

export async function evalPathExists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

interface ResumeBinding {
  readonly revision: string;
  readonly protocol: string;
  readonly fixtures: string;
  readonly comparison: string;
}

export class EvalResumeMismatchError extends Error {}

export interface EvalCheckpoint {
  readonly version: 1;
  readonly binding: ResumeBinding;
  readonly protocolDigest: string;
  readonly seed: number | null;
  readonly freshComparisonDigest: string | null;
  readonly completedTrialIds: readonly string[];
  readonly settledMicros: number;
  readonly ledgerEntries: number;
  readonly ledgerDigest: string;
  readonly providerOverage?: true;
}

export async function readEvalCheckpoint(path: string): Promise<EvalCheckpoint | null> {
  if (!await evalPathExists(path)) return null;
  const info = await lstat(path);
  if (!info.isFile() || info.nlink !== 1 || (info.mode & 0o077) !== 0) {
    throw new Error('The evaluation checkpoint must be a private regular file.');
  }
  const value: unknown = JSON.parse(await readFile(path, 'utf8'));
  if (!isRecord(value) || value.version !== 1 || !isRecord(value.binding)
    || ['revision', 'protocol', 'fixtures', 'comparison'].some(key => typeof (value.binding as Record<string, unknown>)[key] !== 'string')
    || value.protocolDigest !== evalDigest(value.binding)
    || !(value.seed === null || (typeof value.seed === 'number' && Number.isInteger(value.seed) && value.seed >= 0 && value.seed <= 0xffffffff))
    || !(value.freshComparisonDigest === null || typeof value.freshComparisonDigest === 'string')
    || !Array.isArray(value.completedTrialIds) || value.completedTrialIds.some(key => typeof key !== 'string')
    || typeof value.settledMicros !== 'number' || !Number.isSafeInteger(value.settledMicros) || value.settledMicros < 0
    || typeof value.ledgerEntries !== 'number' || !Number.isSafeInteger(value.ledgerEntries) || value.ledgerEntries < 0
    || typeof value.ledgerDigest !== 'string' || (value.providerOverage !== undefined && value.providerOverage !== true)) {
    throw new Error('The evaluation checkpoint is invalid. Preserve it and its budget ledger.');
  }
  return value as unknown as EvalCheckpoint;
}

export function bindEvalCheckpoint(
  previous: EvalCheckpoint | null, binding: ResumeBinding, sequential: boolean, seed: () => number,
): EvalCheckpoint {
  if (previous) {
    for (const key of ['revision', 'protocol', 'fixtures', 'comparison'] as const) {
      if (previous.binding[key] !== binding[key]) {
        throw new EvalResumeMismatchError(`Cannot resume: the scoring ${key} changed. Preserve this output and its budget ledger.`);
      }
    }
    if (sequential !== (previous.seed !== null)) throw new Error('The checkpoint has an invalid schedule seed.');
    return previous;
  }
  return {
    version: 1, binding, protocolDigest: evalDigest(binding), seed: sequential ? seed() : null,
    freshComparisonDigest: null, completedTrialIds: [], settledMicros: 0, ledgerEntries: 0, ledgerDigest: evalDigest([]),
  };
}

export function checkpointEvalProgress(
  checkpoint: EvalCheckpoint, completed: ReadonlySet<string>, entries: readonly BudgetLedgerEntry[], settledMicros: number,
): EvalCheckpoint {
  return {
    ...checkpoint, completedTrialIds: [...completed].sort(), settledMicros,
    ledgerEntries: entries.length, ledgerDigest: evalDigest(entries),
  };
}

export function verifyCheckpointLedger(checkpoint: EvalCheckpoint, entries: readonly BudgetLedgerEntry[]): void {
  if (evalDigest(entries.slice(0, checkpoint.ledgerEntries)) !== checkpoint.ledgerDigest) {
    throw new Error('Cannot resume: the budget ledger lost or changed previously accounted reservations.');
  }
}

export async function writeEvalTrialReceipt(path: string, record: EvalTaskRunRecord, protocolDigest?: string): Promise<void> {
  if (!protocolDigest) {
    await writeEvalJsonAtomic(path, record);
    return;
  }
  const evidenceDigest = await trialEvidenceDigest(dirname(dirname(path)), record);
  await writeEvalJsonAtomic(path, { ...record, resume: { protocolDigest, receiptDigest: evalDigest(record), evidenceDigest } });
}

export function hasReusableJudgeVerdict(
  item: EvalQueueItem,
  record: EvalTaskRunRecord,
  dualJudge: boolean,
  singleJudgeGemini = false,
): boolean {
  const checks = record.judge?.checks;
  return Boolean(
    checks
    && record.judge?.error === null
    && checks.length === item.task.rubric.length
    && item.task.rubric.every(({ id }) => checks.some(check => check.id === id && typeof check.pass === 'boolean'))
    && (!dualJudge || hasQualificationEvidence({ item, record }))
    && (!singleJudgeGemini || hasSingleJudgeGeminiEvidence({ item, record })),
  );
}

export async function readVerifiedEvalTrial(
  root: string, item: EvalQueueItem, protocolDigest: string, dryRun: boolean,
): Promise<EvalTaskRunRecord | null> {
  const path = join(root, 'runs', `${item.runKey}.json`);
  if (!await evalPathExists(path) || !(await lstat(path)).isFile()) return null;
  let payload: unknown;
  try { payload = JSON.parse(await readFile(path, 'utf8')); }
  catch (error) { if (error instanceof SyntaxError) return null; throw error; }
  if (!isRecord(payload)) return null;
  const { resume, ...unsigned } = payload;
  if (!isRecord(resume) || resume.protocolDigest !== protocolDigest || resume.receiptDigest !== evalDigest(unsigned)
    || typeof resume.evidenceDigest !== 'string') return null;
  const record = unsigned as unknown as EvalTaskRunRecord;
  if (record.schemaVersion !== 1 || !matchesScoreTrialIdentity({ item, record }, dryRun)) return null;
  return await trialEvidenceDigest(root, record) === resume.evidenceDigest ? record : null;
}

export async function reusableEvalTrial(
  root: string, item: EvalQueueItem, protocolDigest: string,
  options: {
    readonly dryRun: boolean;
    readonly skipJudge: boolean;
    readonly dualJudge: boolean;
    readonly deferJudge?: boolean;
    readonly singleJudgeGemini?: boolean;
  },
): Promise<EvalTaskRunRecord | null> {
  const record = await readVerifiedEvalTrial(root, item, protocolDigest, options.dryRun);
  if (!record || record.finalPhase === 'stopped' || (!record.modelRefusal && record.error !== null)) return null;
  if (record.resultFile && !record.modelRefusal && !options.dryRun && !options.skipJudge
    && !options.deferJudge && !hasReusableJudgeVerdict(item, record, options.dualJudge, Boolean(options.singleJudgeGemini))) {
    return null;
  }
  return record;
}

export async function trialEvidenceDigest(root: string, record: EvalTaskRunRecord): Promise<string | null> {
  const canonicalRoot = await realpath(root);
  const digests: string[] = [];
  for (const file of [record.sourceFile, record.resultFile, record.followup?.originalFile]) {
    if (!file) continue;
    const path = resolve(canonicalRoot, file);
    if (!path.startsWith(canonicalRoot + sep) || !await evalPathExists(path)
      || !(await lstat(path)).isFile() || await realpath(path) !== path) return null;
    digests.push(await evalFileDigest(path));
  }
  return evalDigest(digests);
}

/** Preserve unfinished evidence before retrying, without disturbing the catalogue method or judge cache. */
export async function archiveEvalTrial(root: string, key: string): Promise<void> {
  const runs = join(root, 'runs');
  const names = [key, `${key}.json`];
  const existing = (await Promise.all(names.map(name => evalPathExists(join(runs, name))))).flatMap((exists, i) => exists ? [names[i]!] : []);
  if (!existing.length) return;
  const parent = join(root, 'interrupted');
  await mkdir(parent, { recursive: true, mode: 0o700 });
  const info = await lstat(parent);
  if (!info.isDirectory() || (info.mode & 0o077) !== 0) throw new Error('Expected a private interrupted-trial directory.');
  const archived = await mkdtemp(join(parent, `${key}-`));
  for (const name of existing) await rename(join(runs, name), join(archived, name));
}
