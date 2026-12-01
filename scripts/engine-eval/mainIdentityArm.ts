/** Internal arm for checkMainIdentity.ts. Run from the exported revision with the shared replay inputs. */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { compileMethodV6ToRoleProgram } from '@/lib/automation/generalImage/roleProgram';
import { handBuiltMethodVersion } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import { parseRoleCatalogueArgs } from '../catalogue/args';
import { runMethodFiles, runRoleProgramMethodFiles } from '../catalogue/methodRun';
import { runCatalogue } from '../catalogue/run';
import hardTasks from './tasks.json';
import { ADDITIONAL_EVAL_TASKS } from './taskSets';
import { loadRemovalRouteTasks } from './removalTasks';
import {
  offlineWorker, rehearseCase, rehearsalMaskMode, startOfflineRunner,
  type CompetitionIdentityTrace, type RehearsalCase, type RemovalIdentity,
} from './rehearseStructuredRemoval';
import { developmentPath, readPhysicsCases } from './removalPhysicsBank';
import { observeRemovalTruth, type RemovalTruthObservation } from './mainIdentityTruth';
import { GeneralImageDockerRunner } from '../generalImageWorker/dockerRunner';
import { GENERAL_IMAGE_INPAINT_HELPER_REVISION, GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, qualifiedGeneralImagePythonTools } from '../generalImageWorker/pythonToolContext';
import type { GeneralImageComputeRunner } from '../generalImageWorker/service';
import type { GeneralImageExperimentOutcome } from '@/lib/automation/generalImage/types';

export interface IdentityArm {
  readonly removals: Record<string, RemovalIdentity>;
  readonly catalogue: Record<string, string>;
  readonly competition?: Readonly<Record<string, CompetitionIdentityTrace>>;
  readonly truth?: Readonly<Record<string, RemovalTruthObservation>>;
}

const [prepared, registered, photos, fixtures, image, context, output, physics, samV2, mode, cache,
  concurrencyArg, catalogueArg, recordedReplies, truthArg] = process.argv.slice(2) as
  [string, string, string, string, string, string, string, string?, string?, ('landing' | 'full')?, string?, string?, string?, string?, string?];
const trackedLive = new URL('../generalImageWorker/__fixtures__/overlay-structure/', import.meta.url);
// These source-grid digests bind the offline inputs to the retained captures. The eval task boxes
// seed classical grounding here because the live planner and its SAM calls cannot run in this check.
const retainedSourceSha256: Readonly<Record<string, string>> = {
  'L-mailbox-easy': 'c195aa897347cc9e9349cc5cb563e6b40468e3478f09b438b12f95bf6d7603bd',
  'L-mailbox-hard': '3464e98023efbb9616ca53dff0abd5ad3ef3232ed7a196f0b886d23e96eb8446',
  'L-mailbox-medium': '9f27abe403c5b9c99008b3336988ec27f1af91da7cee742bb798e09aa2861919',
  'R01-grey-grille-price-tag': '8a763f2a7f06a4427c3c5f16d5200ee3b69b27bbfd79b3f3d2f560b806b961bc',
  'R02-tan-grille-sticker': 'ad7df0c4027e84c0bf3fcefd79ef2cf5077eff449dc92ce1f67facbf9cd2c05a',
  'R03-blue-door-joins-stock-label': 'db6e4584c5396be553256c2f4f7f0bf0d76fd5d895776a3853f8c390299a8269',
  'R04-wood-door-seam-price-tag': '4d577dc3c438aedeafd5f40db0c2e66564e798399243f8ef5fa72c0da05eb063',
  'R12-see-through-inventory-caption': '74ccdd8149c8b193722bc4b2bd502196e28e8a0c9c3067b9cf719e708d3434b3',
  'T3-mailbox-text-02': '9f27abe403c5b9c99008b3336988ec27f1af91da7cee742bb798e09aa2861919',
  'T4-mailbox-text-04': '2757239e7626147a59e583cea2c725c7f7e5b0c7406cfc8f7ce3ffb08119b34b',
  'T5-mailbox-text-39': '3464e98023efbb9616ca53dff0abd5ad3ef3232ed7a196f0b886d23e96eb8446',
  'T6-badge-55': 'd06ee6f747b878697425636c912a51e62e9092b6e389e044d49a6ca968357a18',
  'T7-badge-57': '4f3bf5744eac76b2eec53210b67ec790533f85e6015e878e29beb545c7b809b1',
  'T8-badge-65': 'fd0896787f4e0835fb9f69c9b14b682a64041ca08d628a143bc2a497feefa57e',
};
const useRetainedPng = /^(T[3-5]|R12)-/;
function retainedPath(id: string, path: string) {
  if (!useRetainedPng.test(id)) return join(photos, 'smb', path);
  return id.startsWith('R12-') ? fileURLToPath(new URL('measured-recovery/R12-source.png', trackedLive))
    : fileURLToPath(new URL(`${id}/source.png`, trackedLive));
}

