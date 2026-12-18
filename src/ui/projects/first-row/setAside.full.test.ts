// @vitest-environment jsdom
/**
 * "Not This One" through the real holds store when its list of runs is full. The store keeps the Holds of 20 runs;
 * a set-aside must never leave it silently, or Keep would take the result back. The second test is expected to fail
 * until the holds store stops pushing a run out on its own (fix lane fix-w3); once it passes, `it.fails` turns red
 * and the integrator changes it to `it`.
 */
import { beforeEach, expect, it } from 'vitest';
import { loadHolds, setHold } from '@/ui/projects/projectMethodReviewHolds';
import { setResultAside, type SetAsidePorts } from './setAside';

const project = { id: 'project', createdAt: 1 };
const RUNS_THE_LIST_HOLDS = 20;

function recordingPorts() {
  const rows: unknown[] = [];
  const ports: SetAsidePorts = { setHold, record: async event => { rows.push(event); return true; } };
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

it.fails('keeps a set-aside held while 20 later runs each try to set a Hold', () => {
  const { ports } = recordingPorts();
  expect(setResultAside(ports, { project, jobId: 'run-0', ordinal: 3, documentRefId: 'photo-3', outputDigest: null })).toBe(true);
  // Whether the store refuses a later run's Hold or makes room some other way, it may not drop this one.
  for (let index = 1; index <= RUNS_THE_LIST_HOLDS; index += 1) setHold(project, `run-${index.toString()}`, 0, 'photo-0', true);
  const held = loadHolds(project, 'run-0');
  expect(held.ok && held.holds.get(3) === 'photo-3').toBe(true);
});
