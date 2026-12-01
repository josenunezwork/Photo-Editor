/** Replay the engine competition against registered, widened and exact native support. */
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import type { GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { readImageRgba, writePngRgba } from '../../engine-eval/imageIo';
import { scoreTruth } from '../../engine-eval/oracleBudgetMetrics';
import { developmentPath } from '../../engine-eval/removalPhysicsBank';
import type { RehearsalCase } from '../../engine-eval/rehearseStructuredRemoval';
import { groundCatalogueRemoval, runCatalogueRemoval, unpackCohortSupport, type CohortSupport } from '../cohortMaskEngine';
import { resolveLocalRemovalWorker, startCatalogueWorker } from '../cohortMaskIO';

const { values } = parseArgs({ options: {
  bank: { type: 'string' }, image: { type: 'string' }, out: { type: 'string' },
  neighbours: { type: 'boolean' }, saved: { type: 'boolean' }, only: { type: 'string' }, artwork: { type: 'string' },
  'continue-edges': { type: 'boolean' },
  'rail-extrusion': { type: 'boolean' },
  'timeout-seconds': { type: 'string', default: '300' },
} });
if (!values.bank || !values.image || !values.out) throw new Error('Supply a development bank, local image and new output directory.');
if (values['continue-edges'] && values['rail-extrusion']) throw new Error('Measure one structural fill at a time.');
const timeoutSeconds = Number(values['timeout-seconds']);
if (!Number.isSafeInteger(timeoutSeconds) || timeoutSeconds < 1 || timeoutSeconds > 3600) {
  throw new Error('The measurement timeout must be a whole number of seconds (1–3600).');
}
const bank = await developmentPath(values.bank);
const out = await developmentPath(values.out, true);
const manifest = JSON.parse(await readFile(await developmentPath(join(bank, 'cases.json')), 'utf8')) as {
  readonly case: RehearsalCase; readonly mask: { readonly reason: string | null }; readonly protectedPixels: number;
  readonly artwork?: string;
}[];
if (values.neighbours && values.saved) throw new Error('Choose one replay bank.');
if (manifest.length !== (values.neighbours || values.saved ? 3 : 24) || manifest.some(row => !/^v2-[a-z0-9-]+$/.test(row.case.id))) {
  throw new Error('Expected all unique registered cases in the development bank.');
}
if (new Set(manifest.map(row => row.case.id)).size !== manifest.length) throw new Error('Duplicate case ID.');
const selected = manifest.filter(row => (!values.only || row.case.id === values.only)
  && (!values.artwork || row.artwork === values.artwork));
if (!selected.length) throw new Error('No matching replay case.');
const image = await resolveLocalRemovalWorker(values.image);
await mkdir(out);
const sandbox = startCatalogueWorker(image);

function truthMask(raster: Raster) {
  return Uint8Array.from({ length: raster.width * raster.height }, (_, i) => Number(!!raster.data[i * 4]));
}

function overlap(predicted: Uint8Array, actual: Uint8Array) {
  let predictedCount = 0, actualCount = 0, intersection = 0;
  for (let i = 0; i < predicted.length; i++) {
    predictedCount += Number(!!predicted[i]);
    actualCount += Number(!!actual[i]);
    intersection += Number(!!predicted[i] && !!actual[i]);
  }
  return { intersection, predicted: predictedCount, actual: actualCount,
    precision: predictedCount ? intersection / predictedCount : null,
    recall: actualCount ? intersection / actualCount : null };
}

async function replayRow(row: typeof manifest[number]) {
  const item = row.case;
  const directory = await developmentPath(join(bank, item.id));
  const raster = async (name: string) => readImageRgba(await developmentPath(join(directory, name + '.png')));
  const ground = await groundCatalogueRemoval(item, directory, await developmentPath(join(directory, 'source.png')));
  const { native } = ground;
  const fitted = !row.mask.reason && await raster('cohort-mask');
  function replay(arm: string, support?: CohortSupport) {
    const worker: GeneralImageWorkerPort = {
      ...sandbox.worker,
      async runLayerSource(request, signal) {
        const label = `${item.id} ${arm} ${request.kind}`;
        const digest = createHash('sha256').update(JSON.stringify(request)).digest('hex').slice(0, 16);
        const started = performance.now();
        console.log(`${label} started (${digest})`);
        try {
          const result = await sandbox.worker.runLayerSource!(request, signal);
          console.log(`${label} ${result.kind} (${((performance.now() - started) / 1000).toFixed(2)} s)`);
          return result;
        } catch (error) {
          console.error(`${label} failed after ${((performance.now() - started) / 1000).toFixed(2)} s`);
          throw error;
        }
      },
    };
    return runCatalogueRemoval(item, directory, worker, ground, support, AbortSignal.timeout(timeoutSeconds * 1000), {
      continueEdges: values['continue-edges'] === true && arm === 'cohort', railExtrusion: values['rail-extrusion'],
    });
  }
  if (values.neighbours) {
    if (!fitted) throw new Error('Red-print case abstained before substitution.');
    const protectedPixels = truthMask(await raster('protected'));
    const support = unpackCohortSupport(fitted);
    if (protectedPixels.some((v, i) => v && (!support.protectedPixels?.[i] || support.mask[i]))) {
      throw new Error('A red-print neighbour entered the proposed footprint.');
    }
    const attempt = await replay('neighbours', support);
    const { stats, result } = attempt;
    if (!result || stats.substitutions !== 1 || !stats.workerCalls.includes('remove-mark') || stats.candidates < 2
        || stats.previewAudits !== stats.candidates || stats.nativeAudits !== stats.candidates
        || (item.group === 'native' && stats.nativeReplays !== stats.candidates)) {
      throw new Error(`Red-print case did not exercise removal competition: ${JSON.stringify(stats)}`);
    }
    let changed = 0;
    for (let i = 0; i < protectedPixels.length; i++) {
      const j = i * 4;
      if (native.data.subarray(j, j + 4).every((value, c) => value === result.data[j + c])) continue;
      if (protectedPixels[i]) throw new Error('Removal changed red product print.');
      changed++;
    }
    if (!changed) throw new Error('Red-print case made no edits.');
    return { id: item.id, protected: row.protectedPixels, changed, ...stats };
  }
  if (values.saved) {
    const arms = [];
    for (const arm of ['main', 'cohort'] as const) {
      const attempt = arm === 'cohort' && !fitted ? undefined
        : await replay(arm, arm === 'cohort' && fitted ? unpackCohortSupport(fitted) : undefined);
      sandbox.assertHealthy();
      await writePngRgba(await developmentPath(join(out, `${item.id}-${arm}.png`), true), attempt?.result ?? native);
      if (attempt?.reference) {
        await writePngRgba(await developmentPath(join(out, `${item.id}-${arm}-before.png`), true), attempt.reference);
      }
      arms.push({ arm, stats: attempt?.stats ?? { refusal: row.mask.reason } });
    }
    return { id: item.id, registration: row.mask, arms };
  }
  const [clean, ink, shadow, registered] = await Promise.all([
    raster('clean'), raster('ink'), raster('shadow'), fitted && raster('registered-mask'),
  ]);
  const trueInk = truthMask(ink), trueShadow = truthMask(shadow);
  const exact = { mask: trueInk.map((v, i) => v || trueShadow[i] ? 255 : 0) };
  const [left, top, right, bottom] = item.seedBox;
  const roi = { x: left - 40, y: top - 40, width: right - left + 80, height: bottom - top + 80 };
  const arms = [];
  const originals = ground.scene.toPartAtlas().getMask({ part: 'planted-mark' }, 'native-roi');
  for (const [arm, estimate] of [['main', null], ['registered', registered], ['cohort', fitted], ['exact', null]] as const) {
    const attempt = arm !== 'main' && arm !== 'exact' && !estimate ? undefined
      : await replay(arm, estimate ? unpackCohortSupport(estimate)
        : arm === 'exact' ? exact : undefined);
    sandbox.assertHealthy();
    const result = attempt?.result ?? native;
    const zero = new Uint8Array(trueInk.length);
    const predicted = estimate ? unpackCohortSupport(estimate).mask : arm === 'main' ? originals ?? zero : arm === 'exact' ? exact.mask : zero;
    const inkPredicted = estimate ? truthMask(estimate) : arm === 'exact' ? trueInk : predicted;
    const shadowPredicted = estimate ? Uint8Array.from(trueShadow, (_, i) => Number(!!estimate.data[i * 4 + 1]))
      : arm === 'exact' ? trueShadow : predicted;
    const score = scoreTruth(clean, native, result, ink, shadow, roi);
    arms.push({ arm, stats: attempt?.stats ?? { refusal: row.mask.reason }, score,
      inkCoverage: overlap(inkPredicted, trueInk), shadowCoverage: overlap(shadowPredicted, trueShadow),
      unionCoverage: overlap(predicted, exact.mask) });
    await writePngRgba(await developmentPath(join(out, `${item.id}-${arm}.png`), true), result);
  }
  return { id: item.id, registration: row.mask, arms };
}

try {
  for (const row of selected) {
    const result = await replayRow(row);
    await writeFile(await developmentPath(join(out, row.case.id + '.json'), true),
      JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
    console.log(`${row.case.id} completed`);
  }
} finally {
  await sandbox.close();
  console.log(`Maximum packed worker program: ${sandbox.maxPackedCharacters()} characters.`);
}