const removals: Record<string, RemovalIdentity> = {};
const competition: Record<string, CompetitionIdentityTrace> = {};
const truth: Record<string, RemovalTruthObservation> = {};
const concurrency = concurrencyArg === '3' ? 3 : 1;
const workerMemory = '2048m';
const competitionTimeoutMs = 900_000;
const landingNativeId = mode === 'landing' ? 'v2-native-3' : undefined;
const replyCache = cache ? await developmentPath(cache) : undefined;

async function forCases<T>(items: readonly T[], run: (item: T) => Promise<void>) {
  // Each photo still uses main's serial candidate loop. Independent recordings share the
  // same Docker runner, which bounds sandbox pressure while preserving request identity.
  const width = recordedReplies && concurrency === 1 ? 2 : 1;
  for (let index = 0; index < items.length; index += width) {
    const results = await Promise.allSettled(items.slice(index, index + width).map(run));
    const failure = results.find(result => result.status === 'rejected');
    if (failure) throw failure.reason;
  }
}

function captureCompetition(id: string) {
  if (!concurrencyArg) return {};
  const trace: CompetitionIdentityTrace = { concurrency, calls: 0, peak: 0 };
  competition[id] = trace;
  return { competition: trace };
}

function captureTruth(item: RehearsalCase, directory: string) {
  if (!truthArg) return {};
  return { onCompetition: async (frame: Parameters<typeof observeRemovalTruth>[1]) => {
    truth[item.id] = await observeRemovalTruth(item, frame, directory, physics!);
  } };
}

