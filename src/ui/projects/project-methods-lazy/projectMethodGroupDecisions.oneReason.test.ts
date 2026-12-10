// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AutomationJobItem, AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LocalMethodFailedCapability } from '@/lib/automation/generalImage/methodLocalRunner';
import { readProjectContextEvents } from './projectContextSources';
import { createProjectMethodGroupDecisions, decideOnePhoto } from './projectMethodGroupDecisions';
import type { ProjectMethodFailureSummary } from './projectMethodFlow';

const project = { id: 'one-reason-project', createdAt: 40 };
const key = `gimpshop.projectMethodGroupDecisions:${JSON.stringify([project.id, project.createdAt])}`;
const head = (id: string) => ({ headTileDocumentId: id, revisionAtAdd: 1, versionCount: 0 });
const row = (ordinal: number, failure?: ProjectMethodFailureSummary) =>
  ({ ordinal, documentRefId: `d${ordinal}`, recordedHead: head(`d${ordinal}`), ...(failure ? { failure } : {}) });
const capability = (code: string) => ({ capabilityId: 'c', name: 'n', outputKind: 'verdict', code }) as LocalMethodFailedCapability;
const storedReasons = () =>
  (JSON.parse(localStorage.getItem(key)!) as { entries: { ordinal: number; reason?: string }[] }).entries
    .map(entry => [entry.ordinal, entry.reason]);

afterEach(() => { localStorage.clear(); vi.restoreAllMocks(); });

describe('decideOnePhoto stores the photo\'s own hold reason', () => {
  it('stores the normalised hold token of a held row, never the raw failure text', () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_000);
    const store = createProjectMethodGroupDecisions(project);
    expect(decideOnePhoto(store, 'job', row(0, { failures: ['mark-overlap'] }), 'original').ok).toBe(true);
    // A point-cutout failure carries detail after `; `: only the closed-vocabulary head is stored.
    expect(decideOnePhoto(store, 'job', row(1, { failures: ['no-subject; detail the person typed at 12,40'] }), 'left-out').ok)
      .toBe(true);
    // No failures listed: the failed capability's code is the hold reason.
    expect(decideOnePhoto(store, 'job', row(2, { failures: [], failedCapability: capability('capability-verdict:edge') }),
      'original').ok).toBe(true);
    expect(storedReasons()).toEqual([[0, 'mark-overlap'], [1, 'no-subject'], [2, 'capability-verdict']]);
  });

  it('falls back to the group key without a failure, or when the failure maps to nothing', () => {
    vi.spyOn(Date, 'now').mockReturnValue(2_000);
    const store = createProjectMethodGroupDecisions(project);
    expect(decideOnePhoto(store, 'job', row(0), 'original').ok).toBe(true);
    expect(decideOnePhoto(store, 'job', row(1, { failures: ['an engine-authored sentence'] }), 'left-out').ok).toBe(true);
    expect(decideOnePhoto(store, 'job', row(2, { failures: [] }), 'left-out').ok).toBe(true);
    expect(storedReasons()).toEqual([[0, 'fix-this-photo'], [1, 'fix-this-photo'], [2, 'fix-this-photo']]);
  });

  it('gives the context reader the hold reason even after the run no longer has the row', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(3_000);
    const store = createProjectMethodGroupDecisions(project);
    decideOnePhoto(store, 'job-gone', row(0, { failures: ['overlay-text'] }), 'left-out');
    decideOnePhoto(store, 'job-gone', row(1), 'original');
    const job = { id: 'job-gone', plan: { kind: 'project-method-v1', recipeId: 'look', target: { kind: 'project', projectId: project.id },
      projectMethod: { projectCreatedAt: project.createdAt } } } as unknown as AutomationJobRecord;
    let candidateReads = 0;
    const events = await readProjectContextEvents({ ...project, documents: [] }, 'look', {
      database: {
        list: async () => ({ jobs: [job], corruptCount: 0 }),
        listItems: async () => ({ items: [] as AutomationJobItem[], corruptCount: 0 }),
        readMethodCandidate: async () => { candidateReads += 1; return null; },
      },
      loadFixes: () => ({ ok: true, fixes: [] }),
    });
    expect(events.map(({ ordinal, reason, outcome }) => [ordinal, reason, outcome]))
      .toEqual(expect.arrayContaining([[0, 'overlay-text', 'omit'], [1, 'unknown', 'original']]));
    expect(events).toHaveLength(2);
    expect(candidateReads).toBe(0);
  });
});
