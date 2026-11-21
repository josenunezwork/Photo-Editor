import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import jpeg from 'jpeg-js';
import { describe, expect, it } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { downsamplePixelBuffer } from '@/lib/library/projectDocuments';
import {
  BRAND_MARK_LEARN_MAX_EDGE,
  buildApprovedMarginTextSetting,
  buildLocalMethodMarkEvidence,
  cleanApprovedDetachedMarginMarks,
  createBrandMarkLearner,
  encodeApprovedMarginMarkPng,
  encodeReplacementMarkPng,
  groupProposedMarginMarks,
  proposeDetachedMarginMarks,
  serializeBrandMarkSet,
  type BrandMarkRaster,
} from './methodBrandMarks';
import { localMethodCatalog, localMethodIdentity } from './methodLocalCatalog';
import { runLocalMethod, type LocalMethodSource } from './methodLocalRunner';
import { parseStoredGeneralImageMethodDefinition } from './methodProtocol';
import type { GeneralImageMethodDefinition } from './methodTypes';
import type {
  GeneralImageMethodApprovedMarginMark,
  GeneralImageMethodLogos,
  GeneralImageMethodMarginText,
  GeneralImageMethodReplacementMark,
} from './methodRecipeTypes';
import { prepareCatalogueMethod } from '@/../scripts/catalogue/localMethod';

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
  readonly marginText?: GeneralImageMethodMarginText;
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

