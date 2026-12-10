import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, expect, it as vitestIt } from 'vitest';

const roots: string[] = [];
// Running a .ts file directly needs Node's built-in type stripping (CI's Node 24 has it); skip on older Node.
const it = process.features.typescript ? vitestIt : vitestIt.skip;
afterAll(async () => { await Promise.all(roots.map(root => rm(root, { recursive: true, force: true }))); });

async function run(body: string) {
  await mkdir('.tmp', { recursive: true });
  const root = resolve(await mkdtemp('.tmp/cli-exit-'));
  roots.push(root);
  const script = join(root, 'run.ts');
  await writeFile(script, `import { exitIfStillHeld } from '${resolve('scripts/catalogue/cliExit.ts')}';\n${body}\n`);
  // Plain Node (type stripping), not vite-node: vite-node closes its Vite server after the script returns, and under
  // load that close holds file and esbuild pipe handles for up to seconds, which outlasted the 200 ms grace and made
  // the drain case fail most runs on a busy machine.
  return promisify(execFile)(process.execPath, [script], { timeout: 60_000 })
    .then(result => ({ ...result, code: 0 }), (error: { code: number; stdout: string; stderr: string }) => error);
}

it.concurrent('exits with the chosen code and names what still held a finished run', async () => {
  const result = await run(`
import { createServer } from 'node:net';
createServer().listen(0, '127.0.0.1');
process.exitCode = 2;
exitIfStillHeld('Test run', 200);`);
  expect(result.code, result.stderr).toBe(2);
  expect(result.stderr).toMatch(/Test run finished, but .*TCPServerWrap.* still held the process; exiting\./u);
}, 60_000);

it.concurrent('leaves a run that drains on its own alone', async () => {
  const result = await run(`
process.exitCode = 3;
exitIfStillHeld('Test run', 200);`);
  expect(result.code, result.stderr).toBe(3);
  expect(result.stderr).not.toContain('still held');
}, 60_000);
