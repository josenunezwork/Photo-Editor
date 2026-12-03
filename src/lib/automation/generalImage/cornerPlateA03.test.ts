// @vitest-environment node
import { readFileSync, existsSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { adaptResolveMatteForRunner } from '@/automationRuntime/generalImage/layerProgramFlow';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { erode } from '@/lib/marketplace/morphology';
import { parseLayerProgram } from './layerProgramContract';
import { createLayerRenderCache, executeLayerProgram } from './layerProgramRunner';
import { computeHolesOf } from './matteExpr';
import { encodeGeneralImagePixels } from './pixels';
import { buildTier0SceneModel } from './sceneModel';
import { runSource } from './sources';
import type { LayerProgram, Raster } from './layerProgramTypes';

const archive = join(homedir(), '.gimpshop-tools/paid-receipts/census5/census5-bdaa4cb97/eval/runs');
function input(task: string, file: string) {
  const path = join(archive, task, file);
  if (/holdout|heldout|held[-_]out|engine-baselines/i.test(path)) throw new Error('Forbidden fixture path');
  if (!existsSync(path)) return null;
  if (/holdout|heldout|held[-_]out|engine-baselines/i.test(realpathSync(path))) throw new Error('Forbidden resolved fixture path');
  return readFileSync(path);
}
const digest = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');

it.each(['A03', 'A01', 'P01'])('replays frozen %s through the runner adapter', async (task, context) => {
  const png = input(task, 'source.png');
  if (!png) { console.info(`Missing explicit census5 ${task}/source.png`); context.skip(); return; }
  const decoded = await decodePngPixels(png);
  const source: Raster = { width: decoded.width, height: decoded.height, data: new Uint8Array(decoded.data) };
  const program = parseLayerProgram(JSON.parse(input(task, 'programs/1.json')!.toString()));
  expect(program).not.toBeNull();
  const meta = JSON.parse(input(task, 'scene/atlas-meta.json')!.toString());
  const scene = buildTier0SceneModel({ pixels: encodeGeneralImagePixels(source.width, source.height, source.data)!,
    nativeSize: source, sourceSha256: program!.sourceSha256, documentRevision: 'frozen-census5' })!;
  const atlas = scene.toPartAtlas();
  expect(atlas.workingSize).toEqual(meta.workingSize);
  for (const part of atlas.listPartMeta?.() ?? []) expect(meta.listPartMeta).toContainEqual(JSON.parse(JSON.stringify(part)));
  const render = (p: LayerProgram) => executeLayerProgram({ program: p, atlas, workingSource: source,
    target: 'preview', cache: createLayerRenderCache(), resolveMatte: adaptResolveMatteForRunner(), runSource });
  const result = await render(program!);
  const product = atlas.getMask({ part: 'product' }, 'working')!;
  const box = atlas.getMask({ part: 'corner-mark:bottom-right' }, 'working') ?? new Uint8Array(product.length);
  const ink = atlas.getMarkCore?.({ part: 'corner-mark:bottom-right' }, 'working') ?? new Uint8Array(product.length);
  const holes = computeHolesOf(ink, source.width, source.height);
  const core = erode(product.map(v => v === 255 ? 1 : 0), source.width, source.height, 2);
  function measure(after: Raster) {
    let plate = 0, halo = 0, coreDelta = 0, inkDelta = 0, holesDelta = 0, contactWhite = 0;
    const contact = atlas.getMask({ part: 'contact-shadow' }, 'working');
    for (let i = 0; i < product.length; i++) {
      const min = Math.min(after.data[i * 4]!, after.data[i * 4 + 1]!, after.data[i * 4 + 2]!);
      const changed = source.data.subarray(i * 4, i * 4 + 4).some((v, c) => v !== after.data[i * 4 + c]);
      if (box[i] && !ink[i] && !holes[i] && min > 242) plate++;
      if (product[i]! > 0 && product[i]! < 255 && min >= 242) halo++;
      if (core[i] && changed) coreDelta++;
      if (ink[i] && changed) inkDelta++;
      if (holes[i] && changed) holesDelta++;
      if (contact?.[i] && min === 255) contactWhite++;
    }
    return { plate, halo, coreDelta, inkDelta, holesDelta, contactWhite, sha256: digest(after.data) };
  }
  const metrics = measure(result.raster);
  const negated = task === 'A03' ? measure((await render({ ...program!, pre: [{ id: 'negated', kind: 'patch',
    where: { not: { part: 'product' } }, protect: { part: 'product' }, source: { fill: [238, 238, 238] }, detail: 'none' }] })).raster) : null;
  console.info(JSON.stringify({ task, metrics, negated }));
  if (process.env.CORNERPLATE_RECEIPT_DIR) writeFileSync(join(process.env.CORNERPLATE_RECEIPT_DIR, `${task}.json`), JSON.stringify({ task, metrics, negated }, null, 2));
  if (task === 'A03') {
    expect(metrics.plate).toBeLessThanOrEqual(50);
    expect(metrics.halo).toBeLessThanOrEqual(400);
    expect(metrics.coreDelta).toBe(0);
    expect(metrics.inkDelta).toBe(0);
    expect(metrics.holesDelta).toBe(0);
    expect(negated!.halo).toBeLessThan(4071);
    expect(negated!.coreDelta).toBe(0);
  }
}, 120_000);
