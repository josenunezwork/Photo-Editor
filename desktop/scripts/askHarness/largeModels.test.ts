/** Two large models never hold memory at the same time in one process. */
import { expect, it } from 'vitest';

import { inTurn, restModels, type LargeModel } from './largeModels';

it('lets one work at a time, and one gives its memory back before another one comes', async () => {
  const told: string[] = [], soon = (): Promise<void> => new Promise((done) => { setTimeout(done, 5); });
  const model = (name: string, rest = soon): LargeModel => ({ rest: async () => { told.push(`${name} goes`); await rest(); told.push(`${name} is gone`); } }), cutter = model('cutter'), finder = model('finder', () => Promise.reject(new Error('It would not end.')));
  const ask = (one: LargeModel, name: string): Promise<void> => inTurn(one, async () => { told.push(`${name} works`); await soon(); told.push(`${name} is done`); });
  await Promise.all([ask(cutter, 'cutter'), ask(cutter, 'cutter'), ask(finder, 'finder'), inTurn(finder, () => Promise.reject(new Error('No answer.'))).catch(() => undefined), ask(cutter, 'cutter')]);
  expect(told).toEqual(['cutter works', 'cutter is done', 'cutter works', 'cutter is done', 'cutter goes', 'cutter is gone', 'finder works', 'finder is done', 'finder goes', 'cutter works', 'cutter is done']);
  told.length = 0;
  await restModels();
  await restModels();
  await ask(cutter, 'cutter');
  expect(told).toEqual(['cutter goes', 'cutter is gone', 'cutter works', 'cutter is done']);
});
