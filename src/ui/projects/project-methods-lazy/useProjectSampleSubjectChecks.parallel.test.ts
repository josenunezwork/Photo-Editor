// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import type { ProjectSampleOption } from './projectMethodFlow';
import type { ProjectSampleSubject } from './projectMethodSampleSubject';
import type { ProjectSampleSubjectRequest } from './projectMethodSampleSubject.worker';
import { useProjectSampleSubjectChecks } from './useProjectSampleSubjectChecks';

/** A worker that answers only when the test says so. */
class FakeWorker {
  static all: FakeWorker[] = [];
  onmessage: ((event: { data: ProjectSampleSubject | null }) => void) | null = null;
  onerror: ((event: { preventDefault(): void }) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  posted: ProjectSampleSubjectRequest[] = [];
  open: string | null = null;
  terminated = false;
  constructor() { FakeWorker.all.push(this); }
  postMessage(request: ProjectSampleSubjectRequest) {
    if (this.open) throw new Error('posted while busy');
    this.posted.push(request);
    this.open = request.id;
  }
  terminate() { this.terminated = true; }
}

const IDS = ['a', 'b', 'c', 'd', 'e', 'f'];
const subject = (id: string) => ({ subjectConfidence: IDS.indexOf(id) + 1, framing: [id] }) as unknown as ProjectSampleSubject;
const options = IDS.map(id => ({ sample: { id } })) as unknown as readonly ProjectSampleOption[];
const project = { id: 'p', createdAt: 1, documents: IDS.map(id => ({ id })) } as unknown as Pick<LibraryProject, 'id' | 'createdAt' | 'documents'>;
const suggest = (_results: ReadonlyMap<string, ProjectSampleSubject | null> | null): readonly string[] => [];

let maxInFlight = 0;
const inFlight = () => FakeWorker.all.filter(worker => worker.open && !worker.terminated);
const track = () => { maxInFlight = Math.max(maxInFlight, inFlight().length); };

function mount(cores: number, selected: readonly string[] | null = IDS, suggestFrom = suggest) {
  FakeWorker.all = [];
  maxInFlight = 0;
  vi.stubGlobal('Worker', FakeWorker);
  vi.stubGlobal('navigator', { ...globalThis.navigator, hardwareConcurrency: cores });
  const hook = renderHook(() => useProjectSampleSubjectChecks(true, options, options, selected, suggestFrom, project, false));
  track();
  return hook;
}

/** Answers one open check (picked by `choose`) and lets React render and run effects. */
async function answer(choose: (open: FakeWorker[]) => FakeWorker, value?: (id: string) => ProjectSampleSubject | null | 'error') {
  const worker = choose(inFlight());
  const id = worker.open!;
  worker.open = null;
  const data = value ? value(id) : subject(id);
  await act(async () => {
    if (data === 'error') worker.onerror?.({ preventDefault() {} });
    else worker.onmessage?.({ data });
    await Promise.resolve();
  });
  track();
}

async function drain(choose: (open: FakeWorker[]) => FakeWorker, value?: (id: string) => ProjectSampleSubject | null | 'error') {
  while (inFlight().length) await answer(choose, value);
}

const entries = (map: ReadonlyMap<string, ProjectSampleSubject | null> | null) => [...(map ?? new Map()).entries()];

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('useProjectSampleSubjectChecks worker pool', () => {
  it('checks several photos at once, at most three, from the production pump', async () => {
    const hook = mount(8);
    // The second request is posted before the first answers.
    expect(inFlight().length).toBe(3);
    await drain(open => open[0]!);
    expect(maxInFlight).toBe(3);
    expect(FakeWorker.all.length).toBe(3);
    expect(entries(hook.result.current.exactSubjects).map(([id]) => id)).toEqual(IDS);
  });

  it('stores the same map, in the same order, as one-at-a-time checks for any answer order', async () => {
    const serial = mount(1);
    await drain(open => open[0]!);
    expect(maxInFlight).toBe(1);
    const expected = entries(serial.result.current.exactSubjects);
    expect(expected.map(([id]) => id)).toEqual(IDS);
    cleanup();
    for (const choose of [(open: FakeWorker[]) => open[open.length - 1]!, (open: FakeWorker[]) => open[1] ?? open[0]!]) {
      const parallel = mount(8);
      await drain(choose);
      expect(maxInFlight).toBeGreaterThan(1);
      expect(entries(parallel.result.current.exactSubjects)).toEqual(expected);
      cleanup();
    }
  });

  it('marks the running photo and everything queued unavailable when a worker fails, as one-at-a-time checks do', async () => {
    const failOn = (bad: string) => (id: string) => id === bad ? 'error' as const : subject(id);
    const serial = mount(1);
    await drain(open => open[0]!, failOn('c'));
    const expected = entries(serial.result.current.exactSubjects);
    expect(expected).toEqual([['a', subject('a')], ['b', subject('b')], ['c', null], ['d', null], ['e', null], ['f', null]]);
    cleanup();
    const parallel = mount(8);
    // The failing check answers first, ahead of its turn.
    await drain(open => open.find(worker => worker.open === 'c') ?? open[0]!, failOn('c'));
    expect(entries(parallel.result.current.exactSubjects)).toEqual(expected);
    expect(FakeWorker.all.every(worker => worker.terminated)).toBe(true);
  });

  it('chooses the same samples as one-at-a-time checks when a refused suggestion is replaced', async () => {
    // Like the Look's suggestion: keep the first three unless one is refused, then refill from checked photos in stored order.
    const refill = (results: ReadonlyMap<string, ProjectSampleSubject | null> | null) => {
      const usable = IDS.filter(id => !results?.get(id)?.subjectRefusal);
      const kept = ['a', 'b', 'c'].filter(id => usable.includes(id));
      for (const id of [...(results?.keys() ?? []), ...usable]) if (kept.length < 3 && usable.includes(id) && !kept.includes(id)) kept.push(id);
      return kept;
    };
    const refuseA = (id: string) => id === 'a' ? { ...subject(id), subjectRefusal: 'no-subject' } as unknown as ProjectSampleSubject : subject(id);
    const serial = mount(1, null, refill);
    await drain(open => open[0]!, refuseA);
    const expected = entries(serial.result.current.exactSubjects);
    const chosen = serial.result.current.suggested;
    expect(chosen).toEqual(['b', 'c', 'd']);
    cleanup();
    for (const choose of [(open: FakeWorker[]) => open[open.length - 1]!, (open: FakeWorker[]) => open[0]!]) {
      const parallel = mount(8, null, refill);
      await drain(choose, refuseA);
      expect(maxInFlight).toBeGreaterThan(1);
      expect(entries(parallel.result.current.exactSubjects)).toEqual(expected);
      expect(parallel.result.current.suggested).toEqual(chosen);
      cleanup();
    }
  });

  it('terminates every pool worker on unmount', async () => {
    const hook = mount(8);
    expect(FakeWorker.all.length).toBe(3);
    hook.unmount();
    expect(FakeWorker.all.every(worker => worker.terminated)).toBe(true);
  });
});
