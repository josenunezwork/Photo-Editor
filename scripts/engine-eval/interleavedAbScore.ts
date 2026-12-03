// Internal report scorer for runInterleavedAb.ts. Pass no judge to render saved evidence offline.
import { createHash } from 'node:crypto';
import { lstat, readdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isRecord } from '@/lib/guards';
import { assertDevPath } from './calibrationData';
import { CALIBRATION_MODELS, calibrationEvidence, type CalibrationJudge } from './calibrationJudge';
import { nativeAbCrop, overlayGradientStrip, readOverlayFits, registerOverlayCrop } from './interleavedAbEvidence';
import { readImageRgba, type RgbaImage } from './imageIo';
import { identicalPairPixels, judgePairwise, preparePairwise, type PairPreference } from './pairwiseJudge';
import { archivedRubric, freshRubric } from './rejudgePairs';
import { bootstrapPhotoDifferences, type PhotoDifference } from './score';
import type { EvalCropBox, EvalTaskDefinition, EvalTaskRunRecord } from './types';

const KEY = /^[a-z0-9-]+(?:__r[1-9][0-9]*)?(?:__p[0-9]{2})?$/i;

async function regularFile(path: string, optional = false) {
  assertDevPath(path);
  const stat = await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (optional && error.code === 'ENOENT') return null;
    throw error;
  });
  if (!stat) return null;
  if (!stat.isFile() || await realpath(path) !== path) throw new Error('Expected a regular file inside the DEV receipt directory.');
  return path;
}

const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

export interface AbRun {
  readonly root: string;
  readonly archiveRevision: string | null;
  readonly key: string;
  readonly record: EvalTaskRunRecord;
  readonly task: EvalTaskDefinition;
  readonly photoIndex: number;
  readonly files: { source: string; result: string | null; original: string | null; removal: string | null };
}

export async function loadAbPass(root: string, tasks: ReadonlyMap<string, EvalTaskDefinition>, tag?: string) {
  assertDevPath(root);
  const actual = await realpath(root);
  assertDevPath(actual);
  if (actual !== root) throw new Error('Expected a DEV receipt directory without symlinks.');
  const checkpoint = await regularFile(join(root, 'run-checkpoint.json'), true);
  const binding: unknown = checkpoint ? JSON.parse(await readFile(checkpoint, 'utf8')) : null;
  const archiveRevision = isRecord(binding) && isRecord(binding.binding) && typeof binding.binding.revision === 'string'
    && /^[a-f0-9]{40}$/.test(binding.binding.revision) ? binding.binding.revision : null;
  const runs = new Map<string, AbRun>();
  for (const file of (await readdir(join(root, 'runs'))).sort()) {
    if (!file.endsWith('.json')) continue;
    const key = file.slice(0, -5);
    if (!KEY.test(key)) throw new Error('Invalid evaluator receipt name.');
    if (tag && key.split('__')[1] !== tag) continue;
    const record: unknown = JSON.parse(await readFile((await regularFile(join(root, 'runs', file)))!, 'utf8'));
    const task = isRecord(record) && typeof record.taskId === 'string' ? tasks.get(record.taskId) : undefined;
    if (!task) continue;
    const prefix = `runs/${key}`;
    const photoIndex = Number(/__p([0-9]{2})$/.exec(key)?.[1] ?? 1) - 1;
    if (!isRecord(record) || record.schemaVersion !== 1 || record.runKey !== key
      || record.prompt !== task.prompt || record.category !== task.category || !task.photoPaths[photoIndex]
      || record.sourceFile !== `${prefix}/source.png`
      || (record.resultFile !== null && record.resultFile !== `${prefix}/result.png`)
      || (task.followup
        ? !isRecord(record.followup) || record.followup.originalFile !== `${prefix}/original.png`
        : record.followup != null)) throw new Error(`Receipt ${key} does not match the DEV request.`);
    const match = `${task.id}#${photoIndex + 1}`;
    if (runs.has(match)) throw new Error(`Duplicate photo trial ${match} inside one pass.`);
    const source = (await regularFile(join(root, `${prefix}/source.png`)))!;
    const result = record.resultFile === null ? null : await regularFile(join(root, `${prefix}/result.png`));
    const original = task.followup ? await regularFile(join(root, `${prefix}/original.png`)) : null;
    const removal = await regularFile(join(root, `${prefix}/masks/removal/receipts.json`), true);
    runs.set(match, { root, archiveRevision, key, record: record as unknown as EvalTaskRunRecord, task, photoIndex, files: { source, result, original, removal } });
  }
  return runs;
}

