import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

import { answersIn } from './chainPorts';
import { Purse } from './purse';

const folder = (): string => mkdtempSync(join(tmpdir(), 'purse-'));

it('counts what was sent and never answered, and puts right what was', () => {
  const ledger = join(folder(), 'spent.jsonl');
  writeFileSync(ledger, '{"usd":0.5}\n');
  const purse = new Purse(ledger, { claude: 1, pictures: 1 });
  purse.hold('claude', 0.1);
  purse.hold('claude', 0.1).settle(0.02);
  purse.hold('pictures', 0.16).settle(0.067);
  expect([purse.spent('claude'), purse.spent('pictures')].map((usd) => usd.toFixed(3))).toEqual(['0.620', '0.067']);
});

it('lets no two together over the limit, in one process or several', () => {
  const ledger = join(folder(), 'spent.jsonl'), purses = [0, 1, 2, 3].map(() => new Purse(ledger, { claude: 1, pictures: 0.35 }));
  const sent = purses.map((purse) => { try { purse.hold('pictures', 0.16); return true; } catch (error) { expect((error as { notSent?: boolean }).notSent).toBe(true); return false; } });
  expect([sent, purses[0]!.spent('pictures')]).toEqual([[true, true, false, false], 0.32]);
});

it('asks again for an answer that was cut off on the disk, and writes none in halves', async () => {
  const home = folder(), memory = answersIn(home);
  writeFileSync(join(home, 'k.json'), '{"for":');
  expect(await memory.get('k')).toBeNull();
  await memory.put('k', { text: 'yes', usd: 0.1, ms: 1 }, { for: 'steer', model: 'small', page: '', words: '', pictures: [] });
  expect([(await memory.get('k'))!.text, JSON.parse(readFileSync(join(home, 'k.json'), 'utf8'))]).toMatchObject(['yes', { for: 'steer' }]);
});

it('is no purse without a limit: a word that is no number lets nothing through', () => {
  expect(() => new Purse(join(folder(), 'spent.jsonl'), { claude: Number('1,5'), pictures: 1 })).toThrow('limit');
});
