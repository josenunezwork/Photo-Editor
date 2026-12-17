/** Paired, offline stage substitutions on the registered planted removal banks. */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import type { MatteWriteScope, PartAtlas, PixelRect, Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import type { GeneralImageExperimentOutcome, GeneralImageExperimentRequest } from '@/lib/automation/generalImage/types';
import { readImageRgba, writePngRgba } from './imageIo';
import { maskCrop, removalMaskAtlas } from './removalMaskAtlas';
import { compareTruth, scoreTruth, visibleFailure, type TruthScore } from './oracleBudgetMetrics';
import { developmentPath, readPhysicsCases } from './removalPhysicsBank';
import {
  DRAFT_CHOICE_DUMP_MEMORY, hasDraftChoiceCase, privateDumpDirectory, writeDraftChoiceCase, writeDraftChoiceManifest,
  type DraftChoiceDumpCandidate, type DraftChoiceDumpCase, type DraftChoiceProductionPath,
} from './draftChoiceEval';
import { measurePhysicalDraftFeatures } from '@/lib/automation/generalImage/sources/physicalDraftFeatures';
import { computePhotoPhysicsProfile } from '@/lib/automation/generalImage/photoPhysicsProfile';
import {
  ASK_TIER_DOCKER_MEMORY, groundCase, offlineWorker, rehearseCase, rehearsalMaskMode, rehearsalRasterDigest, replayRehearsalCandidate,
  startOfflineRunner, type RehearsalCase, type RemovalIdentity, type RehearsalObservation,
} from './rehearseStructuredRemoval';
import type { RenderedLayerCandidate } from '@/lib/automation/generalImage/sources/compete';
import { isEntryModule } from '../lib/isEntryModule';
import {
  MIN_SIMULATED_INK_SHARE, matteInkShare, planVariants, simulatedSamMask, type PlantVariant, type VariantBaseCase,
} from './oracleBudgetVariants';
import { chooseFreshPhotos, freshPhotoPool, planFreshMarks, type FreshPlan } from './oracleBudgetFreshPhotos';
import { resolveIsolatedPython } from '../gate/pythonRuntime.mjs';
import { rehearsalInkLabels } from './rehearseStructuredRemoval';

const exec = promisify(execFile);
const here = fileURLToPath(new URL('.', import.meta.url));
type Case = RehearsalCase & { readonly sha256: string; readonly variantOf?: string; readonly fresh?: true };
type ParametersTruth = {
  colour: [number, number, number]; opacity: number; shadow: [number, number, number, number, number, number] | null;
  opaque: boolean; singleCast: boolean; hasCompanion: boolean;
};
type Trace = {
  measuredCalls: number; inkFitCalls: number; inkSubstitutions: number; castSubstitutions: number;
  detailCastSubstitutions: number; opacityClassSubstitutions: number; refinements: number;
  before?: GeneralImageExperimentOutcome;
};
type Candidate = TruthScore & { readonly id: string; readonly hardChecks: boolean; readonly digest: string;
  readonly outsidePreviewScope: number; readonly outsideNativeScope: number };
type Arm = {
  readonly winner: Candidate; readonly route: Candidate; readonly repair: Candidate; readonly both: Candidate;
  readonly candidates: readonly Candidate[]; readonly refused: readonly { id: string; reason: string }[];
  readonly repairCompared: number; readonly repairRejected: number; readonly trace: Omit<Trace, 'before'>;
};
type MaskName = 'main' | 'ink' | 'inkShadow';
const EMPTY_TRACE: Omit<Trace, 'before'> = {
  measuredCalls: 0, inkFitCalls: 0, inkSubstitutions: 0, castSubstitutions: 0,
  detailCastSubstitutions: 0, opacityClassSubstitutions: 0, refinements: 0,
};

async function readJson<T>(path: string): Promise<T> {
  return JSON.parse(await readFile(await developmentPath(path), 'utf8')) as T;
}

async function readRaster(directory: string, name: string) {
  return readImageRgba(await developmentPath(join(directory, name + '.png')));
}

function trueAtlas(atlas: PartAtlas, ink: Raster, shadow: Raster, working: Raster, includeShadow: boolean): PartAtlas {
  const support = Uint8Array.from({ length: ink.width * ink.height }, (_, i) =>
    ink.data[i * 4] || (includeShadow && shadow.data[i * 4]) ? 255 : 0);
  return removalMaskAtlas(atlas, 'planted-mark', ink, working, support).atlas;
}

function roiAround(box: Case['seedBox'], raster: Raster): PixelRect {
  const pad = Math.ceil(40 * Math.max(1, Math.max(raster.width, raster.height) / 1024));
  const x = Math.max(0, box[0] - pad), y = Math.max(0, box[1] - pad);
  return { x, y, width: Math.min(raster.width, box[2] + pad) - x, height: Math.min(raster.height, box[3] + pad) - y };
}

function crop(raster: Raster, roi: PixelRect): Uint8Array {
  return maskCrop(raster.data, raster.width * 4, { ...roi, x: roi.x * 4, width: roi.width * 4 });
}

function countOutside(before: Raster, after: Raster, roi: PixelRect, permission: Uint8Array): number {
  let count = 0;
  for (let y = 0; y < before.height; y++) {
    for (let x = 0; x < before.width; x++) {
      if (x >= roi.x && x < roi.x + roi.width && y >= roi.y && y < roi.y + roi.height
          && permission[(y - roi.y) * roi.width + x - roi.x]) continue;
      const i = (y * before.width + x) * 4;
      count += Number(before.data[i] !== after.data[i] || before.data[i + 1] !== after.data[i + 1]
        || before.data[i + 2] !== after.data[i + 2] || before.data[i + 3] !== after.data[i + 3]);
    }
  }
  return count;
}

/**
 * How the ranker-configured production route (previews shared, ranking deferred) delivered a case, against the
 * rehearsal's physical leader:
 * - `rerun-differs`: the arm's draft pool is not the main arm's (a cache miss or a nondeterministic reply); no other label.
 * - `ranker`: a signal tie that production sends to the model ranker (the result carries `finalists`); none is called.
 * - `signal-challenger`: the $0 signal rule chose a draft other than main's winner.
 * - `leader-kept`: the signal kept the leader, or there was no contest.
 */
export type FinalistPath = DraftChoiceProductionPath;

export function classifyFinalistPath(input: {
  readonly poolMatchesMain: boolean; readonly finalists: boolean; readonly winnerId: string; readonly mainWinnerId: string;
}): FinalistPath {
  if (!input.poolMatchesMain) return 'rerun-differs';
  if (input.finalists) return 'ranker';
  return input.winnerId !== input.mainWinnerId ? 'signal-challenger' : 'leader-kept';
}

/**
 * True when both arms rendered the same drafts. A grain finish applies to whichever draft was chosen, so each arm's
 * winner may differ from the other arm's draft of that id: those ids are compared by presence only, every other draft
 * by digest. Two winners of the same id must also share a digest.
 */
export function finalistPoolMatches(
  main: readonly { readonly id: string; readonly digest: string }[], mainWinnerId: string,
  arm: readonly { readonly id: string; readonly digest: string }[], armWinnerId: string,
): boolean {
  const finished = mainWinnerId === armWinnerId ? new Set<string>() : new Set([mainWinnerId, armWinnerId]);
  const key = (pool: readonly { readonly id: string; readonly digest: string }[]) =>
    JSON.stringify(pool.map(({ id, digest }) => finished.has(id) ? id : `${id}=${digest}`).sort());
  return key(main) === key(arm);
}

export interface FinalistRecord {
  readonly id: string; readonly path: FinalistPath; readonly loss: number; readonly ink: number; readonly shadow: number | null;
  readonly outsideChanged: number; readonly digest: string; readonly digestMatchesDump: boolean;
  readonly poolMatchesMain: boolean; readonly cacheHits: number; readonly cacheMisses: number;
  readonly leader?: string; readonly challenger?: string; readonly leaderLoss?: number; readonly challengerLoss?: number;
}

function lowest(candidates: readonly Candidate[]): Candidate {
  return candidates.reduce((best, next) => compareTruth(next, best) < 0 ? next : best);
}

function preferRepair(after: Candidate, before?: Candidate): Candidate {
  return before && before.loss < after.loss ? before : after;
}

type WorkerEntry = { after: GeneralImageExperimentOutcome; trace?: Trace };

function createWorker(image: string, context: string, driver: string, memory: string) {
  let parameters: ParametersTruth | null = null;
  let beforeRepair = false;
  let entry: WorkerEntry | undefined;
  let failure: Error | null = null;
  let trace = { ...EMPTY_TRACE };
  let maxMeasuredCharacters = 0;
  let cacheHits = 0, cacheMisses = 0;
  const control = new Map<string, WorkerEntry>();
  const withParameters = new Map<string, WorkerEntry>();
  const backend = startOfflineRunner(image, context, memory, {
    driver,
    request(request, packedCharacters) {
      const measured = request.program.includes('_MEASURED_REMOVAL_INPAINT_QUALIFIED = ');
      if (measured) maxMeasuredCharacters = Math.max(maxMeasuredCharacters, packedCharacters);
      return measured ? { oracleBudget: { parameters } } : undefined;
    },
    reply(reply) {
      const { oracleTrace, ...after } = reply as GeneralImageExperimentOutcome & { oracleTrace: Trace | null };
      entry = { after: after as GeneralImageExperimentOutcome, ...(oracleTrace ? { trace: oracleTrace } : {}) };
      return entry.after;
    },
  });
  const worker = offlineWorker({
    ...backend.runner,
    async experiment(request: GeneralImageExperimentRequest, signal: AbortSignal) {
      const measured = request.program.includes('_MEASURED_REMOVAL_INPAINT_QUALIFIED = ');
      const cache = parameters && measured ? withParameters : control;
      const key = createHash('sha256').update(JSON.stringify(request)).digest('hex');
      let saved = cache.get(key);
      if (saved) cacheHits++;
      else cacheMisses++;
      if (!saved) {
        entry = undefined;
        try {
          const after = await backend.runner.experiment(request, signal);
          if (after.kind === 'refused') {
            throw new Error(`Offline worker diagnostic: ${JSON.stringify(after.diagnostic)}`);
          }
          saved = entry ?? { after };
          if (measured && !saved.trace) throw new Error('Measured removal skipped the oracle observation.');
          cache.set(key, saved);
        } catch (error) {
          failure = error instanceof Error ? error : new Error(String(error));
          throw failure;
        }
      }
      if (saved.trace) {
        for (const name of Object.keys(trace) as (keyof typeof trace)[]) trace[name] += saved.trace[name];
      }
      return beforeRepair ? saved.trace?.before ?? saved.after : saved.after;
    },
  });
  return {
    worker, backend,
    configure(next: ParametersTruth | null, before = false) {
      beforeRepair = before;
      parameters = next;
      trace = { ...EMPTY_TRACE };
      cacheHits = 0;
      cacheMisses = 0;
    },
    /** Reply-cache use since the last `configure`. */
    cacheUse: () => ({ hits: cacheHits, misses: cacheMisses }),
    assertHealthy() { if (failure) throw failure; backend.assertHealthy(); },
    trace: () => trace,
    maxMeasuredCharacters: () => maxMeasuredCharacters,
    clear() { control.clear(); withParameters.clear(); },
  };
}

/** Drafts compete.ts adds after its physical ranking; they never enter the ranked pool. */
const STRUCTURAL_DRAFT = /:(?:continue-seam|extrude-rail|smooth-surface)$/;

export function physicalFeatures(
  working: Raster, matte: Parameters<typeof measurePhysicalDraftFeatures>[1],
  result: { readonly fastPathTaken: boolean; readonly candidates: readonly { readonly proposal: { readonly id: string };
    readonly raster: Raster; readonly score: Parameters<typeof measurePhysicalDraftFeatures>[2][number]['score'] }[] },
) {
  const noiseFloor = computePhotoPhysicsProfile(working).sigmaFlat ?? 0;
  const set = measurePhysicalDraftFeatures(working, matte, result.candidates.map(candidate => ({
    raster: candidate.raster, score: candidate.score, ranked: !STRUCTURAL_DRAFT.test(candidate.proposal.id),
  })), noiseFloor);
  return {
    drafts: set.drafts,
    context: {
      noiseFloor, witnesses: set.witnesses, ringContamination: set.ringContamination, fastPathTaken: result.fastPathTaken,
      leader: set.leader === null ? null : result.candidates[set.leader]!.proposal.id,
    },
  };
}

async function runCase(item: Case, directory: string, sampler: string, backend: ReturnType<typeof createWorker>,
  crops: string, plain?: ReturnType<typeof startOfflineRunner>, dump?: string, finalistPath = false) {
  const path = await developmentPath(join(directory, item.id));
  // A variant moved the mark and a fresh case is on a new photo, so no saved SAM response matches its pixels: it grounds
  // on the simulated SAM mask, which keeps strokes thinner than its erosion instead of eroding them to nothing.
  const simulated = Boolean(item.variantOf || item.fresh);
  const mode = simulated ? { kind: 'simulation', mask: simulatedSamMask } as const : rehearsalMaskMode(item, sampler);
  if (mode.kind === 'fixture') await developmentPath(join(sampler, `${item.id}.json.gz`));
  const source = await developmentPath(join(path, 'marked.png'));
  const ground = await groundCase(item, path, mode, source);
  const { native, working } = ground;
  const clean = await readRaster(path, 'clean');
  const ink = await readRaster(path, 'ink');
  const shadow = await readRaster(path, 'oracle-shadow');
  const parameters = await readJson<ParametersTruth>(join(path, 'oracle-parameters.json'));
  const roi = roiAround(item.seedBox, native);
  const panels = new Map<string, Uint8Array>();
  // Main-arm drafts kept for the draft-choice dump: the pool the route oracle chooses from.
  const dumped: { frames: number; before?: DraftChoiceDumpCase['before']; matte?: DraftChoiceDumpCase['matte'];
    candidates: DraftChoiceDumpCandidate[]; physical?: DraftChoiceDumpCase['physical'] } = { frames: 0, candidates: [] };
  // The main arm's first matte: the one the case's own route removes with.
  let firstMatte = null as DraftChoiceDumpCase['matte'] | null;
  const marked: Candidate = {
    ...scoreTruth(clean, native, native, ink, shadow, roi), id: 'no-draft', hardChecks: false,
    digest: rehearsalRasterDigest(native), outsidePreviewScope: 0, outsideNativeScope: 0,
  };

  /** Scores one rendered draft at native size, the same way for every arm (a grain finish or native replay included). */
  function scoreDraft(candidate: RenderedLayerCandidate, matte: ResolvedMatte, scope: MatteWriteScope | undefined, id: string) {
    const nativeReplay = working === native ? null : replayRehearsalCandidate(candidate, matte, working, native, scope);
    const output = nativeReplay?.result ?? candidate.raster;
    const nativeScope = nativeReplay?.admitted ?? nativeReplay?.envelope;
    const workingLimit = scope?.('working', matte.roi, working);
    const alpha = workingLimit ? candidate.alpha.map((a, i) => Math.min(a, workingLimit[i]!)) : candidate.alpha;
    const previewOutside = countOutside(working, candidate.raster, matte.roi, alpha);
    const nativeOutside = nativeScope
      ? countOutside(native, output, { x: 0, y: 0, width: native.width, height: native.height }, nativeScope)
      : previewOutside;
    const scored: Candidate = {
      ...scoreTruth(clean, native, output, ink, shadow, roi), id,
      digest: rehearsalRasterDigest(output), hardChecks: candidate.score.passedHardChecks,
      outsidePreviewScope: previewOutside, outsideNativeScope: nativeOutside,
    };
    return { scored, output };
  }

  async function run(mask: MaskName, withParameters: boolean): Promise<Arm> {
    const substitute = mask === 'main' ? undefined : (atlas: PartAtlas) => trueAtlas(atlas, ink, shadow, working, mask === 'inkShadow');
    const localParameters = withParameters ? parameters : null;

    async function competition(before: boolean) {
      const scores: Candidate[] = [];
      const refused: { id: string; reason: string }[] = [];
      let winner = marked;
      backend.configure(localParameters, before);
      const observation: RehearsalObservation = {
        ground, substitute,
        competition(result, matte, scope) {
          const keep = Boolean(dump) && mask === 'main' && !withParameters && !before;
          if (mask === 'main' && !withParameters && !before && !firstMatte) firstMatte = matte;
          if (keep && !dumped.frames++) Object.assign(dumped, { before: working, matte });
          // The physical ranking's per-draft features, recomputed on the same inputs (rehearsal ranks no finalists).
          const physical = keep && dumped.frames === 1 && result.kind === 'removal'
            ? physicalFeatures(working, matte, result) : null;
          if (physical) dumped.physical = physical.context;
          for (const [index, candidate] of result.candidates.entries()) {
            const id = candidate.proposal.id + (before ? '/before-refine' : '');
            const { scored, output } = scoreDraft(candidate, matte, scope, id);
            if (!panels.has(scored.digest)) panels.set(scored.digest, crop(output, roi));
            scores.push(scored);
            if (keep) {
              dumped.candidates.push({ id, hardChecks: scored.hardChecks, digest: scored.digest, raster: candidate.raster,
                truth: { ink: scored.ink, shadow: scored.shadow, loss: scored.loss, outsideChanged: scored.outsideChanged },
                ...(physical ? { physical: physical.drafts[index] } : {}) });
            }
            if (candidate === result.winner) winner = scored;
          }
          refused.push(...result.refused.map(item => ({ id: item.proposal.id, reason: item.reason })));
        },
      };
      const identity: { result?: RemovalIdentity } | undefined = plain && mask === 'main' && !withParameters && !before ? {} : undefined;
      const attempt = await rehearseCase(item, path, backend.worker, mode, identity, observation);
      if (attempt.routed?.reason) refused.push({ id: 'competition', reason: attempt.routed.reason });
      backend.assertHealthy();
      if (identity) {
        const control: { result?: RemovalIdentity; sourcePath: string } = { sourcePath: source };
        await rehearseCase(item, path, offlineWorker(plain!.runner), mode, control);
        if (JSON.stringify(control.result) !== JSON.stringify(identity.result)
            || (identity.result?.nativeKeepSha256 ?? marked.digest) !== winner.digest) {
          throw new Error(`${item.id} changed in the observational replay.`);
        }
      }
      return { scores, winner, refused };
    }

    const after = await competition(false);
    const trace = backend.trace();
    const prior = trace.refinements ? await competition(true) : null;
    const repairAgainst = (candidate: Candidate) =>
      prior?.scores.find(previous => previous.id === candidate.id + '/before-refine');
    const comparable = after.scores.map(candidate => ({ candidate, before: repairAgainst(candidate) }));
    const changed = comparable.filter(pair => pair.before && pair.before.digest !== pair.candidate.digest);
    const repaired = after.scores.map(candidate => preferRepair(candidate, repairAgainst(candidate)));
    return {
      winner: after.winner, route: lowest(after.scores.length ? after.scores : [marked]),
      repair: preferRepair(after.winner, repairAgainst(after.winner)), both: lowest(repaired.length ? repaired : [marked]),
      candidates: [...after.scores, ...changed.map(pair => pair.before!)], refused: after.refused,
      repairCompared: changed.length, repairRejected: changed.filter(pair => pair.before!.loss < pair.candidate.loss).length, trace,
    };
  }

  /**
   * The ranker-configured production route on the main mask with no parameters: previews shared, ranking deferred. No
   * dump, no identity replay, no before-refine pass. The worker reply cache turns its sandbox requests into hits.
   */
  async function finalistArm(main: Arm): Promise<FinalistRecord> {
    backend.configure(null, false);
    const scores: Candidate[] = [];
    let winner = marked;
    let pending = null as { leader: string; challenger: string } | null;
    await rehearseCase(item, path, backend.worker, mode, undefined, {
      ground, finalistPath: true,
      competition(result, matte, scope) {
        for (const candidate of result.candidates) {
          const { scored } = scoreDraft(candidate, matte, scope, candidate.proposal.id);
          scores.push(scored);
          if (candidate === result.winner) winner = scored;
        }
        if (result.finalists) {
          pending = { leader: result.finalists.leader.proposal.id, challenger: result.finalists.challenger.proposal.id };
        }
      },
    });
    backend.assertHealthy();
    const { hits, misses } = backend.cacheUse();
    const mainPool = main.candidates.filter(candidate => !candidate.id.endsWith('/before-refine'));
    const poolMatchesMain = finalistPoolMatches(mainPool, main.winner.id, scores, winner.id);
    const finalists = pending as { leader: string; challenger: string } | null;
    const route = classifyFinalistPath({ poolMatchesMain, finalists: finalists !== null, winnerId: winner.id, mainWinnerId: main.winner.id });
    const dumpedDraft = mainPool.find(candidate => candidate.id === winner.id);
    // A ranker case brackets the outcome by both finalists, each scored from this arm's own output. The leader is the
    // returned winner (finished); the challenger is unfinished, as no ranker ran to choose it.
    const lossOf = (id: string) => scores.find(candidate => candidate.id === id)?.loss;
    const bracket = route === 'ranker' && finalists ? {
      leader: finalists.leader, challenger: finalists.challenger,
      ...(lossOf(finalists.leader) === undefined ? {} : { leaderLoss: lossOf(finalists.leader)! }),
      ...(lossOf(finalists.challenger) === undefined ? {} : { challengerLoss: lossOf(finalists.challenger)! }),
    } : {};
    return {
      id: winner.id, path: route, loss: winner.loss, ink: winner.ink, shadow: winner.shadow, outsideChanged: winner.outsideChanged,
      digest: winner.digest, digestMatchesDump: (dumpedDraft ?? marked).digest === winner.digest,
      poolMatchesMain, cacheHits: hits, cacheMisses: misses, ...bracket,
    };
  }

  try {
    const main = await run('main', false);
    const finalist = finalistPath ? await finalistArm(main) : null;
    const inkOnly = await run('ink', false);
    const inkShadow = parameters.hasCompanion ? await run('inkShadow', false) : inkOnly;
    const fitted = await run('main', true);
    const fittedInk = await run('ink', true);
    const fittedUnion = parameters.hasCompanion ? await run('inkShadow', true) : fittedInk;
    const geometryWinners = [fittedUnion.both, fittedInk.both].filter(candidate => candidate.id !== 'no-draft');
    const floor = lowest(geometryWinners.length ? geometryWinners : [marked]);
    const perfectInputs = [...fittedUnion.candidates, ...fittedInk.candidates];
    const needsCapability = !perfectInputs.some(candidate => !visibleFailure(candidate));
    const scores = {
      main: main.winner, ink: inkOnly.winner, inkShadow: inkShadow.winner, parameters: fitted.winner, route: main.route,
      repair: main.repair, inkParameters: fittedInk.winner, unionParameters: fittedUnion.winner, all: fittedUnion.both, floor,
    };
    let cropPath: string | null = null;
    if (needsCapability || item.group === 'native') {
      const nativeCrop = crop(native, roi);
      const images = [crop(clean, roi), nativeCrop, panels.get(scores.main.digest) ?? nativeCrop,
        panels.get(scores.all.digest) ?? nativeCrop, panels.get(scores.floor.digest) ?? nativeCrop];
      const sheet = new Uint8Array(roi.width * (5 * roi.height + 4 * 4) * 4).fill(255);
      images.forEach((image, i) => sheet.set(image, i * (roi.height + 4) * roi.width * 4));
      cropPath = await developmentPath(join(crops, `${item.id}.png`), true);
      if (cropPath !== join(crops, `${item.id}.png`)) throw new Error('Do not redirect crop output.');
      await writePngRgba(cropPath, { width: roi.width, height: 5 * roi.height + 4 * 4, data: sheet });
    }
    // A matte grounded on the simulated SAM mask that still misses most of the ink is not reliable, whatever the
    // resolver said: its drafts cannot remove the mark.
    const simulatedSam = simulated && item.grounding === 'find' && item.erodedSam;
    const inkShare = simulatedSam && firstMatte ? matteInkShare(firstMatte, rehearsalInkLabels(ink, working), working.width) : null;
    const matte = dumped.matte && inkShare !== null && inkShare < MIN_SIMULATED_INK_SHARE
      ? { ...dumped.matte, reliable: false } : dumped.matte;
    if (dump) {
      if (dumped.candidates.length !== main.candidates.filter(candidate => !candidate.id.endsWith('/before-refine')).length) {
        throw new Error(`${item.id}: the dump holds a different number of drafts than the study scored.`);
      }
      const { ink: markedInk, shadow: markedShadow, loss, outsideChanged } = marked;
      await writeDraftChoiceCase(dump, {
        id: item.id, group: item.group, sourceSha256: item.sha256, frames: dumped.frames,
        mainChoice: main.winner.id === 'no-draft' ? null : main.winner.id,
        noDraft: { ink: markedInk, shadow: markedShadow, loss, outsideChanged },
        // A case that delivered no competition still gets a record, with no drafts to choose from.
        before: dumped.before ?? working,
        matte: matte ?? { roi: { x: 0, y: 0, width: 0, height: 0 }, alpha: new Uint8Array(0), band: new Uint8Array(0), reliable: false },
        candidates: dumped.candidates,
        ...(dumped.physical ? { physical: dumped.physical } : {}),
        ...(finalist ? {
          productionChoice: finalist.id === 'no-draft' ? null : finalist.id,
          productionTruth: { ink: finalist.ink, shadow: finalist.shadow, loss: finalist.loss, outsideChanged: finalist.outsideChanged },
          productionPath: finalist.path,
        } : {}),
      });
    }
    return { ...item, nativeWidth: native.width, nativeHeight: native.height, ground: ground.grounded.status,
      inputDigest: rehearsalRasterDigest(native), parameters, scores, needsCapability,
      ...(inkShare === null ? {} : { simulatedMatte: { inkShare, unreliable: inkShare < MIN_SIMULATED_INK_SHARE } }),
      cropFile: cropPath && `crops/${item.id}.png`,
      ...(finalist ? { finalist } : {}),
      arms: { main, ink: inkOnly, inkShadow, parameters: fitted, inkParameters: fittedInk, unionParameters: fittedUnion } };
  } finally {
    backend.clear();
  }
}

async function main() {
  const { values } = parseArgs({ options: {
    out: { type: 'string', default: '.tmp/p26oracle' }, photos: { type: 'string' },
    'docker-context': { type: 'string', default: 'colima-gimpshop-image-agent' },
    'docker-image': { type: 'string', default: 'gimpshop/general-image-worker:experimental-toolkit-v4-lama' },
    prepared: { type: 'boolean' }, resume: { type: 'boolean' }, case: { type: 'string', multiple: true },
    // Private directory outside the repository; every main-arm draft is saved there for draftChoiceEval.ts.
    'dump-candidates': { type: 'string' },
    // Seeded plant variants of every registered case: N more marks per case, ids `<case>-v<k>-s<seed>`.
    variants: { type: 'string' }, seed: { type: 'string', default: '1' },
    // N development photos no registered case uses, M marks each, ids `fresh-<sha8>-m<k>-s<seed>`; runs only those.
    'fresh-photos': { type: 'string' }, 'fresh-marks': { type: 'string', default: '4' },
    // One more main-mask competition on the ranker-configured production route (previews shared, ranking deferred).
    'finalist-path': { type: 'boolean' },
  } });
  const finalistPath = values['finalist-path'] === true;
  if ([values['docker-context'], values['docker-image']].some(value => /holdout|heldout|held[-_]out/i.test(value))) {
    throw new Error('Worker identifiers must refer to development resources.');
  }
  if (values.case?.some(id => !/^[a-z0-9-]+$/.test(id) || /holdout|heldout|held[-_]out/i.test(id))) {
    throw new Error('Supply case IDs from the development banks.');
  }
  const out = await developmentPath(values.out, true);
  const repository = await developmentPath(process.cwd());
  const tmp = join(repository, '.tmp');
  if (await developmentPath(tmp, true) !== tmp || dirname(out) !== tmp) {
    throw new Error('Write receipts in a direct child of the worktree .tmp directory.');
  }
  const writable = async (name: string) => {
    const path = join(out, name);
    if (await developmentPath(path, true) !== path) throw new Error('Do not redirect study output.');
    return path;
  };
  const dump = values['dump-candidates'] ? await privateDumpDirectory(values['dump-candidates'], repository) : undefined;
  if (dump && DRAFT_CHOICE_DUMP_MEMORY !== ASK_TIER_DOCKER_MEMORY) throw new Error('The dump memory must equal the Ask worker memory.');
  // The published study ran at 1024m. A dump feeds selector work, so it renders at the memory a person gets.
  const memory = dump ? DRAFT_CHOICE_DUMP_MEMORY : '1024m';
  const banksPath = await writable('banks');
  const variantCount = values.variants === undefined ? 0 : Number(values.variants);
  const seed = Number(values.seed);
  if (values.variants !== undefined && !(Number.isInteger(variantCount) && variantCount >= 1)) {
    throw new Error('--variants takes a whole number of at least 1.');
  }
  const variantsPath = variantCount ? join(banksPath, `variants-n${variantCount}-s${seed}`) : null;
  const plantVariants = variantsPath !== null && !await exists(variantsPath);
  const freshCount = values['fresh-photos'] === undefined ? 0 : Number(values['fresh-photos']);
  const freshMarks = Number(values['fresh-marks']);
  if (values['fresh-photos'] !== undefined && !(Number.isInteger(freshCount) && freshCount >= 1)) {
    throw new Error('--fresh-photos takes a whole number of at least 1.');
  }
  if (freshCount && variantCount) throw new Error('Run --fresh-photos and --variants as separate banks.');
  const freshPath = freshCount ? join(banksPath, `fresh-n${freshCount}-m${freshMarks}-s${seed}`) : null;
  const plantFresh = freshPath !== null && !await exists(freshPath);
  const python = await developmentPath(join(here, 'oracleBudget.py'));
  if (!values.prepared) {
    if (!values.photos || !isAbsolute(values.photos)) throw new Error('Supply the absolute development photo root.');
    const photos = await developmentPath(values.photos);
    await exec(resolveIsolatedPython(), ['-I', '-c', 'import numpy, scipy, PIL']);
    await exec(resolveIsolatedPython(), ['-I', python, '--photos', photos, '--out', banksPath]);
  } else if (values.photos && !plantVariants && !plantFresh) {
    await developmentPath(values.photos);
    throw new Error('Use either --prepared or --photos.');
  }
  const v1 = await developmentPath(join(banksPath, 'v1')), v2 = await developmentPath(join(banksPath, 'v2'));
  const v1Cases = await readJson<Case[]>(join(v1, 'cases.json'));
  if (v1Cases.length !== 52 || new Set(v1Cases.map(item => item.id)).size !== 52
      || v1Cases.some(item => !/^[a-z][a-z0-9-]+-[0-9]{2}$/.test(item.id))) throw new Error('Expected 52 unique v1 cases.');
  const v2Cases = await readPhysicsCases<Case>(v2);
  const groups: { path: string; sampler: string; cases: Case[]; fresh?: true }[] = [
    { path: v1, sampler: await developmentPath(join(here, 'rehearsal-sam-fixtures')), cases: v1Cases },
    { path: v2, sampler: await developmentPath(join(here, 'physics-v2-sam-fixtures')), cases: v2Cases },
  ];
  if (variantsPath) {
    const plan = planVariants([...v1Cases, ...v2Cases] as unknown as VariantBaseCase[], variantCount, seed);
    if (plantVariants) {
      if (!values.photos || !isAbsolute(values.photos)) throw new Error('Planting variants needs the absolute development photo root.');
      const planPath = variantsPath + '.plan.json';
      await writeFile(planPath, JSON.stringify(plan, null, 2) + '\n');
      await exec(resolveIsolatedPython(), ['-I', python, '--photos', await developmentPath(values.photos), '--banks', banksPath,
        '--variants-plan', planPath, '--out', variantsPath], { maxBuffer: 16 * 1024 * 1024 });
    }
    const cases = await readJson<(Case & { variant: Pick<PlantVariant, 'k' | 'seed' | 'offset' | 'parameters'> })[]>(
      join(variantsPath, 'cases.json'));
    const planned = JSON.stringify(plan.variants.map(({ id, baseId, sourceSha256, offset, parameters }) =>
      ({ id, baseId, sourceSha256, offset, parameters })));
    if (planned !== JSON.stringify(cases.map(row => ({ id: row.id, baseId: row.variantOf, sourceSha256: row.sha256,
      offset: row.variant.offset, parameters: row.variant.parameters })))) {
      throw new Error(`${variantsPath} was planted from a different plan; plant into a new --seed or --out.`);
    }
    groups.push({ path: await developmentPath(variantsPath), sampler: '', cases });
  }
  let freshPlan = null as FreshPlan | null;
  if (freshPath) {
    const planPath = freshPath + '.plan.json';
    if (plantFresh) {
      if (!values.photos || !isAbsolute(values.photos)) throw new Error('Planting fresh photos needs the absolute development photo root.');
      const photos = await developmentPath(values.photos);
      const registry = new Set([...v1Cases, ...v2Cases].map(item => item.sha256));
      const { pool, offered, registered } = await freshPhotoPool(photos, registry);
      freshPlan = planFreshMarks(chooseFreshPhotos(pool, freshCount, seed, registry), freshMarks, seed);
      process.stdout.write(`fresh photos: ${offered} in the named development folders, ${registered} registered, `
        + `${pool.length} distinct unregistered; planting ${freshPlan.fresh.length} marks on ${freshCount}\n`);
      await writeFile(planPath, JSON.stringify(freshPlan, null, 2) + '\n');
      await exec(resolveIsolatedPython(), ['-I', python, '--photos', photos, '--fresh-plan', planPath, '--out', freshPath],
        { maxBuffer: 16 * 1024 * 1024 });
    } else {
      freshPlan = await readJson<FreshPlan>(planPath);
    }
    const registry = new Set([...v1Cases, ...v2Cases].map(item => item.sha256));
    const cases = await readJson<Case[]>(join(freshPath, 'cases.json'));
    if (freshPlan.fresh.some(mark => registry.has(mark.sourceSha256))
        || JSON.stringify(freshPlan.fresh.map(mark => [mark.id, mark.sourceSha256]))
          !== JSON.stringify(cases.map(row => [row.id, row.sha256]))
        || cases.some(row => row.fresh !== true || registry.has(row.sha256))) {
      throw new Error(`${freshPath} does not match its plan or names a registered photo; plant into a new --seed or --out.`);
    }
    groups.push({ path: await developmentPath(freshPath), sampler: '', cases, fresh: true });
  }
  const runName = values.case ? 'smoke' : 'study';
  const crops = await writable(runName === 'study' ? 'crops' : 'smoke-crops');
  await mkdir(crops, { recursive: true });
  const { stdout: image } = await exec('docker', ['--context', values['docker-context'], 'image', 'inspect', values['docker-image'], '--format', '{{.Id}}']);
  if (!/^sha256:[a-f0-9]{64}$/.test(image.trim())) throw new Error('Expected a pinned local Docker image ID.');
  const { stdout: rev } = await exec('git', ['rev-parse', 'HEAD']);
  const driver = await readFile(await developmentPath(join(here, 'oracleBudgetWorker.py')), 'utf8');
  const resultPath = await writable(runName + '.json');
  const temporary = await writable(runName + '.json.tmp');
  type Result = Awaited<ReturnType<typeof runCase>>;
  type Row = Result | SkippedCase;
  type Receipt = { revision: string; image: string; elapsedSeconds: number; maxMeasuredCharacters: number;
    variants?: { count: number; seed: number } | null; fresh?: { photos: number; marks: number; seed: number } | null;
    finalistPath?: true; cases: Row[] };
  const named = (item: Case) => !values.case || values.case.includes(item.id)
    || (item.variantOf !== undefined && values.case.includes(item.variantOf));
  // A fresh run confirms on the fresh cases only: the registered cases are already in the earlier banks.
  const selected = groups.filter(group => !freshPath || group.fresh)
    .flatMap(group => group.cases.filter(named).map(item => ({ ...group, item })));
  const known = new Set(groups.flatMap(group => group.cases.map(item => item.id)));
  if (values.case ? values.case.some(id => !known.has(id)) || new Set(values.case).size !== values.case.length
    : selected.length !== (freshPlan ? freshPlan.fresh.length : 80 * (1 + variantCount))) throw new Error('A requested development case is missing or duplicated.');
  if (values.resume && (!values.prepared || values.case)) throw new Error('Resume requires --prepared on the full banks.');
  const variants = variantCount ? { count: variantCount, seed } : null;
  const fresh = freshCount ? { photos: freshCount, marks: freshMarks, seed } : null;
  const previous = values.resume ? await readJson<Receipt>(resultPath) : null;
  if (previous && (previous.revision !== rev.trim() || previous.image !== image.trim()
    || JSON.stringify(previous.variants ?? null) !== JSON.stringify(variants)
    || JSON.stringify(previous.fresh ?? null) !== JSON.stringify(fresh)
    || (previous.finalistPath === true) !== finalistPath
    || previous.cases.some((row, i) => row.id !== selected[i]?.item.id || row.sha256 !== selected[i]?.item.sha256))) {
    throw new Error('The partial receipt belongs to different code, images, variants, finalist path or cases.');
  }
  const results: Row[] = previous?.cases ?? [];
  if (dump) {
    for (const row of results) {
      if (!('skipped' in row) && !await hasDraftChoiceCase(dump, row.id)) throw new Error(`Resume found no dumped drafts for ${row.id}.`);
    }
  }
  let maxMeasuredCharacters = previous?.maxMeasuredCharacters ?? 0;
  const started = performance.now();
  const report = async (complete: boolean) => {
    await writeFile(temporary, JSON.stringify({
      revision: rev.trim(), image: image.trim(), complete, maxMeasuredCharacters, variants, ...(fresh ? { fresh } : {}),
      ...(finalistPath ? { finalistPath: true } : {}),
      elapsedSeconds: (previous?.elapsedSeconds ?? 0) + (performance.now() - started) / 1000, cases: results,
    }, null, 2) + '\n');
    await rename(temporary, resultPath);
    if (dump) {
      await writeDraftChoiceManifest(dump, {
        revision: rev.trim(), image: image.trim(), memory, complete: complete && !values.case,
        cases: results.flatMap(row => 'skipped' in row ? [] : [{ id: row.id,
          candidates: row.arms.main.candidates.filter(candidate => !candidate.id.endsWith('/before-refine')).length }]),
        skipped: results.flatMap(row => 'skipped' in row ? [{ id: row.id, reason: row.skipped.reason }] : []),
      });
    }
  };
  const seen = new Set(results.map(row => row.id));
  for (const { item, path, sampler } of selected.filter(entry => !seen.has(entry.item.id))) {
    const caseStarted = performance.now();
    // One sandbox per case: a memory kill ends that case only, and no case inherits another's worker memory.
    const backend = createWorker(image.trim(), values['docker-context'], driver, memory);
    const plain = values.case ? startOfflineRunner(image.trim(), values['docker-context'], memory) : undefined;
    const row: Row = await isolateSandboxKill(item, memory,
      () => runCase(item, path, sampler, backend, crops, plain, dump, finalistPath),
      () => [backend.backend.close(), ...(plain ? [plain.close()] : [])]);
    results.push(row);
    if (!('skipped' in row)) maxMeasuredCharacters = Math.max(maxMeasuredCharacters, backend.maxMeasuredCharacters());
    await report(false);
    const seconds = ((performance.now() - caseStarted) / 1000).toFixed(1);
    process.stdout.write('skipped' in row ? `${item.id} SKIPPED ${row.skipped.reason} ${seconds}s\n`
      : `${item.id}${item.fresh ? ` ${(item as Case & { family?: string }).family}` : ''}${'simulatedMatte' in row && row.simulatedMatte
        ? ` inkShare=${row.simulatedMatte.inkShare.toFixed(2)}` : ''} main=${row.scores.main.loss.toFixed(2)} all=${row.scores.all.loss.toFixed(2)} floor=${row.scores.floor.loss.toFixed(2)}${'finalist' in row && row.finalist
        ? ` finalist=${row.finalist.loss.toFixed(2)}(${row.finalist.path})` : ''} ${seconds}s\n`);
  }
  await report(true);
}

async function exists(path: string) {
  return access(await developmentPath(path, true)).then(() => true, () => false);
}

/** A case whose sandbox was killed (exit 137 is the memory limit): recorded with its reason, and the run goes on. */
export interface SkippedCase {
  readonly id: string; readonly group: string; readonly sha256: string; readonly variantOf?: string;
  readonly skipped: { readonly kind: 'sandbox-killed'; readonly reason: string };
}

const KILLED = /Offline sandbox exited with (137|SIGKILL)\b/;

/**
 * Runs one case and then closes its sandboxes. When the case failed and a sandbox exited with a kill, the case becomes
 * a skipped row; any other failure (a code error, a changed replay, a refused request) still stops the run.
 */
export async function isolateSandboxKill<T>(item: Pick<Case, 'id' | 'group' | 'sha256' | 'variantOf'>, memory: string,
  run: () => Promise<T>, close: () => Promise<unknown>[]): Promise<T | SkippedCase> {
  let failure = null as { error: unknown } | null;
  let result = null as T | null;
  try {
    result = await run();
  } catch (error) {
    failure = { error };
  }
  const closed = await Promise.allSettled(close());
  const exit = closed.find((outcome): outcome is PromiseRejectedResult => outcome.status === 'rejected');
  const killed = exit && KILLED.test(String((exit.reason as Error)?.message ?? exit.reason));
  if (failure && killed) {
    const during = failure.error instanceof Error ? failure.error.message : String(failure.error);
    return {
      id: item.id, group: item.group, sha256: item.sha256, ...(item.variantOf ? { variantOf: item.variantOf } : {}),
      skipped: { kind: 'sandbox-killed', reason: `${(exit.reason as Error).message} (memory limit ${memory}) after: ${during}` },
    };
  }
  if (failure) throw failure.error;
  if (exit) throw exit.reason;
  return result as T;
}

if (isEntryModule(import.meta.url)) await main();