async function approveProposedMarksFromImages(images: readonly { readonly photoId: string; readonly image: BrandMarkRaster }[]) {
  const grouped = groupProposedMarginMarks(images);
  expect(grouped.overflow).toBe(false);
  expect(grouped.groups.length).toBeGreaterThan(0);
  const encoded: GeneralImageMethodApprovedMarginMark[] = [];
  for (const group of grouped.groups) {
    encoded.push(await encodeApprovedMarginMarkPng(group.crop));
  }
  const marginText = await buildApprovedMarginTextSetting(encoded);
  return { grouped, encoded, marginText };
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

  // Leave headroom above the roughly four minutes needed for the upgraded corpus and caption-free checks.
  it('keeps exact main parity on the 99 lockers with larger files substituted, groups designer-locker captions compactly, and matches caption-free check 13/13', async () => {
    const root = SMB_ROOT!;
    const upgraded = existsSync(join(root, 'lockers-1000'))
      ? await readDirRasters(join(root, 'lockers'), join(root, 'lockers-1000'))
      : await readDirRasters(join(root, 'lockers'));
    const replacementMark = await loadReplacementMark();
    await verifySetParity('lockers-99-upgraded', upgraded, replacementMark);

    const fitLearner = createBrandMarkLearner();
    for (const item of upgraded) {
      const fit = downsamplePixelBuffer({ width: item.raster.width, height: item.raster.height, data: item.raster.rgba }, BRAND_MARK_LEARN_MAX_EDGE);
      fitLearner.add({ width: fit.width, height: fit.height, rgba: fit.data });
    }
    const fitSet = fitLearner.finish();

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
      logos: { policy: 'replace', mark: replacementMark },
      marginText: 'check',
    });
    const replaceApproved = await buildLook({
      width: 1000, height: 1000, margin: 0.05, maxEnlargement: 1.25,
      logos: { policy: 'replace', mark: replacementMark },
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
  }, 300_000);

  it('D1 approves designer-locker captions to yield 45 Ready on upgraded lockers while keeping diagrams held', async () => {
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

    const designerTargets = upgraded.filter(x => /^(64|8[0-9]|9[01])-/.test(x.name));
    expect(designerTargets).toHaveLength(13);
    const { marginText } = await approveProposedMarksFromImages(
      designerTargets.map(item => ({ photoId: item.name, image: item.raster })),
    );

    const replaceApproved = await buildLook({
      width: 1000, height: 1000, margin: 0.05, maxEnlargement: 1.25,
      logos: { policy: 'replace', mark: replacementMark },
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
  }, 180_000);
});

describe('D1 human-approved margin marks: protocol, security, R2 invariant, and CLI parity', () => {
  const paintRect = (rgba: Uint8Array, w: number, x0: number, y0: number, rw: number, rh: number, rgb: readonly [number, number, number]) => {
    for (let y = y0; y < y0 + rh; y++) {
      for (let x = x0; x < x0 + rw; x++) {
        const p = (y * w + x) * 4;
        rgba[p] = rgb[0]; rgba[p + 1] = rgb[1]; rgba[p + 2] = rgb[2]; rgba[p + 3] = 255;
      }
    }
  };
  const paintVariedCaption = (rgba: Uint8Array, w: number, x0: number, y0: number, count: number, rgb: readonly [number, number, number] = [90, 90, 90]) => {
    for (let i = 0; i < count; i++) {
      const gx = x0 + i * 15;
      paintRect(rgba, w, gx, y0, 2, 18, rgb);
      if (i % 3 === 0) {
        paintRect(rgba, w, gx, y0, 10, 2, rgb);
        paintRect(rgba, w, gx, y0 + 8, 8, 2, rgb);
        paintRect(rgba, w, gx, y0 + 16, 10, 2, rgb);
      } else if (i % 3 === 1) {
        paintRect(rgba, w, gx + 8, y0, 2, 18, rgb);
        paintRect(rgba, w, gx, y0 + 8, 10, 2, rgb);
      } else {
        paintRect(rgba, w, gx, y0 + 16, 10, 2, rgb);
      }
    }
  };

  it('rejects legacy leave-out string, tampered digest, non-plain PNG, and unseen marks; passes approved marks via browser and CLI entry', async () => {
    // Build a clean captioned product image (caption A) and a second image with a different unseen caption (caption B).
    const baseProduct = new Uint8Array(600 * 600 * 4).fill(255);
    paintRect(baseProduct, 600, 290, 60, 240, 480, [68, 76, 88]);

    const photoA = baseProduct.slice();
    paintVariedCaption(photoA, 600, 36, 200, 8, [90, 90, 90]);

    const photoB = baseProduct.slice();
    paintVariedCaption(photoB, 600, 36, 200, 9, [90, 90, 90]); // 9 glyphs != 8 glyphs -> unseen mark

    const proposalA = proposeDetachedMarginMarks({ width: 600, height: 600, rgba: photoA });
    expect(proposalA.found).toBe(true);
    expect(proposalA.marks).toHaveLength(1);
    const encodedA = await encodeApprovedMarginMarkPng(proposalA.marks[0]!.crop);
    const approvedA = await buildApprovedMarginTextSetting([encodedA]);

    const approvedLook = await buildLook({ width: 600, height: 600, margin: 0.05, maxEnlargement: 1.25, marginText: approvedA });
    expect(parseStoredGeneralImageMethodDefinition(approvedLook)).not.toBeNull();

    // Legacy 'leave-out' string is rejected.
    expect(parseStoredGeneralImageMethodDefinition({
      ...approvedLook,
      artifact: { ...approvedLook.artifact, marginText: 'leave-out' },
    })).toBeNull();

    // Tampered leaveOut digest fails runner validation.
    const badDigestLook = await buildLook({
      width: 600, height: 600, margin: 0.05, maxEnlargement: 1.25,
      marginText: { ...approvedA, leaveOut: 'f'.repeat(64) },
    });
    const badDigestRes = await runLocalMethod(badDigestLook, {
      width: 600, height: 600, rgba: photoA, identity: 'bad-digest', revision: '1', decoder: 'test', orientation: 1, profile: 'srgb',
    });
    expect(badDigestRes.status).toBe('needs-check');
    expect(badDigestRes.receipt.failures).toContain('invalid-margin-marks');

    // Non-plain PNG / credential string inside marginText.marks is rejected at parse time.
    expect(parseStoredGeneralImageMethodDefinition({
      ...approvedLook,
      artifact: {
        ...approvedLook.artifact,
        marginText: {
          leaveOut: approvedA.leaveOut,
          marks: [{ ...encodedA, pngBase64: 'Bearer sk-secret-token-value-1234567890' }],
        },
      },
    })).toBeNull();

    // Photo A passes with approved mark A; Photo B (unseen mark) stays held as 'margin-text'.
    const resA = await runLocalMethod(approvedLook, {
      width: 600, height: 600, rgba: photoA, identity: 'photo-a', revision: '1', decoder: 'test', orientation: 1, profile: 'srgb',
    });
    expect(resA.status).toBe('checks-passed');
    if (resA.status === 'checks-passed') expect(resA.receipt.derived?.marginTextLeftOut).toBe(true);

    const resB = await runLocalMethod(approvedLook, {
      width: 600, height: 600, rgba: photoB, identity: 'photo-b', revision: '1', decoder: 'test', orientation: 1, profile: 'srgb',
    });
    expect(resB.status).toBe('needs-check');
    expect(resB.receipt.failures).toEqual(['margin-text']);

    // Command-line parity: exact same JSON look passed to prepareCatalogueMethod matches browser runner verdicts.
    const lookJson = JSON.parse(JSON.stringify(approvedLook));
    const pngBytesA = encodeRgba8Png({ width: 600, height: 600, data: photoA });
    const pngBytesB = encodeRgba8Png({ width: 600, height: 600, data: photoB });
    const cliA = await prepareCatalogueMethod({ method: lookJson, bytes: pngBytesA });
    expect(cliA.status).toBe('checks-passed');
    if (cliA.status === 'checks-passed') expect(cliA.receipt.derived?.marginTextLeftOut).toBe(true);

    const cliB = await prepareCatalogueMethod({ method: lookJson, bytes: pngBytesB });
    expect(cliB.status).toBe('needs-check');
    expect(cliB.receipt.failures).toEqual(['margin-text']);
  }, 60_000);

  it('never passes with approved marks when the caption-free picture is held under check, across the review constructions and negative guards', async () => {
    const checkLook = await buildLook({ width: 600, height: 600, margin: 0.05, maxEnlargement: 1.25, marginText: 'check' });

    // Review Construction 1: detached margin caption beside product + gray promotional line over product face.
    const c1CaptionFree = new Uint8Array(600 * 600 * 4).fill(255);
    paintRect(c1CaptionFree, 600, 280, 60, 260, 480, [195, 200, 208]);
    paintVariedCaption(c1CaptionFree, 600, 320, 260, 10, [95, 95, 95]);
    const c1WithCaption = c1CaptionFree.slice();
    paintVariedCaption(c1WithCaption, 600, 36, 200, 8, [90, 90, 90]);

    const { marginText: capApproved } = await approveProposedMarksFromImages([
      { photoId: 'c1', image: { width: 600, height: 600, rgba: c1WithCaption } },
    ]);
    const leaveOutLook = await buildLook({ width: 600, height: 600, margin: 0.05, maxEnlargement: 1.25, marginText: capApproved });

    const c1FreeRes = await runLocalMethod(checkLook, {
      width: 600, height: 600, rgba: c1CaptionFree, identity: 'r2-c1-free', revision: '1', decoder: 'test', orientation: 1, profile: 'srgb',
    });
    const c1LeaveRes = await runLocalMethod(leaveOutLook, {
      width: 600, height: 600, rgba: c1WithCaption, identity: 'r2-c1-cap', revision: '1', decoder: 'test', orientation: 1, profile: 'srgb',
    });
    if (c1FreeRes.status === 'needs-check') {
      expect(c1LeaveRes.status).toBe('needs-check');
      expect(c1LeaveRes.receipt.failures).toEqual(c1FreeRes.receipt.failures);
    }

    // Review Construction 2: detached margin caption + 65x25 old badge over the product face with replacement logo look.
    const logoRgba = new Uint8Array(80 * 24 * 4);
    for (let i = 0; i < 80 * 24; i++) logoRgba.set([24, 52, 98, 255], i * 4);
    const replacementMark = await encodeReplacementMarkPng({
      width: 80, height: 24, rgba: logoRgba, corner: 'bottom-right', size: 0.20, insetX: 0.02, insetY: 0.02,
    });
    const replaceCheck = await buildLook({
      width: 600, height: 600, margin: 0.05, maxEnlargement: 1.25,
      logos: { policy: 'replace', mark: replacementMark }, marginText: 'check',
    });
    const replaceLeaveOut = await buildLook({
      width: 600, height: 600, margin: 0.05, maxEnlargement: 1.25,
      logos: { policy: 'replace', mark: replacementMark }, marginText: capApproved,
    });
    const learnSamples = [0, 1, 2].map(i => {
      const rgba = new Uint8Array(300 * 300 * 4).fill(255);
      paintRect(rgba, 300, 70 + i * 18, 28 + i * 10, 120, 190, [55 + i * 30, 82, 118 - i * 18]);
      paintRect(rgba, 300, 10, 260, 65, 25, [30, 48, 86]);
      paintRect(rgba, 300, 18, 266, 48, 4, [235, 235, 235]);
      paintRect(rgba, 300, 18, 274, 36, 4, [235, 235, 235]);
      return { width: 300, height: 300, rgba };
    });
    const learner = createBrandMarkLearner();
    for (const s of learnSamples) learner.add(s);
    const learnedSet = learner.finish();
    expect(learnedSet.templates.length).toBeGreaterThanOrEqual(1);

    const c2CaptionFree = new Uint8Array(600 * 600 * 4).fill(255);
    paintRect(c2CaptionFree, 600, 280, 60, 260, 440, [140, 146, 156]);
    paintRect(c2CaptionFree, 600, 360, 240, 65, 25, [30, 48, 86]);
    paintRect(c2CaptionFree, 600, 368, 246, 48, 4, [235, 235, 235]);
    paintRect(c2CaptionFree, 600, 368, 254, 36, 4, [235, 235, 235]);
    const c2WithCaption = c2CaptionFree.slice();
    paintVariedCaption(c2WithCaption, 600, 36, 200, 8, [90, 90, 90]);

    const c2FreeSrc: LocalMethodSource = {
      width: 600, height: 600, rgba: c2CaptionFree, identity: 'r2-c2-free', revision: '1', decoder: 'test', orientation: 1, profile: 'srgb',
    };
    const c2CapSrc: LocalMethodSource = {
      width: 600, height: 600, rgba: c2WithCaption, identity: 'r2-c2-cap', revision: '1', decoder: 'test', orientation: 1, profile: 'srgb',
    };
    const c2FreeRes = await runLocalMethod(replaceCheck, { ...c2FreeSrc, markEvidence: await buildLocalMethodMarkEvidence(c2FreeSrc, learnedSet) });
    const c2LeaveRes = await runLocalMethod(replaceLeaveOut, { ...c2CapSrc, markEvidence: await buildLocalMethodMarkEvidence(c2CapSrc, learnedSet) });
    if (c2FreeRes.status === 'needs-check') {
      expect(c2LeaveRes.status).toBe('needs-check');
      expect(c2LeaveRes.receipt.failures).toEqual(c2FreeRes.receipt.failures);
    }

    // Positive R2 guards: crimson on-product overlay, or detached solid accessory.
    const c3CaptionFree = new Uint8Array(600 * 600 * 4).fill(255);
    paintRect(c3CaptionFree, 600, 280, 60, 260, 480, [185, 190, 198]);
    paintVariedCaption(c3CaptionFree, 600, 230, 280, 14, [195, 25, 25]);
    const c3WithCaption = c3CaptionFree.slice();
    paintVariedCaption(c3WithCaption, 600, 36, 160, 8, [90, 90, 90]);

    const c3FreeRes = await runLocalMethod(checkLook, {
      width: 600, height: 600, rgba: c3CaptionFree, identity: 'r2-c3-free', revision: '1', decoder: 'test', orientation: 1, profile: 'srgb',
    });
    const c3LeaveRes = await runLocalMethod(leaveOutLook, {
      width: 600, height: 600, rgba: c3WithCaption, identity: 'r2-c3-cap', revision: '1', decoder: 'test', orientation: 1, profile: 'srgb',
    });
    expect(c3FreeRes.status).toBe('needs-check');
    expect(c3LeaveRes.status).toBe('needs-check');
    expect(c3LeaveRes.receipt.failures).toEqual(c3FreeRes.receipt.failures);

    const c4CaptionFree = new Uint8Array(600 * 600 * 4).fill(255);
    paintRect(c4CaptionFree, 600, 320, 60, 220, 480, [68, 76, 88]);
    paintRect(c4CaptionFree, 600, 60, 380, 150, 110, [140, 102, 70]);
    const c4WithCaption = c4CaptionFree.slice();
    paintVariedCaption(c4WithCaption, 600, 36, 160, 8, [90, 90, 90]);
    const c4FreeRes = await runLocalMethod(checkLook, {
      width: 600, height: 600, rgba: c4CaptionFree, identity: 'r2-c4-free', revision: '1', decoder: 'test', orientation: 1, profile: 'srgb',
    });
    const c4LeaveRes = await runLocalMethod(leaveOutLook, {
      width: 600, height: 600, rgba: c4WithCaption, identity: 'r2-c4-cap', revision: '1', decoder: 'test', orientation: 1, profile: 'srgb',
    });
    expect(c4FreeRes.status).toBe('needs-check');
    expect(c4LeaveRes.status).toBe('needs-check');
    expect(c4LeaveRes.receipt.failures).toEqual(c4FreeRes.receipt.failures);

    expect(c1LeaveRes.status).toBe(c1FreeRes.status);
    expect(c2LeaveRes.status).toBe(c2FreeRes.status);
  }, 60_000);

  it.skipIf(!SMB_ROOT)('never widens Ready beyond main (check) on real photos when detached captions are painted out by hand', async () => {
    const root = SMB_ROOT!;
    const upgraded = existsSync(join(root, 'lockers-1000'))
      ? await readDirRasters(join(root, 'lockers'), join(root, 'lockers-1000'))
      : await readDirRasters(join(root, 'lockers'));
    const logoRaster = await loadRaster(join(root, 'reference', 'lockers-logo-2026-transparent.png'));
    const replacementMark = await encodeReplacementMarkPng({
      width: logoRaster.width, height: logoRaster.height, rgba: logoRaster.rgba,
      corner: 'bottom-right', size: 0.23, insetX: 0.015, insetY: 0.021,
    });
    const rawLearner = createBrandMarkLearner();
    for (const item of upgraded) rawLearner.add(item.raster);
    const rawSet = rawLearner.finish();

    const designerTargets = upgraded.filter(x => /^(64|8[0-9]|9[01])-/.test(x.name));
    const { marginText } = await approveProposedMarksFromImages(
      designerTargets.map(item => ({ photoId: item.name, image: item.raster })),
    );

    const replaceCheck = await buildLook({
      width: 1000, height: 1000, margin: 0.05, maxEnlargement: 1.25,
      logos: { policy: 'replace', mark: replacementMark }, marginText: 'check',
    });
    const replaceLeaveOut = await buildLook({
      width: 1000, height: 1000, margin: 0.05, maxEnlargement: 1.25,
      logos: { policy: 'replace', mark: replacementMark }, marginText,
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
  }, 120_000);
});
