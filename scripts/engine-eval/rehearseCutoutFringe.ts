import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication } from '@/lib/automation/generalImage/layerProgramKeep';
import { createLayerRenderCache, executeLayerProgram } from '@/lib/automation/generalImage/layerProgramRunner';
import type { LayerProgram, PartAtlas, Rgb, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { extractMatteCrop, resolveMatte } from '@/lib/automation/generalImage/matteExpr';
import { runSource } from '@/lib/automation/generalImage/sources';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { cropRgba, readImageRgba, writePngRgba, type RgbaImage } from './imageIo';

const white: Rgb = [255, 255, 255];
const replacement: Rgb = [118, 78, 155];
const sources: Readonly<Record<string, Source>> = {
  white: { fill: white },
  transparent: { op: 'cutout-background', params: { mode: 'transparent' } },
  new: { op: 'replace-background', params: { mode: 'solid', red: replacement[0], green: replacement[1], blue: replacement[2] } },
  'new-fill': { fill: replacement },
};

function measure(image: RgbaImage, truth: RgbaImage, band: RgbaImage, background: Rgb | null) {
  let count = 0, mixCount = 0, alpha = 0, color = 0, halo = 0;
  for (let p = 0; p < image.data.length; p += 4) {
    if (!band.data[p]) continue;
    const expected = truth.data[p + 3]! / 255;
    const actual = image.data[p + 3]! / 255;
    count++;
    alpha += Math.abs(actual - expected);
    const mixed = expected > 0 && expected < 1;
    if (mixed) mixCount++;
    for (let c = 0; c < 3; c++) {
      const fg = SRGB8_TO_LINEAR[truth.data[p + c]!]!;
      const value = SRGB8_TO_LINEAR[image.data[p + c]!]!;
      if (mixed) color += Math.abs((actual > 0 ? value : 0) - fg);
      const bg = SRGB8_TO_LINEAR[background?.[c] ?? 0]!;
      const delta = value * (background ? 1 : actual) - (fg * expected + bg * (1 - expected));
      halo += delta * delta;
    }
  }
  return { bandPixels: count, mixedPixels: mixCount, alphaMAE: background ? null : alpha / count,
    straightRgbMAE: background ? null : color / (3 * mixCount), haloRMS: Math.sqrt(halo / (3 * count)) };
}

const [fixtures, out] = process.argv.slice(2);
if (!fixtures || !out) throw new Error('Supply fixture and output directories.');
await mkdir(out, { recursive: true });
const names = (await readdir(fixtures)).filter(file => file.endsWith('-prior.png')).map(file => file.slice(0, -10)).sort();
if (names.length !== 10) throw new Error('Expected ten rehearsal products.');
const rows = [];
for (const name of names) {
  const read = (suffix: string) => readImageRgba(join(fixtures, `${name}-${suffix}.png`));
  const [prior, previewTruth, nativeTruth, previewBand, nativeBand] = await Promise.all([
    read('prior'), read('preview-truth'), read('native-truth'), read('preview-band'), read('native-band'),
  ]);
  const matte = new Uint8Array(prior.width * prior.height);
  for (let i = 0; i < matte.length; i++) matte[i] = prior.data[i * 4]!;
  const atlas: PartAtlas = { workingSize: prior, nativeSize: nativeTruth, getMask: () => matte,
    isReliable: () => true, listParts: () => ['product'], listPicks: () => [1] };
  let edgeX = 0, edgeY = 0;
  for (let y = Math.floor(nativeTruth.height * .42); y < nativeTruth.height && !edgeX; y++) {
    for (let x = 12; x < nativeTruth.width; x++) {
      if (nativeTruth.data[(y * nativeTruth.width + x) * 4 + 3]! < 128) continue;
      edgeX = x; edgeY = y; break;
    }
  }
  const crop = { label: 'native silhouette', x: Math.max(0, edgeX - 55), y: Math.max(0, edgeY - 40), width: 110, height: 80 };
  for (const background of ['light', 'dark', 'textured']) {
    const [preview, native] = await Promise.all([read(`preview-${background}`), read(`native-${background}`)]);
    await writePngRgba(join(out, `${name}-${background}-input.png`), cropRgba(native, crop));
    for (const [mode, source] of Object.entries(sources)) {
      const program: LayerProgram = { programId: 'fringe', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
        intent: [], queries: [], attempts: [], reframe: null, post: [],
        pre: [{ id: 'cutout', kind: 'patch', where: { not: { part: 'product' } }, source, detail: 'none' }] };
      const draft = await executeLayerProgram({ program, atlas, workingSource: preview, cache: createLayerRenderCache(), target: 'preview',
        resolveMatte: (where, protect, scene, grid) => {
          const resolved = resolveMatte(where, protect, scene, grid);
          return { ...resolved, ...extractMatteCrop(resolved, scene.workingSize, resolved.roi) };
        }, runSource });
      const retained = buildLayerProgramOperationRaster(draft);
      const kept = renderLayerProgramPublication(native, retained.programSteps!).after;
      const target = mode === 'transparent' ? null : mode === 'white' ? white : replacement;
      rows.push({ name, background, mode, preview: measure(draft.raster, previewTruth, previewBand, target),
        native: measure(kept, nativeTruth, nativeBand, target) });
      await writePngRgba(join(out, `${name}-${background}-${mode}.png`), cropRgba(kept, crop));
    }
  }
  console.log(name);
}
await writeFile(join(out, 'metrics.json'), `${JSON.stringify(rows, null, 2)}\n`);
