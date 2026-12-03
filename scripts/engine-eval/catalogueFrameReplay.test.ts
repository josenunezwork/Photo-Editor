// @vitest-environment node
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { PNG } from 'pngjs';
import { expect, it } from 'vitest';
import { adaptResolveMatteForRunner, runLayerProgramFlow } from '@/automationRuntime/generalImage/layerProgramFlow';
import { parseLayerProgram } from '@/lib/automation/generalImage/layerProgramContract';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication } from '@/lib/automation/generalImage/layerProgramKeep';
import { createLayerRenderCache, executeLayerProgram } from '@/lib/automation/generalImage/layerProgramRunner';
import { normRectToPixelRect } from '@/lib/automation/generalImage/measuredVerification';
import type { LayerProgram, PartAtlas, PartAtlasPartMeta, PartRef, Raster } from '@/lib/automation/generalImage/layerProgramTypes';

const census = join(homedir(), '.gimpshop-tools/paid-receipts/census6/census6-c3a0db04f');
const archive = join(census, 'eval', 'runs');
const frameTurns = [['K01', 1], ['K01', 3], ['K02', 1], ['K02', 3]] as const;
const invalidPath = /hold[-_]?out|held[-_]?out|engine-baselines/iu;
function readDevelopmentFile(path: string): Buffer {
  if (invalidPath.test(path) || invalidPath.test(realpathSync(path))) throw new Error('Forbidden fixture path.');
  return readFileSync(path);
}

function readPng(path: string): Raster {
  const { width, height, data } = PNG.sync.read(readDevelopmentFile(path));
  return { width, height, data: new Uint8Array(data) };
}

const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const savedAtlas = (source: Raster, file: string): PartAtlas => {
  const meta = JSON.parse(readDevelopmentFile(file).toString()) as {
    listPartMeta: PartAtlasPartMeta[];
    partMasks: Record<string, { data: string }>;
  };
  const masks = new Map(Object.entries(meta.partMasks).map(([id, entry]) =>
    [id, new Uint8Array(inflateSync(Buffer.from(entry.data, 'base64')))]));
  const lookup = (ref: PartRef) => meta.listPartMeta.find(part => 'part' in ref ? part.id === ref.part : part.pick === ref.pick);
  return {
    workingSize: source, nativeSize: source,
    getMask: ref => masks.get(lookup(ref)?.id ?? '') ?? null,
    isReliable: ref => lookup(ref)?.reliable === true,
    getPartMeta: ref => lookup(ref) ?? null,
    listPartMeta: () => meta.listPartMeta,
    listParts: () => meta.listPartMeta.map(part => part.id),
    listPicks: () => meta.listPartMeta.flatMap(part => part.pick === undefined ? [] : [part.pick]),
  };
};

async function replay(program: LayerProgram, atlas: PartAtlas, workingSource: Raster, nativeSource: Raster, goal: string) {
  const resolveMatte = adaptResolveMatteForRunner();
  const runSource = () => { throw new Error('Framing must not execute a patch source.'); };
  const baseline = await executeLayerProgram({
    program, atlas, workingSource, nativeSource, resolveMatte, runSource, target: 'preview', cache: createLayerRenderCache(),
  });
  const product = atlas.getPartMeta?.({ part: 'product' });
  const subject = product ? normRectToPixelRect(product.box, workingSource.width, workingSource.height) : null;
  const outcome = await runLayerProgramFlow({
    programId: program.programId, sourceSha256: program.sourceSha256, existingProgram: program,
    goal, workingSource, nativeSource, atlas, resolveMatte, runSource,
    retainedReframe: () => undefined,
    scene: { native: nativeSource, working: workingSource, backdrop: 'plain',
      subject, tilt: null, corners: [], logoReference: false, upscale: false, parts: [] },
    pace: 'until-complete', sharePreviews: true, imageServicesAllowed: false,
    steerEpoch: program.steerEpoch, isSteerEpochCurrent: () => true, signal: AbortSignal.timeout(25_000),
    groundQuery: () => { throw new Error('The saved frame should use grounded atlas picks.'); },
    propose: async () => null, review: async () => ({ state: 'clean', doubts: [] }),
  });
  const execution = 'execution' in outcome ? outcome.execution! : null;
  expect(execution).toBeTruthy();
  const publication = (result: typeof baseline) => {
    const steps = buildLayerProgramOperationRaster(result, 0, nativeSource).programSteps!;
    return renderLayerProgramPublication(nativeSource, steps).after;
  };
  return { baseline, execution: execution!, native: publication(execution!), baselineNative: publication(baseline) };
}

function centreOffset(atlas: PartAtlas, result: Awaited<ReturnType<typeof executeLayerProgram>>) {
  const { left, right } = atlas.getPartMeta!({ part: 'product' })!.box;
  const { source, centerX, scale } = result.reframeFrame!.transform;
  return ((left + right) * source.width / 20_000 - centerX) * scale;
}

