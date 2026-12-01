import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { developmentPath } from '../../scripts/engine-eval/removalPhysicsBank';
import jpeg from 'jpeg-js';
import { writePngRgba } from '../../scripts/engine-eval/imageIo';
import { deltaE2000Lab, srgb8ToLab } from '@/lib/automation/agent/agentColorDifference';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication } from '@/lib/automation/generalImage/layerProgramKeep';
import { createLayerRenderCache, executeLayerProgram, LayerSourceRefusedError } from '@/lib/automation/generalImage/layerProgramRunner';
import type { LayerProgram, PartAtlas, Raster, Rgb } from '@/lib/automation/generalImage/layerProgramTypes';
import { resolveMatte } from '@/lib/automation/generalImage/matteExpr';
import { localMethodWorkingSource } from '@/lib/automation/generalImage/methodLocalSubject';
import { measureReferenceLook } from '@/lib/automation/generalImage/referenceLookMatch';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { alphaBoundingBox } from '@/lib/marketplace/layout';
import { extractToneAnchors } from '@/lib/marketplace/toneAnchors';
import { luma, type ToneAnchorDiagnostic, type ToneAnchorKind } from '@/lib/marketplace/toneAnchorEvidence';

const files = {
  bottle: 'open/product/bottle-of-emros-groundnuts-from-nigeria.jpg',
  shoe: 'open/product/northbridge-street-slip.jpg',
  vodka: 'open/product/smirnoff-vodka-bottle-front.jpg',
  sneaker: 'open/product/product-red-converse-4034111954.jpg',
  leather: 'open/product/chaussure-moisie-1.jpg',
  watch: 'open/product/watch-0.jpg',
  l01: 'smb/lockers-1000/01-61362GY-A_f1.jpg',
  l02: 'smb/lockers-1000/02-62362TN-A_f.jpg',
  l03: 'smb/lockers-1000/03-63362BL-A_f1.jpg',
  l07: 'smb/lockers-1000/07-51365GY-A_f.jpg',
  l08: 'smb/lockers-1000/08-52365TN-A_f1.jpg',
  l09: 'smb/lockers-1000/09-53365BL-A_f1.jpg',
  m29: 'smb/mailboxes/29-replacement-parcel-locker-door-and-tenant-lock-for-cluster-b.jpg',
  m30: 'smb/mailboxes/30-replacement-parcel-locker-door-and-tenant-lock-for-standard-.jpg',
  m33: 'smb/mailboxes/33-replacement-door-and-lock-standard-b-size-for-cluster-box-un.jpg',
  m34: 'smb/mailboxes/34-replacement-door-with-resettable-combination-lock-standard-a.jpg',
} as const;
type Photo = keyof typeof files;
const natural = [
  ['bottle', 'shoe'], ['vodka', 'bottle'], ['shoe', 'leather'], ['leather', 'shoe'],
  ['sneaker', 'shoe'], ['watch', 'shoe'], ['l02', 'l01'], ['l03', 'l01'],
  ['l08', 'l07'], ['l09', 'l07'], ['m29', 'm30'], ['m33', 'm34'],
] as const satisfies readonly (readonly [Photo, Photo])[];
const controlled = ['bottle', 'shoe', 'vodka', 'leather', 'l01', 'l02', 'l03', 'l07', 'l08', 'l09', 'm29', 'm33'] as const;
const bank = process.argv[4] === 'controlled' ? 'controlled' : 'natural';
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const root = await developmentPath(process.argv[2]!);
const out = await developmentPath(resolve(process.argv[3]!, process.argv[5] ?? bank), true);
await mkdir(out, { recursive: true });
const image = async (id: Photo): Promise<Raster> => {
  const bytes = await readFile(await developmentPath(join(root, files[id])));
  return jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 768 });
};
const working = (raster: Raster, edge = 600) => localMethodWorkingSource({ ...raster, rgba: raster.data }, edge);
const digest = (array: Uint8Array) => createHash('sha256').update(array).digest('hex');
const round = (value: number) => +value.toFixed(3);
function neutralLab(rgb: Rgb) {
  const linear = rgb.map(code => SRGB8_TO_LINEAR[code]!) as unknown as Rgb;
  const y = luma(linear);
  return srgb8ToLab(...linear.map(channel => encodeLinear(channel * 0.45 / y)) as unknown as Rgb);
}
const program: LayerProgram = {
  programId: 'reference-proof', sourceSha256: 'a'.repeat(64), steerEpoch: 0, attempts: [], queries: [],
  intent: [{ id: 'tone', layerId: 'match', say: 'Match the reference studio lighting.' }],
  pre: [{ id: 'match', kind: 'patch', where: { part: 'whole-photo' },
    source: { op: 'match-reference-look', params: {} }, detail: 'none' }], reframe: null, post: [],
};
const channels = [0, 1, 2] as const;

