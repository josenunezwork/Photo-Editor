import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import jpeg from 'jpeg-js';
import { describe, expect, it } from 'vitest';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { downsamplePixelBuffer } from '@/lib/library/projectDocuments';
import {
  BRAND_MARK_LEARN_MAX_EDGE,
  buildLocalMethodMarkEvidence,
  createBrandMarkLearner,
  encodeReplacementMarkPng,
  serializeBrandMarkSet,
  type BrandMarkRaster,
} from './methodBrandMarks';
import { localMethodCatalog, localMethodIdentity } from './methodLocalCatalog';
import { runLocalMethod, type LocalMethodSource } from './methodLocalRunner';
import type { GeneralImageMethodDefinition } from './methodTypes';
import type { GeneralImageMethodLogos, GeneralImageMethodReplacementMark } from './methodRecipeTypes';

const SMB_ROOT = [
  resolve(process.cwd(), 'tests/fixtures/photos/smb'),
  '/Users/josenunez/Projects/Photo Editor/tests/fixtures/photos/smb',
].find(p => existsSync(join(p, 'lockers')) && existsSync(join(p, 'mailboxes')));

/** Exact main-branch push-binning downsampler for fitted composites (pinned for parity testing). */
function mainDownsamplePixelBuffer(
  source: { readonly width: number; readonly height: number; readonly data: Uint8Array },
  maxEdge: number,
): { readonly width: number; readonly height: number; readonly data: Uint8Array } {
  const longest = Math.max(source.width, source.height);
  const scale = longest <= maxEdge ? 1 : maxEdge / longest;
  const dstW = Math.max(1, Math.round(source.width * scale));
  const dstH = Math.max(1, Math.round(source.height * scale));
  if (dstW === source.width && dstH === source.height) {
    return { width: source.width, height: source.height, data: source.data.slice() };
  }
  const dstCount = dstW * dstH;
  const accR = new Uint32Array(dstCount);
  const accG = new Uint32Array(dstCount);
  const accB = new Uint32Array(dstCount);
  const accA = new Uint32Array(dstCount);
  const accSamples = new Uint32Array(dstCount);
  const xMap = new Uint16Array(source.width);
  for (let sx = 0; sx < source.width; sx += 1) {
    xMap[sx] = Math.min(dstW - 1, Math.floor((sx * dstW) / source.width));
  }
  const srcData = source.data;
  for (let sy = 0; sy < source.height; sy += 1) {
    const dyOffset = Math.min(dstH - 1, Math.floor((sy * dstH) / source.height)) * dstW;
    let srcOffset = sy * source.width * 4;
    for (let sx = 0; sx < source.width; sx += 1) {
      const dstIdx = dyOffset + xMap[sx]!;
      const a = srcData[srcOffset + 3]!;
      if (a > 0) {
        accR[dstIdx] = accR[dstIdx]! + srcData[srcOffset]! * a;
        accG[dstIdx] = accG[dstIdx]! + srcData[srcOffset + 1]! * a;
        accB[dstIdx] = accB[dstIdx]! + srcData[srcOffset + 2]! * a;
        accA[dstIdx] = accA[dstIdx]! + a;
      }
      accSamples[dstIdx] = accSamples[dstIdx]! + 1;
      srcOffset += 4;
    }
  }
  const out = new Uint8Array(dstCount * 4);
  for (let index = 0; index < dstCount; index += 1) {
    const totalA = accA[index]!;
    const samples = accSamples[index]!;
    if (totalA === 0 || samples === 0) continue;
    const outOffset = index * 4;
    out[outOffset] = Math.round(accR[index]! / totalA);
    out[outOffset + 1] = Math.round(accG[index]! / totalA);
    out[outOffset + 2] = Math.round(accB[index]! / totalA);
    out[outOffset + 3] = Math.round(totalA / samples);
  }
  return { width: dstW, height: dstH, data: out };
}

async function loadRaster(filePath: string): Promise<BrandMarkRaster> {
  const bytes = new Uint8Array(await readFile(filePath));
  if (filePath.toLowerCase().endsWith('.png')) {
    const dec = await decodePngPixels(bytes);
    return { width: dec.width, height: dec.height, rgba: dec.data };
  }
  const dec = jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true, maxResolutionInMP: 100 });
  return {
    width: dec.width,
    height: dec.height,
    rgba: new Uint8Array(dec.data.buffer, dec.data.byteOffset, dec.data.byteLength),
  };
}

