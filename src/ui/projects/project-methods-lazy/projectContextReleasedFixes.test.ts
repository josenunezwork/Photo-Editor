import { describe, expect, it } from 'vitest';
import type { PhotoSceneV1 } from '@/lib/automation/project/context/contextTypes';
import {
  photoSceneLogKey, readReleasedScenes, recordReleasedScene, type ReleasedSceneJobV1,
} from '@/lib/automation/project/context/photoSceneLog';
import { sceneCheckFirst, scoreSceneTighten } from '@/lib/automation/project/context/sceneTighten';
import type { AutomationJobItem, AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { ProjectMethodFix, ProjectMethodFixKind } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { readReleasedSceneFixes, type ReleasedFixSourceDeps } from './projectContextReleasedFixes';

const project = { id: 'ctx-project', createdAt: 90, documents: [] as LibraryDocumentRef[] };
const LOOK = 'look-a';
const DARK: PhotoSceneV1 = { backdrop: 'plain-dark', lighting: 'dim' };
const LIGHT: PhotoSceneV1 = { backdrop: 'plain-light', lighting: 'even' };

function photo(id: string, versions = 0): LibraryDocumentRef {
  return { id, title: id, width: 10, height: 10, revisionAtAdd: 1, source: { kind: 'snapshot', tileDocumentId: `tile-${id}` },
    ...(versions ? { versions: Array.from({ length: versions }, () => ({})) } : {}) } as unknown as LibraryDocumentRef;
}
const head = (id: string, versions = 0) => ({ tileDocumentId: `tile-${id}`, revisionAtAdd: 1, versionCount: versions });
function job(id: string, recipeId: string): AutomationJobRecord {
  return { id, plan: { kind: 'project-method-v1', recipeId, target: { kind: 'project', projectId: project.id },
    projectMethod: { projectCreatedAt: project.createdAt } } } as unknown as AutomationJobRecord;
}
const held = (jobId: string, ordinal: number, documentRefId: string) => ({
  jobId, ordinal, documentRefId, status: 'skipped', needsCheck: true, startedAt: 1, endedAt: 2, exportCount: 0,
  skipReason: 'margin-text', methodFailureJson: JSON.stringify({ failures: ['margin-text'] }),
}) as unknown as AutomationJobItem;
const ready = (jobId: string, ordinal: number, documentRefId: string) => ({
  jobId, ordinal, documentRefId, status: 'succeeded', startedAt: 1, endedAt: 3, exportCount: 0, skipReason: null,
  methodResult: { candidateId: `method:${jobId}:${ordinal}`, payloadDigest: 'd', storageBytes: 1, executionJson: '{}' },
}) as unknown as AutomationJobItem;
const fix = (jobId: string, ordinal: number, id: string, kind: ProjectMethodFixKind, recorded = head(id), fixed = recorded,
  decidedAt = 50): ProjectMethodFix => ({ jobId, ordinal, documentRefId: id, kind, recordedHead: recorded, fixedHead: fixed, decidedAt });

function fixture() {
  // a, b: fixed by hand and still on that head; c: fixed by hand then saved again (moved on); d: Use the Original;
  // e: released, not fixed; h: held (the hold-reason reader's); x: other Look.
  const documents = [photo('a', 1), photo('b', 1), photo('c', 2), photo('d'), photo('e'), photo('h'), photo('x', 1),
    photo('f'), photo('g', 1)];
  const items: Record<string, AutomationJobItem[]> = {
    'job-1': [ready('job-1', 0, 'a'), ready('job-1', 1, 'c'), ready('job-1', 2, 'd'), ready('job-1', 3, 'e'), held('job-1', 4, 'h')],
    'job-2': [ready('job-2', 0, 'b'), ready('job-2', 1, 'f'), ready('job-2', 2, 'g')],
    'job-other-look': [ready('job-other-look', 0, 'x')],
  };
  const logs: Record<string, ReleasedSceneJobV1> = {
    'job-1': { jobId: 'job-1', updatedAt: 10, entries: [{ ordinal: 0, scene: DARK }, { ordinal: 1, scene: DARK },
      { ordinal: 2, scene: LIGHT }, { ordinal: 3, scene: DARK }, { ordinal: 4, scene: DARK }] },
    'job-2': { jobId: 'job-2', updatedAt: 20, entries: [{ ordinal: 0, scene: DARK }, { ordinal: 1, scene: LIGHT }, { ordinal: 2, scene: DARK }] },
    'job-other-look': { jobId: 'job-other-look', updatedAt: 30, entries: [{ ordinal: 0, scene: DARK }] },
  };
  const scenesRead: string[] = [];
  const deps: ReleasedFixSourceDeps = {
    database: {
      list: async () => ({ jobs: [job('job-2', LOOK), job('job-1', LOOK), job('job-other-look', 'look-b')], corruptCount: 0 }),
      listItems: async (jobId: string) => ({ items: items[jobId] ?? [], corruptCount: 0 }),
    },
    readScenes: (projectId, lookId, jobId) => { scenesRead.push(`${projectId}/${lookId}/${jobId}`); return logs[jobId] ?? null; },
    loadFixes: () => ({ ok: true, fixes: [
      fix('job-1', 0, 'a', 'by-hand', head('a'), head('a', 1), 15),
      fix('job-1', 1, 'c', 'by-hand', head('c'), head('c', 1), 16),
      fix('job-1', 2, 'd', 'original', head('d'), head('d'), 17),
      fix('job-1', 4, 'h', 'ask', head('h'), head('h'), 18),
      fix('job-2', 0, 'b', 'ask', head('b'), head('b', 1), 25),
      // Recorded as Use the Original but pixels changed: inconsistent, left out like the hold-reason reader does.
      fix('job-2', 2, 'g', 'original', head('g'), head('g', 1), 26),
      fix('job-other-look', 0, 'x', 'by-hand', head('x'), head('x', 1), 35),
    ] }),
  };
  return { deps, documents, scenesRead };
}

describe('readReleasedSceneFixes', () => {
  it('joins fixes of released rows still on the fixed head to their logged scene, for the given Look only', async () => {
    const { deps, documents, scenesRead } = fixture();
    const read = await readReleasedSceneFixes({ ...project, documents }, LOOK, deps);
    expect(read.events).toEqual([
      { jobId: 'job-1', ordinal: 0, scene: DARK, outcome: 'fixed-by-hand', at: 15 },
      { jobId: 'job-1', ordinal: 2, scene: LIGHT, outcome: 'original', at: 17 },
      { jobId: 'job-1', ordinal: 3, scene: DARK, outcome: 'released', at: 10 },
      { jobId: 'job-2', ordinal: 0, scene: DARK, outcome: 'fixed-in-ask', at: 25 },
      { jobId: 'job-2', ordinal: 1, scene: LIGHT, outcome: 'released', at: 20 },
    ]);
    expect(read.counts).toEqual([
      { jobId: 'job-1', scene: DARK, released: 2, notFixed: 1 },
      { jobId: 'job-1', scene: LIGHT, released: 1, notFixed: 0 },
      { jobId: 'job-2', scene: DARK, released: 1, notFixed: 0 },
      { jobId: 'job-2', scene: LIGHT, released: 1, notFixed: 1 },
    ]);
    expect(read.jobs.map(entry => [entry.jobId, entry.at])).toEqual([['job-1', 10], ['job-2', 20]]);
    expect(scenesRead).toEqual(['ctx-project/look-a/job-2', 'ctx-project/look-a/job-1']);
    // The joined history feeds the pure rule and meter directly.
    expect(sceneCheckFirst(read.events).map(entry => entry.why.sentence))
      .toEqual(['Checked first: you fixed 2 released photos on a dark plain backdrop in dim light in 2 runs.']);
    expect(scoreSceneTighten(read.jobs).total).toMatchObject({ released: 5, fixed: 3, wouldHold: 0 });
  });

  it('reads nothing for a job with no scene log, and nothing when the ledger is unreadable', async () => {
    const { deps, documents } = fixture();
    const read = await readReleasedSceneFixes({ ...project, documents }, LOOK, { ...deps, readScenes: () => null });
    expect(read).toEqual({ events: [], counts: [], jobs: [], unreadableJobIds: [] });
    const noLedger = await readReleasedSceneFixes({ ...project, documents }, LOOK, { ...deps, loadFixes: () => ({ ok: false }) });
    expect(noLedger.events.every(event => event.outcome === 'released')).toBe(true);
    expect(noLedger.events).toHaveLength(7);
  });

  it('reports a job whose stored scene log is unreadable instead of silently dropping it (review round 2)', async () => {
    const { deps, documents } = fixture();
    const map = new Map<string, string>();
    const local = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => { map.set(k, v); },
      key: (i: number) => [...map.keys()][i] ?? null,
      get length() { return map.size; },
    };
    const storage = () => local;
    for (const ordinal of [0, 1, 2]) {
      expect(recordReleasedScene(project.id, LOOK, 'job-2', { ordinal, scene: ordinal === 1 ? LIGHT : DARK }, 20, storage)).toBe(true);
    }
    map.set(photoSceneLogKey(project.id, LOOK, 'job-1'), '{not json');
    const read = await readReleasedSceneFixes({ ...project, documents }, LOOK,
      { ...deps, readScenes: (projectId, lookId, jobId) => readReleasedScenes(projectId, lookId, jobId, storage) });
    expect(read.unreadableJobIds).toEqual(['job-1']);
    expect(read.jobs.map(entry => entry.jobId)).toEqual(['job-2']);
    // Reported, not recovered by overwriting: the bytes stay for the owner to inspect or remove.
    expect(map.get(photoSceneLogKey(project.id, LOOK, 'job-1'))).toBe('{not json');
    // A job with no log at all is not unreadable.
    const none = await readReleasedSceneFixes({ ...project, documents }, LOOK, { ...deps, readScenes: () => null });
    expect(none.unreadableJobIds).toEqual([]);
  });
});
