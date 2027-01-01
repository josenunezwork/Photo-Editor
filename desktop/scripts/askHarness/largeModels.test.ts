/** Two large models never hold memory at the same time in one process, and none holds up whoever pressed Stop. */
import { expect, it, vi } from 'vitest';

import { inTurn, restModels, type LargeModel } from './largeModels';

it('lets one work at a time, and one gives its memory back before another one comes', async () => {
  const told: string[] = [], soon = (): Promise<void> => new Promise((done) => { setTimeout(done, 5); });
  const never = new AbortController().signal, model = (name: string, rest = soon): LargeModel => ({ rest: async () => { told.push(`${name} goes`); await rest(); told.push(`${name} is gone`); }, end: vi.fn() }), cutter = model('cutter'), finder = model('finder', () => Promise.reject(new Error('It would not end.')));
  const ask = (one: LargeModel, name: string): Promise<void> => inTurn(one, async () => { told.push(`${name} works`); await soon(); told.push(`${name} is done`); }, never);
  await Promise.all([ask(cutter, 'cutter'), ask(cutter, 'cutter'), ask(finder, 'finder'), inTurn(finder, () => Promise.reject(new Error('No answer.')), never).catch(() => undefined), ask(cutter, 'cutter')]);
  expect(told).toEqual(['cutter works', 'cutter is done', 'cutter works', 'cutter is done', 'cutter goes', 'cutter is gone', 'finder works', 'finder is done', 'finder goes', 'cutter works', 'cutter is done']);
  told.length = 0;
  await restModels();
  await restModels();
  await ask(cutter, 'cutter');
  expect(told).toEqual(['cutter goes', 'cutter is gone', 'cutter works', 'cutter is done']);
});

it('ends one that hangs at Stop, asks none for whoever has stopped, and the next one has its turn', async () => {
  const end = vi.fn(), work = vi.fn(), model = (ms: number): LargeModel => ({ rest: () => new Promise((done) => { setTimeout(done, ms); }), end }), [one, other] = [model(20), model(0)], stopping = (): AbortSignal => { const halt = new AbortController(); setTimeout(() => { halt.abort(new Error('Stop was pressed.')); }, 5); return halt.signal; };
  await restModels();
  const stop = stopping(), hangs = inTurn(one, () => new Promise(() => undefined), stop), later = inTurn(other, work, stop), next = inTurn(one, () => Promise.resolve('here'), new AbortController().signal);
  await expect(hangs).rejects.toThrow('Stop was pressed.');
  await expect(later).rejects.toThrow('Stop was pressed.');
  expect([await next, end.mock.calls.length]).toEqual(['here', 1]);
  // Stop comes while the one before still gives its memory back.
  await expect(inTurn(other, work, stopping())).rejects.toThrow('Stop was pressed.');
  expect(work).not.toHaveBeenCalled();
});
