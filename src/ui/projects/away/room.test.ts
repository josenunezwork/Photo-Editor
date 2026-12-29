import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { ROOM_LIMIT_BYTES, roomFor, roomJobsFrom, type RoomJob } from './room';

const MIB = 1024 ** 2;
const GIB = 1024 ** 3;

function job(overrides: Partial<RoomJob> = {}): RoomJob {
  return {
    id: 'run-1',
    projectId: 'proj-a',
    bytes: 0,
    results: 0,
    paused: null,
    browserFull: false,
    ended: false,
    ...overrides,
  };
}

function record(overrides: {
  id?: string;
  kind?: AutomationJobRecord['plan']['kind'];
  projectId?: string;
  status?: AutomationJobRecord['status'];
  processed?: number;
  candidateStorageBytes?: number;
  omitSummary?: boolean;
  storageFullHold?: boolean;
} = {}): AutomationJobRecord {
  const kind = overrides.kind ?? 'project-method-v1';
  const status = overrides.status ?? 'running';
  return {
    id: overrides.id ?? 'job-1',
    status,
    createdAt: 1_000,
    updatedAt: 2_000,
    plan: {
      kind,
      target: overrides.projectId === undefined
        ? { kind: 'project', projectId: 'proj-a' }
        : { kind: 'project', projectId: overrides.projectId },
      ...(kind === 'project-method-v1' ? { projectMethod: { targets: [] } } : {}),
    },
    ...(overrides.omitSummary
      ? {}
      : {
          batchSummary: {
            total: 100,
            completed: overrides.processed ?? 0,
            processed: overrides.processed ?? 0,
            skipped: 0,
            exported: 0,
            nextOrdinal: overrides.processed ?? 0,
            activeOrdinal: null,
            activeTimeMs: null,
            resumeSafety: 'safe',
            ...(overrides.candidateStorageBytes !== undefined
              ? { candidateStorageBytes: overrides.candidateStorageBytes }
              : {}),
          },
        }),
    ...(overrides.storageFullHold
      ? { methodHold: { kind: 'storage-full', ordinal: 10, heldByOtherJobs: 0, neededBytes: 3 * MIB, at: 2_000 } }
      : {}),
  } as unknown as AutomationJobRecord;
}

describe('room limit pin', () => {
  it('matches the 4 GB candidate storage limit in projectMethodStorage.ts', () => {
    expect(ROOM_LIMIT_BYTES).toBe(4 * GIB);
    const source = readFileSync('src/lib/automation/project/jobs/projectMethodStorage.ts', 'utf8');
    expect(source).toMatch(/const MAX_CANDIDATE_STORAGE_BYTES = 4 \* 1024 \*\* 3;/);
  });
});

describe('a run the browser has no room for', () => {
  const held = job({ id: 'run-1', bytes: 28 * MIB, results: 17, paused: 'storage-full', browserFull: true });
  const roomWith = (...others: RoomJob[]) => roomFor({ jobs: [held, ...others], projectId: 'proj-a', runJobId: 'run-1' });

  it('sends the person to Review only when an ended run here holds something', () => {
    expect(roomWith().needsComputerRoom).toBe(true);
    expect(roomWith(job({ id: 'old', bytes: 0, ended: true }), job({ id: 'far', projectId: 'proj-b', bytes: MIB, ended: true })).needsComputerRoom).toBe(true);
    expect(roomWith(job({ id: 'old', bytes: MIB, ended: true })).needsComputerRoom).toBe(false);
    expect(roomWith(job({ id: 'old', bytes: null, ended: true })).needsComputerRoom).toBe(false);
  });

  it('reads the browser refusal from the hold, where the app limit names a number', () => {
    const own = record({ storageFullHold: true });
    expect(roomJobsFrom([own])[0]?.browserFull).toBe(false);
    expect(roomJobsFrom([{ ...own, methodHold: { ...own.methodHold!, heldByOtherJobs: null } }])[0]?.browserFull).toBe(true);
  });
});

