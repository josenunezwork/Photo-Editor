/** Fixed, provider-free launcher for the one mounted-evidence spec. */
import { mkdtemp, readFile } from 'node:fs/promises';
import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { parseMountedEvidenceArtifactV1 } from './agent-run-mounted-evidence';

const SPEC = 'tests/e2e/agent-run-evidence-ladder.browser.spec.ts';
type Launch = (command: string, args: readonly string[], options: { readonly env: NodeJS.ProcessEnv; readonly shell: false; readonly stdio: 'inherit' }) => ChildProcess;
type Snapshot = () => Promise<Readonly<{ sourceDigest: string; specDigest: string }>>;

export function parseMountedEvidenceArguments(args: readonly string[]): boolean { return args.length === 0; }

function isMissingPath(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}

/**
 * Hash only the paths that exist in the current checkout.  `git ls-files`
 * intentionally includes index paths, which can briefly be absent while a
 * rename is staged but its working-tree counterpart is still being edited.
 * Missing paths are therefore omitted; every other read failure remains a
 * hard failure so a permission or I/O problem cannot weaken the correlation.
 */
export async function snapshotDigest(
  list: () => Promise<readonly string[]> = async () => (await promisify(execFile)('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { maxBuffer: 256 * 1024 * 1024 })).stdout.split('\0').filter(Boolean),
  readSource: (path: string) => Promise<Uint8Array> = readFile,
): Promise<Readonly<{ sourceDigest: string; specDigest: string }>> {
  const source = createHash('sha256');
  source.update('gimpshop-mounted-source-v1\0');
  for (const file of [...await list()].sort()) {
    // An untracked nested repository is listed as a directory (trailing slash): it is not a source file.
    if (file.endsWith('/')) continue;
    let bytes: Uint8Array;
    try {
      bytes = await readSource(file);
    } catch (error) {
      if (isMissingPath(error)) continue;
      throw error;
    }
    source.update(file).update('\0').update(bytes).update('\0');
  }
  return {
    sourceDigest: source.digest('hex'),
    specDigest: createHash('sha256').update('gimpshop-mounted-spec-v1\0').update(await readSource(SPEC)).digest('hex'),
  };
}

export async function runMountedEvidence(args = process.argv.slice(2), env: NodeJS.ProcessEnv = process.env, launch: Launch = spawn, read: (path: string, encoding: 'utf8') => Promise<string> = readFile, snapshot: Snapshot = snapshotDigest): Promise<number> {
  if (!parseMountedEvidenceArguments(args)) { console.log(JSON.stringify({ status: 'skipped', classification: 'invalid-mounted-evidence-arguments' })); return 2; }
  let correlation: Readonly<{ sourceDigest: string; specDigest: string }>; let output: string;
  try { correlation = await snapshot(); output = join(await mkdtemp(join(tmpdir(), 'gimpshop-mounted-evidence-')), 'receipt.json'); } catch { return 1; }
  return new Promise((resolve) => {
    const child = launch(process.execPath, ['./node_modules/@playwright/test/cli.js', 'test', '--config=playwright.agent.config.ts', SPEC, '--reporter=list'], { env: { ...env, GIMPSHOP_AGENT_MOUNTED_EVIDENCE_OUTPUT: output, GIMPSHOP_AGENT_MOUNTED_EVIDENCE_SOURCE_DIGEST: correlation.sourceDigest, GIMPSHOP_AGENT_MOUNTED_EVIDENCE_SPEC_DIGEST: correlation.specDigest }, shell: false, stdio: 'inherit' });
    child.once('error', () => resolve(1));
    child.once('exit', async (code) => {
      if (code !== 0) return resolve(1);
      try { const after = await snapshot(); if (after.sourceDigest !== correlation.sourceDigest || after.specDigest !== correlation.specDigest) { console.log(JSON.stringify({ status: 'failed', classification: 'mounted-evidence-source-drift' })); return resolve(1); } const parsed = parseMountedEvidenceArtifactV1(JSON.parse(await read(output, 'utf8')), correlation); console.log(JSON.stringify(parsed ? { status: 'completed', digest: parsed.digest } : { status: 'failed', classification: 'invalid-mounted-evidence-artifact' })); resolve(parsed ? 0 : 1); } catch { console.log(JSON.stringify({ status: 'failed', classification: 'missing-mounted-evidence-artifact' })); resolve(1); }
    });
  });
}
export function isDirectMountedEvidenceEntry(entry = process.argv[1], moduleUrl = import.meta.url): boolean {
  if (!entry) return false;
  const modulePath = fileURLToPath(moduleUrl);
  return entry === modulePath || /(?:^|[\\/])vite-node(?:\.m?js)?$/u.test(entry);
}
if (isDirectMountedEvidenceEntry()) void runMountedEvidence().then((code) => { process.exitCode = code; });