function unchangedPlacement(source: Raster, result: Raster, left: number, top: number) {
  expect(left).toBeGreaterThanOrEqual(0);
  expect(top).toBeGreaterThanOrEqual(0);
  expect(result.width).toBeGreaterThanOrEqual(source.width + left);
  expect(result.height).toBeGreaterThanOrEqual(source.height + top);
  const expected = new Uint8Array(result.data.length).fill(255);
  for (let row = 0; row < source.height; row++) {
    expected.set(source.data.subarray(row * source.width * 4, (row + 1) * source.width * 4),
      ((row + top) * result.width + left) * 4);
  }
  expect(digest(result.data)).toBe(digest(expected));
}

it('accounts for every saved reframe program in the census receipt', context => {
  const receiptPath = join(census, 'receipt.json');
  if (!existsSync(receiptPath)) { context.skip(); return; }
  const receipt = JSON.parse(readDevelopmentFile(receiptPath).toString()) as { trials: { id: string }[] };
  const frames = receipt.trials.flatMap(({ id }) => {
    expect(id).toMatch(/^[A-Z]\d{2}(?:-[0-9a-f]+)?$/u);
    const record = JSON.parse(readDevelopmentFile(join(archive, `${id}.json`)).toString()) as {
      capturedReplay: { programs: { turnIndex: number }[] } | null;
    };
    return (record.capturedReplay?.programs ?? []).flatMap(({ turnIndex }) => {
      const raw = JSON.parse(readDevelopmentFile(join(archive, id, 'programs', `${turnIndex}.json`)).toString()) as {
        reframe: unknown;
      };
      return raw.reframe ? [[id, turnIndex]] : [];
    });
  });
  expect(frames).toEqual(frameTurns);
  console.info('CATALOGUE_FRAME_COVERAGE', JSON.stringify({ censusCases: receipt.trials.length, framePrograms: frames.length }));
});

for (const [id, turn] of frameTurns) {
  it(`replays ${id} turn ${turn} with the saved atlas and source`, async context => {
    const root = join(archive, id);
    const path = join(root, 'source.png');
    if (invalidPath.test(path)) throw new Error('Forbidden fixture path.');
    if (!existsSync(path)) { context.skip(); return; }
    const source = readPng(path);
    const program = parseLayerProgram(JSON.parse(readDevelopmentFile(join(root, 'programs', `${turn}.json`)).toString()))!;
    expect(program).not.toBeNull();
    expect(digest(source.data)).toBe(program.sourceSha256);
    const { prompt } = JSON.parse(readDevelopmentFile(`${root}.json`).toString()) as { prompt: string };
    const atlas = savedAtlas(source, join(root, 'scene', 'atlas-meta.json'));
    const { baseline, execution, native, baselineNative } = await replay(program, atlas, source, source, prompt);
    const baselineOffset = centreOffset(atlas, baseline);
    const actualOffset = centreOffset(atlas, execution);
    const expand = execution.reframeFrame!.nativeExpansion;
    const { top, bottom } = atlas.getPartMeta!({ part: 'product' })!.box;
    const { centerY, scale, output } = execution.reframeFrame!.transform;
    const topMargin = 0.5 + (top * source.height / 10_000 - centerY) * scale / output.height;
    const bottomMargin = 0.5 - (bottom * source.height / 10_000 - centerY) * scale / output.height;
    console.info('CATALOGUE_FRAME_REPLAY', JSON.stringify({ id, turn, baselineOffset, actualOffset, topMargin, bottomMargin,
      size: [native.width, native.height], baseline: digest(baselineNative.data), actual: digest(native.data), expand }));
    if (turn === 3) expect(digest(baselineNative.data)).toBe(digest(readPng(join(root, 'result.png')).data));
    if (id === 'K02') {
      expect(execution.reframeFrame).toEqual(baseline.reframeFrame);
      expect(digest(execution.raster.data)).toBe(digest(baseline.raster.data));
      expect(digest(native.data)).toBe(digest(baselineNative.data));
      return;
    }
    expect(Math.abs(actualOffset)).toBeLessThan(Math.abs(baselineOffset));
    expect(Math.abs(actualOffset)).toBeLessThanOrEqual(0.5);
    expect(native.width).toBe(native.height);
    expect(expand).toBeDefined();
    expect(Math.abs(topMargin - 0.12)).toBeLessThan(1 / native.height);
    expect(Math.abs(bottomMargin - 0.12)).toBeLessThan(1 / native.height);
    unchangedPlacement(source, execution.raster, expand!.left, expand!.top);
    unchangedPlacement(source, native, expand!.left, expand!.top);
  }, 30_000);
}

