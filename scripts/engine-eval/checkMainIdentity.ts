/**
 * Offline pre-live check. Run from the lane root with a locally installed worker image:
 * ~/.gimpshop-tools/scheduler/slot run --class test -- npx --no-install vite-node --script \
 *   scripts/engine-eval/checkMainIdentity.ts --photo-root <tests/fixtures/photos> --docker-image <local image> --out <new receipt.json>
 * Defaults to main versus HEAD. Use --base <ref>, --candidate <ref>, or --allow-changed <comma-separated exact case IDs>.
 * Optional --prepared <directory> reuses the 52 prepared rehearsal inputs. Both arms use the same input bytes.
 */
import { execFile, spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import type { IdentityArm } from './mainIdentityArm';

const exec = promisify(execFile);
const here = import.meta.dirname;

// Only the fixed replay drivers are shared. The engine, worker Python and runtime code come from each export.
const DRIVERS = ['mainIdentityArm.ts', 'rehearseStructuredRemoval.ts'];

export function compareMainIdentity(base: IdentityArm, candidate: IdentityArm, allowed: ReadonlySet<string>) {
  const cases = new Set([...Object.keys(base.removals), ...Object.keys(base.catalogue)]);
  for (const id of allowed) if (!cases.has(id)) throw new Error(`Unknown --allow-changed case: ${id}`);
  const unexpected: string[] = [];
  const allowedDifferences: string[] = [];
  for (const id of new Set([...Object.keys(base.removals), ...Object.keys(candidate.removals)])) {
    const before = base.removals[id], after = candidate.removals[id];
    if (!before || !after || before.inputRgbaSha256 !== after.inputRgbaSha256) {
      unexpected.push(`${id}: missing case or different input RGBA`);
      continue;
    }
    const fields = new Set([...Object.keys(before), ...Object.keys(after)]) as Set<keyof typeof before>;
    const changes = [...fields].filter(field => before[field] !== after[field]);
    if (changes.length) (allowed.has(id) ? allowedDifferences : unexpected).push(`${id}: ${changes.join(', ')}`);
  }
  for (const id of new Set([...Object.keys(base.catalogue), ...Object.keys(candidate.catalogue)])) {
    if (!base.catalogue[id] || !candidate.catalogue[id]) unexpected.push(`${id}: missing catalogue digest`);
    else if (base.catalogue[id] !== candidate.catalogue[id]) {
      (allowed.has(id) ? allowedDifferences : unexpected).push(`${id}: catalogue digest`);
    }
  }
  return { unexpected, allowedDifferences };
}

async function run(command: string, args: string[], cwd: string) {
  await new Promise<void>((done, reject) => {
    const child = spawn(command, args, { cwd, stdio: 'inherit', env: {
      PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR,
      PYTHONDONTWRITEBYTECODE: '1',
    } });
    child.once('error', reject);
    child.once('close', (code, signal) => code === 0 ? done()
      : reject(new Error(`${basename(command)} exited with ${code ?? signal}.`)));
  });
}

async function exportArm(repo: string, scratch: string, name: string, revision: string,
  drivers: readonly (readonly [string, Buffer])[],
) {
  const snapshot = join(scratch, name);
  const tar = join(scratch, `${name}.tar`);
  await mkdir(snapshot);
  await run('git', ['archive', '--format=tar', '--output', tar, revision], repo);
  await run('tar', ['-xf', tar, '-C', snapshot], repo);
  await rm(tar);
  const dependencies = join(repo, 'node_modules');
  const sharedCaches = new Set(['.vite', '.vite-temp', '.cache'].map(dir => join(dependencies, dir)));
  await cp(dependencies, join(snapshot, 'node_modules'), {
    recursive: true, verbatimSymlinks: true, mode: constants.COPYFILE_FICLONE,
    filter: file => !sharedCaches.has(file),
  });
  for (const [file, bytes] of drivers) await writeFile(join(snapshot, 'scripts/engine-eval', file), bytes);
  return snapshot;
}

async function main() {
  const { values } = parseArgs({ options: {
    base: { type: 'string', default: 'main' }, candidate: { type: 'string', default: 'HEAD' },
    'allow-changed': { type: 'string' }, 'photo-root': { type: 'string' }, 'docker-image': { type: 'string' },
    'docker-context': { type: 'string', default: 'colima-gimpshop-image-agent' },
    out: { type: 'string' }, prepared: { type: 'string' },
  } });
  if (!values['photo-root'] || !values['docker-image'] || !values.out) {
    throw new Error('Supply --photo-root, --docker-image and --out. See the usage note in checkMainIdentity.ts.');
  }
  const allowed = new Set(values['allow-changed']?.split(',') ?? []);
  const repo = resolve(here, '../..');
  const photos = resolve(values['photo-root']);
  const output = resolve(values.out);
  const { stdout: imageId } = await exec('docker', ['--context', values['docker-context']!,
    'image', 'inspect', '--format', '{{.Id}}', values['docker-image']]);
  const image = imageId.trim();
  if (!/^sha256:[a-f0-9]{64}$/.test(image)) throw new Error('The local worker image did not resolve to one image ID.');
  const revision = async (ref: string) => (await exec('git', ['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`], { cwd: repo })).stdout.trim();
  const base = await revision(values.base!);
  const candidate = await revision(values.candidate!);
  const drivers = await Promise.all(DRIVERS.map(async file => [file, await readFile(join(here, file))] as const));
  await mkdir(join(repo, '.tmp'), { recursive: true });
  const scratch = await mkdtemp(join(repo, '.tmp', 'main-identity-'));
  try {
    const prepared = values.prepared ? resolve(values.prepared) : join(scratch, 'rehearsal-inputs');
    if (!values.prepared) {
      await mkdir(prepared);
      await run('python3', [join(here, 'rehearseStructuredRemoval.py'), 'prepare', '--out', prepared, '--photo-root', photos], repo);
    }
    const registered = join(scratch, 'registered-inputs');
    await run('python3', [join(here, 'replayMarkRemoval.py'), 'prepare', '--out', registered, '--photo-root', join(photos, 'smb')], repo);
    const replay = async (name: string, sha: string) => {
      const root = await exportArm(repo, scratch, name, sha, drivers);
      const dir = join(scratch, `${name}-output`);
      await mkdir(dir);
      const receipt = join(dir, 'arm.json');
      console.log(`Replaying ${name} ${sha}`);
      await run(join(root, 'node_modules/.bin/vite-node'), ['--script', 'scripts/engine-eval/mainIdentityArm.ts',
        prepared, registered, photos, join(here, 'rehearsal-sam-fixtures'), image, values['docker-context']!, receipt], root);
      return JSON.parse(await readFile(receipt, 'utf8')) as IdentityArm;
    };
    const [baseRun, candidateRun] = await Promise.allSettled([replay('base', base), replay('candidate', candidate)]);
    if (baseRun.status === 'rejected') throw baseRun.reason;
    if (candidateRun.status === 'rejected') throw candidateRun.reason;
    const before = baseRun.value, after = candidateRun.value;
    const result = compareMainIdentity(before, after, allowed);
    await mkdir(dirname(output), { recursive: true });
    await writeFile(output, JSON.stringify({ base, candidate, image, allowChanged: [...allowed], ...result, before, after }, null, 2) + '\n', { flag: 'wx' });
    console.log(`${Object.keys(before.removals).length} removal cases, 30 saved-look digests, 30 role-program digests. ${result.unexpected.length} unexpected differences.`);
    for (const change of result.unexpected) console.error(change);
    if (result.unexpected.length) process.exitCode = 1;
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
