import { describe, expect, it } from 'vitest';

import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { RecordEventV1 } from '@/lib/automation/project/record/recordEvents';
import type { ProjectExportReceipt } from '@/lib/library/projectExportActivity';
import type { LibraryDocumentRef } from '@/lib/library/types';
import type { ProjectStageIds } from '@/ui/projects/overview/projectOverview';
import { checkLinkedPhotos, NO_LINKED_TROUBLE, projectHealth, type ProjectHealthInput } from './projectHealth';
import { readSinceEvents, sinceVisit, sinceVisitEmpty } from './projectSinceVisit';

const ref = (id: string, addedAt = 1, kind = 'snapshot') => ({ id, title: id, addedAt, source: { kind, handle: { name: id } } }) as unknown as LibraryDocumentRef;
let seq = 0;
const event = (type: string, at: number, over: object = {}) => ({ type, at, seq: ++seq, refId: null, ...over }) as unknown as RecordEventV1;
const away = { since: 100, back: 200 };

describe('sinceVisit', () => {
  const project = { documents: [ref('a'), ref('b'), ref('new', 150), ref('byHand', 250)] };
  it('counts only what happened between leaving and coming back', () => {
    const since = sinceVisit(project, [
      event('result-kept', 100, { refId: 'a', operationId: '1' }), event('result-kept', 150, { refId: 'b', operationId: '2' }),
      event('result-kept', 201, { refId: 'a', operationId: '3' }), event('run-ended', 160, { status: 'succeeded' }),
      event('run-ended', 170, { status: 'failed' }), event('run-ended', 171, { status: 'cancelled' }),
    ], away);
    expect(since).toEqual({ added: 1, kept: 1, exported: 0, runsFinished: 1, runsFailed: 1 });
  });
  it('counts a photo once however often it was written, and not one that left the project', () => {
    const rows = ['a', 'a', 'gone'].map(refId => event('exported', 150, { refId }));
    expect(sinceVisit(project, rows, away).exported).toBe(1);
  });
  it('does not count a Keep that was undone, and keeps a later one', () => {
    const undone = [event('result-kept', 110, { refId: 'a', operationId: '1' }), event('result-undone', 120, { refId: 'a', operationId: '1' })];
    expect(sinceVisit(project, undone, away).kept).toBe(0);
    expect(sinceVisit(project, [...undone, event('result-kept', 130, { refId: 'a', operationId: '2' })], away).kept).toBe(1);
  });
  it('is empty when nothing happened', () => {
    expect(sinceVisitEmpty(sinceVisit({ documents: [ref('a')] }, [], away))).toBe(true);
  });
  it('reads every page, and gives nothing when a row is unreadable', async () => {
    const page = (rows: readonly RecordEventV1[], truncated: boolean, unreadable = 0) => ({ rows, truncated, unreadable });
    const reads: string[] = [];
    const db = { readEventsOfType: async (_project: unknown, type: string, options?: { afterSeq?: number }) => {
      reads.push(`${type}:${(options?.afterSeq ?? 0).toString()}`);
      return type === 'exported' && !options?.afterSeq ? page([{ ...event('exported', 150, { refId: 'a' }), seq: 7 }], true) : page([], false);
    } };
    expect(await readSinceEvents(db as never, { id: 'p', createdAt: 1 })).toHaveLength(1);
    expect(reads).toContain('exported:7');
    expect(await readSinceEvents({ readEventsOfType: async () => page([], false, 1) } as never, { id: 'p', createdAt: 1 })).toBeNull();
  });
});

const ids = (chosen: readonly string[], blocked: readonly string[] = []): ProjectStageIds =>
  ({ chosen: new Set(chosen), edited: new Set(), checked: new Set(), delivered: new Set(), blocked: new Set(blocked), todo: new Set(chosen.filter(id => !blocked.includes(id))) });
