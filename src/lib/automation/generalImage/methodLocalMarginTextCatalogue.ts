import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import jpeg from 'jpeg-js';
import { expect } from 'vitest';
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
import { buildLook } from './methodLocalMarginTextTestFixtures';
import { runLocalMethod, type LocalMethodSource } from './methodLocalRunner';
import type { GeneralImageMethodReplacementMark } from './methodRecipeTypes';

/**
 * Shared corpus and checks for the real-catalogue parity files (`methodLocalMarginText.catalogue-*.test.ts`).
 * The suite is split by fixture so the landing gate runs the parts side by side; every part reads the same
 * named development photos, and the cases and assertions are the ones the single file held.
 */
export const SMB_ROOT = [
  resolve(process.cwd(), 'tests/fixtures/photos/smb'),
  `${homedir()}/Projects/Photo Editor/tests/fixtures/photos/smb`,
].find(p => existsSync(join(p, 'lockers')) && existsSync(join(p, 'mailboxes')));

// Give the full-size corpus its own budget. A landing on a loaded machine scales it (GATE_TEST_TIMEOUT_SCALE),
// so load delays rather than real hangs decide whether the gate stops.
const timeoutScale = Number(process.env.GATE_TEST_TIMEOUT_SCALE);
export const catalogueTimeoutMs = 480_000 * (Number.isFinite(timeoutScale) && timeoutScale > 1 ? timeoutScale : 1);
let upgradedFixtures: ReturnType<typeof readSetRasters> | undefined;
let replacementFixture: Promise<GeneralImageMethodReplacementMark> | undefined;

/** The 99 lockers with the larger lockers-1000 files substituted, read once per part file. The name list comes from
 * the test runner's development photo list (`readSmbLockerPhotoNames`), which the app project cannot import. */
export async function upgradedLockers(readNames: (smbRoot: string) => Promise<readonly string[]>) {
  const root = SMB_ROOT!;
  const overrides = join(root, 'lockers-1000');
  return upgradedFixtures ??= readSetRasters(join(root, 'lockers'), await readNames(root),
    existsSync(overrides) ? overrides : undefined);
}

export function replacementMark() {
  return replacementFixture ??= loadRaster(join(SMB_ROOT!, 'reference', 'lockers-logo-2026-transparent.png'))
    .then(logo => encodeReplacementMarkPng({
      width: logo.width,
      height: logo.height,
      rgba: logo.rgba,
      corner: 'bottom-right',
      size: 0.23,
      insetX: 0.015,
      insetY: 0.021,
    }));
}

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

export async function readSetRasters(dir: string, files: readonly string[], overrideDir?: string) {
  return Promise.all(files.map(async name => {
    const overridePath = overrideDir ? join(overrideDir, name) : null;
    const chosenPath = overridePath && existsSync(overridePath) ? overridePath : join(dir, name);
    return { name, raster: await loadRaster(chosenPath) };
  }));
}

export async function verifySetParity(
  label: string,
  items: readonly { readonly name: string; readonly raster: BrandMarkRaster }[],
  replacementMark: GeneralImageMethodReplacementMark,
  /** Run only every `count`th item's look checks (starting at `index`). The learned mark set and its parity checks
   * still cover every item, so each shard asserts the same set; the union of all shards is the whole run. */
  shard?: { readonly index: number; readonly count: number },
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

  for (const [itemIndex, item] of items.entries()) {
    if (shard && itemIndex % shard.count !== shard.index) continue;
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
  return curMarkSet;
}
