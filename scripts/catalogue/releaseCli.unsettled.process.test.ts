import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, expect, it } from 'vitest';

const roots: string[] = [];
afterAll(async () => { await Promise.all(roots.map(root => rm(root, { recursive: true, force: true }))); });

/**
 * Runs the real `releaseCli.ts` under vite-node with `./release` swapped for a stub whose run does `body`. The stub
 * prints a Prepare line and a Method line first, as the real release does, so the CLI has a last stage to name.
 */
async function cli(body: string, args: string[] = ['--in', 'unused', '--out', 'unused']) {
  await mkdir('.tmp', { recursive: true });
  const root = resolve(await mkdtemp('.tmp/release-cli-unsettled-'));
  roots.push(root);
  const stub = join(root, 'release.stub.ts');
  await writeFile(stub, `
export const RELEASE_TREE_REPORT = 'release-tree.json';
export const parseReleaseArgs = (args: string[]) => ({ input: 'unused', out: 'unused', recursive: args.includes('--recursive'), dryRun: false });
export const planCatalogueRelease = async () => ({});
export const releaseSummaryText = () => 'stub summary';
export const releaseTreeSummaryText = () => 'stub tree summary';
export async function runCatalogueRelease() {
  console.error('product-1 image 1: held; 0 outputs; 0 exceptions');
  console.error('Method: 1 held original(s), 1 worker(s).');
  ${body}
}
`);
  const config = join(root, 'vite.config.mjs');
  await writeFile(config, `export default { root: ${JSON.stringify(process.cwd())}, resolve: { alias: [{ find: /^\\.\\/release$/, replacement: ${JSON.stringify(stub)} },
    { find: '@', replacement: ${JSON.stringify(resolve('src'))} }] } };\n`);
  return promisify(execFile)(process.execPath, ['node_modules/vite-node/vite-node.mjs', '--config', config, 'scripts/catalogue/releaseCli.ts', ...args], { timeout: 90_000 })
    .then(result => ({ ...result, code: 0 as number | null }), (error: { code: number | null; stdout: string; stderr: string }) => error);
}

it.concurrent('exits nonzero and says so when a single-folder run never settles', async () => {
  const result = await cli('return new Promise(() => {});');
  expect(result.code, result.stderr).toBe(1);
  expect(result.stderr).toContain('Catalogue release stopped before finishing (last stage: Method');
  expect(result.stdout).toBe('');
}, 120_000);

it.concurrent('exits nonzero and says so when a recursive run never settles', async () => {
  const result = await cli('return new Promise(() => {});', ['--in', 'unused', '--out', 'unused', '--recursive']);
  expect(result.code, result.stderr).toBe(1);
  expect(result.stderr).toContain('Catalogue release stopped before finishing (last stage: Method');
}, 120_000);

it.concurrent('keeps the exit code a finished run chose', async () => {
  const [held, clean] = await Promise.all([
    cli('return { exitCode: 2 };'),
    cli('return { exitCode: 0 };'),
  ]);
  expect(held.code, held.stderr).toBe(2);
  expect(clean.code, clean.stderr).toBe(0);
  for (const result of [held, clean]) {
    expect(result.stderr).not.toContain('stopped before finishing');
    // The tap only reads stderr: the stub's progress lines and the summary arrive unchanged.
    expect(result.stderr).toContain('Method: 1 held original(s), 1 worker(s).\nstub summary\n');
  }
  expect(JSON.parse(held.stdout)).toEqual({ exitCode: 2 });
}, 120_000);
