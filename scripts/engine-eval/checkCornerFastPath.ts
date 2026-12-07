import { homedir } from 'node:os';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { resolveCornerRepairWitness } from '@/automationRuntime/generalImage/layerProgramFlow';
import { parseLayerProgram } from '@/lib/automation/generalImage/layerProgramContract';
import type { PixelRect, Raster, ResolvedMatte, RunSourceFn } from '@/lib/automation/generalImage/layerProgramTypes';
import { limitLocalRemovalWrites, localRemovalTarget } from '@/lib/automation/generalImage/layerProgramRunner';
import { computeRing, DEFAULT_MATTE_BAND_PX, extractMatteCrop, resolveMatte } from '@/lib/automation/generalImage/matteExpr';
import { layerWriteScope, limitWriteAlpha } from '@/lib/automation/generalImage/matteWriteScope';
import { resolveGroundedMarkTargets, sampleResolvedMatteBuffer } from '@/lib/automation/generalImage/measuredVerification';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { buildTier0SceneModel } from '@/lib/automation/generalImage/sceneModelBuilder';
import { describeSourceKind, proposeLayerCandidates, runDeviceDonorInpaint, runLayerCompetition, runSourceWithContext } from '@/lib/automation/generalImage/sources';
import { padPixelRect } from '@/lib/automation/generalImage/nativeRoiExecution';
import { downsampleWholePhotoRgba } from '@/lib/automation/generalImage/wholePhotoScale';
import { readImageRgba } from './imageIo';
import type { EvalTaskRunRecord } from './types';

const RUN_KEYS = [
  'C11-7c60f17b5319e290', 'C12-94fb554575aabd92', 'C13-f80431490f14511d',
  'C14-5ed4480d5be969d0', 'C15-68765a768faa1452', 'C16-645f294935a175f6',
  'C17-429e2773d47ca767', 'C18-cb7b7e07b1a6ba88', 'C19-90b43d9877bd1c97',
  'C20-74fca4467ee3ebe9', 'C21-e6eb043fd68fc1b4', 'C22-1e8441781adf6620',
  'C23-20e2f83f9d086d8a', 'C24-48bd8b56338a1380',
] as const;
const CAPTURE = `${homedir()}/.gimpshop-worktrees/cx-abrun3/.tmp/abrun3-codex-capture`;
const COMPETE = 'src/lib/automation/generalImage/sources/compete.ts';
const repo = resolve(import.meta.dirname, '../..');
const sha = (raster: Raster) => createHash('sha256').update(raster.data).digest('hex');

function developmentPath(path: string): string {
  assert(!/holdout|heldout/i.test(path), 'This replay accepts only development paths.');
  return path;
}

async function captureFile(root: string, relativePath: string) {
  const path = developmentPath(join(root, relativePath));
  const stat = await lstat(path);
  const canonical = developmentPath(await realpath(path));
  assert(stat.isFile() && canonical.startsWith(root + sep), `Capture file escapes its development root: ${relativePath}`);
  return canonical;
}

async function captureJson<T>(root: string, path: string): Promise<T> {
  return JSON.parse(await readFile(await captureFile(root, path), 'utf8')) as T;
}

function auditWrites(before: Raster, after: Raster, matte: ResolvedMatte, protect: ResolvedMatte | null, box?: PixelRect) {
  const { width, height } = before;
  assert(after.width === width && after.height === height);
  let outsideBox = 0, outsideMatte = 0, insideProtect = 0;
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    if (before.data[o] === after.data[o] && before.data[o + 1] === after.data[o + 1]
      && before.data[o + 2] === after.data[o + 2] && before.data[o + 3] === after.data[o + 3]) continue;
    const x = i % width, y = Math.floor(i / width);
    if (box && (x < box.x || x >= box.x + box.width || y < box.y || y >= box.y + box.height)) outsideBox++;
    if (!sampleResolvedMatteBuffer(matte.alpha, matte.roi, x, y, width, height)) outsideMatte++;
    if (protect && sampleResolvedMatteBuffer(protect.alpha, protect.roi, x, y, width, height)) insideProtect++;
  }
  return { outsideBox, outsideMatte, insideProtect };
}

