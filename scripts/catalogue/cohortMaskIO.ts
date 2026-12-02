import { MIN_SHARED_OVERLAY_PHOTOS } from '@/lib/marketplace/sharedOverlay';
import { execFile } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { readImageRgba, writePngRgba } from '../engine-eval/imageIo';
import { resolveIsolatedPython } from '../gate/pythonRuntime.mjs';
import { developmentPath } from '../engine-eval/removalPhysicsBank';
import { offlineWorker, startOfflineRunner, type RehearsalCase } from '../engine-eval/rehearseStructuredRemoval';
import { groundCatalogueRemoval, runCatalogueRemoval, unpackCohortSupport } from './cohortMaskEngine';
import type { CohortInk } from './cohortGhostSuppression';

const exec = promisify(execFile);
const helper = fileURLToPath(new URL('./cohortMaskBatch.py', import.meta.url));
const context = 'colima-gimpshop-image-agent';
const localEnv = { PATH: process.env.PATH, OPENBLAS_NUM_THREADS: '1', OMP_NUM_THREADS: '1', MKL_NUM_THREADS: '1' };

export async function cohortMaskPython(args: string[]) {
  const result = await exec(resolveIsolatedPython(), [
    '-I', '-B', '-c',
    'import pathlib,runpy,sys; p=sys.argv.pop(1); sys.path.insert(0,str(pathlib.Path(p).parent)); runpy.run_path(p,run_name="__main__")',
    helper, ...args,
  ], { env: localEnv });
  return result.stdout;
}

export async function resolveLocalRemovalWorker(image: string) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._/:@-]*$/.test(image)) throw new Error('Supply a local removal worker image tag or ID.');
  const { stdout } = await exec('docker', ['--context', context, 'image', 'inspect', '--format', '{{.Id}}', image]);
  const id = stdout.trim();
  if (!/^sha256:[a-f0-9]{64}$/.test(id)) throw new Error('The supplied worker did not resolve to one local image.');
  return id;
}

export function startCatalogueWorker(image: string) {
  let maxPackedCharacters = 0;
  const sandbox = startOfflineRunner(image, context, '1024m', {
    request(_request, packedCharacters) {
      maxPackedCharacters = Math.max(maxPackedCharacters, packedCharacters);
      return undefined;
    },
    reply: outcome => outcome,
  });
  return { ...sandbox, worker: offlineWorker(sandbox.runner), maxPackedCharacters: () => maxPackedCharacters };
}

export type CatalogueMaskCase = { readonly case?: RehearsalCase; readonly cohort?: string; readonly reason: string | null };
export type CatalogueMaskArm = 'main' | 'cohort';
interface CatalogueReplayOptions {
  readonly verifyCohortFill?: boolean;
  readonly compare?: 'edges' | 'rail';
  readonly railExtrusion?: boolean;
  readonly toneHarmonisation?: boolean;
  readonly ghostInkByCohort?: Readonly<Record<string, { readonly inkRgb: CohortInk['rgb']; readonly opacity: number }>>;
  readonly shopReadyInkByCohort?: CatalogueReplayOptions['ghostInkByCohort'];
}

async function json<T>(path: string): Promise<T> {
  return JSON.parse(await readFile(await developmentPath(path), 'utf8')) as T;
}