describe('roomFor: Plan bar G and edge cases', () => {
  it('computes fits from the run average and shows it only under 200', () => {
    // 1,000 results at 3 MiB each leaves 1,096 MiB -> 365 more fit (not under 200).
    const plenty = roomFor({
      jobs: [job({ id: 'run-1', projectId: 'proj-a', bytes: 1_000 * 3 * MIB, results: 1_000 })],
      projectId: 'proj-a',
      runJobId: 'run-1',
    });
    expect(plenty.leftBytes).toBe(4 * GIB - 1_000 * 3 * MIB);
    expect(plenty.fits).toBe(Math.floor((4 * GIB - 1_000 * 3 * MIB) / (3 * MIB)));
    expect(plenty.fits).toBe(365);
    expect(plenty.showFits).toBe(false);
    expect(plenty.full).toBe(false);

    // 1,200 results at 3 MiB each leaves 496 MiB -> 165 more fit (under 200 -> shown).
    const low = roomFor({
      jobs: [job({ id: 'run-1', projectId: 'proj-a', bytes: 1_200 * 3 * MIB, results: 1_200 })],
      projectId: 'proj-a',
      runJobId: 'run-1',
    });
    expect(low.leftBytes).toBe(4 * GIB - 1_200 * 3 * MIB);
    expect(low.fits).toBe(165);
    expect(low.showFits).toBe(true);

    // 1,000 results at 3.6 MiB each leaves 496 MiB -> 137 more fit (under 200 -> shown).
    const heavy = roomFor({
      jobs: [job({ id: 'run-1', projectId: 'proj-a', bytes: Math.round(1_000 * 3.6 * MIB), results: 1_000 })],
      projectId: 'proj-a',
      runJobId: 'run-1',
    });
    expect(heavy.fits).toBe(137);
    expect(heavy.showFits).toBe(true);

    // 5,000 results at 0.5 MiB each leaves 1,596 MiB -> 3,192 more fit (does not show).
    const small = roomFor({
      jobs: [job({ id: 'run-1', projectId: 'proj-a', bytes: 5_000 * 0.5 * MIB, results: 5_000 })],
      projectId: 'proj-a',
      runJobId: 'run-1',
    });
    expect(small.fits).toBe(3_192);
    expect(small.showFits).toBe(false);
  });

  it('names other projects largest first only when they hold more than this project', () => {
    const more = roomFor({
      jobs: [
        job({ id: 'run-this', projectId: 'proj-a', bytes: Math.round(1.2 * GIB), results: 400 }),
        job({ id: 'run-other-1', projectId: 'proj-spring', bytes: Math.round(2.1 * GIB), results: 700 }),
      ],
      projectId: 'proj-a',
      runJobId: 'run-this',
    });
    expect(more.othersBytes).toBe(Math.round(2.1 * GIB));
    expect(more.others).toEqual([{ projectId: 'proj-spring', bytes: Math.round(2.1 * GIB) }]);

    const less = roomFor({
      jobs: [
        job({ id: 'run-this', projectId: 'proj-a', bytes: Math.round(1.2 * GIB), results: 400 }),
        job({ id: 'run-other-1', projectId: 'proj-spring', bytes: Math.round(0.9 * GIB), results: 300 }),
      ],
      projectId: 'proj-a',
      runJobId: 'run-this',
    });
    expect(less.othersBytes).toBe(Math.round(0.9 * GIB));
    expect(less.others).toEqual([]);

    // Equal bytes is not more than this project's.
    const equal = roomFor({
      jobs: [
        job({ id: 'run-this', projectId: 'proj-a', bytes: GIB, results: 300 }),
        job({ id: 'run-other-1', projectId: 'proj-spring', bytes: GIB, results: 300 }),
      ],
      projectId: 'proj-a',
      runJobId: 'run-this',
    });
    expect(equal.others).toEqual([]);

    // Multiple jobs across several other projects aggregate per project and sort largest first.
    const several = roomFor({
      jobs: [
        job({ id: 'run-this', projectId: 'proj-a', bytes: Math.round(0.5 * GIB), results: 200 }),
        job({ id: 'run-b1', projectId: 'proj-b', bytes: Math.round(0.4 * GIB), results: 100 }),
        job({ id: 'run-c1', projectId: 'proj-c', bytes: Math.round(1.0 * GIB), results: 300 }),
        job({ id: 'run-c2', projectId: 'proj-c', bytes: Math.round(1.1 * GIB), results: 320 }),
        job({ id: 'run-d1', projectId: 'proj-d', bytes: Math.round(0.9 * GIB), results: 250 }),
      ],
      projectId: 'proj-a',
      runJobId: 'run-this',
    });
    expect(several.others).toEqual([
      { projectId: 'proj-c', bytes: Math.round(1.0 * GIB) + Math.round(1.1 * GIB) },
      { projectId: 'proj-d', bytes: Math.round(0.9 * GIB) },
      { projectId: 'proj-b', bytes: Math.round(0.4 * GIB) },
    ]);
    expect(several.othersBytes).toBe(
      Math.round(0.4 * GIB) + Math.round(1.0 * GIB) + Math.round(1.1 * GIB) + Math.round(0.9 * GIB),
    );
  });

  it('returns fits as null under 20 results and never returns negative numbers', () => {
    const nineteen = roomFor({
      jobs: [job({ id: 'run-1', projectId: 'proj-a', bytes: Math.round(3.9 * GIB), results: 19 })],
      projectId: 'proj-a',
      runJobId: 'run-1',
    });
    expect(nineteen.fits).toBeNull();
    expect(nineteen.showFits).toBe(false);

    const twenty = roomFor({
      jobs: [job({ id: 'run-1', projectId: 'proj-a', bytes: Math.round(3.9 * GIB), results: 20 })],
      projectId: 'proj-a',
      runJobId: 'run-1',
    });
    expect(twenty.fits).toBe(0);
    expect(twenty.showFits).toBe(true);

    // Over-limit stored totals clamp to 0, never negative.
    const over = roomFor({
      jobs: [
        job({ id: 'run-1', projectId: 'proj-a', bytes: 3 * GIB, results: 1_000 }),
        job({ id: 'run-2', projectId: 'proj-b', bytes: 2 * GIB, results: 800 }),
      ],
      projectId: 'proj-a',
      runJobId: 'run-1',
    });
    expect(over.leftBytes).toBe(0);
    expect(over.fits).toBe(0);
  });

  it('sets full strictly when the run has a storage-full hold, hiding showFits', () => {
    const held = roomFor({
      jobs: [job({ id: 'run-1', projectId: 'proj-a', bytes: Math.round(3.9 * GIB), results: 1_240, paused: 'storage-full' })],
      projectId: 'proj-a',
      runJobId: 'run-1',
    });
    expect(held.full).toBe(true);
    expect(held.showFits).toBe(false);
    expect(held.waiting).toBe(1_240);

    // An older held job in the same project does not mark a different active run full.
    const otherHeld = roomFor({
      jobs: [
        job({ id: 'run-old', projectId: 'proj-a', bytes: 1 * GIB, results: 300, paused: 'storage-full' }),
        job({ id: 'run-new', projectId: 'proj-a', bytes: 2.5 * GIB, results: 900, paused: null }),
      ],
      projectId: 'proj-a',
      runJobId: 'run-new',
    });
    expect(otherHeld.full).toBe(false);
    expect(otherHeld.waiting).toBe(1_200);

    // Without a runJobId, neither full nor showFits fires.
    const noRun = roomFor({
      jobs: [job({ id: 'run-1', projectId: 'proj-a', bytes: Math.round(3.9 * GIB), results: 1_240, paused: 'storage-full' })],
      projectId: 'proj-a',
      runJobId: null,
    });
    expect(noRun.full).toBe(false);
    expect(noRun.fits).toBeNull();
    expect(noRun.showFits).toBe(false);
  });

  it('suppresses fits when an older job has unknown byte size instead of counting it as zero', () => {
    const unknownOther = roomFor({
      jobs: [
        job({ id: 'run-1', projectId: 'proj-a', bytes: Math.round(3.8 * GIB), results: 1_200 }),
        job({ id: 'run-legacy', projectId: 'proj-b', bytes: null, results: 500 }),
      ],
      projectId: 'proj-a',
      runJobId: 'run-1',
    });
    expect(unknownOther.fits).toBeNull();
    expect(unknownOther.showFits).toBe(false);

    // Paused for room still reports full even if an older job had unknown bytes.
    const unknownButFull = roomFor({
      jobs: [
        job({ id: 'run-1', projectId: 'proj-a', bytes: null, results: 400, paused: 'storage-full' }),
      ],
      projectId: 'proj-a',
      runJobId: 'run-1',
    });
    expect(unknownButFull.full).toBe(true);
    expect(unknownButFull.fits).toBeNull();
    expect(unknownButFull.waiting).toBe(400);
  });
});

