import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { codeOnly } from '@/test/sourceText';

const HERE = dirname(fileURLToPath(import.meta.url));
const code = (name: string) => codeOnly(readFileSync(join(HERE, name), 'utf8'));

/**
 * The worker module once ran only in a browser: every test replaced it (a spy on the pool's `prepare`, or a stand-in
 * `Worker` with its own copy of the prepare step), so a rule written on one path only could pass every test. This
 * keeps at least one test executing the real module: the fixture must import it, and a test must install the
 * fixture and drive a run or the pool through it.
 */
it('a test in this folder runs the real projectMethodBatch.worker.ts through the real-worker fixture', () => {
  expect(code('projectMethodBatchWorker.testFixture.ts')).toMatch(/import\([^)]*`\.\/projectMethodBatch\.worker\.ts\?instance=/u);
  const drivers = readdirSync(HERE).filter(name => name.endsWith('.test.ts')).filter(name => {
    const source = code(name);
    return /\brealProjectMethodWorkers\(/u.test(source) && /\b(?:runProjectMethodJob|ProjectMethodBatchPool)\b/u.test(source);
  });
  expect(drivers).toEqual(expect.arrayContaining(['projectMethodBatch.worker.real.test.ts', 'projectMethodRunPath.parity.test.ts']));
});