export async function replayCatalogueMaskRows(out: string, image: string, arm: CatalogueMaskArm,
  selected: readonly CatalogueMaskCase[], options: CatalogueReplayOptions = {}) {
  const results: Record<string, Awaited<ReturnType<typeof runCatalogueRemoval>>['stats']> = {};
  if (!selected.length) return { results, maxPackedCharacters: 0 };
  const sandbox = startCatalogueWorker(image);
  try {
    for (const row of selected) {
      const item = row.case;
      if (!item || !/^v2-catalogue-mask-\d+$/.test(item.id)) throw new Error('Invalid catalogue removal case id.');
      const directory = await developmentPath(join(out, 'cases', item.id));
      const source = await developmentPath(join(directory, 'source.png'));
      const ground = await groundCatalogueRemoval(item, directory, source);
      const reviewModel = row.cohort && !row.reason ? options.shopReadyInkByCohort?.[row.cohort] : undefined;
      const registered = arm === 'cohort' || reviewModel
        ? unpackCohortSupport(await readImageRgba(await developmentPath(join(directory, 'cohort-mask.png'))))
        : undefined;
      const support = arm === 'cohort' ? registered : undefined;
      const ink = support && row.cohort ? options.ghostInkByCohort?.[row.cohort] : undefined;
      const reviewSupport = registered && reviewModel
        ? { ...registered, ink: { rgb: reviewModel.inkRgb, opacity: reviewModel.opacity } }
        : undefined;
      const attempt = await runCatalogueRemoval(item, directory, sandbox.worker, ground,
        support && ink ? { ...support, ink: { rgb: ink.inkRgb, opacity: ink.opacity } } : support, undefined, {
          continueEdges: options.compare === 'edges',
          railExtrusion: options.railExtrusion || options.compare === 'rail',
          ghostSuppression: ink !== undefined,
          verifyCohortFill: arm === 'cohort' && options.verifyCohortFill,
          toneHarmonisation: arm === 'cohort' && options.toneHarmonisation,
          shopReadyReview: reviewSupport,
        });
      sandbox.assertHealthy();
      if (attempt.result && options.compare && arm === 'cohort') {
        const control = attempt.reference ?? (options.compare === 'rail' ? ground.native : attempt.result);
        await writePngRgba(await developmentPath(join(directory, 'cohort-before.png'), true), control);
      }
      if (attempt.result) await writePngRgba(await developmentPath(join(directory, arm + '.png'), true), attempt.result);
      await writeFile(await developmentPath(join(directory, `${arm}-result.json`), true),
        JSON.stringify(attempt.stats) + '\n', { flag: 'wx' });
      results[item.id] = attempt.stats;
      if (Object.keys(results).length % 10 === 0) console.error(`${arm}: ${Object.keys(results).length}/${selected.length}`);
    }
    return { results, maxPackedCharacters: sandbox.maxPackedCharacters() };
  } finally {
    await sandbox.close();
  }
}

export async function removeCatalogueCohortMask(input: string, output: string, census: string, artwork: string, image: string,
  options: Pick<CatalogueReplayOptions, 'railExtrusion' | 'toneHarmonisation' | 'verifyCohortFill'> & { readonly ghostSuppression?: boolean } = {},
) {
  const verifyCohortFill = options.verifyCohortFill ?? Boolean(options.ghostSuppression);
  const root = await developmentPath(input);
  const out = await developmentPath(output, true);
  const labels = await developmentPath(census);
  const imageId = await resolveLocalRemovalWorker(image);
  const args = ['--input', root, '--out', out];
  await cohortMaskPython(['prepare', ...args, '--census', labels, '--artworks', artwork,
    ...(verifyCohortFill ? ['--minimum-scenes', String(MIN_SHARED_OVERLAY_PHOTOS)] : [])]);
  const { rows, cohorts } = await json<{ rows: CatalogueMaskCase[]; cohorts: CatalogueReplayOptions['ghostInkByCohort'] }>(
    join(out, 'mask-plan.json'),
  );
  console.error(`Cohort support prepared for ${rows.filter(row => row.cohort && !row.reason).length} photos.`);

  const measurement = { imageId, maxPackedCharacters: 0 };
  for (const arm of ['main', 'cohort'] as const) {
    const baseline = arm === 'cohort'
      ? await json<Record<string, { accepted: boolean }>>(join(out, 'main-validation.json')) : {};
    const selected = rows.filter(row => row.case && (arm === 'main' || (row.cohort && !row.reason && !baseline[row.case.id]?.accepted)));
    const { results, maxPackedCharacters } = await replayCatalogueMaskRows(out, imageId, arm, selected, {
      railExtrusion: options.railExtrusion,
      ghostInkByCohort: options.ghostSuppression ? cohorts : undefined,
      verifyCohortFill,
      shopReadyInkByCohort: cohorts,
      toneHarmonisation: options.toneHarmonisation,
    });
    measurement.maxPackedCharacters = Math.max(measurement.maxPackedCharacters, maxPackedCharacters);
    await writeFile(await developmentPath(join(out, `${arm}-engine.json`), true), JSON.stringify(results) + '\n', { flag: 'wx' });
    await cohortMaskPython(['validate', ...args, '--arm', arm]);
  }
  await writeFile(await developmentPath(join(out, 'engine-worker.json'), true),
    JSON.stringify(measurement) + '\n', { flag: 'wx' });
  return cohortMaskPython(['publish', ...args]);
}
