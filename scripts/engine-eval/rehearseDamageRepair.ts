/** Exercise the checked-out host repair ladder on deterministic post-draft inputs. */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname, join, parse, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { inflateSync } from 'node:zlib';
import { runLayerProgramFlow } from '@/automationRuntime/generalImage/layerProgramFlow';
import { sliceDestinationRoi } from '@/lib/automation/generalImage/detailTransfer';
import { buildLayerProgramOperationRaster, renderNativeLayerProgramPublication } from '@/lib/automation/generalImage/layerProgramKeep';
import type { LayerProgram, NormRect, PartAtlas, Primitive, Raster, RunSourceFn } from '@/lib/automation/generalImage/layerProgramTypes';
import { projectWriteScope } from '@/lib/automation/generalImage/matteExpr';
import { NORM_RECT_GRID, normRectToPixelRect } from '@/lib/automation/generalImage/measuredVerification';
import {
  CALIBRATED_PRIMITIVE_CALIBRATION as calibration,
  mergeDeltaReviewVerdict,
  programLayerKindMap,
  reviewFindingsToDoubts,
  synthesizeVerdict,
  type ReviewModelFinding,
} from '@/lib/automation/generalImage/reviewContract';
import { runSourceWithContext } from '@/lib/automation/generalImage/sources/runSource';
import { PAID_SURGICAL_REPAIR_RUNG } from '@/lib/automation/generalImage/surgicalRepair';

const findingPrimitives = {
  'chroma-sliver-ghost': 'edit-effect',
  'knockout-shadow-cloud': 'surface',
  'broken-rail-and-junction': 'seam',
  'silhouette-notch-and-seam-step': 'seam',
  'erased-and-duplicated-hardware': 'protected-detail',
  'wiped-grain-and-rim-halo': 'surface',
  'clean-sham': null,
} as const satisfies Readonly<Record<string, Primitive | null>>;
type Family = keyof typeof findingPrimitives;

interface CaseRecord {
  readonly id: string;
  readonly family: Family;
  readonly scene: Readonly<{ split: 'fit' | 'test'; scale: 'native' | 'vendor' }>;
  readonly sha256: string;
  readonly components: readonly string[];
  readonly insideRgbMae: number;
  readonly defectPixels: number;
}

interface Bank {
  readonly version: number;
  readonly roiSize: readonly [number, number];
  readonly bankSha256: string;
  readonly cases: readonly CaseRecord[];
}

interface RepairCase {
  readonly row: CaseRecord;
  readonly source: Raster;
  readonly truth: Raster;
  readonly draft: Raster;
  readonly overlay: Uint8Array;
  readonly authorized: Uint8Array;
  readonly protected: Uint8Array;
  readonly defect: Uint8Array;
  readonly repairCollar: Uint8Array;
}

const forbidden = /holdout|heldout|held[-_]out|engine-baselines/i;
const expectedCounts = { cases: 168, perSplitFamilyScale: 6 };
const layerId = 'fixture-removal';
const sha256 = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');

async function developmentPath(raw: string): Promise<string> {
  const absolute = resolve(raw);
  if (forbidden.test(raw) || forbidden.test(absolute)) throw new Error('Repair replay accepts development paths only.');
  const root = parse(absolute).root;
  let component = root;
  for (const segment of absolute.slice(root.length).split(sep).filter(Boolean)) {
    component = join(component, segment);
    if ((await lstat(component)).isSymbolicLink()) {
      throw new Error('Repair replay accepts only direct development paths.');
    }
  }
  const resolved = await realpath(absolute);
  if (forbidden.test(resolved)) throw new Error('Repair replay accepts development paths only.');
  return resolved;
}

