// @vitest-environment jsdom
/**
 * "Not This One" through the real holds store when its list of runs is full. The store keeps the Holds of 20 runs;
 * a set-aside must never leave it silently, or Keep would take the result back. The ports are the page's own.
 */
import { beforeEach, expect, it } from 'vitest';
import { loadHolds, pruneHolds, setHold } from '@/ui/projects/projectMethodReviewHolds';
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

it('keeps a set-aside held while 20 later runs each try to set a Hold', () => {
  const { ports } = recordingPorts();
  expect(setResultAside(ports, { project, jobId: 'run-0', ordinal: 3, documentRefId: 'photo-3', outputDigest: null })).toBe(true);
  // Whether the store refuses a later run's Hold or makes room some other way, it may not drop this one.
  for (let index = 1; index <= RUNS_THE_LIST_HOLDS; index += 1) setHold(project, `run-${index.toString()}`, 0, 'photo-0', true);
  const held = loadHolds(project, 'run-0');
  expect(held.ok && held.holds.get(3) === 'photo-3').toBe(true);
});

it('a Not This One never pushes out another run\'s Hold: a full list of other runs refuses it', () => {
  const { ports } = recordingPorts();
  for (let index = 1; index <= RUNS_THE_LIST_HOLDS; index += 1) setHold(project, `run-${index.toString()}`, 0, 'photo-0', true);
  expect(setResultAside(ports, { project, jobId: 'run-0', ordinal: 3, documentRefId: 'photo-3', outputDigest: null })).toBe(false);
  const first = loadHolds(project, 'run-1');
  expect(first.ok && first.holds.get(0) === 'photo-0').toBe(true);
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