const receipt: ProjectExportReceipt = { id: 'r', projectId: 'p', projectCreatedAt: 1, at: 1, delivery: 'folder', total: 40, requested: 28, failed: 2, unrequested: 10, outcome: 'stopped' };
const job = (id: string, createdAt: number, status: string, over: object = {}) => ({ id, createdAt, status, ...over }) as unknown as AutomationJobRecord;
const health = (over: Partial<ProjectHealthInput> = {}) => projectHealth({
  overview: { ids: ids(['a', 'b']), lastExport: null, toDeliver: 2, readyToDeliver: 2, deliveredEditedOnly: false }, receipt: null, jobs: [], storage: null, linked: NO_LINKED_TROUBLE, unsaved: new Set(), ...over,
});

describe('projectHealth', () => {
  it('is quiet when nothing is in the way', () => {
    expect(health({ storage: { usageBytes: 79, quotaBytes: 100 }, jobs: [job('j', 1, 'succeeded')] })).toEqual([]);
  });
  it('after a failed export names what was missed, until those photos are delivered', () => {
    const overview = { ids: ids(['a']), lastExport: 'stopped' as const, toDeliver: 12, readyToDeliver: 12, deliveredEditedOnly: false };
    expect(health({ overview, receipt })).toMatchObject([{ kind: 'export-short' }]);
    expect(health({ overview: { ...overview, toDeliver: 0, readyToDeliver: 0 }, receipt })).toEqual([]);
    // After a partial edited export, untouched todo photos do not keep export-short alive once ready photos are settled.
    const editedShort = { ids: ids(['a']), lastExport: 'partial' as const, toDeliver: 20, readyToDeliver: 1, deliveredEditedOnly: true };
    expect(health({ overview: editedShort, receipt })).toMatchObject([{ kind: 'export-short' }]);
    expect(health({ overview: { ...editedShort, toDeliver: 19, readyToDeliver: 0 }, receipt })).toEqual([]);
  });
  it('names a failed run only while it is the newest', () => {
    expect(health({ jobs: [job('old', 1, 'succeeded'), job('bad', 2, 'failed')] })).toEqual([{ kind: 'run-failed', jobId: 'bad' }]);
    expect(health({ jobs: [job('bad', 1, 'failed'), job('new', 2, 'succeeded')] })).toEqual([]);
  });
  it('names storage, paused results, unsaved edits and photos on another device', () => {
    const issues = health({
      overview: { ids: ids(['a', 'b'], ['b']), lastExport: null, toDeliver: 1, readyToDeliver: 1, deliveredEditedOnly: false }, storage: { usageBytes: 91, quotaBytes: 100 },
      jobs: [job('full', 1, 'paused', { methodHold: { kind: 'storage-full' } })], unsaved: new Set(['a', 'rejected']),
    });
    expect(issues.map(issue => issue.kind)).toEqual(['not-here', 'results-full', 'storage-low', 'unsaved']);
    expect(issues[3]).toMatchObject({ count: 1 });
  });
  it('names missing files of chosen photos only', () => {
    expect(health({ linked: { missing: [ref('a'), ref('rejected')], changed: [] } })).toEqual([{ kind: 'unreadable', count: 1, firstTitle: 'a' }]);
  });
});

describe('checkLinkedPhotos', () => {
  it('names files that are gone, not files it may not look at, and never asks', async () => {
    const answers: Record<string, unknown> = { gone: { ok: false, reason: 'missing' }, locked: { ok: false, reason: 'denied' }, fine: { ok: true, file: { lastModified: 1 } }, rewritten: { ok: true, file: { lastModified: 2 } } };
    const prompts: boolean[] = [];
    const read = async (source: LibraryDocumentRef['source'], options: { prompt: boolean }) => {
      prompts.push(options.prompt);
      return answers[(source as { handle: { name: string } }).handle.name] as never;
    };
    const found = await checkLinkedPhotos([...['gone', 'locked', 'fine', 'rewritten'].map(id => ref(id, 1, 'handle')), ref('stored')], new AbortController().signal, read);
    expect(found.missing.map(entry => entry.id)).toEqual(['gone']);
    expect(found.changed.map(entry => entry.id)).toEqual(['rewritten']);
    expect(prompts).toEqual([false, false, false, false]);
  });
});