async function readDirRasters(dir: string, overrideDir?: string) {
  const files = (await readdir(dir)).filter(f => /\.(jpe?g|png)$/i.test(f)).sort();
  return Promise.all(files.map(async name => {
    const overridePath = overrideDir ? join(overrideDir, name) : null;
    const chosenPath = overridePath && existsSync(overridePath) ? overridePath : join(dir, name);
    return { name, raster: await loadRaster(chosenPath) };
  }));
}

async function buildLook(options: {
  readonly width: number;
  readonly height: number;
  readonly margin: number;
  readonly logos?: GeneralImageMethodLogos;
  readonly maxEnlargement?: number;
  readonly whenTooSmall?: 'needs-check' | 'keep-size';
  readonly marginText?: 'check' | 'leave-out';
}): Promise<GeneralImageMethodDefinition> {
  const catalog = await localMethodCatalog();
  return {
    schema: 'general-image-method-v6',
    name: 'Parity Look',
    purpose: 'Parity verification look',
    appliesWhen: 'One whole product',
    excludes: 'Multiple products',
    guidance: '',
    parameters: [],
    referenceSlots: [],
    artifact: {
      kind: 'recipe',
      execution: 'device-local',
      capabilityRevision: catalog.revision,
      referenceProfileDigest: null,
      targetProfile: {
        width: options.width,
        height: options.height,
        background: '#ffffff',
        tone: { mode: 'preserve' },
        shadow: 'keep',
      },
      limits: catalog.limits,
      helpers: [
        { ...await localMethodIdentity('subject-evidence'), policy: 'plain-or-admitted-matte' },
        { ...await localMethodIdentity('frame-subject'), margin: options.margin },
        { ...await localMethodIdentity('background-fill'), mode: 'plain-or-admitted-matte' },
        { ...await localMethodIdentity('shadow'), preserve: true },
      ],
      recipe: { id: 'parity', name: 'Parity', description: 'Parity', loop: 'product-cleanup', tags: [], steps: [{ type: 'fit-to-window' }] },
      checks: [
        { ...await localMethodIdentity('subject-position'), scope: 'subject', unit: 'fraction', required: true, tolerance: 0.025 },
        { ...await localMethodIdentity('subject-fill'), scope: 'subject', unit: 'fraction', required: true, tolerance: 0.04 },
        { ...await localMethodIdentity('background-evenness'), scope: 'background', unit: 'channel-rms', required: true, maximum: 4 },
        { ...await localMethodIdentity('background-residual'), scope: 'background', unit: 'channel-rms', required: true, maximum: 8 },
        { ...await localMethodIdentity('source-preservation'), scope: 'subject', unit: 'fraction', required: true, maximum: 0 },
        { ...await localMethodIdentity('output-size'), scope: 'output', unit: 'pixels', required: true },
      ],
      onCheckFailure: 'needs-check',
      ...(options.logos ? { logos: options.logos } : {}),
      ...(options.maxEnlargement !== undefined ? { maxEnlargement: options.maxEnlargement } : {}),
      ...(options.whenTooSmall !== undefined ? { whenTooSmall: options.whenTooSmall } : {}),
      ...(options.marginText !== undefined ? { marginText: options.marginText } : {}),
    },
  };
}