it('copies an edge-touching logo and its same-colour neighbour on the working and native grids', async () => {
  const product = { left: 2375, top: 562, right: 7375, bottom: 9437 };
  const logo = { left: 9125, top: 9000, right: 9875, bottom: 10_000 };
  const full = { left: 0, top: 0, right: 10_000, bottom: 10_000 };
  const parts: PartAtlasPartMeta[] = [
    { id: 'product', pick: 1, kind: 'product', box: product, dominantRgb: [0, 0, 0] as const },
    { id: 'corner-mark', pick: 2, kind: 'logo', box: logo, dominantRgb: [0, 0, 0] as const },
    { id: 'backdrop', pick: 3, kind: 'backdrop', box: full, dominantRgb: [255, 255, 255] as const },
  ].map(part => ({ ...part, label: part.id, coverage: 0.1, reliable: true }));
  const nativeSize = { width: 800, height: 800 }, workingSize = { width: 400, height: 400 };
  const inPart = (x: number, y: number, box: typeof full) =>
    x >= box.left && x < box.right && y >= box.top && y < box.bottom;
  function raster(size: typeof nativeSize): Raster {
    const data = new Uint8Array(size.width * size.height * 4).fill(255);
    for (let y = 0; y < size.height; y++) for (let x = 0; x < size.width; x++) {
      const u = x * 10_000 / size.width, v = y * 10_000 / size.height;
      if (inPart(u, v, product) || inPart(u, v, { ...logo, right: full.right })) {
        data.set([35, 60, 85, 255], (y * size.width + x) * 4);
      }
    }
    return { ...size, data };
  }
  const lookup = (ref: PartRef) => parts.find(part => 'part' in ref ? part.id === ref.part : part.pick === ref.pick);
  const mask = (part: PartAtlasPartMeta) => Uint8Array.from({ length: workingSize.width * workingSize.height }, (_, i) =>
    inPart(i % workingSize.width * 25, Math.floor(i / workingSize.width) * 25, part.box) ? 255 : 0);
  const atlas: PartAtlas = {
    workingSize, nativeSize, listPicks: () => [1, 2, 3], listParts: () => parts.map(part => part.id),
    getPartMeta: ref => lookup(ref) ?? null, isReliable: ref => Boolean(lookup(ref)),
    getMask: ref => { const part = lookup(ref); return part ? mask(part) : null; },
  };
  const nativeSource = raster(nativeSize), workingSource = raster(workingSize);
  const program: LayerProgram = {
    programId: 'center-with-corner-mark', sourceSha256: digest(workingSource.data), steerEpoch: 0,
    intent: [], queries: [], pre: [], post: [], attempts: [],
    reframe: { kind: 'frame', width: 0, height: 0, square: true, margin: 0.2, marginPixels: null,
      padding: [255, 255, 255], subject: { union: [{ pick: 1 }, { pick: 2 }] } },
  };
  const flow = await replay(program, atlas, workingSource, nativeSource,
    'Centre the lamp in a square, with 20% margins above and below. Retain the corner watermark.');
  const { output, centerX, centerY } = flow.execution.reframeFrame!.transform;
  const expand = flow.execution.reframeFrame!.nativeExpansion;
  expect(expand).toBeDefined();
  expect(Math.abs(centreOffset(atlas, flow.execution))).toBeLessThanOrEqual(0.5);
  unchangedPlacement(workingSource, flow.execution.raster, output.width / 2 - centerX, output.height / 2 - centerY);
  unchangedPlacement(nativeSource, flow.native, expand!.left, expand!.top);
  console.info('CATALOGUE_FRAME_EDGE', JSON.stringify({ expand, preview: output, native: [flow.native.width, flow.native.height],
    previewDifferentPixels: 0, nativeDifferentPixels: 0 }));

  const grouped = await replay(program, atlas, workingSource, nativeSource,
    'Centre the lamp and watermark together with 20% margins. Keep the whole watermark visible.');
  expect(digest(grouped.execution.raster.data)).toBe(digest(grouped.baseline.raster.data));
  expect(digest(grouped.native.data)).toBe(digest(grouped.baselineNative.data));
});

for (const id of ['K01', 'K02'] as const) {
  it(`replays the live ${id} first plan through Ask's retained-frame lookup`, async context => {
    const root = join(homedir(), '.gimpshop-tools/paid-receipts/k01frame/k01frame-25d322a527/eval/runs', id);
    const sourcePath = join(root, 'source.png');
    if (!existsSync(sourcePath)) { context.skip(); return; }
    const source = readPng(sourcePath);
    const { prompt } = JSON.parse(readDevelopmentFile(`${root}.json`).toString()) as { prompt: string };
    const program = parseLayerProgram(JSON.parse(readDevelopmentFile(join(root, 'programs', '1.json')).toString()))!;
    expect(digest(source.data)).toBe(program.sourceSha256);
    const atlas = savedAtlas(source, join(root, 'scene', 'atlas-meta.json'));
    const { baseline, execution, native } = await replay(program, atlas, source, source, prompt);
    const expand = execution.reframeFrame!.nativeExpansion;
    expect(expand).toBeDefined();
    expect(Math.abs(centreOffset(atlas, execution))).toBeLessThan(Math.abs(centreOffset(atlas, baseline)));
    expect(Math.abs(centreOffset(atlas, execution))).toBeLessThanOrEqual(0.5);
    unchangedPlacement(source, native, expand!.left, expand!.top);
    if (id === 'K02') {
      expect(digest(native.data)).toBe(digest(readPng(join(archive, 'K02', 'result.png')).data));
    }
    console.info('CATALOGUE_FRAME_LIVE_PLAN', JSON.stringify({ id, expand, native: [native.width, native.height],
      nativeDigest: digest(native.data) }));
  }, 30_000);
}
