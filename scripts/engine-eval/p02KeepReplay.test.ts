// @vitest-environment node
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { PNG } from 'pngjs';
import { expect, it, vi } from 'vitest';
import { adaptResolveMatteForRunner } from '@/automationRuntime/generalImage/layerProgramFlow';
import { groundLayerProgramQueries } from '@/lib/automation/generalImage/layerProgramGrounding';
import { parseLayerProgram } from '@/lib/automation/generalImage/layerProgramContract';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication } from '@/lib/automation/generalImage/layerProgramKeep';
import { createLayerRenderCache, executeLayerProgram } from '@/lib/automation/generalImage/layerProgramRunner';
import type { LayerProgram, PartAtlas, PartRef, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { evaluateProgramMeasuredChecks } from '@/lib/automation/generalImage/measuredVerification';
import {
  nativeRetainedAdjustmentMask, type GeneralImageRetainedLayerStep,
} from '@/lib/automation/generalImage/operationPlanRunner';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { buildTier0SceneModel } from '@/lib/automation/generalImage/sceneModel';

const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
function readDevelopmentFile(path: string) {
  if (/holdout|heldout/i.test(path) || /holdout|heldout/i.test(realpathSync(path))) throw new Error('Forbidden fixture path');
  return readFileSync(path);
}

/** Largest raster-grid sigma the CPU Gaussian ran directly before tl10-clarityparity; wider sigmas were clamped. */
const OLD_DIRECT_SIGMA_MAX = 24;
type AdjustNode = Extract<GeneralImageRetainedLayerStep, { kind: 'adjust' }>['adjustment']['node'];
const param = (node: AdjustNode, key: string, fallback: number) => {
  const value = (node.params as Record<string, unknown>)[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
};
/** Raster-grid sigmas (Keep runs at native size, scale 1) of a node that reads neighbours, or null. */
function gaussianSigmas(node: AdjustNode): [number, number] | null {
  if (node.type === 'gaussian-blur') return [param(node, 'stdDevX', 1.5), param(node, 'stdDevY', 1.5)];
  if (node.type === 'unsharp-mask' || node.type === 'sharpen') {
    const sigma = param(node, 'stdDev', node.type === 'sharpen' ? 0.75 : 3);
    return [sigma, sigma];
  }
  return null;
}
/** Nodes tl11-clarityreland changes on purpose: every clarity, and a Gaussian-family sigma past the old 24 px clamp. */
function nodeMovedOnPurpose(node: AdjustNode) {
  if (node.type === 'clarity') return true;
  return gaussianSigmas(node)?.some(sigma => sigma > OLD_DIRECT_SIGMA_MAX) ?? false;
}
/** Square dilation of a 0/1 region by `radius` pixels, separable through running counts. */
function dilate(region: Uint8Array, width: number, height: number, radius: number) {
  if (radius <= 0) return region;
  const pass = (input: Uint8Array, along: number, across: number, at: (i: number, j: number) => number) => {
    const output = new Uint8Array(input.length);
    for (let j = 0; j < across; j += 1) {
      let count = 0;
      for (let i = 0; i < Math.min(along, radius); i += 1) count += input[at(i, j)]!;
      for (let i = 0; i < along; i += 1) {
        if (i + radius < along) count += input[at(i + radius, j)]!;
        if (i - radius - 1 >= 0) count -= input[at(i - radius - 1, j)]!;
        output[at(i, j)] = count > 0 ? 1 : 0;
      }
    }
    return output;
  };
  const rows = pass(region, width, height, (x, y) => y * width + x);
  return pass(rows, height, width, (y, x) => y * width + x);
}
/**
 * Pixels whose Keep bytes may move because a step's node moved on purpose: that step's written mask, grown
 * through every later step that reads neighbours (its kernel support, inside its own written mask). Point-wise
 * later steps keep the region as it is. Any other step kind is not reasoned about here and throws.
 */
function movedRegion(size: { width: number; height: number }, steps: readonly GeneralImageRetainedLayerStep[]) {
  const { width, height } = size;
  const raster = { width, height, data: new Uint8Array(width * height * 4) };
  const region = new Uint8Array(width * height);
  let movedSteps = 0;
  for (const step of steps) {
    if (step.kind !== 'adjust') throw new Error(`movedRegion cannot reason about a ${step.kind} step`);
    const mask = nativeRetainedAdjustmentMask(step.adjustment, raster);
    if (nodeMovedOnPurpose(step.adjustment.node)) {
      movedSteps += 1;
      for (let i = 0; i < region.length; i += 1) if (mask[i]! > 0) region[i] = 1;
      continue;
    }
    const sigmas = gaussianSigmas(step.adjustment.node);
    if (!sigmas || !region.some(Boolean)) continue;
    const reach = dilate(region, width, height, Math.ceil(Math.max(...sigmas) * 3) + 1);
    for (let i = 0; i < region.length; i += 1) if (reach[i] && mask[i]! > 0) region[i] = 1;
  }
  return { region, movedSteps };
}
/** Byte comparison of two RGBA renders split by a 0/1 region: outside must match exactly, inside is measured. */
function compareAroundRegion(actual: Uint8Array, saved: Uint8Array, region: Uint8Array) {
  let outsideDiffering = 0, insideDiffering = 0, insideMax = 0, insidePixels = 0;
  for (let i = 0; i < region.length; i += 1) {
    let max = 0;
    for (let c = 0; c < 4; c += 1) max = Math.max(max, Math.abs(actual[i * 4 + c]! - saved[i * 4 + c]!));
    if (region[i]) {
      insidePixels += 1;
      if (max > 0) insideDiffering += 1;
      insideMax = Math.max(insideMax, max);
    } else if (max > 0) outsideDiffering += 1;
  }
  return { outsideDiffering, insideDiffering, insideMax, insidePixels };
}

it('compares a Keep byte for byte outside the purposely moved steps and measures inside them', () => {
  const width = 48, height = 32;
  const source = { width, height, data: new Uint8Array(width * height * 4) };
  for (let i = 0; i < width * height; i += 1) {
    const x = i % width, y = Math.floor(i / width);
    source.data.set([(x * 37 + y * 11) % 256, (x * 13 + y * 29 + (x > 24 ? 90 : 0)) % 256, (x * y) % 256, 255], i * 4);
  }
  const mask = (left: number, right: number) =>
    Uint8Array.from({ length: width * height }, (_, i) => (i % width) >= left && (i % width) < right ? 255 : 0);
  const steps = (clarityAmount: number): GeneralImageRetainedLayerStep[] => [
    { kind: 'adjust', adjustment: { id: 'tone', name: 'exposure', maskSize: source, mask: mask(0, 40),
      node: { type: 'exposure', params: { exposure: 0.4 } } } },
    { kind: 'adjust', adjustment: { id: 'detail', name: 'clarity', maskSize: source, mask: mask(10, 26),
      node: { type: 'clarity', params: { radius: 6, amount: clarityAmount } } } },
  ];
  // The "saved" Keep stands in for the old clarity math with a different clarity amount.
  const today = renderLayerProgramPublication(source, steps(0.5)).after.data;
  const saved = renderLayerProgramPublication(source, steps(0.2)).after.data;
  const { region, movedSteps } = movedRegion(source, steps(0.5));
  expect(movedSteps).toBe(1);
  expect(region.reduce((sum, value) => sum + value, 0)).toBe(16 * height);
  const result = compareAroundRegion(today, saved, region);
  console.info('P02_MASKED_SYNTHETIC', JSON.stringify(result));
  expect(result.outsideDiffering).toBe(0);
  expect(result.insideDiffering).toBeGreaterThan(0);
  expect(result.insideMax).toBeGreaterThan(0);
  // One changed byte outside the clarity mask (column 30 is inside the tone mask only) is caught exactly.
  const tampered = saved.slice();
  tampered[(5 * width + 30) * 4] ^= 1;
  expect(compareAroundRegion(today, tampered, region).outsideDiffering).toBe(1);
  // A later blur grows the region by its support, inside its own mask only.
  const grown = movedRegion(source, [...steps(0.5), { kind: 'adjust', adjustment: { id: 'soft', name: 'blur',
    maskSize: source, mask: mask(0, 48), node: { type: 'gaussian-blur', params: { stdDevX: 1, stdDevY: 1 } } } }]);
  expect(grown.region.reduce((sum, value) => sum + value, 0)).toBe((16 + 2 * 4) * height);
});

for (const [archive, turn, empty] of [
  ['census5/census5-bdaa4cb97', 4, false],
  ['census6/census6-c3a0db04f', 3, true],
  ['p02keep/p02keep-live', 1, false],
] as const) {
  it(`checks saved P02 publication and progressive parity from ${archive}`, async context => {
    const root = join(homedir(), '.gimpshop-tools/paid-receipts', archive, 'eval/runs/P02');
    const path = join(root, 'source.png');
    if (!existsSync(path)) { context.skip(); return; }
    const read = (file: string) => readDevelopmentFile(join(root, file));
    const decoded = PNG.sync.read(read('source.png'));
    const source: Raster = { width: decoded.width, height: decoded.height, data: new Uint8Array(decoded.data) };
    const program = parseLayerProgram(JSON.parse(read(`programs/${turn}.json`).toString()))!;
    expect(program).not.toBeNull();
    expect(digest(source.data)).toBe(program.sourceSha256);
    const meta = JSON.parse(read('scene/atlas-meta.json').toString()) as {
      workingSize: { width: number; height: number };
      listPartMeta: NonNullable<PartAtlas['listPartMeta']> extends () => infer T ? T : never;
      listEdgeProtectedParts: string[];
      partMasks: Record<string, { data: string }>;
    };
    const masks = new Map(Object.entries(meta.partMasks).map(([id, entry]) =>
      [id, new Uint8Array(inflateSync(Buffer.from(entry.data, 'base64')))]));
    const tier0 = buildTier0SceneModel({ pixels: encodeGeneralImagePixels(source.width, source.height, source.data)!,
      nativeSize: source, sourceSha256: program.sourceSha256, documentRevision: 'saved-program' })!.toPartAtlas();
    const id = (ref: PartRef) => 'part' in ref ? ref.part : meta.listPartMeta.find(part => part.pick === ref.pick)?.id;
    const atlas: PartAtlas = { ...tier0, workingSize: meta.workingSize, nativeSize: meta.workingSize,
      getMask: (ref, grid) => masks.get(id(ref) ?? '') ?? tier0.getMask(ref, grid),
      isReliable: ref => masks.has(id(ref) ?? '') || tier0.isReliable(ref),
      listPartMeta: () => meta.listPartMeta, getPartMeta: ref => meta.listPartMeta.find(part => part.id === id(ref)) ?? null,
      listParts: () => meta.listPartMeta.map(part => part.id),
      listPicks: () => meta.listPartMeta.flatMap(part => part.pick === undefined ? [] : [part.pick]),
      listEdgeProtectedParts: () => meta.listEdgeProtectedParts,
    };
    const resolveMatte = vi.fn(adaptResolveMatteForRunner());
    const partials: string[] = [];
    const execution = await executeLayerProgram({ program, atlas, workingSource: source, nativeSource: source,
      cache: createLayerRenderCache(), target: 'preview', resolveMatte,
      runSource: async () => { throw new Error('Unexpected patch execution'); },
      onPartialPreview: frame => partials.push(digest(decodeGeneralImagePixels(frame.pixels)!)),
    });
    const operation = buildLayerProgramOperationRaster(execution, 0, source);
    const kept = renderLayerProgramPublication(source, operation.programSteps!);
    const mattes = program.pre.map(layer => ({ layerId: layer.id,
      matte: resolveMatte(layer.where, layer.protect, atlas, 'working') }));
    const measured = evaluateProgramMeasuredChecks({ program, before: source, after: execution.raster, mattes });
    const groundQuery = vi.fn((entry: LayerProgram['queries'][number]) => ({ kind: 'resolved' as const,
      id: entry.id, reliable: true, box: { left: 0, top: 0, right: 10000, bottom: 10000 } }));
    const grounding = await groundLayerProgramQueries(program, groundQuery, new AbortController().signal,
      undefined, undefined, false, atlas);
    console.info('P02_PROTECT_GROUNDING', JSON.stringify({ archive, resolverCalls: groundQuery.mock.calls.length,
      missingProtects: grounding.protectOnlyMissingIds }));
    expect(grounding.protectOnlyMissingIds).toEqual(empty ? ['fine-markings'] : []);

    console.info('P02_REPLAY', JSON.stringify({ archive, resolveMatteCalls: resolveMatte.mock.calls.length,
      measurementCalls: 1, emptyMattes: mattes.filter(entry => !entry.matte.alpha.some(Boolean)).length,
      changedPixels: execution.traces.map(trace => trace.changedPixels), steps: operation.programSteps!.length,
      source: digest(source.data), progressive: partials.at(-1), preview: digest(execution.raster.data), keep: digest(kept.after.data),
      fastFailed: measured.fastFailed }));
    expect(resolveMatte).toHaveBeenCalled();
    expect(partials.at(-1)).toBe(digest(execution.raster.data));
    expect(digest(kept.after.data)).toBe(digest(execution.raster.data));
    if (archive === 'p02keep/p02keep-live') {
      const savedKeep = PNG.sync.read(read('result.png'));
      const receipt = JSON.parse(readDevelopmentFile(`${root}.json`).toString()) as {
        capturedReplay: { mattes: { layerId: string; roi: { x: number; y: number; width: number; height: number } }[] };
      };
      // Publication masks retain live adjustment refinements that the atlas alone does not record.
      const capturedSteps = operation.programSteps!.map(step => {
        if (step.kind !== 'adjust') return step;
        const saved = receipt.capturedReplay.mattes.find(entry => entry.layerId === step.adjustment.id)!;
        const png = PNG.sync.read(read(`mattes/${saved.layerId}.png`));
        const mask = new Uint8Array(png.width * png.height);
        for (let i = 0; i < mask.length; i++) mask[i] = png.data[i * 4]!;
        return { ...step, adjustment: { ...step.adjustment, roi: saved.roi, mask } };
      });
      const native = renderLayerProgramPublication(source, capturedSteps).after.data;
      const nativeDigest = digest(native);
      // The saved Keep is the record of what the live Keep delivered on 2026-12-03, under the CPU clarity of the
      // time. Steps whose node moved on purpose since (tl11-clarityreland: clarity follows the WebGL clarity) are
      // measured inside their mask, grown through later blurs; every other byte must still match exactly.
      const { region, movedSteps } = movedRegion(source, capturedSteps);
      const compared = compareAroundRegion(native, savedKeep.data, region);
      console.info('P02_RETAINED_NATIVE', JSON.stringify({ steps: capturedSteps.length, nativeDigest,
        savedKeepDigest: digest(savedKeep.data), movedSteps, ...compared }));
      expect(compared.outsideDiffering).toBe(0);
      if (movedSteps === 0) expect(nativeDigest).toBe(digest(savedKeep.data));
      else {
        expect(compared.insideDiffering).toBeGreaterThan(0);
        // Measured on tl11-clarityreland: the clarity (radius 3, amount -0.16, opacity 0.65) moves at most 34 levels,
        // on 88,771 of the 167,165 pixels in the region.
        expect(compared.insideMax).toBeLessThanOrEqual(34);
      }
    }
    if (empty) {
      expect(digest(masks.get('locker-front')!)).toBe(digest(masks.get('fine-markings')!));
      expect(digest(execution.raster.data)).toBe(digest(source.data));
      expect(operation.programSteps).toHaveLength(0);
      expect(measured.fastFailed).toBe(true);
      expect(measured.doubts).toContainEqual(expect.objectContaining({
        layerId: 'front-cleanup', primitive: 'edit-effect', about: 'what', from: 'measured', gating: true,
      }));
    } else {
      expect(operation.programSteps).toHaveLength(2);
      expect(digest(execution.raster.data)).not.toBe(digest(source.data));
      expect(measured.fastFailed).toBe(false);
    }
  }, 30_000);
}
