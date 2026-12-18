// @vitest-environment jsdom
/**
 * "Not This One" through the real holds store when its list of runs is full. The store keeps the Holds of 20 runs and
 * pushes out the oldest; a set-aside stays out of Keep through its own list, capped at 200 runs. The ports are the page's own.
 */
import { beforeEach, expect, it } from 'vitest';
import { loadHolds, loadHoldsWithAsides, MAX_ASIDE_JOBS, pruneHolds, setHold } from '@/ui/projects/projectMethodReviewHolds';
import { putResultBack, setResultAside, type SetAsidePorts } from './setAside';
import { SET_ASIDE_RECORD_PORTS } from './useSetAside';

const project = { id: 'project', createdAt: 1 };
const RUNS_THE_LIST_HOLDS = 20;

function recordingPorts() {
  const rows: unknown[] = [];
  const ports: SetAsidePorts = { ...SET_ASIDE_RECORD_PORTS, record: async event => { rows.push(event); return true; } };
  return { rows, ports };
}

beforeEach(() => { window.localStorage.clear(); });

it('a refused hold writes no record row and reports the result as not set aside', async () => {
  const { rows, ports } = recordingPorts();
  const refusing: SetAsidePorts = { ...ports, setHold: () => false };
  expect(setResultAside(refusing, { project, jobId: 'run-new', ordinal: 0, documentRefId: 'photo-0', outputDigest: null })).toBe(false);
  await Promise.resolve();
  expect(rows).toEqual([]);
});

it('a set-aside pushed out of the Holds list by 20 later runs still reads as held', () => {
  const { ports } = recordingPorts();
  expect(setResultAside(ports, { project, jobId: 'run-0', ordinal: 3, documentRefId: 'photo-3', outputDigest: null })).toBe(true);
  for (let index = 1; index <= RUNS_THE_LIST_HOLDS; index += 1) expect(setHold(project, `run-${index.toString()}`, 0, 'photo-0', true)).toBe(true);
  // The Holds list pushed its oldest run out, as it always did; the set-aside list still names the result.
  const plain = loadHolds(project, 'run-0');
  expect(plain.ok && plain.holds.size).toBe(0);
  const held = loadHoldsWithAsides(project, 'run-0', ordinal => `photo-${ordinal.toString()}`);
  expect(held.ok && held.holds.get(3)).toBe('photo-3');
});

it('after 25 runs with a set-aside each, Not This One and Review\'s Hold still work on a new run, and none is lost', () => {
  const { ports } = recordingPorts();
  for (let run = 0; run < 25; run += 1) {
    expect(setResultAside(ports, { project, jobId: `run-${run.toString()}`, ordinal: 2, documentRefId: 'photo-2', outputDigest: null })).toBe(true);
  }
  expect(setResultAside(ports, { project, jobId: 'run-new', ordinal: 4, documentRefId: 'photo-4', outputDigest: null })).toBe(true);
  expect(setHold(project, 'run-newer', 1, 'photo-1', true)).toBe(true);
  for (const run of [...Array.from({ length: 25 }, (_, index) => `run-${index.toString()}`), 'run-new']) {
    const held = loadHoldsWithAsides(project, run, ordinal => `photo-${ordinal.toString()}`);
    expect(held.ok && [...held.holds.values()]).toEqual([run === 'run-new' ? 'photo-4' : 'photo-2']);
  }
  // The list holds run ids and ordinals only.
  expect(JSON.parse(window.localStorage.getItem('gimpshop.projectMethodReview.asides.v1:project:1') ?? 'null').jobs['run-0']).toEqual([2]);
});

it('keeps the newest 200 runs\' set-asides; an older run falls off and reads as not set aside', () => {
  const { ports } = recordingPorts();
  for (let run = 0; run <= MAX_ASIDE_JOBS; run += 1) {
    expect(setResultAside(ports, { project, jobId: `run-${run.toString()}`, ordinal: 0, documentRefId: 'photo-0', outputDigest: null })).toBe(true);
  }
  const target = () => 'photo-0';
  const oldest = loadHoldsWithAsides(project, 'run-0', target);
  expect(oldest.ok && oldest.holds.size).toBe(0);
  const next = loadHoldsWithAsides(project, 'run-1', target);
  expect(next.ok && next.holds.get(0)).toBe('photo-0');
  const saved = JSON.parse(window.localStorage.getItem('gimpshop.projectMethodReview.asides.v1:project:1') ?? 'null') as { jobs: object };
  expect(Object.keys(saved.jobs)).toHaveLength(MAX_ASIDE_JOBS);
});

it('Review releasing a set-aside\'s Hold also clears its mark, so the result is ready again', () => {
  const { ports } = recordingPorts();
  expect(setResultAside(ports, { project, jobId: 'run-0', ordinal: 3, documentRefId: 'photo-3', outputDigest: null })).toBe(true);
  for (let index = 1; index <= RUNS_THE_LIST_HOLDS; index += 1) setHold(project, `run-${index.toString()}`, 0, 'photo-0', true);
  expect(setHold(project, 'run-0', 3, 'photo-3', false)).toBe(true);
  const after = loadHoldsWithAsides(project, 'run-0', () => 'photo-3');
  expect(after.ok && after.holds.size).toBe(0);
});

it('Review\'s prune keeps a set-aside, and Put Back lets the run be pushed out again', () => {
  const { ports } = recordingPorts();
  expect(setResultAside(ports, { project, jobId: 'run-0', ordinal: 3, documentRefId: 'photo-3', outputDigest: null })).toBe(true);
  pruneHolds(project, 'run-0', new Set());
  const pruned = loadHolds(project, 'run-0');
  expect(pruned.ok && pruned.holds.get(3) === 'photo-3').toBe(true);
  expect(putResultBack(ports, { project, jobId: 'run-0', ordinal: 3, documentRefId: 'photo-3' })).toBe(true);
  setHold(project, 'run-0', 5, 'photo-5', true);
  for (let index = 1; index <= RUNS_THE_LIST_HOLDS; index += 1) setHold(project, `run-${index.toString()}`, 0, 'photo-0', true);
  const after = loadHolds(project, 'run-0');
  expect(after.ok && after.holds.size === 0).toBe(true);
});