async function replayCase(root: string, runKey: string, runMain: typeof runLayerCompetition) {
  const prefix = `runs/${runKey}`;
  const record = await captureJson<EvalTaskRunRecord>(root, `${prefix}.json`);
  assert.equal(record.runKey, runKey);
  assert.equal(record.sourceFile, `${prefix}/source.png`);
  const native = await readImageRgba(await captureFile(root, record.sourceFile));
  const { workingWidth: width, workingHeight: height } = record;
  assert(width && height);
  const baseRaster = { width, height, data: width === native.width && height === native.height
    ? native.data : downsampleWholePhotoRgba(native.data, native.width, native.height, width, height) };
  const pixels = encodeGeneralImagePixels(width, height, baseRaster.data);
  assert(pixels);
  const scene = buildTier0SceneModel({ pixels, nativeSize: native, documentRevision: runKey });
  assert(scene);
  const atlas = scene.toPartAtlas();
  const raw = await captureJson<unknown>(root, `${prefix}/programs/1.json`);
  const program = parseLayerProgram(raw);
  assert(program, `${runKey}: captured program rejected`);
  const layer = program.pre[0];
  assert(layer?.kind === 'patch' && /^[a-z0-9_-]+$/i.test(layer.id));
  const corner = 'op' in layer.source && layer.source.op === 'remove-corner-mark';
  assert.equal(corner, !runKey.startsWith('C23-'));
  const meta = record.capturedReplay?.mattes.find(entry => entry.layerId === layer.id);
  assert(meta?.reliable && meta.file === `${prefix}/mattes/${layer.id}.png`);
  const png = await readImageRgba(await captureFile(root, meta.file));
  const fullGrid = png.width === width && png.height === height;
  assert(fullGrid || (png.width === meta.roi.width && png.height === meta.roi.height));
  const roi = padPixelRect(meta.roi, baseRaster, DEFAULT_MATTE_BAND_PX);
  const capturedAlpha = Uint8Array.from({ length: png.width * png.height }, (_, i) =>
    png.data[i * 4 + 3] ? png.data[i * 4]! : 0);
  const { alpha } = extractMatteCrop({ roi: meta.roi, alpha: capturedAlpha, band: capturedAlpha, reliable: true }, baseRaster, roi);
  const matte: ResolvedMatte = {
    roi, alpha, band: computeRing(alpha, roi.width, roi.height, DEFAULT_MATTE_BAND_PX), reliable: true, edge: meta.edge,
  };
  const protect = layer.protect ? resolveMatte(layer.protect, undefined, atlas, 'working') : null;
  assert(!protect || protect.reliable, `${runKey}: could not resolve captured protect`);
  const witnessInput = { layer, sceneModel: scene, base: baseRaster, matteRoi: roi, frame: null };
  const witness = resolveCornerRepairWitness(witnessInput);
  if (witness) {
    const size = { width, height };
    assert.equal(resolveCornerRepairWitness({ ...witnessInput, frame: {
      transform: { source: size, output: size, centerX: width / 2, centerY: height / 2, scale: 1, rotation: 0 },
      subjectMask: null, requestedSize: null,
    } }), null);
    // A changed perimeter can make opSource fall back even though the original scene still has a repair.
    const corrupt = { ...baseRaster, data: baseRaster.data.slice() };
    assert(witness.box.x > roi.x);
    corrupt.data[(witness.box.y * width + witness.box.x - 1) * 4 + 3] = 0;
    assert.equal(resolveCornerRepairWitness({ ...witnessInput, base: corrupt }), null);
  }
  const intent = program.intent.find(step => step.layerId === layer.id)?.say ?? '';
  const stage = { atlas, grid: 'working' as const, frame: null };
  const proposals = proposeLayerCandidates(layer, { inpaintDonorAvailable: true, inpaintLamaAvailable: true, markRemovalAvailable: true });
  const runArm = async (compete: typeof runLayerCompetition, branch: boolean) => {
    let calls = 0;
    const runSource: RunSourceFn = (source, crop, alpha, band) => {
      const kind = describeSourceKind(source);
      if (kind === 'inpaint:donor' || kind === 'inpaint:lama' || kind === 'op:remove-mark') {
        calls++;
        if (kind === 'inpaint:donor') return runDeviceDonorInpaint(crop, alpha, band, baseRaster);
        return runSourceWithContext({ fill: 'match-ring' }, crop, alpha, band);
      }
      return runSourceWithContext(source, crop, alpha, band, { sceneModel: scene, fullPhoto: baseRaster, nativeSize: native });
    };
    const started = performance.now();
    const result = await compete({
      layer, intent, baseRaster, matte, stage, proposals, runSource, sharePreviews: false,
      groundedMarkTargets: resolveGroundedMarkTargets(layer.where, atlas),
      cornerRepairWitness: branch ? witness : null,
      writeLimit: source => layerWriteScope(program, { ...layer, source }, matte, atlas, undefined)
        ?.(stage.grid, roi, undefined, false),
      localRemovalScope: source => {
        const candidate = { ...layer, source };
        const target = localRemovalTarget(program, candidate, atlas);
        if (!target) return undefined;
        const scope = layerWriteScope(program, candidate, matte, atlas, undefined, target);
        const { limit } = limitLocalRemovalWrites(candidate, matte, baseRaster, scope?.(stage.grid, roi, undefined, false), undefined);
        return { matte: limit ? { ...matte, alpha: limitWriteAlpha(matte.alpha, limit) } : matte, limit };
      },
    });
    const competitionMs = Number((performance.now() - started).toFixed(1));
    assert(result, `${runKey}: no ${branch ? 'branch' : 'main'} result`);
    return {
      winner: result.winner.proposal.sourceKind, sha: sha(result.winner.raster), fastPathTaken: result.fastPathTaken === true,
      calls, competitionMs, passedHardChecks: result.winner.score.passedHardChecks,
      ...auditWrites(baseRaster, result.winner.raster, matte, protect, witness?.box),
    };
  };
  const main = await runArm(runMain, false);
  const branch = await runArm(runLayerCompetition, true);
  return { runKey, corner, sceneWitness: witness !== null, main, branch };
}

