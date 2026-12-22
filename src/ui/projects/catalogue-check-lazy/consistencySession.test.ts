// @vitest-environment node
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConsistencyMeasurement } from '@/lib/library/projectConsistencyStore';
import type { LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { consistencyCheckState, startConsistencyCheck, stopConsistencyCheck, type ConsistencyMeasurer } from './consistencySession';

const measurement: ConsistencyMeasurement = {
  width: 100, height: 100, kind: 'scene', backdrop: null, uneven: null, mean: 0.5, highlight: 0.9, shadow: 0.1, neutral: null, framing: null, cropped: false, sharpness: null,
};
const project = (count: number, version: (index: number) => string = () => 'v1') => ({
  id: 'p1', name: 'Mugs', createdAt: 1, updatedAt: 1,
  documents: Array.from({ length: count }, (_, i) => ({ id: `r${i}`, title: `r${i}`, width: 100, height: 100, addedAt: 1, thumbnail: null, source: { kind: 'snapshot', tileDocumentId: `t${i}-${version(i)}` } })),
}) as unknown as LibraryProject;

const asked: string[] = [];
let answer: (tileId: string) => Promise<ConsistencyMeasurement | null>;
const measurer = (): ConsistencyMeasurer => ({
  measure: async request => { const id = request.kind === 'consistency-snapshot' ? request.tileId : ''; asked.push(id); return answer(id); },
  close: () => {},
});
const start = (value: LibraryProject, ids: ReadonlySet<string> | null = null) => {
  useLibraryStore.setState({ projects: [value] });
  startConsistencyCheck(value, ids, false, measurer);
};
const settled = () => vi.waitFor(() => expect(consistencyCheckState().phase).toBe('done'), { timeout: 20_000 });

describe('consistency check run', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory()); vi.stubGlobal('IDBKeyRange', IDBKeyRange);
    stopConsistencyCheck(); asked.length = 0; answer = async () => measurement;
  });

  it('measures each photo version once: a later check reads the rest from this device', async () => {
    start(project(60)); await settled();
    expect(asked).toHaveLength(60);
    expect(consistencyCheckState()).toMatchObject({ done: 60, total: 60, unreadable: 0 });
    stopConsistencyCheck(); asked.length = 0;
    start(project(61, i => i === 5 ? 'v2' : 'v1')); await settled();
    expect(asked.sort()).toEqual(['t5-v2', 't60-v1']);
    expect(consistencyCheckState().photos).toHaveLength(61);
  });

  it('counts a photo it cannot read and carries on', async () => {
    answer = async id => id === 't3-v1' ? null : measurement;
    start(project(8)); await settled();
    expect(consistencyCheckState()).toMatchObject({ done: 8, unreadable: 1 });
    expect(consistencyCheckState().photos.map(photo => photo.refId)).not.toContain('r3');
  });

  it('checks only the photos asked for, and carries on when the same check is asked for again', async () => {
    let release = () => {};
    const gate = new Promise<void>(resolve => { release = resolve; });
    answer = async () => { await gate; return measurement; };
    const value = project(10), ids = new Set(['r1', 'r2']);
    start(value, ids); start(value, new Set(ids));
    release(); await settled();
    expect(asked.sort()).toEqual(['t1-v1', 't2-v1']);
  });

  it('publishes nothing from a check that was replaced', async () => {
    let release = () => {};
    const gate = new Promise<void>(resolve => { release = resolve; });
    answer = async id => { if (id.startsWith('t0')) await gate; return measurement; };
    start(project(4)); start(project(4), new Set(['r2', 'r3'])); await settled();
    release(); await new Promise(resolve => setTimeout(resolve, 20));
    expect(consistencyCheckState()).toMatchObject({ phase: 'done', total: 2 });
  });
});
