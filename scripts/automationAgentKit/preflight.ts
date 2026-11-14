import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';

export const RULES_POINTER = 'automation-agent-kit/AGENT_RULES.md';
export const AGENTS_CUT_BYTES = 24_000;

export function pointerSurvivesCut(text: string, bytes = AGENTS_CUT_BYTES): boolean {
  return Buffer.from(text, 'utf8').subarray(0, bytes).includes(Buffer.from(RULES_POINTER));
}

export interface Version { major: number; minor: number; patch: number; text: string }

export function parseVersion(output: string): Version | null {
  const match = /(?:^|\s)v?(\d+)\.(\d+)\.(\d+)(?:[-+][\w.-]+)?(?=\s|$)/u.exec(output.trim());
  if (!match) return null;
  const numbers = match.slice(1, 4).map(Number);
  if (numbers.some(number => !Number.isSafeInteger(number))) return null;
  return { major: numbers[0]!, minor: numbers[1]!, patch: numbers[2]!, text: match[0].trim() };
}

export function nodeMeetsMinimum(version: string, requirement: string): boolean {
  const parsed = parseVersion(version);
  const minimum = /^>=(\d+)(?:\.(\d+))?(?:\.(\d+))?$/u.exec(requirement);
  if (!parsed || !minimum) return false;
  const actual = [parsed.major, parsed.minor, parsed.patch];
  const expected = minimum.slice(1, 4).map(value => Number(value ?? 0));
  for (let index = 0; index < 3; index++) {
    if (actual[index]! !== expected[index]!) return actual[index]! > expected[index]!;
  }
  return true;
}

export interface Probe { executable: string; version: Version | null; detail: string }
export interface Row { check: string; status: 'ready' | 'remedy'; detail: string; remedy: string }

export function probeCli(executables: readonly string[]): Probe {
  for (const executable of executables) {
    const result = spawnSync(executable, ['--version'], { encoding: 'utf8', timeout: 10_000, maxBuffer: 64 * 1024 });
    const version = result.status === 0 ? parseVersion(result.stdout) : null;
    if (version) return { executable, version, detail: version.text };
  }
  return { executable: executables[0]!, version: null, detail: 'Missing, timed out, or unrecognized --version output' };
}

export function preflightReport(agents: string, node: string, requirement: string, codex: Probe, agy: Probe): { rows: Row[]; exitCode: number } {
  const pointer = pointerSurvivesCut(agents);
  const nodeReady = nodeMeetsMinimum(node, requirement);
  return {
    rows: [
      { check: 'Codex', status: codex.version ? 'ready' : 'remedy', detail: codex.detail,
        remedy: codex.version ? 'Check account/model access before a paid run' : 'Install/authenticate Codex; put codex on PATH' },
      { check: 'Antigravity', status: agy.version ? 'ready' : 'remedy', detail: agy.version ? agy.executable + ' ' + agy.detail : agy.detail,
        remedy: agy.version ? 'Use agy models to check account model ids' : 'Install/authenticate agy; use PATH or ~/.local/bin/agy' },
      { check: 'AGENTS pointer (24,000 bytes)', status: pointer ? 'ready' : 'remedy', detail: pointer ? RULES_POINTER : 'Pointer missing or cut',
        remedy: pointer ? 'Read the entire rules file explicitly' : 'Add the AGENT_RULES.md pointer near the top of AGENTS.md' },
      { check: 'Node pipelines', status: nodeReady ? 'ready' : 'remedy', detail: node + ' (requires ' + requirement + ')',
        remedy: nodeReady ? 'Use installed repository npm dependencies' : 'Select Node ' + requirement + ' before running the pipelines' },
    ],
    exitCode: codex.version || agy.version ? 0 : 1,
  };
}

export function main(root = process.cwd()): number {
  const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as { engines: { node: string } };
  const report = preflightReport(readFileSync(resolve(root, 'AGENTS.md'), 'utf8'), process.version, pkg.engines.node,
    probeCli(['codex']), probeCli(['agy', resolve(homedir(), '.local/bin/agy')]));
  console.table(report.rows);
  console.log('Availability only: authentication, quota, model access and input admission are checked by the actual run.');
  return report.exitCode;
}