async function verifySetParity(
  label: string,
  items: readonly { readonly name: string; readonly raster: BrandMarkRaster }[],
  replacementMark: GeneralImageMethodReplacementMark,
) {
  const mainLearner = createBrandMarkLearner();
  const curLearner = createBrandMarkLearner();
  let rasterDiffs = 0;
  for (const item of items) {
    const srcBuf = { width: item.raster.width, height: item.raster.height, data: item.raster.rgba };
    const mainFit = mainDownsamplePixelBuffer(srcBuf, BRAND_MARK_LEARN_MAX_EDGE);
    const curFit = downsamplePixelBuffer(srcBuf, BRAND_MARK_LEARN_MAX_EDGE);
    expect(curFit.width, `${label}/${item.name} width`).toBe(mainFit.width);
    expect(curFit.height, `${label}/${item.name} height`).toBe(mainFit.height);
    for (let i = 0; i < mainFit.data.length; i++) {
      if (mainFit.data[i] !== curFit.data[i]) {
        rasterDiffs++;
        break;
      }
    }
    mainLearner.add({ width: mainFit.width, height: mainFit.height, rgba: mainFit.data });
    curLearner.add({ width: curFit.width, height: curFit.height, rgba: curFit.data });
  }
  expect(rasterDiffs, `${label} fitted raster diffs vs main`).toBe(0);

  const mainMarkSet = mainLearner.finish();
  const curMarkSet = curLearner.finish();
  expect(serializeBrandMarkSet(curMarkSet), `${label} learned mark set parity`).toBe(serializeBrandMarkSet(mainMarkSet));

  const defaultAbsent = await buildLook({ width: 1000, height: 1000, margin: 0.075, maxEnlargement: 1.25 });
  const defaultCheck = await buildLook({ width: 1000, height: 1000, margin: 0.075, maxEnlargement: 1.25, marginText: 'check' });
  const replaceAbsent = await buildLook({
    width: 1000, height: 1000, margin: 0.05, maxEnlargement: 1.25,
    logos: { policy: 'replace', mark: replacementMark },
  });
  const replaceCheck = await buildLook({
    width: 1000, height: 1000, margin: 0.05, maxEnlargement: 1.25,
    logos: { policy: 'replace', mark: replacementMark },
    marginText: 'check',
  });

  for (const item of items) {
    const baseSource: LocalMethodSource = {
      width: item.raster.width,
      height: item.raster.height,
      rgba: item.raster.rgba,
      identity: `${label}/${item.name}`,
      revision: '1',
      decoder: 'test-srgb',
      orientation: 1,
      profile: 'srgb',
    };
    const markEvidence = await buildLocalMethodMarkEvidence(baseSource, curMarkSet);
    const source = { ...baseSource, markEvidence };

    for (const [lookLabel, absentLook, checkLook] of [
      ['default', defaultAbsent, defaultCheck],
      ['replace', replaceAbsent, replaceCheck],
    ] as const) {
      const absentRes = await runLocalMethod(absentLook, source);
      const checkRes = await runLocalMethod(checkLook, source);
      expect(checkRes.status, `${label}/${lookLabel}/${item.name} status`).toBe(absentRes.status);
      expect(checkRes.receipt.failures, `${label}/${lookLabel}/${item.name} failures`).toEqual(absentRes.receipt.failures);
      expect(checkRes.receipt.outputPixelDigest, `${label}/${lookLabel}/${item.name} digest`).toBe(absentRes.receipt.outputPixelDigest);
    }
  }
}