describe('roomJobsFrom', () => {
  it('maps Look runs of every status and ignores non-Look jobs', () => {
    const mapped = roomJobsFrom([
      record({ id: 'running-look', projectId: 'proj-a', status: 'running', processed: 120, candidateStorageBytes: 360 * MIB }),
      record({ id: 'done-other', projectId: 'proj-b', status: 'succeeded', processed: 700, candidateStorageBytes: Math.round(2.1 * GIB) }),
      record({ id: 'paused-full', projectId: 'proj-a', status: 'paused', processed: 50, candidateStorageBytes: 150 * MIB, storageFullHold: true }),
      record({ id: 'legacy-unknown', projectId: 'proj-c', status: 'succeeded', processed: 40 }),
      record({ id: 'fresh-zero', projectId: 'proj-d', status: 'queued', processed: 0 }),
      record({ id: 'batch-not-look', kind: 'project-batch-v1', projectId: 'proj-a', status: 'running', processed: 99, candidateStorageBytes: 100 * MIB }),
    ]);

    expect(mapped).toEqual([
      { id: 'running-look', projectId: 'proj-a', bytes: 360 * MIB, results: 120, paused: null, browserFull: false, ended: false },
      { id: 'done-other', projectId: 'proj-b', bytes: Math.round(2.1 * GIB), results: 700, paused: null, browserFull: false, ended: true },
      { id: 'paused-full', projectId: 'proj-a', bytes: 150 * MIB, results: 50, paused: 'storage-full', browserFull: false, ended: false },
      { id: 'legacy-unknown', projectId: 'proj-c', bytes: null, results: 40, paused: null, browserFull: false, ended: true },
      { id: 'fresh-zero', projectId: 'proj-d', bytes: 0, results: 0, paused: null, browserFull: false, ended: false },
    ]);
  });
});

describe('zero writes: room modules contain no mutation or deletion paths', () => {
  const WRITE_TOKEN = /\b(?:transact|delete|release)/i;

  it.each([
    'src/ui/projects/away/room.ts',
    'src/ui/projects/away/roomCopy.ts',
    'src/ui/projects/away/RoomLine.tsx',
  ])('%s has no transact, delete or release references', file => {
    const source = readFileSync(file, 'utf8');
    expect(source.length).toBeGreaterThan(100);
    expect(WRITE_TOKEN.test(source), file).toBe(false);
  });

  it('catches forbidden write tokens on synthetic source', () => {
    expect(WRITE_TOKEN.test('ports.transact(store)')).toBe(true);
    expect(WRITE_TOKEN.test('candidates.delete(id)')).toBe(true);
    expect(WRITE_TOKEN.test('releaseStoppedRunCandidates(projectId)')).toBe(true);
  });
});
