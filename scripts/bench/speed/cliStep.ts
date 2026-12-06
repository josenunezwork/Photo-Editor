// CLI half of the speed bench: `npm run catalogue:release` (offline Prepare then Method, the documented
// release route) over the same inputs, staged under neutral names in a private temp folder.
import { spawn } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';

import { refuseHeldOutPath, type InputPhoto } from './core';

export const CLI_COMMAND = 'npm run --silent catalogue:release -- --in <staged inputs> --out <fresh folder>';

export interface CliRunResult {
  readonly seconds: number;
  readonly exitCode: number;
  readonly released: number;
  readonly held: number;
}

export interface CliStage {
  readonly root: string;
  readonly inputDir: string;
}

/** Copies the inputs (untimed) as photo-01.jpg … into a fresh temp folder the bench owns. */
export async function stageCliInputs(inputs: readonly InputPhoto[]): Promise<CliStage> {
  const root = await mkdtemp(join(tmpdir(), 'speedbench-cli-'));
  const inputDir = join(root, 'in');
  await mkdir(inputDir);
  for (const input of inputs) await copyFile(refuseHeldOutPath(input.path, 'photo path'), join(inputDir, input.stagedName));
  return { root, inputDir };
}

export async function removeCliStage(stage: CliStage): Promise<void> {
  // Only the folder mkdtemp made for this run; it holds copies, never originals.
  if (!stage.root.startsWith(join(tmpdir(), 'speedbench-cli-'))) throw new Error('Refusing to remove a folder the bench did not create.');
  await rm(stage.root, { recursive: true, force: true });
}

/** Reads the release CLI's own JSON line and refuses anything but a complete, local, $0 run. */
export function parseReleaseSummary(stdout: string, exitCode: number): { released: number; held: number } {
  const line = stdout.trim().split(/\r?\n/u).reverse().find(candidate => candidate.startsWith('{'));
  if (!line) throw new Error(`catalogue:release printed no JSON summary (exit ${exitCode.toString()}).`);
  const summary = JSON.parse(line) as Record<string, unknown>;
  if (summary.localOnly !== true || summary.providerRequests !== 0 || summary.providerSpend !== 0) throw new Error('catalogue:release reported provider use; the speed bench only times local, $0 runs.');
  if (summary.complete !== true || (exitCode !== 0 && exitCode !== 2)) throw new Error(`catalogue:release did not complete (exit ${exitCode.toString()}).`);
  return { released: Number(summary.released ?? 0), held: Number(summary.held ?? 0) };
}

export interface CliRunOptions {
  readonly repoRoot: string;
  readonly stage: CliStage;
  readonly runIndex: number;
  /** Extra environment, for example NODE_OPTIONS=--cpu-prof for the profiled run. */
  readonly env?: Readonly<Record<string, string>>;
}

/** One timed run: spawn → exit, with a fresh output folder so nothing is resumed. */
export async function runCliOnce(options: CliRunOptions): Promise<CliRunResult> {
  const outDir = join(options.stage.root, `out-${options.runIndex.toString()}`);
  const args = ['run', '--silent', 'catalogue:release', '--', '--in', options.stage.inputDir, '--out', outDir];
  const started = performance.now();
  const child = spawn('npm', args, { cwd: options.repoRoot, env: { ...process.env, ...options.env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => { stdout += chunk; });
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr += chunk; });
  const exitCode = await new Promise<number>((resolveExit, reject) => {
    child.once('error', reject);
    child.once('exit', code => resolveExit(code ?? 1));
  });
  const seconds = (performance.now() - started) / 1000;
  await new Promise<void>(resolveClose => { if (child.stdout.readableEnded) resolveClose(); else child.stdout.once('close', () => resolveClose()); });
  try {
    const { released, held } = parseReleaseSummary(stdout, exitCode);
    return { seconds, exitCode, released, held };
  } catch (error) {
    if (stderr.trim()) console.error(stderr.trim().split('\n').slice(-5).join('\n'));
    throw error;
  }
}

/** .cpuprofile files written by --cpu-prof into a folder. */
export async function listCpuProfiles(dir: string): Promise<string[]> {
  return (await readdir(dir)).filter(name => name.endsWith('.cpuprofile')).sort().map(name => join(dir, name));
}