async function readDraft(path: string | null) {
  if (!path) return null;
  const digest = sha(await readFile(path));
  return { digest, image: await readImageRgba(path, digest) };
}

async function readFits(run: AbRun) {
  const { removal } = run.files;
  if (!removal) return [];
  return readOverlayFits(removal, async name => {
    if (!/^[0-9]+-remove-mark-(input|grounding)\.png$/.test(name)) throw new Error('Invalid fitted-overlay asset name.');
    return (await regularFile(join(run.root, 'runs', run.key, 'masks/removal', name)))!;
  });
}

export function extractProviderRefusal(record: EvalTaskRunRecord): string | null {
  if (record.modelRefusal) {
    return `${record.modelRefusal.role}:${record.modelRefusal.kind}`;
  }
  if (record.terminalReason === 'provider-refused' || record.terminalReason === 'model-provider-unavailable') {
    return record.terminalReason;
  }
  for (const turn of record.plannerTurns ?? []) {
    if (typeof turn.error === 'string' && /provider-refused|model-provider-unavailable/i.test(turn.error)) {
      return `${turn.role} turn ${turn.turnIndex}: ${turn.error}`;
    }
  }
  return null;
}

function capture(run: AbRun, resultDigest: string | null) {
  const { record } = run;
  return {
    archive: run.root, archiveRevision: run.archiveRevision, runKey: run.key, receipt: `runs/${run.key}.json`, selectedCandidateId: record.selectedCandidateId,
    result: record.resultFile, resultDigest, firstDraftMs: record.firstDraftMs ?? null, terminalMs: record.finalMs ?? null,
    deliveryBasis: record.deliveryBasis, terminalReason: record.terminalReason, providerRefusal: extractProviderRefusal(record),
    route: record.operationRoute ?? null,
    layers: record.layerProgram?.layers ?? [], removalReceipts: run.files.removal,
  };
}

const compare = (delta: number): PairPreference => delta === 0 ? 'tie' : delta > 0 ? 'right' : 'left';

export function computePairwiseContinuous(input: {
  same: boolean; leftDelivered: boolean; rightDelivered: boolean;
  attempts: readonly { readonly numericScore: number | null }[];
}): number | null {
  const { same, leftDelivered, rightDelivered, attempts } = input;
  if (same || (!leftDelivered && !rightDelivered)) return 0;
  if (!leftDelivered) return 1;
  if (!rightDelivered) return -1;
  if (!attempts.length) return null;
  let sum = 0;
  for (const { numericScore } of attempts) {
    if (numericScore === null) return null;
    sum += numericScore;
  }
  return sum / attempts.length;
}

function rubricTaskWithTargetCrops(task: EvalTaskDefinition, source: RgbaImage): EvalTaskDefinition {
  const targets = task.evaluationTargetBoxes ?? [];
  if (!targets.length || ['catalogue', 'framing', 'straighten'].includes(task.category)) return task;
  const padded = targets.map((box, index) => {
    const pad = Math.min(32, Math.max(16, Math.round(0.1 * Math.max(box.width, box.height))));
    const x = Math.max(0, box.x - pad);
    const y = Math.max(0, box.y - pad);
    return {
      label: targets.length === 1 ? 'Target region' : `Target region ${index + 1}`, x, y,
      width: Math.min(source.width, box.x + box.width + pad) - x,
      height: Math.min(source.height, box.y + box.height + pad) - y,
    };
  });
  const unique = new Map<string, EvalCropBox>();
  for (const box of [...padded, ...(task.preservationCrops ?? [])]) {
    const { x, y, width, height } = box;
    if (x < 0 || y < 0 || width <= 0 || height <= 0 || x + width > source.width || y + height > source.height) continue;
    const key = [x, y, width, height].join('/');
    if (!unique.has(key)) unique.set(key, box);
    if (unique.size === 5) break;
  }
  return { ...task, preservationCrops: [...unique.values()] };
}

