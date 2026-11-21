import { describe, expect, it } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { prepareCatalogueMethod } from '@/../scripts/catalogue/localMethod';
import {
  buildApprovedMarginTextSetting,
  buildLocalMethodMarkEvidence,
  createBrandMarkLearner,
  encodeApprovedMarginMarkPng,
  encodeReplacementMarkPng,
  proposeDetachedMarginMarks,
} from './methodBrandMarks';
import { approveProposedMarksFromImages, buildLook, paintRect } from './methodLocalMarginTextTestFixtures';
import { runLocalMethod, type LocalMethodSource } from './methodLocalRunner';
import { parseStoredGeneralImageMethodDefinition } from './methodProtocol';

describe('D1 human-approved margin marks: protocol, security, R2 invariant, and CLI parity', () => {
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
});
