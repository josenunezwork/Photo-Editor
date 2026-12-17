import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { REVIEWED_ROLLBACK_REASON, assignCriticSeconds, formatTally, main, readTask, refuseHeldOut, tally, taskDirs } from './rungTally';

const root = mkdtempSync(join(tmpdir(), 'rung-tally-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const critic = (startMs: number, seconds: number) => ({ kind: 'model-turn', role: 'critic', route: 'critic', startMs, endMs: startMs + seconds * 1000 });
function writeTask(name: string, attempts: unknown[], events: unknown[], programs: Record<string, unknown> = {}) {
  const dir = join(root, 'out', name);
  mkdirSync(join(dir, 'runs', 'live-task', 'programs'), { recursive: true });
  writeFileSync(join(dir, 'timeline.json'), JSON.stringify({ wallMs: 1, events }));
  writeFileSync(join(dir, 'runs', 'live-task', 'programs', '1.json'), JSON.stringify({ attempts: [] }));
  writeFileSync(join(dir, 'runs', 'live-task', 'programs', '3.json'), JSON.stringify({ attempts }));
  for (const [file, body] of Object.entries(programs)) writeFileSync(join(dir, 'runs', 'live-task', 'programs', file), JSON.stringify(body));
  return dir;
}

// Fixture A (an R06-like task): two first-draft reviews, then ring-expand and touch-up reviewed and rolled back, a refused
// model turn (no review), an applied touch-up (reviewed), and a cannot-meet close.
const a = writeTask('A-r1', [
  { rung: 'host:adjust-matte:ring-expand', outcome: 'superseded', reason: REVIEWED_ROLLBACK_REASON },
  { rung: 'host:touch-up-over', outcome: 'superseded', reason: REVIEWED_ROLLBACK_REASON },
  { rung: 'model:repair-layer', outcome: 'refused', reason: 'invalid-proposal' },
  { rung: 'host:touch-up-over:residue-matte', outcome: 'applied' },
  { rung: 'cannot-meet', outcome: 'cannot-meet', reason: 'Cannot meet.' },
], [critic(1000, 3), critic(5000, 5), critic(12000, 11), critic(30000, 10), { kind: 'model-turn', role: 'planner', startMs: 45000, endMs: 50000 }, critic(56000, 6)],
{ '1.reply.json': { attempts: [{ rung: 'ignored', outcome: 'applied' }] } });
// Fixture B: a measured rollback (no review) and a reviewed ring-expand rollback.
writeTask('B-r1', [
  { rung: 'host:retry-source:inpaint:lama', outcome: 'superseded', reason: 'The scoped fallback did not measurably improve the physical witnesses.' },
  { rung: 'host:adjust-matte:ring-expand', outcome: 'superseded', reason: REVIEWED_ROLLBACK_REASON },
], [critic(1000, 4), critic(9000, 2.5)]);

describe('rungTally', () => {
  it('reads the highest-numbered program and assigns critic turns to reviewed rungs from the tail', () => {
    const task = readTask(a)!;
    expect(task.attempts.map(item => item.rung)).toHaveLength(5);
    expect(task.criticSecondsByAttempt).toEqual([11, 10, 0, 6, 0]);
    expect(assignCriticSeconds([{ rung: 'x', outcome: 'applied' }], [])).toEqual([0]);
  });

  it('tallies per rung kind on the two fixtures', () => {
    const tasks = taskDirs(root).map(readTask).filter(task => task !== null);
    expect(tasks).toHaveLength(2);
    const result = tally(tasks);
    expect(result.tasks).toBe(2);
    expect(result.tasksWithSupersededReview).toBe(2);
    expect(result.criticSecondsTotal).toBe(41.5);
    expect(result.criticSecondsOnSuperseded).toBe(23.5);
    const row = (rung: string) => result.rows.find(item => item.rung === rung);
    expect(row('host:adjust-matte:ring-expand')).toMatchObject({ applied: 0, superseded: 2, refused: 0, supersededReviewed: 2, criticSecondsOnSuperseded: 13.5 });
    expect(row('host:retry-source:inpaint:lama')).toMatchObject({ superseded: 1, supersededReviewed: 0, criticSecondsOnSuperseded: 0 });
    expect(row('model:repair-layer')).toMatchObject({ refused: 1 });
    expect(row('host:touch-up-over:residue-matte')).toMatchObject({ applied: 1 });
    expect(row('cannot-meet')).toMatchObject({ other: 1 });
    expect(formatTally(result).split('\n')[0]).toBe('tasks 2, with a reviewed-then-superseded rung 2, critic s 41.5, on superseded rungs 23.5');
    expect(main(['--', '--root', root])).toBe(formatTally(result));
    const jsonOut = join(root, 'tally.json');
    main(['--root', root, '--json', jsonOut]);
    const written = JSON.parse(readFileSync(jsonOut, 'utf8')) as { tasks: number; taskReceipts: unknown[] };
    expect(written.tasks).toBe(2);
    expect(written.taskReceipts).toHaveLength(2);
  });

  it('refuses held-out paths and never walks into them', () => {
    expect(() => refuseHeldOut('/x/heldout/y')).toThrow(/held-out/u);
    expect(() => main(['--root', join(root, 'holdout')])).toThrow(/held-out/u);
    mkdirSync(join(root, 'out', 'holdout-set', 'C-r1'), { recursive: true });
    expect(taskDirs(root).some(dir => dir.includes('holdout'))).toBe(false);
  });
});