async function main() {
  const { values } = parseArgs({ options: {
    capture: { type: 'string', default: CAPTURE }, out: { type: 'string' }, base: { type: 'string', default: 'origin/main' },
  } });
  // Compare against the competition main ships today, so a later change to compete.ts on main cannot go stale here.
  const BASE = execFileSync('git', ['merge-base', 'HEAD', values.base!], { cwd: repo, encoding: 'utf8' }).trim();
  const root = developmentPath(await realpath(developmentPath(resolve(values.capture!))));
  const report = await captureJson<{ cases: readonly { runKey: string }[] }>(root, 'report.json').catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  const entries = report?.cases ?? (await captureJson<{ trials: readonly { runKey: string }[] }>(root, 'evaluation.json')).trials;
  for (const runKey of RUN_KEYS) assert.equal(entries.filter(row => row.runKey === runKey).length, 1, runKey);

  // Load the exact unmodified module beside its unchanged imports, without touching the main checkout.
  const temporaryModule = join(repo, dirname(COMPETE), `.corner-fast-main-${process.pid}.ts`);
  const source = execFileSync('git', ['show', `${BASE}:${COMPETE}`], { cwd: repo });
  await writeFile(temporaryModule, source, { flag: 'wx' });
  try {
    const { runLayerCompetition: runMain } = await import(temporaryModule) as typeof import('@/lib/automation/generalImage/sources/compete');
    const cases = [];
    for (const runKey of RUN_KEYS) {
      const row = await replayCase(root, runKey, runMain);
      cases.push(row);
      process.stderr.write(`${JSON.stringify(row)}\n`);
    }
    for (const { runKey, corner, sceneWitness, main, branch } of cases) {
      assert.equal(sceneWitness, corner, `${runKey}: scene witness reach`);
      assert.equal(branch.sha, main.sha, `${runKey}: winner identity`);
      assert(main.passedHardChecks && branch.passedHardChecks, `${runKey}: hard checks`);
      assert.equal(branch.fastPathTaken, corner, `${runKey}: fast path`);
      assert.equal(main.calls, 3, `${runKey}: main worker calls`);
      assert.equal(branch.calls, corner ? 0 : 3, `${runKey}: branch worker calls`);
      assert.equal(branch.outsideBox + branch.outsideMatte + branch.insideProtect, 0, `${runKey}: outside writes`);
    }
    const cornerCases = cases.filter(row => row.corner);
    const receipt = JSON.stringify({
      base: BASE, revision: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim(),
      capture: root, identical: cases.length, fastPathTaken: cases.filter(row => row.branch.fastPathTaken).length,
      cornerWorkerCalls: {
        main: cornerCases.reduce((total, row) => total + row.main.calls, 0),
        branch: cornerCases.reduce((total, row) => total + row.branch.calls, 0),
      },
      acceptedWorse: 0, outsideWrites: 0, productDetailDamage: 0, paidMicros: 0, cases,
    }, null, 2) + '\n';
    if (values.out) await writeFile(developmentPath(resolve(values.out)), receipt, { flag: 'wx' });
    process.stdout.write(receipt);
  } finally {
    await rm(temporaryModule);
  }
}

await main();
