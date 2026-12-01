import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { PNG } from 'pngjs';
import { qualifySealedFolder } from './qualifiedAggregateRunner';

vi.mock('node:child_process', async importOriginal => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return { ...actual, spawnSync: vi.fn(actual.spawnSync) };
});

const MAIN = '40bf5141ddef50b77fa95d66a93f2a1f07f2cf23';
const scratch: string[] = [];
afterEach(async () => {
  await Promise.all(scratch.splice(0).map(root => rm(root, { recursive: true, force: true })));
});

async function setup() {
  await mkdir('.tmp', { recursive: true });
  const root = await mkdtemp(resolve('.tmp', 'qualifier-test-'));
  scratch.push(root);
  const sealed = join(root, 'dummy-sealed');
  await mkdir(sealed);
  return { root, sealed, ledger: join(root, 'ledger') };
}

async function photo(root: string, name: string, shade: number, mark: boolean) {
  const pixels = new PNG({ width: 120, height: 120 });
  for (let y = 0; y < 120; y++) {
    for (let x = 0; x < 120; x++) {
      const colour = mark && x >= 50 && x < 60 && y >= 50 && y < 60 ? 17 : shade;
      pixels.data.set([colour, colour, colour, 255], (y * 120 + x) * 4);
    }
  }
  await writeFile(join(root, name), PNG.sync.write(pixels));
}

async function writeDummyPack(sealed: string) {
  const cases = [0, 1].map(index => ({
    family: 'text', clean: `secret-clean-${index}.png`, marked: `secret-marked-${index}.png`, box: [48, 48, 62, 62],
  }));
  for (const [index, item] of cases.entries()) {
    await photo(sealed, item.clean, 205 + index, false);
    await photo(sealed, item.marked, 205 + index, true);
  }
  await writeFile(join(sealed, 'qualification.json'), JSON.stringify({ version: 1, cases }));
}

it('runs the pinned worker on a dummy pack, emits aggregates and consumes a revision across aliases', async () => {
  const { root, sealed, ledger } = await setup();
  await writeDummyPack(sealed);
  const alias = join(root, 'alias');
  await symlink(sealed, alias);
  const attempts = await Promise.allSettled([sealed, alias].map(folder => qualifySealedFolder(folder, MAIN, MAIN, ledger)));
  expect(attempts.filter(result => result.status === 'fulfilled')).toEqual([{ status: 'fulfilled', value: {
    pass: true, families: { text: { cases: 2, mainMAE: 0, candidateMAE: 0, exteriorWrites: 0, pass: true } },
  } }]);
  expect(attempts.filter(result => result.status === 'rejected')).toHaveLength(1);
  const logs = (await readFile(join(ledger, MAIN + '.jsonl'), 'utf8')).trim().split('\n').map(line => JSON.parse(line));
  expect(logs.map(log => log.status)).toEqual(['started', 'passed']);
  expect(JSON.stringify({ attempts: attempts.filter(result => result.status === 'fulfilled'), logs })).not.toMatch(/secret-|dummy-sealed|\.png/);
}, 20_000);

it('logs a failed attempt without exposing a symlink or allowing retries', async () => {
  const { root, sealed, ledger } = await setup();
  const alias = join(sealed, 'qualification.json');
  const evidence = join(root, 'private-input.json');
  await writeFile(evidence, 'private');
  await symlink(evidence, alias);
  await expect(qualifySealedFolder(sealed, 'main', MAIN, ledger)).rejects.toThrow('full commit SHA');
  await expect(qualifySealedFolder(sealed, MAIN, MAIN, ledger)).rejects.toThrow('Qualification failed.');
  await expect(qualifySealedFolder(sealed, MAIN, MAIN, ledger)).rejects.toThrow();
  const log = await readFile(join(ledger, MAIN + '.jsonl'), 'utf8');
  expect(log).toContain('"status":"error"');
  expect(log).not.toContain(evidence);
});

it.each([
  { forbiddenWrites: 0, alphaWrites: 0, pass: true },
  { forbiddenWrites: 1, alphaWrites: 0, pass: false },
  { forbiddenWrites: 0, alphaWrites: 1, pass: false },
])('keeps the sealed decision aggregate-only with $forbiddenWrites forbidden and $alphaWrites alpha writes',
  async ({ forbiddenWrites, alphaWrites, pass }) => {
    const { sealed, ledger } = await setup();
    await writeDummyPack(sealed);

    const score = (truthError: number, exteriorWrites: number) => ({ truthError, exteriorWrites, forbiddenWrites: 0, alphaWrites: 0 });
    const rows = [
      { main: score(26, 12), candidate: score(14, 1) },
      { main: score(5, 0), candidate: { ...score(16, 11), forbiddenWrites, alphaWrites } },
    ];
    const measure = vi.mocked(spawnSync);
    measure.mockClear();
    for (const row of rows) {
      const stdout = JSON.stringify(row);
      measure.mockReturnValueOnce({ stdout, stderr: '', output: [null, stdout, ''], pid: 1, status: 0, signal: null });
    }
    await expect(qualifySealedFolder(sealed, MAIN, MAIN, ledger)).resolves.toEqual({
      pass, families: { text: { cases: 2, mainMAE: 15.5, candidateMAE: 15, exteriorWrites: 12, pass } },
    });
    expect(measure).toHaveBeenCalledTimes(2);
    const logs = (await readFile(join(ledger, MAIN + '.jsonl'), 'utf8')).trim().split('\n').map(line => JSON.parse(line));
    expect(logs.map(log => log.status)).toEqual(['started', pass ? 'passed' : 'failed']);
  });