function lightDrift(raster: Raster, index: number): Raster {
  const gains = index % 2 ? [0.79, 0.83, 0.88] : [0.89, 0.83, 0.78];
  const luts = gains.map(gain => Uint8Array.from(SRGB8_TO_LINEAR, level => encodeLinear(level * gain)));
  const data = raster.data.slice();
  for (let p = 0; p < data.length; p += 4) for (const channel of channels) {
    data[p + channel] = luts[channel]![data[p + channel]!]!;
  }
  return { ...raster, data };
}

function anchorMasks(measured: ReturnType<typeof measureReferenceLook>): Record<ToneAnchorKind, Uint8Array | null> {
  let masks: Record<ToneAnchorKind, Uint8Array | null> = { backdrop: null, hardware: null, 'compact-hardware': null, glint: null };
  if (!measured) return masks;
  const { grid, subject, backdrop, backdropRgb } = measured;
  masks.backdrop = backdropRgb ? backdrop : null;
  extractToneAnchors({
    width: grid.width, height: grid.height, rgba: grid.data, subjectAlpha: subject,
    ...(backdrop ? { backdrop: { uniformFraction: 1, cleanSweep: backdrop } } : {}),
  }, ({ glints, hardware, compact }: ToneAnchorDiagnostic) => {
    const kinds = new Set(measured.evidence.anchors.map(anchor => anchor.kind));
    masks = { backdrop: masks.backdrop, hardware: kinds.has('hardware') ? hardware : null,
      'compact-hardware': kinds.has('compact-hardware') ? compact : null, glint: kinds.has('glint') ? glints : null };
  });
  return masks;
}

function sample(grid: Raster, mask: Uint8Array | null): Rgb | null {
  if (!mask) return null;
  const histograms = channels.map(() => new Uint32Array(256));
  let count = 0;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    count++;
    for (const channel of channels) {
      const histogram = histograms[channel]!, code = grid.data[i * 4 + channel]!;
      histogram[code] = histogram[code]! + 1;
    }
  }
  if (!count) return null;
  return channels.map(channel => {
    let sum = 0, code = 0;
    while (code < 255 && (sum += histograms[channel]![code]!) < count / 2) code++;
    return code;
  }) as unknown as Rgb;
}

function crop(raster: Raster, roi: { x: number; y: number; width: number; height: number }): Raster {
  const data = new Uint8Array(roi.width * roi.height * 4);
  for (let y = 0; y < roi.height; y++) {
    const offset = ((roi.y + y) * raster.width + roi.x) * 4;
    data.set(raster.data.subarray(offset, offset + roi.width * 4), y * roi.width * 4);
  }
  return { ...roi, data };
}

function strip(sides: readonly Raster[]): Raster {
  const width = sides.reduce((sum, image) => sum + image.width, 0);
  const height = Math.max(...sides.map(image => image.height));
  const data = new Uint8Array(width * height * 4).fill(255);
  let x = 0;
  for (const image of sides) {
    for (let y = 0; y < image.height; y++) {
      const row = y * image.width * 4;
      data.set(image.data.subarray(row, row + image.width * 4), (y * width + x) * 4);
    }
    x += image.width;
  }
  return { width, height, data };
}

function findCrop(source: Raster, masks: ReturnType<typeof anchorMasks>) {
  const mask = masks.hardware ?? masks['compact-hardware'] ?? masks.glint;
  let x = Math.round(source.width / 2), y = Math.round(source.height / 2);
  if (mask?.some(Boolean)) {
    const i = mask.findIndex(Boolean);
    const grid = working(source);
    x = Math.floor((i % grid.width) * source.width / grid.width);
    y = Math.floor(Math.floor(i / grid.width) * source.height / grid.height);
  }
  const width = Math.min(300, source.width), height = Math.min(250, source.height);
  return { x: Math.max(0, Math.min(source.width - width, x - (width >> 1))),
    y: Math.max(0, Math.min(source.height - height, y - (height >> 1))), width, height };
}