async function recordedWorker(directory: string) {
  const replies = await developmentPath(directory);
  const record = concurrency === 1;
  const qualification = {
    imageId: image, revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION,
    inpaintRegion: GENERAL_IMAGE_INPAINT_HELPER_REVISION,
  } as const;
  let docker: GeneralImageDockerRunner | undefined;
  if (record) {
    const { stdout } = await promisify(execFile)('docker', ['context', 'inspect', context,
      '--format', '{{(index .Endpoints "docker").Host}}']);
    const endpoint = stdout.trim();
    if (!endpoint.startsWith('unix:///')) throw new Error('Identity replay requires a local Docker socket.');
    docker = new GeneralImageDockerRunner({
      image, dockerSocket: endpoint.slice('unix://'.length),
      namespace: `competition-parity-${process.pid}`, pythonToolQualification: qualification,
    });
    if (!await docker.available()) throw new Error('The identity replay sandbox is unavailable.');
  }
  let failure: unknown;
  let recordings = 0, reused = 0;
  const checkReply = (response: GeneralImageExperimentOutcome) => {
    if (response.kind === 'refused' && response.diagnostic.code === 'runtime-unavailable') {
      throw new Error('Sandbox infrastructure was unavailable while recording a candidate.');
    }
    return response;
  };
  const replay: GeneralImageComputeRunner = {
    available: async () => true,
    qualifiedPythonTools: () => qualifiedGeneralImagePythonTools(qualification),
    cancel: async id => { await docker?.cancel(id); },
    async experiment(request, signal) {
      const key = createHash('sha256').update(JSON.stringify(request)).digest('hex');
      const file = join(replies, `${key}.json`);
      try {
        try {
          const response = JSON.parse(await readFile(await developmentPath(file), 'utf8')) as GeneralImageExperimentOutcome;
          reused++;
          return checkReply(response);
        } catch (error) {
          if (!docker || (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        }
        const response = checkReply(await docker.experiment(request, signal));
        await writeFile(await developmentPath(file, true), JSON.stringify(response), { flag: 'wx' });
        recordings++;
        return response;
      } catch (error) {
        failure = new Error(`Could not record or replay verbatim worker request ${key}.`, { cause: error });
        throw failure;
      }
    },
  };
  return {
    worker: offlineWorker(replay),
    assertHealthy() { if (failure) throw failure; },
    async close() {
      console.log(`Isolated worker replies: ${recordings} recorded, ${reused} replayed.`);
      await docker?.drain();
    },
  };
}

type RehearsalWorker = ReturnType<typeof startRehearsalWorker>;

function startRehearsalWorker() {
  const backend = startOfflineRunner(image, context, workerMemory, replyCache);
  return {
    worker: offlineWorker(backend.runner),
    assertHealthy: backend.assertHealthy,
    close: backend.close,
  };
}

async function replayHistoricalBanks(recorded?: RehearsalWorker) {
  const registeredTasks = [...hardTasks.tasks.filter(task => /^T[3-8]-/.test(task.id)),
    ...ADDITIONAL_EVAL_TASKS.filter(task => task.id.startsWith('L-mailbox-'))];
  const plantedTasks = (await loadRemovalRouteTasks(registered)).filter(task => /^R(0[1-4]|12)-/.test(task.id));
  const liveTasks = [...registeredTasks, ...plantedTasks];
  if (registeredTasks.length !== 9 || plantedTasks.length !== 5) throw new Error('The required retained removal corpus is incomplete.');

  const cases = JSON.parse(await readFile(await developmentPath(join(prepared, 'cases.json')), 'utf8')) as RehearsalCase[];
  if (cases.length !== 52 || new Set(cases.map(item => item.id)).size !== 52 || cases.some(item => !/^[a-z][a-z0-9-]+$/.test(item.id))) {
    throw new Error('Expected all 52 distinct real-SAM cases.');
  }
  // Retained photos include full-resolution donor requests. Give them a fresh sandbox
  // with room for the entire input, independent of the fixed working-grid rehearsal.
  const retained = recorded ?? startRehearsalWorker();
  try {
    await forCases(liveTasks, async task => {
      const { id } = task;
      const box = task.evaluationTargetBoxes?.[0] ?? (typeof task.approvedArea === 'object' ? task.approvedArea.boxes[0] : null);
      if (!box || task.photoPaths.length !== 1) throw new Error(`Missing retained input or target for ${id}.`);
      const sourcePath = /^R0[1-4]-/.test(id) ? task.photoPaths[0]! : retainedPath(id, task.photoPaths[0]!);
      const noun = /^T[3-5]-|L-mailbox-(medium|hard)/.test(id) ? 'red promotional overlay text' : undefined;
      const item: RehearsalCase = {
        id, group: 'retained', erodedSam: false, grounding: noun ? 'find' : 'mark-stroke', noun,
        seedBox: [box.x, box.y, box.x + box.width, box.y + box.height],
      };
      const capture: { sourcePath: string; result?: RemovalIdentity } = {
        sourcePath: await developmentPath(sourcePath), ...captureCompetition(id), ...captureTruth(item, prepared),
      };
      if (concurrencyArg) console.log(`Rendering retained input ${id}`);
      await rehearseCase(item, prepared, retained.worker, { kind: 'classical' }, capture, competitionTimeoutMs,
        landingNativeId ? { nativeKeep: false } : undefined);
      if (capture.result?.inputRgbaSha256 !== retainedSourceSha256[id]) throw new Error(`Retained source RGBA differs for ${id}.`);
      retained.assertHealthy();
      removals[id] = capture.result!;
      console.log(id, capture.result!.removalMethod ?? capture.result!.outcome);
    });
  } finally {
    if (!recorded) await retained.close();
  }

  await replayBank(prepared, fixtures, cases, recorded);
}

async function replayBank(directory: string, sam: string, bank: readonly RehearsalCase[], recorded?: RehearsalWorker) {
  const backend = recorded ?? startRehearsalWorker();
  try {
    await forCases(bank, async item => {
      const caseDir = await developmentPath(join(directory, item.id));
      const maskMode = rehearsalMaskMode(item, sam);
      if (!item.id.startsWith('v2-') && maskMode.kind === 'fixture') await developmentPath(join(sam, `${item.id}.json.gz`));
      const capture: { sourcePath: string; result?: RemovalIdentity } = {
        sourcePath: await developmentPath(join(caseDir, 'marked.png')), ...captureCompetition(item.id), ...captureTruth(item, caseDir),
      };
      await rehearseCase(item, caseDir, backend.worker, maskMode, capture, competitionTimeoutMs,
        landingNativeId ? { nativeKeep: item.id === landingNativeId } : undefined);
      backend.assertHealthy();
      removals[item.id] = capture.result!;
      console.log(item.id, capture.result!.removalMethod ?? capture.result!.outcome);
    });
  } finally {
    if (!recorded) await backend.close();
  }
}

const recording = recordedReplies ? await recordedWorker(recordedReplies) : undefined;
try {
  if (prepared) await replayHistoricalBanks(recording);
  if (physics && samV2) {
    await replayBank(physics, samV2, await readPhysicsCases<RehearsalCase>(physics), recording);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Identity replay failed.');
  throw error;
} finally {
  await recording?.close();
}

async function replayCatalogue() {
  const e15 = ADDITIONAL_EVAL_TASKS.find(task => task.id === 'E15-ten-photo-catalogue');
  if (!e15 || e15.photoPaths.length !== 10) throw new Error('The E15 catalogue fixture is incomplete.');
  const input = await developmentPath(join(photos, 'smb', dirname(e15.photoPaths[0]!)));
  const sources = e15.photoPaths.map(path => basename(path));
  await Promise.all(sources.map(source => developmentPath(join(input, source))));
  const savedLook = await handBuiltMethodVersion({
    name: 'E15 Catalogue Framing', request: e15.prompt, size: { width: 1000, height: 1000 },
    margin: 0.08, background: '#ffffff', shadow: 'remove', logos: { policy: 'remove' },
  });
  const roleProgram = compileMethodV6ToRoleProgram(savedLook.definition, { sourceMethodDigest: savedLook.contentDigest });
  const programPath = join(dirname(output), 'catalogue-program.json');
  await writeFile(programPath, JSON.stringify(roleProgram), { flag: 'wx' });
  const catalogue: Record<string, string> = {};
  for (let repeat = 1; repeat <= 3; repeat++) {
    const out = join(dirname(output), `saved-look-${repeat}`);
    const result = await runMethodFiles({ method: savedLook.definition, input, out, sources, jobs: 1 });
    if (result.providerRequests || result.providerSpend || result.rows.length !== 10) throw new Error('Invalid saved-look receipt.');
    for (const row of result.rows) {
      const png = row.outputs.find(file => file.path.endsWith('-result.png'));
      if (row.status !== 'written' || !png) throw new Error(`Saved look did not render ${row.source}.`);
      catalogue[`saved-look/${repeat}/${row.source}`] = png.sha256;
    }
    const roleOut = join(dirname(output), `role-program-${repeat}`);
    const role = repeat === 3
      ? await runRoleProgramMethodFiles({ method: savedLook.definition, input, out: roleOut, sources })
      : await runCatalogue(parseRoleCatalogueArgs(['--program', programPath, '--assets', input, '--out', roleOut, '--local-only',
        ...sources.flatMap(source => ['--photo', source])]), () => {});
    if (!role || role.tokensUsed || role.providerCalls || role.spendMicros || role.failedInputs.length ||
      role.photos.length !== 10 || role.summary.cleanCount !== 10) throw new Error('Invalid role-program receipt.');
    for (const photo of role.photos) catalogue[`role-program/${repeat}/${basename(photo.photoId)}`] = photo.outputSha256;
  }
  if (Object.keys(catalogue).length !== 60) throw new Error('Expected 30 saved-look and 30 role-program digests.');
  return catalogue;
}

if (landingNativeId) {
  const outputs = Object.entries(removals);
  const nativeOutputs = outputs.filter(([, removal]) => removal.nativeKeepSha256);
  if (outputs.length !== 94 || nativeOutputs.length !== 1 || nativeOutputs[0]?.[0] !== landingNativeId
      || !removals[landingNativeId]?.nativeWriteAlphaSha256
      || removals[landingNativeId].nativeKeepSha256 === removals[landingNativeId].inputRgbaSha256) {
    throw new Error(`Expected 94 removal observations and a changed native Keep raster for ${landingNativeId}.`);
  }
  console.log(`Landing coverage: ${outputs.length} removal observations, ${outputs.filter(([, removal]) => removal.routedRgbaSha256).length} pixel outputs, native Keep ${landingNativeId}.`);
}
const catalogue = (catalogueArg === 'only' || (prepared && !landingNativeId && catalogueArg !== 'skip')) ? await replayCatalogue() : {};
const byId = <T>(record: Record<string, T>) => Object.fromEntries(Object.keys(record).sort().map(key => [key, record[key]!]));
await writeFile(output, JSON.stringify({
  removals: recordedReplies ? byId(removals) : removals,
  catalogue,
  ...(concurrencyArg ? { competition: byId(competition) } : {}),
  ...(truthArg ? { truth: byId(truth) } : {}),
} satisfies IdentityArm, null, 2) + '\n');