describe.skipIf(!SMB_ROOT)('R3 real-catalogue parity when marginText is absent or check', () => {
  const loadReplacementMark = async () => {
    const logoRaster = await loadRaster(join(SMB_ROOT!, 'reference', 'lockers-logo-2026-transparent.png'));
    return encodeReplacementMarkPng({
      width: logoRaster.width,
      height: logoRaster.height,
      rgba: logoRaster.rgba,
      corner: 'bottom-right',
      size: 0.23,
      insetX: 0.015,
      insetY: 0.021,
    });
  };

  it('keeps exact main parity on the 43 mailboxes for default and replace looks', async () => {
    const mailboxes = await readDirRasters(join(SMB_ROOT!, 'mailboxes'));
    await verifySetParity('mailboxes-43', mailboxes, await loadReplacementMark());
  }, 180_000);

  it('keeps exact main parity on the 99 original lockers for default and replace looks', async () => {
    const lockers = await readDirRasters(join(SMB_ROOT!, 'lockers'));
    await verifySetParity('lockers-99', lockers, await loadReplacementMark());
  }, 180_000);

  it('keeps exact main parity on the 99 lockers with larger files substituted, and resolves fitted-vs-full-size alignment inside leave-out only', async () => {
    const root = SMB_ROOT!;
    const upgraded = existsSync(join(root, 'lockers-1000'))
      ? await readDirRasters(join(root, 'lockers'), join(root, 'lockers-1000'))
      : await readDirRasters(join(root, 'lockers'));
    const replacementMark = await loadReplacementMark();
    await verifySetParity('lockers-99-upgraded', upgraded, replacementMark);

    // Leave-out path solves the 1-px fitted-vs-full-size alignment disagreement on designer lockers without altering global rasters.
    const fitLearner = createBrandMarkLearner();
    for (const item of upgraded) {
      const fit = downsamplePixelBuffer({ width: item.raster.width, height: item.raster.height, data: item.raster.rgba }, BRAND_MARK_LEARN_MAX_EDGE);
      fitLearner.add({ width: fit.width, height: fit.height, rgba: fit.data });
    }
    const fitSet = fitLearner.finish();
    const replaceLeaveOut = await buildLook({
      width: 1000, height: 1000, margin: 0.05, maxEnlargement: 1.25,
      logos: { policy: 'replace', mark: replacementMark },
      marginText: 'leave-out',
    });
    const designerTargets = upgraded.filter(x => /^(64|8[0-9]|9[01])-/.test(x.name));
    expect(designerTargets).toHaveLength(13);
    for (const item of designerTargets) {
      const base: LocalMethodSource = {
        width: item.raster.width, height: item.raster.height, rgba: item.raster.rgba,
        identity: item.name, revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb',
      };
      const markEvidence = await buildLocalMethodMarkEvidence(base, fitSet);
      const res = await runLocalMethod(replaceLeaveOut, { ...base, markEvidence });
      expect(res.status, `${item.name} with fitted learner + leave-out`).toBe('checks-passed');
    }
  }, 240_000);

  it('R1 keeps all 13 real designer lockers Ready and the three diagrams held under leave-out', async () => {
    const root = SMB_ROOT!;
    const upgraded = existsSync(join(root, 'lockers-1000'))
      ? await readDirRasters(join(root, 'lockers'), join(root, 'lockers-1000'))
      : await readDirRasters(join(root, 'lockers'));
    const replacementMark = await loadReplacementMark();
    const fitLearner = createBrandMarkLearner();
    for (const item of upgraded) {
      const fit = downsamplePixelBuffer({ width: item.raster.width, height: item.raster.height, data: item.raster.rgba }, BRAND_MARK_LEARN_MAX_EDGE);
      fitLearner.add({ width: fit.width, height: fit.height, rgba: fit.data });
    }
    const fitSet = fitLearner.finish();
    const replaceLeaveOut = await buildLook({
      width: 1000, height: 1000, margin: 0.05, maxEnlargement: 1.25,
      logos: { policy: 'replace', mark: replacementMark },
      marginText: 'leave-out',
    });

    const designerTargets = upgraded.filter(x => /^(64|8[0-9]|9[01])-/.test(x.name));
    expect(designerTargets).toHaveLength(13);
    for (const item of designerTargets) {
      const base: LocalMethodSource = {
        width: item.raster.width, height: item.raster.height, rgba: item.raster.rgba,
        identity: item.name, revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb',
      };
      const markEvidence = await buildLocalMethodMarkEvidence(base, fitSet);
      const res = await runLocalMethod(replaceLeaveOut, { ...base, markEvidence });
      expect(res.status, `${item.name} must remain Ready under leave-out (got ${res.receipt.failures.join(',')})`).toBe('checks-passed');
      if (res.status === 'checks-passed') {
        expect(res.receipt.derived?.marginTextLeftOut).toBe(true);
      }
    }

    const diagramTargets = upgraded.filter(x => /^(48-Surface|49-Recess|50-FreeStanding)\./.test(x.name));
    expect(diagramTargets).toHaveLength(3);
    for (const item of diagramTargets) {
      const base: LocalMethodSource = {
        width: item.raster.width, height: item.raster.height, rgba: item.raster.rgba,
        identity: item.name, revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb',
      };
      const markEvidence = await buildLocalMethodMarkEvidence(base, fitSet);
      const res = await runLocalMethod(replaceLeaveOut, { ...base, markEvidence });
      expect(res.status, `${item.name} diagram must stay held`).toBe('needs-check');
    }
  }, 120_000);
});
