import { describe, expect, it } from 'vitest';
import type { ReviewLedgerEntry } from '@/lib/automation/project/context/reviewLedgerStore';
import type { AutomationJobItem, AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { ProjectMethodCandidateRecord, ProjectMethodReviewOverride } from '@/lib/automation/project/jobs/projectMethodTypes';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { readProjectContextEvents, type ProjectContextSourceDeps } from './projectContextSources';

const project = { id: 'ctx-project', createdAt: 90, documents: [] as LibraryDocumentRef[] };
const LOOK = 'look-a';
const margin = { kind: 'margin-text-leave-out', marginText: {} } as unknown as ProjectMethodReviewOverride;

const job = (id: string) => ({ id, plan: { kind: 'project-method-v1', recipeId: LOOK,
  target: { kind: 'project', projectId: project.id }, projectMethod: { projectCreatedAt: project.createdAt } } }) as unknown as AutomationJobRecord;
const ready = (jobId: string, ordinal: number, endedAt: number) => ({
  jobId, ordinal, documentRefId: `d${ordinal}`, status: 'succeeded', startedAt: 1, endedAt, exportCount: 0, skipReason: null,
  methodResult: { candidateId: `method:${jobId}:${ordinal}`, payloadDigest: 'd', storageBytes: 1, executionJson: '{}' },
}) as unknown as AutomationJobItem;
const candidate = (override?: ProjectMethodReviewOverride, route?: string) => ({
  ...(override ? { reviewOverride: override } : {}), receipt: route ? { subject: { route } } : {},
}) as unknown as ProjectMethodCandidateRecord;

/** Cycles keep-size, margin text, product click, smaller result on even ordinals; odd ordinals have no override. */
function overrideFor(ordinal: number): { candidate: ProjectMethodCandidateRecord; entry: Omit<ReviewLedgerEntry, 'ordinal' | 'at'> | null } {
  if (ordinal % 2) return { candidate: candidate(), entry: null };
  switch ((ordinal / 2) % 4) {
    case 0: return { candidate: candidate('keep-size'), entry: { kind: 'keep-size', holdReason: 'source-enlargement-required' } };
    case 1: return { candidate: candidate(margin), entry: { kind: 'margin-text-leave-out', holdReason: 'margin-text' } };
    case 2: return { candidate: candidate(undefined, 'product-click'), entry: { kind: 'product-click', holdReason: 'unknown' } };
    default: return { candidate: candidate('smaller-result'), entry: { kind: 'smaller-result', holdReason: 'source-enlargement-required' } };
  }
}

function fixture(jobs: number, perJob: number) {
  const ids = Array.from({ length: jobs }, (_, j) => `job-${j}`);
  const items = new Map(ids.map(id => [id, Array.from({ length: perJob }, (_, i) => ready(id, i, 1000 + i))]));
  const ledgers = new Map(ids.map(id => [id, new Map<number, ReviewLedgerEntry>()]));
  for (const id of ids) {
    for (const item of items.get(id)!) {
      const { entry } = overrideFor(item.ordinal);
      if (entry) ledgers.get(id)!.set(item.ordinal, { ...entry, ordinal: item.ordinal, at: item.endedAt! });
    }
  }
  const reads: string[] = [];
  const deps = (ledger: boolean): ProjectContextSourceDeps => ({
    database: {
      list: async () => ({ jobs: ids.map(job), corruptCount: 0 }),
      listItems: async (jobId: string) => ({ items: items.get(jobId) ?? [], corruptCount: 0 }),
      readMethodCandidate: async (jobId: string, ordinal: number) => { reads.push(`${jobId}:${ordinal}`); return overrideFor(ordinal).candidate; },
    },
    decisions: { loadProjectHistory: () => ({ ok: true, records: [] }) },
    loadFixes: () => ({ ok: true, fixes: [] }),
    reviewLedger: (projectId, jobId) => (ledger && projectId === project.id ? ledgers.get(jobId) ?? new Map() : new Map()),
  });
  return { deps, reads, ledgers, items };
}

describe('readProjectContextEvents with the review ledger', () => {
  it('reads old records (no ledger) exactly as main: one candidate read per succeeded item', async () => {
    const { deps, reads } = fixture(1, 8);
    const events = await readProjectContextEvents(project, LOOK, deps(false));
    expect(reads).toHaveLength(8);
    expect(events).toEqual([
      { jobId: 'job-0', ordinal: 0, reason: 'source-enlargement-required', outcome: 'keep-size', at: 1000 },
      { jobId: 'job-0', ordinal: 2, reason: 'margin-text', outcome: 'margin-text-leave-out', at: 1002 },
      { jobId: 'job-0', ordinal: 4, reason: 'unknown', outcome: 'point-override', at: 1004 },
      { jobId: 'job-0', ordinal: 6, reason: 'source-enlargement-required', outcome: 'smaller-result', at: 1006 },
    ]);
  });

  it('returns the same events from the ledger with no candidate read for a recorded promotion', async () => {
    const before = fixture(1, 8);
    const main = await readProjectContextEvents(project, LOOK, before.deps(false));
    const after = fixture(1, 8);
    expect(await readProjectContextEvents(project, LOOK, after.deps(true))).toEqual(main);
    // Only the four items with no override are still read.
    expect(after.reads).toEqual(['job-0:1', 'job-0:3', 'job-0:5', 'job-0:7']);
  });

  it('reports the held reason a product click answered when the ledger has it', async () => {
    const { deps, ledgers } = fixture(1, 8);
    ledgers.get('job-0')!.set(4, { ordinal: 4, kind: 'product-click', holdReason: 'person-or-animal', at: 1004 });
    const events = await readProjectContextEvents(project, LOOK, deps(true));
    expect(events.find(event => event.ordinal === 4)).toEqual(
      { jobId: 'job-0', ordinal: 4, reason: 'person-or-animal', outcome: 'point-override', at: 1004 });
  });

  it('falls back to the candidate when an entry is not this promotion (stale time) or names an item that is not succeeded', async () => {
    const { deps, ledgers, items, reads } = fixture(1, 8);
    // A later run ended the photo at another time: the entry is stale, the candidate (no override) wins.
    ledgers.get('job-0')!.set(1, { ordinal: 1, kind: 'keep-size', holdReason: 'source-enlargement-required', at: 5 });
    // An entry for a row that is held again is never reported.
    items.get('job-0')!.push({ ...ready('job-0', 8, 2000), status: 'skipped' } as AutomationJobItem);
    ledgers.get('job-0')!.set(8, { ordinal: 8, kind: 'keep-size', holdReason: 'source-enlargement-required', at: 2000 });
    const events = await readProjectContextEvents(project, LOOK, deps(true));
    expect(events.map(event => event.ordinal)).toEqual([0, 2, 4, 6]);
    expect(reads).toContain('job-0:1');
  });

  it('measures candidate reads and wall on 3 jobs x 300 items, half overridden', async () => {
    const before = fixture(3, 300);
    let start = performance.now();
    const mainEvents = await readProjectContextEvents(project, LOOK, before.deps(false));
    const mainWall = performance.now() - start;
    const after = fixture(3, 300);
    start = performance.now();
    const ledgerEvents = await readProjectContextEvents(project, LOOK, after.deps(true));
    const ledgerWall = performance.now() - start;
    expect(ledgerEvents).toEqual(mainEvents);
    expect(mainEvents).toHaveLength(450);
    expect(before.reads).toHaveLength(900);
    expect(after.reads).toHaveLength(450);
    console.info(`[review-ledger measure] candidate reads ${before.reads.length} -> ${after.reads.length}; `
      + `wall (stub reads) ${mainWall.toFixed(1)} ms -> ${ledgerWall.toFixed(1)} ms`);
  });
});