async function readBank(directory: string): Promise<Bank> {
  const bank = JSON.parse(await readFile(await developmentPath(join(directory, 'manifest.json')), 'utf8')) as Bank;
  const counts = new Map<string, number>();
  if (bank.version !== 1 || bank.roiSize[0] !== 256 || bank.roiSize[1] !== 256
    || bank.cases.length !== expectedCounts.cases || !/^[a-f0-9]{64}$/.test(bank.bankSha256)) {
    throw new Error('Expected the complete version 1 damage bank.');
  }
  for (const item of bank.cases) {
    const { id, family, sha256: digest, scene: { split, scale } } = item;
    if (!/^(fit|test)-(vendor|native)-0[1-6]-[a-z-]+$/.test(id) || !Object.hasOwn(findingPrimitives, family)
      || !id.startsWith(`${split}-${scale}-`) || !id.endsWith(`-${family}`) || !/^[a-f0-9]{64}$/.test(digest)
      || item.components.length !== (family === 'clean-sham' ? 0 : family === 'chroma-sliver-ghost'
        || family === 'broken-rail-and-junction' ? 1 : 2)) {
      throw new Error('Unexpected damage-bank case metadata.');
    }
    const key = `${split}/${scale}/${family}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  if (new Set(bank.cases.map(row => row.id)).size !== expectedCounts.cases
    || counts.size !== Object.keys(findingPrimitives).length * 4
    || Array.from(counts.values()).some(count => count !== expectedCounts.perSplitFamilyScale)) {
    throw new Error('Expected unique, balanced damage-bank cases.');
  }
  return bank;
}

async function readCase(directory: string, row: CaseRecord, [width, height]: Bank['roiSize']): Promise<RepairCase> {
  const path = await developmentPath(join(directory, `${row.id}.bin.z`));
  const pixels = width * height;
  const length = pixels * (16 + row.components.length);
  const raw = inflateSync(await readFile(path), { maxOutputLength: length });
  if (raw.length !== length || sha256(raw) !== row.sha256) throw new Error(`${row.id}: corrupt ROI payload.`);
  const bytes = (start: number, end: number) => new Uint8Array(raw.subarray(pixels * start, pixels * end));
  const raster = (index: number): Raster => ({ width, height, data: bytes(index, index + 4) });
  const mask = (index: number) => bytes(index, index + 1);
  const defect = mask(15);
  return {
    row, source: raster(0), truth: raster(4), draft: raster(8), overlay: mask(12), authorized: mask(13), protected: mask(14),
    defect, repairCollar: repairCollar(defect, width, height),
  };
}

function compareRepair(item: RepairCase, after: Raster, collar = item.repairCollar) {
  if (after.width !== item.draft.width || after.height !== item.draft.height) throw new Error('Repair changed the grid.');
  let defectCount = 0;
  let defectSum = 0;
  let authorizedCount = 0;
  let authorizedSum = 0;
  let changedPixels = 0;
  let changedOutsideCollar = 0;
  let maxOutsideDelta = 0;
  let maxProtectedDelta = 0;
  let maxAlphaDelta = 0;
  for (let index = 0; index < item.defect.length; index++) {
    const offset = index * 4;
    let rgbError = 0;
    let repairDelta = 0;
    for (let channel = 0; channel < 3; channel++) {
      const current = after.data[offset + channel]!;
      rgbError += Math.abs(current - item.truth.data[offset + channel]!);
      repairDelta = Math.max(repairDelta, Math.abs(current - item.draft.data[offset + channel]!));
    }
    const alphaDelta = Math.abs(after.data[offset + 3]! - item.draft.data[offset + 3]!);
    maxAlphaDelta = Math.max(maxAlphaDelta, alphaDelta);
    const delta = Math.max(repairDelta, alphaDelta);
    if (delta > 0) {
      changedPixels++;
      if (!collar[index]) changedOutsideCollar++;
    }
    if (item.authorized[index]) {
      authorizedCount++;
      authorizedSum += rgbError;
    } else {
      maxOutsideDelta = Math.max(maxOutsideDelta, delta);
    }
    if (item.protected[index]) maxProtectedDelta = Math.max(maxProtectedDelta, delta);
    if (item.defect[index]) {
      defectCount++;
      defectSum += rgbError;
    }
  }
  return {
    insideRgbMae: defectCount ? defectSum / (defectCount * 3) : 0,
    authorizedRgbMae: authorizedSum / (authorizedCount * 3),
    changedPixels, changedOutsideCollar, maxOutsideDelta, maxProtectedDelta, maxAlphaDelta,
  };
}

function repairCollar(defect: Uint8Array, width: number, height: number, radius = 4): Uint8Array {
  const collar = new Uint8Array(defect.length);
  for (let index = 0; index < defect.length; index++) {
    if (!defect[index]) continue;
    const x = index % width;
    const y = Math.floor(index / width);
    for (let dy = -radius; dy <= radius; dy++) {
      if (y + dy < 0 || y + dy >= height) continue;
      const range = radius - Math.abs(dy);
      const start = (y + dy) * width;
      collar.fill(255, start + Math.max(0, x - range), start + Math.min(width, x + range + 1));
    }
  }
  return collar;
}

function findingBox(mask: Uint8Array, { width, height }: Raster): NormRect {
  let left = width;
  let top = height;
  let right = 0;
  let bottom = 0;
  for (let index = 0; index < mask.length; index++) {
    if (!mask[index]) continue;
    const x = index % width;
    const y = Math.floor(index / width);
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x + 1);
    bottom = Math.max(bottom, y + 1);
  }
  return {
    left: Math.floor(left / width * NORM_RECT_GRID), right: Math.ceil(right / width * NORM_RECT_GRID),
    top: Math.floor(top / height * NORM_RECT_GRID), bottom: Math.ceil(bottom / height * NORM_RECT_GRID),
  };
}

function atlasFor(item: RepairCase, parts: Map<string, Uint8Array>): PartAtlas {
  const size = { width: item.source.width, height: item.source.height };
  return {
    workingSize: size, nativeSize: size,
    getMask(ref, _grid, roi) {
      const alpha = 'part' in ref ? parts.get(ref.part) : undefined;
      return alpha ? (roi ? projectWriteScope(alpha, size, size, roi) : alpha) : null;
    },
    getMarkCore(_ref, _grid, roi = { x: 0, y: 0, ...size }) {
      return projectWriteScope(item.overlay, size, size, roi);
    },
    isReliable: ref => 'part' in ref && parts.has(ref.part),
    listPicks: () => [], listParts: () => [...parts.keys()],
  };
}

function strokeMask(near: NormRect, { width, height }: Raster): Uint8Array {
  const box = normRectToPixelRect(near, width, height);
  const alpha = new Uint8Array(width * height);
  for (let y = box.y; y < box.y + box.height; y++) {
    alpha.fill(255, y * width + box.x, y * width + box.x + box.width);
  }
  return alpha;
}

async function replay(item: RepairCase, supplyFindings: boolean, surgical?: 'local' | 'oracle') {
  const { row, source, draft } = item;
  const before = compareRepair(item, draft);
  if (before.insideRgbMae !== row.insideRgbMae || (row.family !== 'clean-sham' && row.insideRgbMae < 6)) {
    throw new Error(`${row.id}: replay metrics disagree with the truth bank.`);
  }
  const size = { width: source.width, height: source.height };
  const signal = new AbortController().signal;
  const sourceSha256 = sha256(source.data);
  const request = 'Remove the printed mark.';
  const program: LayerProgram = {
    programId: row.id, sourceSha256, steerEpoch: 0,
    intent: [{ id: 'remove-mark', layerId, say: request }],
    queries: [], reframe: null, post: [], attempts: [],
    pre: [{
      id: layerId, kind: 'patch', where: { part: 'target' }, protect: { part: 'protected-neighbour' },
      source: { op: 'remove-mark', params: {} }, detail: 'none',
    }],
  };
  const attempts = new Map<string, LayerProgram['attempts'][number]>();
  const localSources: Record<string, number> = {};
  const rolledBack: ReturnType<typeof compareRepair>[] = [];
  const firstMeasuredFindings = new Set<Primitive>();
  let seedVerified = false;
  let seedCalls = 0;
  let reviewReached = 0;
  let fixtureFindings = 0;
  let localReviewChecks = 0;
  let gatingFindings = 0;
  let simulatedModelTurns = 0;
  let oracleCalls = 0;
  let oracleRanks = 0;
  const unexpectedOracleRequests: string[] = [];
  const parts = new Map([['target', item.authorized], ['protected-neighbour', item.protected]]);
  const atlas = atlasFor(item, parts);

  const runSource: RunSourceFn = (repairSource, crop, alpha, ring, stage) => {
    if ('op' in repairSource && repairSource.op === 'remove-mark') {
      seedCalls++;
      return { ...crop, data: sliceDestinationRoi(draft, crop.roi) };
    }
    if ('generative' in repairSource) {
      if (surgical !== 'oracle') throw new Error('Generative sources are forbidden in damage rehearsal.');
      if (repairSource.generative.kind !== 'surgical-repair') {
        unexpectedOracleRequests.push('whole-layer source');
        throw new Error('Surgical replay cannot score a whole-layer paid repair.');
      }
      return runSourceWithContext(repairSource, crop, alpha, ring, {
        runGenerative: async request => {
          if (!request.cropOnly || request.patchKind !== 'surgical-repair' || request.refs.length || ++oracleCalls > 1) {
            unexpectedOracleRequests.push('invalid surgical crop');
            throw new Error('Expected one crop-only repair of the detector footprint.');
          }
          // Only the mock provider reads the clean target. Ranking always prefers the oracle
          // candidate; pixel validation and crop admission use the production witnesses.
          return { ...crop, data: sliceDestinationRoi(item.truth, crop.roi) };
        },
      });
    }
    const key = JSON.stringify(repairSource);
    localSources[key] = (localSources[key] ?? 0) + 1;
    return runSourceWithContext(repairSource, crop, alpha, ring, { fullPhoto: stage?.raster });
  };

  const outcome = await runLayerProgramFlow({
    programId: row.id, sourceSha256, goal: request, existingProgram: program,
    workingSource: source, nativeSource: source,
    scene: {
      working: size, native: size, backdrop: 'uncertain', subject: null, tilt: null,
      corners: [], parts: [], logoReference: false, upscale: false, inpaintDonorAvailable: true,
      ...(surgical ? { markRemoval: true, generativeEditAvailable: true } : {}),
    },
    // The review adapter is in-process. The flag only allows the flow to invoke that adapter.
    atlas,
    pace: 'until-complete', imageServicesAllowed: surgical === 'oracle', sharePreviews: supplyFindings || Boolean(surgical),
    ...(surgical ? {
      checkPaidPatchPeople: async () => true,
      rankLayerCandidates: async () => {
        const winner = ++oracleRanks === 1 ? 'B' as const : 'A' as const;
        return { winner, ranking: [winner, winner === 'A' ? 'B' : 'A'], reason: 'Oracle comparison.', defectBox: null };
      },
    } : {}),
    competitionConfig: { enabledKinds: { removal: false } },
    writePermissionMask: { alpha: item.authorized, size }, steerEpoch: 0,
    isSteerEpochCurrent: () => true, signal, runSource,
    groundQuery: entry => {
      let alpha = parts.get(entry.id);
      if (!alpha && entry.query.kind === 'auto-hardware') alpha = item.protected;
      if (!alpha && entry.query.kind === 'mark-stroke') alpha = strokeMask(entry.query.near, source);
      if (!alpha) throw new Error(`The damage bank has no matte for ${entry.id} (${entry.query.kind}).`);
      parts.set(entry.id, alpha);
      return { kind: 'resolved', id: entry.id, reliable: true, box: findingBox(alpha, source) };
    },
    propose: async context => {
      if (context.mode !== 'repair') throw new Error('Unexpected model request in offline repair rehearsal.');
      simulatedModelTurns++;
      return null;
    },
    onDraftArrived: ({ execution, verdict }) => {
      if (seedVerified) return;
      const hasSurgicalPatch = execution.retainedPatches.some(patch => patch.layerId === `$surgical:${layerId}`);
      if (!surgical && !hasSurgicalPatch && sha256(execution.raster.data) !== sha256(draft.data)) {
        throw new Error(`${row.id}: the first rendered draft differs from the seeded pixels.`);
      }
      seedVerified = true;
      for (const doubt of verdict?.doubts ?? []) {
        if (doubt.from === 'measured') firstMeasuredFindings.add(doubt.primitive);
      }
    },
    onProgram: active => {
      for (const attempt of active.attempts) attempts.set(attempt.attemptId, attempt);
    },
    onRepairRolledBack: execution => {
      rolledBack.push(compareRepair(item, execution.raster));
    },
    review: async (overview, _crops, _intent, _grounding, _unconfirmed, delta) => {
      if (!supplyFindings && !surgical) throw new Error('The measured-only arm entered visual review.');
      reviewReached++;
      if (surgical) return synthesizeVerdict({ measuredDoubts: [], reviewDoubts: [] });
      const layerKinds = programLayerKindMap(program);
      const primitive = findingPrimitives[row.family];
      if (primitive === null) return synthesizeVerdict({ measuredDoubts: [], reviewDoubts: [] });
      const after = compareRepair(item, overview.after);
      if (delta) {
        localReviewChecks++;
        const prior = compareRepair(item, delta.previous);
        const status = after.insideRgbMae < 6 ? 'resolved'
          : after.insideRgbMae > prior.insideRgbMae ? 'worsened' : 'persists';
        return mergeDeltaReviewVerdict(delta, delta.affected.map(finding => ({
          findingId: finding.findingId, status,
        })), [], overview, layerKinds, calibration);
      }
      const findings: readonly ReviewModelFinding[] = after.insideRgbMae >= 6 ? [{
        layerId, primitive, about: 'what', result: 'fail', box: findingBox(item.defect, source),
        preExisting: false, matchesControl: false, note: row.family,
      }] : [];
      const doubts = reviewFindingsToDoubts(findings, layerKinds, calibration);
      fixtureFindings += doubts.length;
      gatingFindings += doubts.filter(doubt => doubt.gating).length;
      return synthesizeVerdict({ measuredDoubts: [], reviewDoubts: doubts, calibration });
    },
  });
  if (unexpectedOracleRequests.length) throw new Error(`${row.id}: ${unexpectedOracleRequests.join(', ')}`);
  if (!seedVerified || (supplyFindings && reviewReached === 0) || !('execution' in outcome) || !outcome.execution) {
    throw new Error(`${row.id}: the seeded draft did not reach replay and review: ${JSON.stringify({
      seedVerified, seedCalls, reviewReached, status: outcome.status, attempts: [...attempts.values()],
      reason: 'reason' in outcome ? outcome.reason : null,
      doubts: 'verdict' in outcome ? outcome.verdict.doubts : [],
    })}`);
  }
  const collar = surgical ? repairCollar(item.defect, size.width, size.height, 6) : item.repairCollar;
  const after = compareRepair(item, outcome.execution.raster, collar);
  const steps = buildLayerProgramOperationRaster(outcome.execution).programSteps ?? [];
  const published = await renderNativeLayerProgramPublication(source, steps, signal, item.authorized);
  const keep = compareRepair(item, published.after, collar);
  const keepMatchesPreview = sha256(published.after.data) === sha256(outcome.execution.raster.data);
  return {
    id: row.id, family: row.family, ...row.scene, before, after, keep, keepMatchesPreview,
    reviewReached, fixtureFindings, gatingFindings, localReviewChecks, simulatedModelTurns, localSources,
    rolledBack, attempts: [...attempts.values()], status: outcome.status, firstMeasuredFindings: [...firstMeasuredFindings],
    oracleCalls, oracleRanks, outputSha256: sha256(outcome.execution.raster.data),
  };
}

type Result = Awaited<ReturnType<typeof replay>>;
const mean = (values: readonly number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;

function summarize(rows: readonly Result[]) {
  const defective = rows.filter(row => row.family !== 'clean-sham');
  const sham = rows.filter(row => row.family === 'clean-sham');
  const before = mean(defective.map(row => row.before.insideRgbMae));
  const after = mean(defective.map(row => row.after.insideRgbMae));
  const truthWorsened = (candidate: Result['after'], baseline: Result['before']) =>
    candidate.insideRgbMae > baseline.insideRgbMae || candidate.authorizedRgbMae > baseline.authorizedRgbMae;
  const measuredTruePositives = defective.filter(row => {
    const primitive = findingPrimitives[row.family];
    return primitive !== null && row.firstMeasuredFindings.includes(primitive);
  }).length;
  const measuredFlagged = rows.filter(row => row.firstMeasuredFindings.length > 0).length;
  const rollbackCount = rows.reduce((sum, row) => sum + row.rolledBack.length, 0);
  const truthWorsenedRollbacks = rows.reduce(
    (sum, row) => sum + row.rolledBack.filter(candidate => truthWorsened(candidate, row.before)).length, 0);
  return {
    cases: rows.length, defective: defective.length, shams: sham.length,
    meanTruthMaeBefore: before, meanTruthMaeAfter: after, relativeMaeReductionPct: before > 0 ? 100 * (before - after) / before : 0,
    meanAuthorizedMaeBefore: mean(defective.map(row => row.before.authorizedRgbMae)),
    meanAuthorizedMaeAfter: mean(defective.map(row => row.after.authorizedRgbMae)),
    improvedCaseCount: defective.filter(row => row.after.insideRgbMae < row.before.insideRgbMae).length,
    worsenedCaseCount: defective.filter(row => truthWorsened(row.after, row.before)).length,
    changedOutsideCollarPx: rows.reduce((sum, row) => sum + row.after.changedOutsideCollar, 0),
    driftedShams: sham.filter(row => row.after.changedPixels > 0 || row.keep.changedPixels > 0).length,
    shamChangedPixels: sham.reduce((sum, row) => sum + row.after.changedPixels, 0),
    outsideAuthorizedMaxDelta: rows.length ? Math.max(...rows.flatMap(row => [row.after.maxOutsideDelta, row.keep.maxOutsideDelta])) : 0,
    protectedMaxDelta: rows.length ? Math.max(...rows.flatMap(row => [row.after.maxProtectedDelta, row.keep.maxProtectedDelta])) : 0,
    alphaMaxDelta: rows.length ? Math.max(...rows.flatMap(row => [row.after.maxAlphaDelta, row.keep.maxAlphaDelta])) : 0,
    keepPreviewMismatches: rows.filter(row => !row.keepMatchesPreview).length,
    oracleCalls: rows.reduce((sum, row) => sum + row.oracleCalls, 0),
    shamOracleCalls: sham.reduce((sum, row) => sum + row.oracleCalls, 0),
    oracleRanks: rows.reduce((sum, row) => sum + row.oracleRanks, 0),
    acceptedSurgicalRepairs: rows.filter(row => row.attempts.some(attempt =>
      attempt.rung === PAID_SURGICAL_REPAIR_RUNG && attempt.outcome === 'applied')).length,
    reached: rows.length,
    reviewedCases: rows.filter(row => row.reviewReached > 0).length,
    triggered: rows.filter(row => row.attempts.length > 0).length,
    fixtureFindingCases: rows.filter(row => row.fixtureFindings > 0).length,
    gatingFindingCases: rows.filter(row => row.gatingFindings > 0).length,
    hostSourceExecutions: rows.reduce((sum, row) => sum + Object.values(row.localSources).reduce((a, b) => a + b, 0), 0),
    localDeltaReviews: rows.reduce((sum, row) => sum + row.localReviewChecks, 0),
    modelPortRefusals: rows.reduce((sum, row) => sum + row.simulatedModelTurns, 0),
    rollbacks: rollbackCount,
    truthWorsenedRollbacks,
    rollbackPrecision: rollbackCount ? truthWorsenedRollbacks / rollbackCount : null,
    measuredFlagged,
    measuredTruePositives,
    measuredFalsePositiveShams: sham.filter(row => row.firstMeasuredFindings.length > 0).length,
    measuredDetectionPrecision: measuredFlagged ? measuredTruePositives / measuredFlagged : null,
    measuredDetectionRecall: defective.length ? measuredTruePositives / defective.length : 0,
  };
}

async function main() {
  const { values } = parseArgs({ options: { bank: { type: 'string' }, out: { type: 'string' }, cases: { type: 'string' },
    'surgical-oracle': { type: 'boolean' } } });
  if (!values.bank || !values.out) throw new Error('Supply --bank <directory> and --out <new receipt.json>.');
  const started = performance.now();
  const bankDirectory = await developmentPath(values.bank);
  if (forbidden.test(values.out)) throw new Error('Repair replay accepts development paths only.');
  const outputParent = await developmentPath(dirname(values.out));
  const output = join(outputParent, parse(values.out).base);
  const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim();
  const revision = git('rev-parse', 'HEAD');
  const mainRevision = git('rev-parse', 'origin/main');
  const engineChanges = git('diff', '--no-ext-diff', 'origin/main', '--', 'src', 'scripts/generalImageWorker');
  const bank = await readBank(bankDirectory);
  const surgical = values['surgical-oracle'] === true;
  const selectedCases = values.cases
    ? values.cases.split(',').map(id => id.trim()).filter(Boolean).map(id => {
      const match = bank.cases.find(row => row.id === id);
      if (!match) throw new Error(`Unknown damage-bank case ID: ${id}.`);
      return match;
    })
    : surgical ? bank.cases.filter(row => row.scene.split === 'test') : bank.cases;
  if (!selectedCases.length) throw new Error('Supply at least one case ID after --cases.');
  const rows: Result[] = [];
  const measuredRows: Result[] = [];
  for (const row of selectedCases) {
    const item = await readCase(bankDirectory, row, bank.roiSize);
    measuredRows.push(await replay(item, false, surgical ? 'local' : undefined));
    rows.push(await replay(item, !surgical, surgical ? 'oracle' : undefined));
  }
  const totals = summarize(rows);
  const splits = Object.fromEntries(['fit', 'test'].map(split => [split, summarize(rows.filter(row => row.split === split))]));
  const measuredOnly = summarize(measuredRows);
  const families = Object.fromEntries(Object.keys(findingPrimitives).filter(family => family !== 'clean-sham')
    .map(family => [family, summarize(rows.filter(row => row.family === family))]));
  const receipt = {
    bankSha256: bank.bankSha256, revision, mainRevision, engineMatchesMain: engineChanges === '',
    engineChangesSha256: sha256(Buffer.from(engineChanges)),
    elapsedSeconds: (performance.now() - started) / 1000, paidCalls: 0, surgicalOracle: surgical,
    totals, splits, measuredOnly, families, rows, measuredRows,
  };
  await writeFile(output, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ ...receipt, families: undefined, rows: undefined, measuredRows: undefined }, null, 2));
  if (surgical && !values.cases) {
    const failures = [
      totals.oracleCalls === 0 && 'No detector-scoped crop reached the mock provider.',
      totals.changedOutsideCollarPx > 0 && 'Repairs wrote outside the six-pixel truth collar.',
      (totals.shamOracleCalls > 0 || totals.driftedShams > 0) && 'A clean sham dispatched or changed.',
      totals.worsenedCaseCount > 1 && 'More than one case worsened.',
      ...(['broken-rail-and-junction', 'erased-and-duplicated-hardware'] as const).map(family =>
        families[family]!.relativeMaeReductionPct < 40 && `${family} did not reduce defect-mask MAE by 40%.`),
    ].filter(Boolean);
    if (failures.length) throw new Error(failures.join(' '));
  }
  const expectedDefective = selectedCases.filter(row => row.family !== 'clean-sham').length;
  if (!surgical && (totals.reviewedCases !== selectedCases.length
    || (expectedDefective > 0 && totals.fixtureFindingCases === 0 && totals.improvedCaseCount === 0))) {
    throw new Error('The replay did not exercise the repair ladder.');
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
