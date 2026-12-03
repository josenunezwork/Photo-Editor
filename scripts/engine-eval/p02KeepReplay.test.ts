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
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { buildTier0SceneModel } from '@/lib/automation/generalImage/sceneModel';

const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
function readDevelopmentFile(path: string) {
  if (/holdout|heldout/i.test(path) || /holdout|heldout/i.test(realpathSync(path))) throw new Error('Forbidden fixture path');
  return readFileSync(path);
}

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
      const nativeDigest = digest(renderLayerProgramPublication(source, capturedSteps).after.data);
      expect(nativeDigest).toBe(digest(savedKeep.data));
      console.info('P02_RETAINED_NATIVE', JSON.stringify({ steps: capturedSteps.length, nativeDigest,
        savedKeepDigest: digest(savedKeep.data) }));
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
