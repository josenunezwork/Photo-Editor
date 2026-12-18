import { expect, it } from 'vitest';
import { runOrderedProjectMethodWindow } from './projectMethodBatchPool';

/** Runs four ordinals through the window and records when each preparation starts and each commit returns. */
async function order(workers: number, lookAhead?: number) {
  const log: string[] = [];
  await runOrderedProjectMethodWindow<number>({
    from: 0, end: 4, workers, ...(lookAhead === undefined ? {} : { lookAhead }), byteLimit: Infinity, estimateBytes: () => 1,
    async prepare(ordinal) { log.push(`prepare ${ordinal}`); return ordinal; },
    async commit(ordinal) {
      // The commit waits a few tasks, so any preparation the window allows before it returns gets to start.
      await new Promise(resolve => setTimeout(resolve, 5));
      log.push(`committed ${ordinal}`);
      return true;
    },
  });
  return log;
}

it('with one worker and no look-ahead, starts a photo only after the previous photo is stored', async () => {
  expect(await order(1, 0)).toEqual([
    'prepare 0', 'committed 0', 'prepare 1', 'committed 1', 'prepare 2', 'committed 2', 'prepare 3', 'committed 3',
  ]);
});

it('by default lets one worker start the next photo while the previous one is stored', async () => {
  const log = await order(1);
  expect(log.indexOf('prepare 1')).toBeLessThan(log.indexOf('committed 0'));
  expect(log.filter(entry => entry.startsWith('committed'))).toEqual(['committed 0', 'committed 1', 'committed 2', 'committed 3']);
  expect(await order(1, 1)).toEqual(log);
});

it('never holds more than workers plus look-ahead photos in the window', async () => {
  for (const [workers, lookAhead] of [[2, 0], [2, 2], [3, 1]] as const) {
    const log = await order(workers, lookAhead);
    let open = 0;
    let most = 0;
    for (const entry of log) {
      open += entry.startsWith('prepare') ? 1 : -1;
      most = Math.max(most, open);
    }
    expect(most).toBe(Math.min(4, workers + lookAhead));
  }
});