export async function scoreAbPair(input: {
  id: string; pass: number; left: AbRun; right: AbRun; judge?: CalibrationJudge;
  getJudge?: () => Promise<CalibrationJudge>; out: string; signal: AbortSignal; rubricTargetCrops?: boolean;
}) {
  const { id, pass, left, right, out, signal } = input;
  signal.throwIfAborted();
  const { task } = left;
  const [source, otherSource, l, r, original, otherOriginal] = await Promise.all([
    readDraft(left.files.source), readDraft(right.files.source), readDraft(left.files.result), readDraft(right.files.result),
    readDraft(left.files.original), readDraft(right.files.original),
  ]);
  if (!source || left.task.id !== right.task.id || left.photoIndex !== right.photoIndex || source.digest !== otherSource?.digest
    || original?.digest !== otherOriginal?.digest) throw new Error(`Unmatched requests or source bytes for ${id}.`);
  const sourceImage = source.image;
  const same = l !== null && r !== null && identicalPairPixels(l.image, r.image);
  const fittedRegions: { box: NonNullable<ReturnType<typeof registerOverlayCrop>>; alpha: number; strip: ReturnType<typeof overlayGradientStrip> }[] = [];
  let unsupportedFits = 0;
  let unregisteredStructureStrips = 0;
  if (l && r && !same) {
    const fits = (await Promise.all([readFits(left), readFits(right)])).flat();
    const seen = new Set<string>();
    for (const fit of fits) {
      const key = sha(fit.crop.data) + sha(fit.mask.data) + fit.alpha;
      if (seen.has(key)) continue;
      seen.add(key);
      const aligned = [l.image, r.image].every(image => image.width === sourceImage.width && image.height === sourceImage.height);
      const crop = registerOverlayCrop(sourceImage, fit.crop, fit.mask);
      if (!crop) unregisteredStructureStrips++;
      if (!crop || !aligned) { unsupportedFits++; continue; }
      const strip = overlayGradientStrip(fit, l.image, r.image, crop);
      if (!strip.comparedEdges) { unsupportedFits++; continue; }
      if (!fittedRegions.some(region => region.alpha === fit.alpha && region.strip.comparedEdges === strip.comparedEdges
        && JSON.stringify(region.strip.meanResidual) === JSON.stringify(strip.meanResidual))) {
        fittedRegions.push({ box: crop, alpha: fit.alpha, strip });
      }
    }
  }

  // Equal rasters fix the paired rubric delta and pairwise verdict before any judge is opened.
  const judge = !same && (l || r) ? input.judge ?? await input.getJudge?.() : undefined;
  if (judge && (judge.family !== 'agy-cli' || judge.model !== CALIBRATION_MODELS['agy-cli'])) {
    throw new Error('The absolute and pairwise judges must both use the live Neon Medium binding.');
  }
  const rubricTask = judge && input.rubricTargetCrops ? rubricTaskWithTargetCrops(task, sourceImage) : task;
  const ids = task.rubric.map(check => check.id);
  const absolute = async (draft: NonNullable<typeof l>, run: AbRun) => {
    if (judge) {
      const evidence = calibrationEvidence({ task: rubricTask, source: sourceImage, result: draft.image, original: original?.image, runKey: id }, id);
      const verdict = await freshRubric(judge, evidence, ids, signal);
      return { ...verdict, model: judge.model, credit: verdict.passed === null ? null : verdict.passed / ids.length };
    }
    const archived = archivedRubric(task, run.record.judge);
    return archived && archived.model === CALIBRATION_MODELS['agy-cli'] ? { ...archived, credit: archived.passed / ids.length } : null;
  };
  const leftAbsolute = !same && l ? await absolute(l, left) : null;
  const rightAbsolute = !same && r ? await absolute(r, right) : null;
  const lScore = l ? leftAbsolute?.credit ?? null : 0;
  const rScore = r ? rightAbsolute?.credit ?? null : 0;
  const rubricDelta = same ? 0 : lScore === null || rScore === null ? null : rScore - lScore;
  const rubric = rubricDelta === null ? null : compare(rubricDelta);
  const prepared = l && r && !same ? preparePairwise({
    request: task.followup ? `First request: ${task.followup.originalGoal}\nCorrection: ${task.prompt}` : task.prompt,
    source: sourceImage, left: l.image, right: r.image, original: original?.image, allowUnaligned: true,
    structure: fittedRegions.map(region => region.strip),
  }) : null;
  if (prepared?.kind === 'compare') {
    for (const order of ['AB', 'BA'] as const) {
      for (const image of prepared[order].images) {
        await writeFile(join(out, `${id}-${order}-${image.name}`), image.bytes, { mode: 0o600 });
      }
    }
  }

  const attempts: Awaited<ReturnType<typeof judgePairwise>>[] = [];
  if (judge && prepared?.kind === 'compare') {
    for (let repeat = 0; repeat < 3; repeat++) attempts.push(await judgePairwise(prepared, judge.dispatch, signal));
  }
  const agreement = (['left', 'right', 'tie'] as const).find(choice => attempts.filter(vote => vote.preference === choice).length >= 2);
  const pairwise = same || (!l && !r) ? 'tie' : !l ? 'right' : !r ? 'left' : agreement ?? null;
  const pairwiseContinuous = computePairwiseContinuous({ same, leftDelivered: !!l, rightDelivered: !!r, attempts });
  const pairwiseBasis = same ? 'identical' : !l || !r ? 'delivery'
    : !judge ? 'offline' : agreement ? 'agreement' : 'abstain';
  const split = rubric !== null && pairwise !== null && rubric !== pairwise;
  const crops = [];
  if (!same && (l || r) || split) {
    const target = prepared?.kind === 'compare' ? prepared.peak : null;
    const boxes = [target ?? task.preservationCrops?.[0] ?? task.cropBoxes[0], ...fittedRegions.map(region => region.box)]
      .filter((box, index, all) => all.findIndex(other => JSON.stringify(other) === JSON.stringify(box)) === index);
    for (const [index, box] of boxes.entries()) {
      const file = `${id}-native-${index + 1}.png`;
      await writeFile(join(out, file), nativeAbCrop(sourceImage, l?.image ?? null, r?.image ?? null, box), { mode: 0o600 });
      crops.push(file);
    }
  }
  const leftCaptured = capture(left, l?.digest ?? null);
  const rightCaptured = capture(right, r?.digest ?? null);
  const refusalNotes = [
    leftCaptured.providerRefusal ? `left refusal (${leftCaptured.providerRefusal})` : null,
    rightCaptured.providerRefusal ? `right refusal (${rightCaptured.providerRefusal})` : null,
  ].filter((note): note is string => note !== null);
  return { id, pass, task: task.id, photoIndex: left.photoIndex, sourceDigest: source.digest, same,
    left: leftCaptured, right: rightCaptured,
    rubric, rubricDelta, absolute: { left: leftAbsolute, right: rightAbsolute }, pairwise, pairwiseContinuous, pairwiseBasis, attempts, split, crops,
    structure: fittedRegions.map(({ box, alpha, strip }) => ({ box, alpha, comparedEdges: strip.comparedEdges, meanResidual: strip.meanResidual })),
    unsupportedFits, unregisteredStructureStrips, cause: refusalNotes.join('; '),
    incomplete: !!judge && (rubricDelta === null || attempts.some(vote => vote.basis === 'incomplete')),
  };
}

export type AbPairResult = Awaited<ReturnType<typeof scoreAbPair>>;

export function abIntervals(rows: readonly AbPairResult[], metric: (row: AbPairResult) => number | null) {
  const clusters = new Map<string, PhotoDifference>();
  let observed = 0;
  for (const row of rows) {
    const delta = metric(row);
    if (delta === null) continue;
    observed++;
    const cluster = clusters.get(row.sourceDigest) ?? { weightedSum: 0, weight: 0 };
    cluster.weightedSum += delta;
    cluster.weight++;
    clusters.set(row.sourceDigest, cluster);
  }
  return { observed, total: rows.length, estimate: bootstrapPhotoDifferences(clusters) };
}

export function abTiming(samples: readonly (number | null | undefined)[]) {
  const ordered = samples.filter((ms): ms is number => typeof ms === 'number' && Number.isFinite(ms) && ms >= 0).sort((a, b) => a - b);
  const middle = Math.floor(ordered.length / 2);
  return { n: ordered.length, median: ordered.length ? (ordered[middle]! + ordered[Math.floor((ordered.length - 1) / 2)]!) / 2 : null,
    p90: ordered[Math.ceil(0.9 * ordered.length) - 1] ?? null };
}
