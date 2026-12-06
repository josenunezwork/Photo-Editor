import { homedir } from 'node:os';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import jpeg from 'jpeg-js';
import { describe, expect, it } from 'vitest';
import { readSmbLockerPhotoNames, smbMailboxPhotoNames } from '@/../tests/runner/smb-development-photo-files';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { downsamplePixelBuffer } from '@/lib/library/projectDocuments';
import {
  BRAND_MARK_LEARN_MAX_EDGE,
  buildLocalMethodMarkEvidence,
  cleanApprovedDetachedMarginMarks,
  createBrandMarkLearner,
  encodeReplacementMarkPng,
  serializeBrandMarkSet,
  type BrandMarkRaster,
} from './methodBrandMarks';
import { approveProposedMarksFromImages, buildLook, paintRect } from './methodLocalMarginTextTestFixtures';
import { runLocalMethod, type LocalMethodSource } from './methodLocalRunner';
import type { GeneralImageMethodReplacementMark } from './methodRecipeTypes';

const SMB_ROOT = [
  resolve(process.cwd(), 'tests/fixtures/photos/smb'),
  `${homedir()}/Projects/Photo Editor/tests/fixtures/photos/smb`,
].find(p => existsSync(join(p, 'lockers')) && existsSync(join(p, 'mailboxes')));

// Give the full-size corpus its own budget. The landing gate runs this file after the other checks.
const catalogueSuite = describe.skipIf(!SMB_ROOT).sequential;
const catalogueTimeoutMs = 480_000;
let upgradedFixtures: ReturnType<typeof readSetRasters> | undefined;
let replacementFixture: Promise<GeneralImageMethodReplacementMark> | undefined;

async function upgradedLockers() {
  const root = SMB_ROOT!;
  const overrides = join(root, 'lockers-1000');
  return upgradedFixtures ??= readSetRasters(join(root, 'lockers'), await readSmbLockerPhotoNames(root),
    existsSync(overrides) ? overrides : undefined);
}