const pairs = bank === 'controlled' ? controlled.map(id => [id, id] as const) : natural;
const rows = [];
for (const [index, [sourceId, refId]] of pairs.entries()) {
  const original = await image(sourceId);
  const ref = sourceId === refId ? working(original, 1024) : working(await image(refId), 1024);
  const source = bank === 'controlled' ? lightDrift(original, index) : original;
  const work = working(source, 1024);
  const atlas: PartAtlas = {
    workingSize: work, nativeSize: source, listParts: () => ['whole-photo'], listPicks: () => [],
    getMask: (_ref, grid, roi) => {
      const size = grid === 'working' ? work : source;
      return new Uint8Array((roi?.width ?? size.width) * (roi?.height ?? size.height)).fill(255);
    },
    isReliable: () => true,
  };
  const id = String(index + 1).padStart(2, '0') + '-' + sourceId + '-' + refId;
  let calls = 0, retained = 0, keepCalls = 0;
  let renderMs = 0, keepMs = 0;
  let after = source, refusal: string | null = null;
  const mark = performance.now();
  try {
    const result = await executeLayerProgram({ program, atlas, cache: createLayerRenderCache(), target: 'preview',
      workingSource: work, resolveMatte, runSource: () => { throw new Error('unexpected external source'); },
      readToneReference: () => { calls++; return ref; } });
    renderMs = performance.now() - mark;
    retained = result.retainedAdjustments.length;
    const issued = buildLayerProgramOperationRaster(result);
    const nativeStart = performance.now();
    const published = renderLayerProgramPublication(source, issued.programSteps!);
    after = published.after;
    keepCalls++;
    keepMs = performance.now() - nativeStart;
    if (published.base !== source || published.layers.length !== retained || published.layers.some(layer => layer.kind !== 'adjust')) {
      throw new Error('Expected only editable native adjustments');
    }
  } catch (error) {
    if (!(error instanceof LayerSourceRefusedError)) throw error;
    refusal = error.message;
    renderMs = performance.now() - mark;
  }
  const sourceMeasure = measureReferenceLook(work), refMeasure = measureReferenceLook(ref);
  const sourceMasks = anchorMasks(sourceMeasure), refMasks = anchorMasks(refMeasure);
  const nativeBefore = working(source), nativeAfter = working(after);
  const actual = Object.keys(sourceMasks).flatMap(name => {
    const kind = name as ToneAnchorKind;
    const a = sample(nativeBefore, sourceMasks[kind]), b = sample(nativeAfter, sourceMasks[kind]);
    const target = refMeasure && sample(refMeasure.grid, refMasks[kind]);
    if (!a || !b || !target) return [];
    return [{ kind, beforeRgb: a, afterRgb: b, referenceRgb: target,
      beforeDE00: round(deltaE2000Lab(srgb8ToLab(...a), srgb8ToLab(...target))),
      afterDE00: round(deltaE2000Lab(srgb8ToLab(...b), srgb8ToLab(...target))),
      ...(kind === 'backdrop' ? {} : { beforeWhiteBalanceDE00: round(deltaE2000Lab(neutralLab(a), neutralLab(target))),
        afterWhiteBalanceDE00: round(deltaE2000Lab(neutralLab(b), neutralLab(target))) }) }];
  });
  let alphaChanges = 0, changedPixels = 0;
  for (let p = 0; p < source.data.length; p += 4) {
    if (source.data[p + 3] !== after.data[p + 3]) alphaChanges++;
    if (source.data[p] !== after.data[p] || source.data[p + 1] !== after.data[p + 1] || source.data[p + 2] !== after.data[p + 2]) changedPixels++;
  }
  if (alphaChanges || source.width !== after.width || source.height !== after.height) throw new Error('Native grid or alpha changed');
  const roi = findCrop(source, sourceMasks);
  const backdrop = { x: 0, y: 0, width: Math.min(300, source.width), height: Math.min(180, source.height) };
  await writePngRgba(join(out, id + '-overview.png'), strip([working(source, 340), working(after, 340), working(ref, 340)]));
  await writePngRgba(join(out, id + '-subject-1to1.png'), strip([crop(source, roi), crop(after, roi)]));
  await writePngRgba(join(out, id + '-backdrop-1to1.png'), strip([crop(source, backdrop), crop(after, backdrop)]));
  const subject = sourceMeasure && alphaBoundingBox(sourceMeasure.subject, sourceMeasure.grid, 128);
  if (subject && sourceMeasure) {
    const width = Math.min(520, source.width), height = Math.min(320, source.height);
    const contact = {
      x: Math.max(0, Math.min(source.width - width, Math.round(subject.x * source.width / sourceMeasure.grid.width) - (width >> 1))),
      y: Math.max(0, Math.min(source.height - height, Math.round((subject.y + subject.height) * source.height / sourceMeasure.grid.height) - (height >> 1))),
      width, height,
    };
    await writePngRgba(join(out, id + '-contact-1to1.png'), strip([crop(source, contact), crop(after, contact)]));
  }
  const row = { id, source: files[sourceId], reference: files[refId], width: source.width, height: source.height,
    megapixels: round(source.width * source.height / 1e6), calls, keepCalls, retained, changedPixels, alphaChanges,
    previewMs: Math.round(renderMs), keepMs: Math.round(keepMs), refusal,
    sourceTransmitsBackdrop: sourceMeasure?.transmitsBackdrop ?? false,
    sourceAnchors: sourceMeasure?.evidence.anchors.map(anchor => anchor.kind) ?? [],
    referenceAnchors: refMeasure?.evidence.anchors.map(anchor => anchor.kind) ?? [],
    sourceSha256: digest(source.data), keptSha256: digest(after.data), actual };
  rows.push(row);
  console.log(JSON.stringify(row));
}
await writeFile(join(out, 'receipt.json'), JSON.stringify({ revision, bank, baseline: 'original pixels', rows }, null, 2) + '\n');
