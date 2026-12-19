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

/**
 * The stand-in worker (a class that ran its own copy of the prepare step as the global `Worker`) is retired: no file
 * may bring it back under its old name. Other tests still stub `Worker` to test the pool's messages; those are not
 * covered here.
 */
it('the stand-in project method worker fixture is gone and nothing imports it', () => {
  expect(readdirSync(HERE)).not.toContain('projectMethodWorkerTestFixtures.ts');
  const root = join(HERE, '../../../../..', 'src');
  const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? walk(join(dir, entry.name)) : /\.tsx?$/u.test(entry.name) ? [join(dir, entry.name)] : []);
  const users = walk(root).filter(file => !file.endsWith('projectMethodRunPath.guard.test.ts')
    && /standInProjectMethodWorkers|projectMethodWorkerTestFixtures/u.test(readFileSync(file, 'utf8')));
  expect(users.map(file => file.slice(root.length + 1))).toEqual([]);
});

/**
 * A test that stands in for the worker or the pool's `prepare` must not carry its own copy of the prepare step (the
 * serial item prepare plus a candidate record built beside it): that copy can drift from `prepareProjectMethodPhoto`
 * and the test would still pass. Such a test takes its outcome from `realPreparedOutcome`, which runs the real
 * procedure. The three files below build records by the serial path on purpose: two are storage tests that need a
 * record packed the serial way (and, in one, with and without the worker's compression), and the parity test uses the
 * serial path as the thing the pool is compared against.
 */
const SERIAL_PATH_ON_PURPOSE = [
  'projectMethodApplyParallel.storageFull.test.ts', 'projectMethodStorageLimit.test.ts', 'projectMethodBatchPool.parity.test.ts',
];
it('no test that stands in for the worker or the pool prepare keeps its own copy of the prepare step', () => {
  const copies = readdirSync(HERE).filter(name => name.endsWith('.test.ts') && !SERIAL_PATH_ON_PURPOSE.includes(name)).filter(name => {
    const source = code(name);
    const standsIn = /stubGlobal\(\s*'Worker'|ProjectMethodBatchPool\.prototype,\s*'prepare'/u.test(source);
    return standsIn && /\bprepareProjectMethodItem(?:WithContext)?\(/u.test(source) && /\bcreateMethodCandidateRecord\(/u.test(source);
  });
  expect(copies).toEqual([]);
  // The allowance cannot go stale: each listed file still does what the list says it does.
  for (const name of SERIAL_PATH_ON_PURPOSE) {
    const source = code(name);
    expect(/\bprepareProjectMethodItem(?:WithContext)?\(/u.test(source) && /\bcreateMethodCandidateRecord\(/u.test(source)).toBe(true);
  }
});

/**
 * A method run's photos are stored by one committer whichever driver made them, so no run file may claim a photo or
 * store into a claimed one (`beginItem`, `skipItem`, `stageMethodCandidate`, `releaseItem`): a second copy of the
 * write rules is how the two paths drifted apart. The coordinator's other job kinds keep those writes.
 */
it('no method run file writes a photo outside the run committer', () => {
  const runFiles = ['projectMethodExecutor.ts', 'projectMethodApplyParallel.ts', 'projectMethodRunCommit.ts', 'projectMethodRunDriver.ts',
    'projectMethodPhotoPrepare.ts', 'projectMethodBatchPool.ts', 'projectMethodBatch.worker.ts'];
  const writers = runFiles.filter(name => /\.(?:beginItem|skipItem|stageMethodCandidate|releaseItem)\(/u.test(code(name)));
  expect(writers).toEqual([]);
  expect(code('projectMethodRunCommit.ts')).toMatch(/\.stageNextMethodItem\(/u);
});
