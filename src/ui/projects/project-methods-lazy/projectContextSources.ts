import { isForgotten, readContextForget, type ContextForgetEntryV1 } from '@/lib/automation/project/context/contextForgetStore';
import { normalizeHoldReason, type ContextOutcomeKind } from '@/lib/automation/project/context/contextTypes';
import type { ProjectContextEvent } from '@/lib/automation/project/context/projectContext';
import { readReviewLedger, type ReviewLedgerEntry, type ReviewLedgerKind } from '@/lib/automation/project/context/reviewLedgerStore';
import type { AutomationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { projectMethodJobs } from '@/lib/automation/project/jobs/projectMethodCoverage';
import {
  validFixedPhotoIds, type ProjectMethodFix, type ProjectMethodFixHead, type ProjectMethodFixKind,
} from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import { isMarginTextReviewOverride } from '@/lib/automation/project/jobs/projectMethodTypes';
import type { LibraryProject } from '@/lib/library/types';
import { loadFixes, type LoadedFixes } from '@/ui/projects/projectMethodFixes';
import { projectMethodFixGroups } from './projectMethodFixGroups';
import { projectMethodRowsFromItems, type ProjectMethodResultRow } from './projectMethodFlow';
import { createProjectMethodGroupDecisions, holdFailureReason, type GroupDecisionStore } from './projectMethodGroupDecisions';

/**
 * The person's own decisions after a run of one Look, as `buildProjectContext` events, from the three places they are
 * stored: group decisions (`loadProjectHistory`), the Fix ledger joined to the check that held each photo (through
 * `projectMethodFixGroups`, as Teach a Step reads it), and Review overrides: from the review ledger
 * (`reviewLedgerStore.ts`) where it names the promotion, else from the run's candidate records. Reads only; writes
 * nothing and sends nothing.
 */

export interface ProjectContextSourceDeps {
  readonly database: Pick<AutomationJobsDatabase, 'list' | 'listItems' | 'readMethodCandidate'>;
  readonly decisions?: Pick<GroupDecisionStore, 'loadProjectHistory'>;
  readonly loadFixes?: (project: Pick<LibraryProject, 'id' | 'createdAt'>) => LoadedFixes;
  /** One job's review ledger, newest entry per ordinal. Defaults to `readReviewLedger` (localStorage). */
  readonly reviewLedger?: (projectId: string, jobId: string) => ReadonlyMap<number, ReviewLedgerEntry>;
  readonly signal?: AbortSignal;
  /** What the person told this project to forget. Defaults to `readContextForget` (localStorage). */
  readonly forgotten?: (projectId: string) => readonly ContextForgetEntryV1[];
}

const LEDGER_OUTCOME: Readonly<Record<ReviewLedgerKind, ContextOutcomeKind>> = {
  'keep-size': 'keep-size', 'smaller-result': 'smaller-result', 'margin-text-leave-out': 'margin-text-leave-out',
  'product-click': 'point-override', 'person-outline': 'point-override',
};

const FIX_OUTCOME: Readonly<Record<ProjectMethodFixKind, ContextOutcomeKind>> = {
  'by-hand': 'fixed-by-hand', ask: 'fixed-in-ask', original: 'original', 'left-out': 'omit',
};
const EDITED_KINDS: readonly ProjectMethodFixKind[] = ['by-hand', 'ask'];

const sameFixHead = (a: ProjectMethodFixHead, b: ProjectMethodFixHead) =>
  a.tileDocumentId === b.tileDocumentId && a.revisionAtAdd === b.revisionAtAdd && a.versionCount === b.versionCount;

const rowHoldReason = (row: ProjectMethodResultRow) => holdFailureReason(row.failure);

function fixEvents(jobId: string, rows: readonly ProjectMethodResultRow[], fixes: readonly ProjectMethodFix[],
  documents: LibraryProject['documents']): ProjectContextEvent[] {
  const events: ProjectContextEvent[] = [];
  const counted = new Set<string>();
  // Unchanged-pixel fixes (Use the Original, Leave It Out, or a fix that saved nothing) joined to the held row.
  const { groups } = projectMethodFixGroups({ jobId, rows, fixes, documents, minimum: 1 });
  for (const group of groups) {
    for (const row of group.rows) {
      const kind = group.fromFixes.kinds.get(row.documentRefId);
      // A Ready photo the person set aside was never held, so it has no hold reason to learn from.
      if (!kind || !row.failure) continue;
      const fix = fixes.find(entry => entry.ordinal === row.ordinal && entry.documentRefId === row.documentRefId
        && entry.kind === kind && sameFixHead(entry.fixedHead, entry.recordedHead));
      if (!fix) continue;
      counted.add(row.documentRefId);
      events.push({ jobId, ordinal: row.ordinal, reason: normalizeHoldReason(rowHoldReason(row)),
        outcome: FIX_OUTCOME[kind], at: fix.decidedAt });
    }
  }
  // Fixes that gave the photo new pixels: `projectMethodFixGroups` counts them without grouping. They are a hand or
  // Ask fix by construction, never `original`, and count only while the photo still has the fixed head.
  const stillFixed = validFixedPhotoIds(documents, fixes, EDITED_KINDS);
  const rowsByOrdinal = new Map(rows.map(row => [row.ordinal, row]));
  for (const fix of fixes) {
    if (!EDITED_KINDS.includes(fix.kind) || sameFixHead(fix.fixedHead, fix.recordedHead)
      || !stillFixed.has(fix.documentRefId) || counted.has(fix.documentRefId)) continue;
    const row = rowsByOrdinal.get(fix.ordinal);
    if (!row || row.documentRefId !== fix.documentRefId || row.missing || !row.failure) continue;
    counted.add(fix.documentRefId);
    events.push({ jobId, ordinal: fix.ordinal, reason: normalizeHoldReason(rowHoldReason(row)),
      outcome: FIX_OUTCOME[fix.kind], at: fix.decidedAt });
  }
  return events;
}

export async function readProjectContextEvents(
  project: Pick<LibraryProject, 'id' | 'createdAt' | 'documents'>,
  lookId: string,
  deps: ProjectContextSourceDeps,
): Promise<ProjectContextEvent[]> {
  const { database, signal } = deps;
  const lookJobs = projectMethodJobs((await database.list()).jobs, project).filter(job => job.plan.recipeId === lookId);
  const jobIds = new Set(lookJobs.map(job => job.id));
  const events: ProjectContextEvent[] = [];

  const history = (deps.decisions ?? createProjectMethodGroupDecisions(project)).loadProjectHistory();
  const decisions = history.ok ? history.records.filter(record => jobIds.has(record.jobId)) : [];
  const ledger = (deps.loadFixes ?? loadFixes)(project);
  const fixes = ledger.ok ? ledger.fixes : [];

  // Each run's items once; rows only for runs with a decision or a fix to join. Rows are read without the current
  // project, so a photo a fix re-saved keeps the failure the run recorded.
  const runs: { job: typeof lookJobs[number]; items: Awaited<ReturnType<typeof database.listItems>>['items'];
    rows: readonly ProjectMethodResultRow[]; fixes: readonly ProjectMethodFix[] }[] = [];
  for (const job of lookJobs) {
    signal?.throwIfAborted();
    const { items } = await database.listItems(job.id);
    const jobFixes = fixes.filter(fix => fix.jobId === job.id);
    const needsRows = jobFixes.length > 0 || decisions.some(record => record.jobId === job.id);
    runs.push({ job, items, rows: needsRows ? await projectMethodRowsFromItems(items) : [], fixes: jobFixes });
  }

  // A group decision's reason is the run's own hold reason for that photo. The stored reason is the fallback (a missing
  // row, or a row whose failure maps to nothing): a press stores the photos' shared hold token, while Review's group
  // presses of earlier versions stored its group key, which normalises to 'unknown'.
  const rowsByJob = new Map(runs.map(run => [run.job.id, run.rows]));
  for (const record of decisions) {
    const row = rowsByJob.get(record.jobId)
      ?.find(entry => entry.ordinal === record.ordinal && entry.documentRefId === record.documentRefId);
    const fromRow = row?.failure ? normalizeHoldReason(rowHoldReason(row)) : 'unknown';
    events.push({ jobId: record.jobId, ordinal: record.ordinal,
      reason: fromRow !== 'unknown' ? fromRow : normalizeHoldReason(record.reason),
      outcome: record.kind, at: record.decidedAt });
  }

  const readLedger = deps.reviewLedger ?? ((projectId: string, jobId: string) => readReviewLedger(projectId, jobId));
  for (const { job, items, rows, fixes: jobFixes } of runs) {
    if (jobFixes.length) events.push(...fixEvents(job.id, rows, jobFixes, project.documents));
    const ledger = readLedger(project.id, job.id);
    for (const item of items) {
      if (item.status !== 'succeeded' || !item.methodResult || item.endedAt === null) continue;
      // The ledger names this promotion only when its time is the item's own end time: a later run of the photo, or
      // an entry whose promotion did not stick, reads the candidate as before.
      const recorded = ledger.get(item.ordinal);
      if (recorded && recorded.at === item.endedAt) {
        events.push({ jobId: job.id, ordinal: item.ordinal, reason: recorded.holdReason,
          outcome: LEDGER_OUTCOME[recorded.kind], at: item.endedAt });
        continue;
      }
      signal?.throwIfAborted();
      const candidate = await database.readMethodCandidate(job.id, item.ordinal);
      if (!candidate) continue;
      const override = candidate.reviewOverride;
      // The staging guard admits these overrides only for a held row whose failure carried the matching token.
      const entry: { outcome: ContextOutcomeKind; reason: string } | null = isMarginTextReviewOverride(override)
        ? { outcome: 'margin-text-leave-out', reason: 'margin-text' }
        : override === 'keep-size' || override === 'smaller-result'
          ? { outcome: override, reason: 'source-enlargement-required' }
          : candidate.receipt.subject?.route === 'product-click' || candidate.receipt.subject?.route === 'person-outline'
            // The held failure is dropped on promotion, so which outline reason the person answered is not stored.
            ? { outcome: 'point-override', reason: '' }
            : null;
      if (entry) {
        events.push({ jobId: job.id, ordinal: item.ordinal, reason: normalizeHoldReason(entry.reason),
          outcome: entry.outcome, at: item.endedAt });
      }
    }
  }
  // Choices the person told the project to forget (in the retired What It Has Learned list) drop out here, for this
  // Look only and only up to the time they forgot; the stored decisions, fixes, ledger and notes are never changed.
  const forgotten = (deps.forgotten ?? readContextForget)(project.id).filter(entry => entry.lookId === lookId);
  if (!forgotten.length) return events;
  return events.filter(event => !isForgotten(forgotten, lookId, normalizeHoldReason(event.reason), event.at));
}
