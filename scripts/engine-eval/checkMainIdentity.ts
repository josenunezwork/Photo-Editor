/**
 * Offline pre-live check. Run from the lane root with a locally installed worker image:
 * ~/.gimpshop-tools/scheduler/slot run --class test -- npx --no-install vite-node --script \
 *   scripts/engine-eval/checkMainIdentity.ts --photo-root <tests/fixtures/photos> --docker-image <local image> --out <new receipt.json>
 * Defaults to main versus HEAD. Use --base <ref>, --candidate <ref>, or --allow-changed <comma-separated exact case IDs>.
 * --prepared and --prepared-v2 reuse separately prepared banks. Both arms use the same input bytes.
 * --landing also requires --prepared-retained. It compares working pixels for all 94 removals
 * and checks native Keep on one 16 MP removal. Broad working mattes use the local ring-fill
 * fallback. Successful byte-identical sandbox requests share a cache confined to that
 * comparison. Catalogue and the full contender set run in nightly mode.
 * With no mode flag, the full comparison remains available for nightly runs.
 * --v1-only keeps the historical case set. --v2-only replays just the new bank for diagnosis.
 * --truth-audit scores routed and oracle drafts on the prepared development banks.
 * --competition runs separately from --landing. It records production sandbox replies on
 * serial main and replays identical requests through candidate dispatch, comparing every
 * draft and reporting worker-call overlap by case.
 * --reuse-replies resumes from a reply bank bound to the same main revision and worker image.
 * --catalogue-only and --skip-catalogue let the independent catalogue comparison run separately.
 */
