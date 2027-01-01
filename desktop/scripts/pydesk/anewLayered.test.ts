import { copyFileSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writePsdUint8Array } from 'ag-psd';
import { afterAll, expect, it, vi } from 'vitest';

import { takeForPerson } from './forPerson';

const seen = vi.hoisted((): string[] => []);
vi.mock('ag-psd', async (real) => { const all = await real<typeof import('ag-psd')>(); return { ...all, readPsd: (...given: Parameters<typeof all.readPsd>) => { seen.push('unpacked'); return all.readPsd(...given); } }; });
vi.mock('node:fs/promises', async (real) => { const all = await real<typeof import('node:fs/promises')>(); return { ...all, writeFile: async (...given: Parameters<typeof all.writeFile>) => { await all.writeFile(...given); seen.push('written'); } }; });

const at = realpathSync(mkdtempSync(join(tmpdir(), 'layered-')));
afterAll(() => { rmSync(at, { recursive: true, force: true }); });

it('has the layers of one file in memory at a time', async () => {
  const from = (n: number): string => join(at, `page-${n}.psd`);
  writeFileSync(from(0), writePsdUint8Array({ width: 4, height: 4, children: [] }));
  for (const n of [1, 2]) copyFileSync(from(0), from(n));
  await Promise.all([0, 1, 2].map((n) => takeForPerson(from(n), join(at, 'to', `page-${n}.psd`))));
  expect(seen).toEqual(['unpacked', 'written', 'unpacked', 'written', 'unpacked', 'written']);
});