function replacementMark() {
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

async function readSetRasters(dir: string, files: readonly string[], overrideDir?: string) {
  return Promise.all(files.map(async name => {
    const overridePath = overrideDir ? join(overrideDir, name) : null;
    const chosenPath = overridePath && existsSync(overridePath) ? overridePath : join(dir, name);
    return { name, raster: await loadRaster(chosenPath) };
  }));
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
  return curMarkSet;
}

catalogueSuite('R3 real-catalogue parity when marginText is absent or check', { timeout: catalogueTimeoutMs }, () => {
  it('keeps exact main parity on the 43 mailboxes for default and replace looks', async () => {
    const mailboxes = await readSetRasters(join(SMB_ROOT!, 'mailboxes'), smbMailboxPhotoNames);
    expect(mailboxes).toHaveLength(43);
    await verifySetParity('mailboxes-43', mailboxes, await replacementMark());
  });

  it('keeps exact main parity on the 99 original lockers for default and replace looks', async () => {
    const lockers = await readSetRasters(join(SMB_ROOT!, 'lockers'), await readSmbLockerPhotoNames(SMB_ROOT!));
    expect(lockers).toHaveLength(99);
    await verifySetParity('lockers-99', lockers, await replacementMark());
  });

  it('keeps exact main parity on the 99 lockers with larger files substituted, groups designer-locker captions compactly, and matches caption-free check 13/13', async () => {
    const upgraded = await upgradedLockers();
    const mark = await replacementMark();
    expect(upgraded).toHaveLength(99);
    const fitSet = await verifySetParity('lockers-99-upgraded', upgraded, mark);

    const designerTargets = upgraded.filter(x => /^(64|8[0-9]|9[01])-/.test(x.name));
    expect(designerTargets).toHaveLength(13);

    // Group detached captions across the 13 designer lockers: compact set (<= 6 distinct crops, not 26).
    const { grouped, marginText } = await approveProposedMarksFromImages(
      designerTargets.map(item => ({ photoId: item.name, image: item.raster })),
    );
    expect(grouped.groups.length).toBeLessThanOrEqual(6);
    const approvedCrops = grouped.groups.map(g => g.crop);

    const replaceCheck = await buildLook({
      width: 1000, height: 1000, margin: 0.05, maxEnlargement: 1.25,
      logos: { policy: 'replace', mark },
      marginText: 'check',
    });
    const replaceApproved = await buildLook({
      width: 1000, height: 1000, margin: 0.05, maxEnlargement: 1.25,
      logos: { policy: 'replace', mark },
      marginText,
    });

    // Universal ±1 px alignment solves the 768 px fitted-vs-full-size shift identically on caption-free check and approved leave-out (13 of 13).
    for (const item of designerTargets) {
      const cleaned = cleanApprovedDetachedMarginMarks(item.raster, approvedCrops);
      expect(cleaned.cleaned && cleaned.cleanedRgba).toBeTruthy();
      const captionFree: LocalMethodSource = {
        width: item.raster.width, height: item.raster.height, rgba: cleaned.cleanedRgba!,
        identity: `${item.name}-caption-free`, revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb',
      };
      const captionFreeEvidence = await buildLocalMethodMarkEvidence(captionFree, fitSet);
      const captionFreeRes = await runLocalMethod(replaceCheck, { ...captionFree, markEvidence: captionFreeEvidence });
      expect(captionFreeRes.status, `${item.name} caption-free under check`).toBe('checks-passed');

      const base: LocalMethodSource = {
        width: item.raster.width, height: item.raster.height, rgba: item.raster.rgba,
        identity: item.name, revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb',
      };
      const markEvidence = await buildLocalMethodMarkEvidence(base, fitSet);
      const res = await runLocalMethod(replaceApproved, { ...base, markEvidence });
      expect(res.status, `${item.name} with fitted learner + approved marks`).toBe('checks-passed');
    }
  });

  it('D1 approves designer-locker captions to yield 45 Ready on upgraded lockers while keeping diagrams held', async () => {
    const upgraded = await upgradedLockers();
    const mark = await replacementMark();
    const fitLearner = createBrandMarkLearner();
    for (const item of upgraded) {
      const fit = downsamplePixelBuffer({ width: item.raster.width, height: item.raster.height, data: item.raster.rgba }, BRAND_MARK_LEARN_MAX_EDGE);
      fitLearner.add({ width: fit.width, height: fit.height, rgba: fit.data });
    }
    const fitSet = fitLearner.finish();

    const designerTargets = upgraded.filter(x => /^(64|8[0-9]|9[01])-/.test(x.name));
    expect(designerTargets).toHaveLength(13);
    const { marginText } = await approveProposedMarksFromImages(
      designerTargets.map(item => ({ photoId: item.name, image: item.raster })),
    );

    const replaceApproved = await buildLook({
      width: 1000, height: 1000, margin: 0.05, maxEnlargement: 1.25,
      logos: { policy: 'replace', mark },
      marginText,
    });

    let totalReady = 0;
    let designerReady = 0;
    for (const item of upgraded) {
      const base: LocalMethodSource = {
        width: item.raster.width, height: item.raster.height, rgba: item.raster.rgba,
        identity: item.name, revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb',
      };
      const markEvidence = await buildLocalMethodMarkEvidence(base, fitSet);
      const res = await runLocalMethod(replaceApproved, { ...base, markEvidence });
      if (res.status === 'checks-passed') {
        totalReady++;
        if (/^(64|8[0-9]|9[01])-/.test(item.name)) {
          designerReady++;
          expect(res.receipt.derived?.marginTextLeftOut).toBe(true);
        }
      }
      if (/^(48-Surface|49-Recess|50-FreeStanding)\./.test(item.name)) {
        expect(res.status, `${item.name} diagram must stay held`).toBe('needs-check');
      }
    }
    expect(designerReady).toBe(13);
    expect(totalReady).toBe(45);
  });
});

catalogueSuite('D1 human-approved margin marks: protocol, security, R2 invariant, and CLI parity', { timeout: catalogueTimeoutMs }, () => {
  it('never widens Ready beyond main (check) on real photos when detached captions are painted out by hand', async () => {
    const upgraded = await upgradedLockers();
    const mark = await replacementMark();
    const rawLearner = createBrandMarkLearner();
    for (const item of upgraded) rawLearner.add(item.raster);
    const rawSet = rawLearner.finish();

    const designerTargets = upgraded.filter(x => /^(64|8[0-9]|9[01])-/.test(x.name));
    const { marginText } = await approveProposedMarksFromImages(
      designerTargets.map(item => ({ photoId: item.name, image: item.raster })),
    );

    const replaceCheck = await buildLook({
      width: 1000, height: 1000, margin: 0.05, maxEnlargement: 1.25,
      logos: { policy: 'replace', mark }, marginText: 'check',
    });
    const replaceLeaveOut = await buildLook({
      width: 1000, height: 1000, margin: 0.05, maxEnlargement: 1.25,
      logos: { policy: 'replace', mark }, marginText,
    });

    const targetNames = upgraded.filter(x => /^(01|23|46|48-Surface|49-Recess|50-FreeStanding|64|8[0-9]|9[01])-/.test(x.name));
    for (const item of targetNames) {
      const manualCaptionFree = item.raster.rgba.slice();
      if (/^(64|8[0-9]|9[01])-/.test(item.name)) {
        paintRect(manualCaptionFree, item.raster.width, 10, 180, 300, 220, [255, 255, 255]);
        paintRect(manualCaptionFree, item.raster.width, 10, 590, 290, 265, [255, 255, 255]);
      } else if (/^(48-Surface|49-Recess|50-FreeStanding)\./.test(item.name)) {
        paintRect(manualCaptionFree, item.raster.width, 0, 20, item.raster.width, 90, [255, 255, 255]);
      }
      const origSrc: LocalMethodSource = {
        width: item.raster.width, height: item.raster.height, rgba: item.raster.rgba,
        identity: `${item.name}:orig`, revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb',
      };
      const freeSrc: LocalMethodSource = {
        width: item.raster.width, height: item.raster.height, rgba: manualCaptionFree,
        identity: `${item.name}:free`, revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb',
      };
      const freeRes = await runLocalMethod(replaceCheck, { ...freeSrc, markEvidence: await buildLocalMethodMarkEvidence(freeSrc, rawSet) });
      const leaveRes = await runLocalMethod(replaceLeaveOut, { ...origSrc, markEvidence: await buildLocalMethodMarkEvidence(origSrc, rawSet) });
      if (freeRes.status === 'needs-check') {
        expect(leaveRes.status, `${item.name}: leave-out must never be Ready when caption-free check is held (${freeRes.receipt.failures.join(',')})`).toBe('needs-check');
        expect(leaveRes.receipt.failures, `${item.name}: held reason must match caption-free check`).toEqual(freeRes.receipt.failures);
      }
    }
  });
});