import { execFile, spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { parseArgs, promisify } from 'node:util';
import { GENERAL_IMAGE_LIMITS } from '@/lib/automation/generalImage/types';
import type { IdentityArm } from './mainIdentityArm';
import { developmentPath } from './removalPhysicsBank';
import { resolveIsolatedPython } from '../gate/pythonRuntime.mjs';
import { isEntryModule } from '../lib/isEntryModule';

const exec = promisify(execFile);
const here = import.meta.dirname;

// Only the fixed replay drivers are shared. The engine, worker Python and runtime code come from each export.
const DRIVERS = ['mainIdentityArm.ts', 'mainIdentityTruth.ts', 'rehearseStructuredRemoval.ts', 'removalPhysicsBank.ts'];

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
  // The driver opens only the named external development inputs for both arms.
  await run('git', ['archive', '--format=tar', '--output', tar, revision, '--',
    'src', 'scripts', 'package.json', 'package-lock.json', 'tsconfig.json', 'vite.config.ts'], repo);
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
  const started = performance.now();
  const { values } = parseArgs({ options: {
    base: { type: 'string', default: 'main' }, candidate: { type: 'string', default: 'HEAD' },
    'allow-changed': { type: 'string' }, 'photo-root': { type: 'string' }, 'docker-image': { type: 'string' },
    'docker-context': { type: 'string', default: 'colima-gimpshop-image-agent' },
    out: { type: 'string' }, prepared: { type: 'string' }, 'prepared-v2': { type: 'string' },
    competition: { type: 'boolean' },
    'reuse-replies': { type: 'string' },
    'catalogue-only': { type: 'boolean' }, 'skip-catalogue': { type: 'boolean' },
    'prepared-retained': { type: 'string' }, landing: { type: 'boolean' },
    'v1-only': { type: 'boolean' }, 'v2-only': { type: 'boolean' }, 'sam-fixtures-v2': { type: 'string' },
    'truth-audit': { type: 'boolean' },
  } });
  if (!values['photo-root'] || !values['docker-image'] || !values.out) {
    throw new Error('Supply --photo-root, --docker-image and --out. See the usage note in checkMainIdentity.ts.');
  }
  const v1Only = values['v1-only'] === true, v2Only = values['v2-only'] === true;
  const landing = values.landing === true;
  const truthAudit = values['truth-audit'] === true;
  const catalogueOnly = values['catalogue-only'] === true, skipCatalogue = values['skip-catalogue'] === true;
  if (landing && values.competition) throw new Error('--landing and --competition require separate runs.');
  if (values['reuse-replies'] && !values.competition) throw new Error('Only competition can reuse recorded replies.');
  if (catalogueOnly && (skipCatalogue || landing || v1Only || v2Only || values.prepared
    || values['prepared-v2'] || values['prepared-retained'] || values.competition)) {
    throw new Error('Catalogue-only replay does not use the removal case banks.');
  }
  if (landing && (v1Only || v2Only || !values.prepared || !values['prepared-v2'] || !values['prepared-retained'])) {
    throw new Error('--landing requires --prepared, --prepared-v2 and --prepared-retained for all three saved banks.');
  }
  if (truthAudit && (v1Only || v2Only || catalogueOnly || values.competition
    || !values.prepared || !values['prepared-v2'] || !values['prepared-retained'])) {
    throw new Error('--truth-audit requires all three prepared removal banks.');
  }
  if ((v1Only && (v2Only || values['prepared-v2'] || values['sam-fixtures-v2']))
    || (v2Only && (values.prepared || values['prepared-retained']))) throw new Error('The prepared paths and selected case banks must agree.');
  const allowed = new Set(values['allow-changed'] ? values['allow-changed'].split(',') : []);
  const repo = resolve(here, '../..');
  const photos = await developmentPath(values['photo-root']);
  const output = await developmentPath(values.out, true);
  const preparedV1 = values.prepared && await developmentPath(values.prepared);
  const preparedV2 = values['prepared-v2'] && await developmentPath(values['prepared-v2']);
  const preparedRetained = values['prepared-retained'] && await developmentPath(values['prepared-retained']);
  const reuse = values['reuse-replies'] && await developmentPath(values['reuse-replies']);
  const samV2 = v1Only || catalogueOnly ? ''
    : await developmentPath(values['sam-fixtures-v2'] ?? join(here, 'physics-v2-sam-fixtures'));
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
    const prepared = v2Only || catalogueOnly ? '' : preparedV1 ?? join(scratch, 'rehearsal-inputs');
    if (prepared && !preparedV1) {
      await mkdir(prepared);
      await run(resolveIsolatedPython(), [join(here, 'rehearseStructuredRemoval.py'), 'prepare', '--out', prepared, '--photo-root', photos], repo);
    }
    const physics = v1Only || catalogueOnly ? '' : preparedV2 ?? join(scratch, 'physics-inputs');
    const recordedReplies = values.competition ? reuse || join(scratch, 'worker-replies') : '';
    if (recordedReplies) {
      const manifest = join(recordedReplies, 'manifest.json');
      const binding = JSON.stringify({ base, image });
      if (reuse) {
        if ((await readFile(await developmentPath(manifest), 'utf8')).trim() !== binding) {
          throw new Error('The reply bank belongs to a different baseline or worker image.');
        }
      } else {
        await mkdir(recordedReplies);
        await writeFile(manifest, binding + '\n', { flag: 'wx' });
      }
    }
    if (physics && !preparedV2) {
      await run(resolveIsolatedPython(), [join(here, 'rehearseStructuredRemoval.py'), 'prepare', '--physics-v2',
        '--out', physics, '--photo-root', photos], repo);
    }
    const registered = prepared ? preparedRetained ?? join(scratch, 'registered-inputs') : '';
    if (registered && !preparedRetained) {
      await run(resolveIsolatedPython(), [join(here, 'replayMarkRemoval.py'), 'prepare', '--out', registered, '--photo-root', join(photos, 'smb')], repo);
    }
    const replyCache = landing || truthAudit ? join(scratch, 'reply-cache') : '';
    if (replyCache) await mkdir(replyCache);
    const replay = async (name: string, sha: string) => {
      const root = await exportArm(repo, scratch, name, sha, drivers);
      const dir = join(scratch, `${name}-output`);
      await mkdir(dir);
      const receipt = join(dir, 'arm.json');
      console.log(`Replaying ${name} ${sha}`);
      const armStarted = performance.now();
      await run(join(root, 'node_modules/.bin/vite-node'), ['--script', 'scripts/engine-eval/mainIdentityArm.ts',
        prepared, registered, photos, join(here, 'rehearsal-sam-fixtures'), image, values['docker-context']!, receipt, physics, samV2,
        landing ? 'landing' : 'full', replyCache,
        values.competition ? (name === 'candidate' ? '3' : '1') : '',
        catalogueOnly ? 'only' : skipCatalogue ? 'skip' : '', recordedReplies, truthAudit ? 'truth' : ''], root);
      console.log(`${name} replay wall time: ${((performance.now() - armStarted) / 1000).toFixed(2)} s`);
      return JSON.parse(await readFile(receipt, 'utf8')) as IdentityArm;
    };
    // Serial arms avoid competing for memory and let competition finish recording before replay.
    const before = await replay('base', base);
    const after = await replay('candidate', candidate);
    const result = compareMainIdentity(before, after, allowed);
    if (truthAudit) {
      const observations = Object.values(after.truth ?? {});
      console.log(`Boundary flux: ${observations.filter(row => row.witnesses !== undefined).length} traced, ${observations.filter(row => (row.witnesses ?? 0) >= 6).length} met the evidence floor.`);
    }
    if (values.competition) {
      let overlapped = 0;
      let dispatched = 0;
      let largeGrids = 0;
      for (const [id, trace] of Object.entries(after.competition ?? {})) {
        if (trace.calls !== before.competition?.[id]?.calls) result.unexpected.push(`${id}: mismatched candidate worker call count`);
        if (trace.gridPixels !== undefined) {
          dispatched++;
          if (trace.gridPixels > GENERAL_IMAGE_LIMITS.maxPixels) largeGrids++;
        }
        if (trace.peak > 1) overlapped++;
      }
      console.log(`runLayerCompetition: ${dispatched} cases reached dispatch, ${overlapped} overlapped worker calls, ${largeGrids} used the large-grid fallback.`);
      if (overlapped === 0) result.unexpected.push('No candidate worker calls overlapped.');
    }
    await mkdir(dirname(output), { recursive: true });
    const physicsBank = physics ? JSON.parse(await readFile(await developmentPath(join(physics, 'bank.json')), 'utf8')) : undefined;
    const includeCatalogue = catalogueOnly || (!!prepared && !landing && !skipCatalogue);
    const banks = [...(prepared ? ['retained', 'v1'] : []), ...(includeCatalogue ? ['catalogue'] : []), ...(physics ? ['physics-v2'] : [])];
    const wallSeconds = (performance.now() - started) / 1000;
    await writeFile(output, JSON.stringify({ base, candidate, image, mode: landing ? 'landing' : 'full', banks, physicsBank,
      wallSeconds, allowChanged: [...allowed], ...result, before, after }, null, 2) + '\n', { flag: 'wx' });
    const catalogue = includeCatalogue ? ', 30 saved-look digests, 30 role-program digests' : '';
    console.log(`${Object.keys(before.removals).length} removal cases${catalogue}. ${result.unexpected.length} unexpected differences. ${wallSeconds.toFixed(2)} s.`);
    for (const change of result.unexpected) console.error(change);
    if (result.unexpected.length) process.exitCode = 1;
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

if (isEntryModule(import.meta.url)) await main();
