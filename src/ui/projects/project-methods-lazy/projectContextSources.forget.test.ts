import { afterEach, describe, expect, it, vi } from 'vitest';
import { contextForgetKey, writeContextForget, type ContextForgetEntryV1 } from '@/lib/automation/project/context/contextForgetStore';
import type { AutomationJobItem, AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { ProjectMethodCandidateRecord } from '@/lib/automation/project/jobs/projectMethodTypes';
import { readProjectContextEvents, type ProjectContextSourceDeps } from './projectContextSources';
import type { GroupDecisionHistoryRecord } from './projectMethodGroupDecisions';

const project = { id: 'forget-project', createdAt: 90, documents: [] };
const LOOK = 'look-a';

const job = (id: string, recipeId: string): AutomationJobRecord => ({ id, plan: { kind: 'project-method-v1', recipeId,
  target: { kind: 'project', projectId: project.id }, projectMethod: { projectCreatedAt: project.createdAt } } }) as unknown as AutomationJobRecord;
const ready = (jobId: string, ordinal: number, endedAt: number) => ({
  jobId, ordinal, documentRefId: `${jobId}-${ordinal}`, status: 'succeeded', startedAt: 1, endedAt, exportCount: 0, skipReason: null,
  methodResult: { candidateId: `method:${jobId}:${ordinal}`, payloadDigest: 'd', storageBytes: 1, executionJson: '{}' },
}) as unknown as AutomationJobItem;
const decision = (jobId: string, ordinal: number, reason: string, decidedAt: number): GroupDecisionHistoryRecord =>
  ({ jobId, ordinal, documentRefId: `d${ordinal}`, recordedHead: { headTileDocumentId: 't', revisionAtAdd: 1, versionCount: 0 },
    kind: 'omit', decidedAt, reason });

/** Keep Size choices (held for size) at times 30, 40 and 60 on Look A and 35 on Look B, plus a margin-text decision on A. */
function deps(forgotten?: (projectId: string) => readonly ContextForgetEntryV1[]): ProjectContextSourceDeps {
  const items: Record<string, AutomationJobItem[]> = {
    'job-1': [ready('job-1', 0, 30), ready('job-1', 1, 40)], 'job-2': [ready('job-2', 0, 60)], 'job-b': [ready('job-b', 0, 35)],
  };
  return {
    database: {
      list: async () => ({ jobs: [job('job-1', LOOK), job('job-2', LOOK), job('job-b', 'look-b')], corruptCount: 0 }),
      listItems: async (jobId: string) => ({ items: items[jobId] ?? [], corruptCount: 0 }),
      readMethodCandidate: async () => ({ reviewOverride: 'keep-size', receipt: {} }) as unknown as ProjectMethodCandidateRecord,
    },
    decisions: { loadProjectHistory: () => ({ ok: true, records: [decision('job-1', 5, 'margin-text', 20)] }) },
    loadFixes: () => ({ ok: true, fixes: [] }),
    reviewLedger: () => new Map(),
    ...(forgotten ? { forgotten } : {}),
  };
}

const summary = (events: readonly { jobId: string; reason: string; at: number }[]) =>
  events.map(event => `${event.jobId}:${event.reason}:${event.at}`).sort();

afterEach(() => { vi.unstubAllGlobals(); });

describe('readProjectContextEvents with forgotten choices', () => {
  it('returns every event unchanged when nothing is forgotten (records as main writes them read as before)', async () => {
    const events = await readProjectContextEvents(project, LOOK, deps(() => []));
    expect(summary(events)).toEqual([
      'job-1:margin-text:20', 'job-1:source-enlargement-required:30', 'job-1:source-enlargement-required:40',
      'job-2:source-enlargement-required:60',
    ]);
    const withoutDep = await readProjectContextEvents(project, LOOK, deps());
    expect(withoutDep).toEqual(events);
  });

  it('drops the same Look and reason up to the forget time; later choices, other reasons and other Looks still count', async () => {
    const asked: string[] = [];
    const forgotten = (projectId: string) => {
      asked.push(projectId);
      return [{ lookId: LOOK, reason: 'source-enlargement-required', at: 40 }, { lookId: 'look-b', reason: 'margin-text', at: 99 }];
    };
    const events = await readProjectContextEvents(project, LOOK, deps(forgotten));
    expect(asked).toEqual([project.id]);
    // 30 and 40 (at the forget time) go; 60, chosen after Forget, re-teaches; margin text is another reason.
    expect(summary(events)).toEqual(['job-1:margin-text:20', 'job-2:source-enlargement-required:60']);
    // Look B's size choice is untouched by Look A's entry.
    expect(summary(await readProjectContextEvents(project, 'look-b', deps(forgotten)))).toEqual(['job-b:source-enlargement-required:35']);
  });

  it('reads the stored forget entries by default, keyed by project', async () => {
    const map = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v); },
      key: (i: number) => [...map.keys()][i] ?? null, get length() { return map.size; },
    });
    expect(writeContextForget('another-project', { lookId: LOOK, reason: 'source-enlargement-required', at: 100 })).toBe(true);
    expect(summary(await readProjectContextEvents(project, LOOK, deps()))).toHaveLength(4);
    expect(writeContextForget(project.id, { lookId: LOOK, reason: 'margin-text', at: 100 })).toBe(true);
    expect(map.has(contextForgetKey(project.id, LOOK, 'margin-text'))).toBe(true);
    expect(summary(await readProjectContextEvents(project, LOOK, deps()))).toEqual([
      'job-1:source-enlargement-required:30', 'job-1:source-enlargement-required:40', 'job-2:source-enlargement-required:60',
    ]);
  });

  it('reads as nothing forgotten when storage is unavailable', async () => {
    vi.stubGlobal('localStorage', undefined);
    expect(summary(await readProjectContextEvents(project, LOOK, deps()))).toHaveLength(4);
  });
});
