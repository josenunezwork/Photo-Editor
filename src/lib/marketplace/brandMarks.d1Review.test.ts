import { describe, expect, it, vi } from 'vitest';

import {
  APPROVED_MARGIN_MARK_RULES,
  cleanApprovedDetachedMarginMarks,
  groupProposedMarginMarks,
  matchApprovedMarginMark,
  proposeDetachedMarginMarks,
  type BrandMarkRaster,
} from './brandMarks';
import { canvas, paintRect } from '@/test/brandMarksFixture';

vi.setConfig({ testTimeout: 120_000 });

describe('D1 human-approved detached margin marks (proposer, template grouping, and exact erasure)', () => {
  const paintThinVariedGlyphs = (img: BrandMarkRaster, x0: number, y0: number, count: number, rgb: readonly [number, number, number] = [80, 80, 80]) => {
    for (let i = 0; i < count; i++) {
      const gx = x0 + i * 16;
      paintRect(img, gx, y0, 2, 18, rgb);
      if (i % 3 === 0) {
        paintRect(img, gx, y0, 10, 2, rgb);
        paintRect(img, gx, y0 + 8, 8, 2, rgb);
        paintRect(img, gx, y0 + 16, 10, 2, rgb);
      } else if (i % 3 === 1) {
        paintRect(img, gx + 8, y0, 2, 18, rgb);
        paintRect(img, gx, y0 + 8, 10, 2, rgb);
      } else {
        paintRect(img, gx, y0 + 16, 10, 2, rgb);
      }
    }
  };

  const paintMixedThinHardwareRow = (img: BrandMarkRaster, x0: number, y0: number, count = 6) => {
    // Wire hook, knob, key, hinge, latch, label holder — 6 distinct thin silhouettes on one baseline.
    const rgb: readonly [number, number, number] = [78, 82, 88];
    const parts: (() => void)[] = [
      // 1. Wire hook
      () => { paintRect(img, x0 + 4, y0, 2, 14, rgb); paintRect(img, x0 + 4, y0 + 14, 7, 2, rgb); paintRect(img, x0 + 9, y0 + 10, 2, 6, rgb); },
      // 2. Knob outline
      () => { paintRect(img, x0 + 22, y0 + 4, 10, 2, rgb); paintRect(img, x0 + 22, y0 + 14, 10, 2, rgb); paintRect(img, x0 + 22, y0 + 4, 2, 12, rgb); paintRect(img, x0 + 30, y0 + 4, 2, 12, rgb); },
      // 3. Key
      () => { paintRect(img, x0 + 40, y0 + 2, 8, 2, rgb); paintRect(img, x0 + 40, y0 + 2, 2, 14, rgb); paintRect(img, x0 + 40, y0 + 10, 10, 2, rgb); paintRect(img, x0 + 48, y0 + 10, 2, 6, rgb); },
      // 4. Hinge
      () => { paintRect(img, x0 + 58, y0, 2, 18, rgb); paintRect(img, x0 + 60, y0 + 4, 6, 2, rgb); paintRect(img, x0 + 60, y0 + 12, 6, 2, rgb); paintRect(img, x0 + 66, y0, 2, 18, rgb); },
      // 5. Latch
      () => { paintRect(img, x0 + 76, y0 + 2, 10, 2, rgb); paintRect(img, x0 + 84, y0 + 2, 2, 14, rgb); paintRect(img, x0 + 76, y0 + 14, 6, 2, rgb); },
      // 6. Label holder
      () => { paintRect(img, x0 + 94, y0 + 3, 12, 2, rgb); paintRect(img, x0 + 94, y0 + 13, 12, 2, rgb); paintRect(img, x0 + 94, y0 + 3, 2, 12, rgb); paintRect(img, x0 + 104, y0 + 3, 2, 12, rgb); },
    ];
    for (let i = 0; i < Math.min(count, parts.length); i++) parts[i]!();
  };

  it('never erases anything when nothing is approved, exposes separate hardware as its own crop, and holds when hardware remains unapproved', () => {
    // Construct a photo with a genuine caption AND a separate 3-part thin hardware row below it.
    const photo = canvas(600, 600, [255, 255, 255]);
    paintRect(photo, 350, 60, 200, 480, [68, 76, 88]);
    paintThinVariedGlyphs(photo, 36, 160, 8);
    paintMixedThinHardwareRow(photo, 36, 210, 3);

    const proposal = proposeDetachedMarginMarks(photo);
    // 1) With nothing approved: zero pixels changed!
    const noneCleaned = cleanApprovedDetachedMarginMarks(photo, []);
    expect(noneCleaned.cleaned).toBe(false);
    expect(noneCleaned.cleanedRgba).toBeNull();

    // 2) Hardware row is proposed as its own separate crop from the caption.
    expect(proposal.found).toBe(true);
    expect(proposal.marks.length).toBe(2);

    // 3) Approving ONLY the caption crop leaves the photo held (zero pixels changed) while the hardware crop remains unticked.
    const onlyCaption = cleanApprovedDetachedMarginMarks(photo, [proposal.marks[0]!.crop]);
    expect(onlyCaption.cleaned).toBe(false);
    expect(onlyCaption.cleanedRgba).toBeNull();

    // 4) Approving a clean caption template does NOT match a caption with an extra short arrow at its end.
    const withArrow = canvas(600, 600, [255, 255, 255]);
    paintRect(withArrow, 350, 60, 200, 480, [68, 76, 88]);
    paintThinVariedGlyphs(withArrow, 36, 160, 8);
    // Short arrow at the end of the caption line aimed at the product.
    paintRect(withArrow, 174, 168, 12, 2, [80, 80, 80]);
    paintRect(withArrow, 182, 165, 2, 8, [80, 80, 80]);
    const arrowAttempt = cleanApprovedDetachedMarginMarks(withArrow, [proposal.marks[0]!.crop]);
    expect(arrowAttempt.cleaned).toBe(false);
    expect(arrowAttempt.cleanedRgba).toBeNull();
  });

  // Shared by the three D1 review-construction tests below (they were one test of ~22 s CPU, long enough to starve the
  // worker's RPC heartbeat when the machine is busy, which vitest reports as an unhandled error and a failed run).
  const makeMarginReviewBase = () => {
    const img = canvas(600, 600, [255, 255, 255]);
    paintRect(img, 360, 60, 200, 480, [68, 76, 88]);
    return img;
  };

  const buildReviewConstructions = () => {
    // 1. Mixed 6-part thin hardware row
    const mixedHardware = makeMarginReviewBase();
    paintMixedThinHardwareRow(mixedHardware, 36, 240, 6);

    // 2. Five wire hooks
    const hooks = makeMarginReviewBase();
    for (let i = 0; i < 5; i++) {
      paintRect(hooks, 36 + i * 24, 240, 2, 14, [75, 75, 75]);
      paintRect(hooks, 36 + i * 24, 254, 8, 2, [75, 75, 75]);
      paintRect(hooks, 42 + i * 24, 248, 2, 8, [75, 75, 75]);
    }

    // 3. Thin handle beside caption
    const handleBeside = makeMarginReviewBase();
    paintThinVariedGlyphs(handleBeside, 36, 220, 7);
    paintRect(handleBeside, 162, 220, 2, 18, [80, 80, 80]);
    paintRect(handleBeside, 162, 220, 8, 2, [80, 80, 80]);
    paintRect(handleBeside, 162, 236, 8, 2, [80, 80, 80]);

    // 4. Digits 1-6 on near-white tags (RGB 250, 250, 250)
    const nearWhiteTags = makeMarginReviewBase();
    paintRect(nearWhiteTags, 28, 210, 150, 36, [250, 250, 250]);
    paintThinVariedGlyphs(nearWhiteTags, 36, 220, 6);

    // 5. Open-stencil digits 1-6
    const stencilDigits = makeMarginReviewBase();
    paintThinVariedGlyphs(stencilDigits, 36, 220, 6);

    // 6. Two side-by-side distinct caption columns
    const twoCols = makeMarginReviewBase();
    paintThinVariedGlyphs(twoCols, 24, 160, 6);
    paintThinVariedGlyphs(twoCols, 170, 160, 7);

    // 7. Short arrow at end of caption
    const shortArrow = makeMarginReviewBase();
    paintThinVariedGlyphs(shortArrow, 36, 220, 7);
    paintRect(shortArrow, 160, 228, 12, 2, [80, 80, 80]);
    paintRect(shortArrow, 168, 225, 2, 8, [80, 80, 80]);
    return { mixedHardware, hooks, handleBeside, nearWhiteTags, stencilDigits, twoCols, shortArrow };
  };

  it.each([
    'mixedHardware', 'hooks', 'handleBeside', 'nearWhiteTags', 'stencilDigits', 'twoCols', 'shortArrow',
  ] as const)('holds the %s review construction with zero pixels changed when nothing is approved', name => {
    const img = buildReviewConstructions()[name];
    const before = img.rgba.slice();
    const res = cleanApprovedDetachedMarginMarks(img, []);
    expect(res.cleaned, `${name} must stay held with nothing approved`).toBe(false);
    expect(res.cleanedRgba, `${name} must not produce cleaned pixels`).toBeNull();
    expect(img.rgba, `${name} source bytes must stay untouched`).toEqual(before);
  });

  it('keeps a two-column photo held when only one column is approved', () => {
    const { twoCols } = buildReviewConstructions();
    // Two side-by-side caption columns produce two separate crops; approving only column 1 keeps the photo held.
    const twoColProp = proposeDetachedMarginMarks(twoCols);
    expect(twoColProp.found).toBe(true);
    expect(twoColProp.marks.length).toBe(2);
    expect(cleanApprovedDetachedMarginMarks(twoCols, [twoColProp.marks[0]!.crop]).cleaned).toBe(false);
  });

  it('groups identical captions across photos into one group and rejects a colour-shifted mark', () => {
    // Grouping identical captions across 3 photos produces 1 group (on 3 photos), not 3.
    const sharedPhotos = [0, 1, 2].map(i => {
      const p = canvas(600, 600, [255, 255, 255]);
      paintRect(p, 350 + i * 8, 60, 180, 460, [60 + i * 20, 76, 88]);
      paintThinVariedGlyphs(p, 36 + i * 2, 200, 7);
      return { photoId: `p-${i}`, image: p };
    });
    const grouped = groupProposedMarginMarks(sharedPhotos);
    expect(grouped.overflow).toBe(false);
    expect(grouped.groups).toHaveLength(1);
    expect(grouped.groups[0]!.photoIds).toEqual(['p-0', 'p-1', 'p-2']);

    // Direct matchApprovedMarginMark rejects a colour-shifted mark.
    const tinted = makeMarginReviewBase();
    paintThinVariedGlyphs(tinted, 36, 200, 7, [180, 30, 30]);
    const tintedProp = proposeDetachedMarginMarks(tinted);
    expect(tintedProp.found).toBe(true);
    expect(matchApprovedMarginMark(tinted, tintedProp.marks[0]!, grouped.groups[0]!.crop)).toBeNull();
  });

  it('reports overflow when the distinct-mark cap is exceeded', () => {
    // Exceeding the distinct-mark cap returns overflow: true.
    expect(APPROVED_MARGIN_MARK_RULES.maxReviewableMarks).toBe(24);
    const overflowPhotos = [0, 1, 2].map(i => {
      const p = makeMarginReviewBase();
      paintThinVariedGlyphs(p, 36, 180, 6 + i);
      return { photoId: `o-${i}`, image: p };
    });
    const overflowed = groupProposedMarginMarks(overflowPhotos, 2);
    expect(overflowed.overflow).toBe(true);
    expect(overflowed.groups).toHaveLength(0);

  });

  it('erases only the approved crop visible ink support plus a <= 2 px adjacent anti-alias fringe and holds when a light fitting sits between caption lines', () => {
    expect(APPROVED_MARGIN_MARK_RULES.eraseFringePx).toBe(2);

    const makeTwoLineBase = () => {
      const img = canvas(600, 600, [255, 255, 255]);
      paintRect(img, 360, 60, 200, 480, [68, 76, 88]);
      paintThinVariedGlyphs(img, 36, 170, 8, [80, 80, 80]);
      paintThinVariedGlyphs(img, 36, 204, 8, [80, 80, 80]);
      return img;
    };

    const cleanTwoLine = makeTwoLineBase();
    const cleanProp = proposeDetachedMarginMarks(cleanTwoLine);
    expect(cleanProp.found).toBe(true);
    expect(cleanProp.marks).toHaveLength(1);
    const approvedCrop = cleanProp.marks[0]!.crop;

    // 1) Reviewer construction: a separate 23x5 light fitting at (74, 192) in RGB (244, 244, 244) between the two lines.
    const withFitting = makeTwoLineBase();
    paintRect(withFitting, 74, 192, 23, 5, [244, 244, 244]);
    const fittingBefore = withFitting.rgba.slice();

    const fittingProp = proposeDetachedMarginMarks(withFitting);
    if (fittingProp.found && fittingProp.marks.length > 0) {
      const m = fittingProp.marks[0]!;
      // Crop rendered from visible support must have alpha=0 over the detached fitting.
      for (let y = 192; y < 197; y++) {
        for (let x = 74; x < 97; x++) {
          const lx = x - m.box.x;
          const ly = y - m.box.y;
          if (lx >= 0 && lx < m.crop.width && ly >= 0 && ly < m.crop.height) {
            expect(m.crop.rgba[(ly * m.crop.width + lx) * 4 + 3]).toBe(0);
          }
        }
      }
      // Approving either the clean crop or the fitting photo's own crop must hold and erase 0 fitting pixels.
      expect(matchApprovedMarginMark(withFitting, m, approvedCrop)).toBeNull();
      expect(matchApprovedMarginMark(withFitting, m, m.crop)).toBeNull();
      expect(cleanApprovedDetachedMarginMarks(withFitting, [m.crop]).cleaned).toBe(false);
    }

    const cleanedWithFitting = cleanApprovedDetachedMarginMarks(withFitting, [approvedCrop]);
    expect(cleanedWithFitting.cleaned).toBe(false);
    expect(cleanedWithFitting.cleanedRgba).toBeNull();
    expect(withFitting.rgba).toEqual(fittingBefore);

    // 2) Clean two-line caption cleans cleanly with 0 pixels changed more than 2 px from visible approved ink.
    const cleaned = cleanApprovedDetachedMarginMarks(cleanTwoLine, [approvedCrop]);
    expect(cleaned.cleaned).toBe(true);
    expect(cleaned.cleanedRgba).not.toBeNull();
    const box = cleanProp.marks[0]!.box;
    const out = cleaned.cleanedRgba!;
    const fringeSq = APPROVED_MARGIN_MARK_RULES.eraseFringePx * APPROVED_MARGIN_MARK_RULES.eraseFringePx;
    let changedBeyond2Px = 0;
    for (let y = 0; y < cleanTwoLine.height; y++) {
      for (let x = 0; x < cleanTwoLine.width; x++) {
        const p = (y * cleanTwoLine.width + x) * 4;
        if (out[p] === cleanTwoLine.rgba[p] && out[p + 1] === cleanTwoLine.rgba[p + 1] && out[p + 2] === cleanTwoLine.rgba[p + 2]) {
          continue;
        }
        let nearVisible = false;
        const lx = x - box.x;
        const ly = y - box.y;
        for (let dy = -2; dy <= 2 && !nearVisible; dy++) {
          const cy = ly + dy;
          if (cy < 0 || cy >= approvedCrop.height) continue;
          for (let dx = -2; dx <= 2; dx++) {
            if (dx * dx + dy * dy > fringeSq) continue;
            const cx = lx + dx;
            if (cx >= 0 && cx < approvedCrop.width && approvedCrop.rgba[(cy * approvedCrop.width + cx) * 4 + 3]! > 0) {
              nearVisible = true;
              break;
            }
          }
        }
        if (!nearVisible) changedBeyond2Px++;
      }
    }
    expect(changedBeyond2Px).toBe(0);
  });

  it('requires bidirectional foreground support agreement (O->Q 1 px tail fails in both directions), splits baseline-adjacent objects, and marks unsplittable marks ambiguous', () => {
    expect(APPROVED_MARGIN_MARK_RULES.supportMaxUncoveredRadius1Px).toBe(0);

    // Paint a caption whose 4th glyph is a clean hollow 'O' (10x18).
    const makeCaptionWithO = (withQTail: boolean) => {
      const img = canvas(600, 600, [255, 255, 255]);
      paintRect(img, 360, 60, 200, 480, [68, 76, 88]);
      paintThinVariedGlyphs(img, 36, 200, 7, [80, 80, 80]);
      // Replace glyph index 3 (x = 36 + 3*16 = 84) with a clean hollow 'O' (10x18).
      paintRect(img, 84, 200, 10, 18, [255, 255, 255]);
      paintRect(img, 84, 200, 10, 2, [80, 80, 80]);
      paintRect(img, 84, 216, 10, 2, [80, 80, 80]);
      paintRect(img, 84, 200, 2, 18, [80, 80, 80]);
      paintRect(img, 92, 200, 2, 18, [80, 80, 80]);
      if (withQTail) {
        // Reviewer construction: 1-px diagonal tail turning 'O' into 'Q'.
        for (let k = 0; k < 5; k++) {
          paintRect(img, 90 + k, 214 + k, 1, 1, [80, 80, 80]);
        }
      }
      return img;
    };

    const photoO = makeCaptionWithO(false);
    const photoQ = makeCaptionWithO(true);
    const propO = proposeDetachedMarginMarks(photoO);
    const propQ = proposeDetachedMarginMarks(photoQ);
    expect(propO.found).toBe(true);
    expect(propQ.found).toBe(true);
    expect(propO.marks).toHaveLength(1);
    expect(propQ.marks).toHaveLength(1);

    // 1) Grouping must NOT merge O and Q into one checkbox.
    const groupedOQ = groupProposedMarginMarks([
      { photoId: 'photo-o', image: photoO, proposal: propO },
      { photoId: 'photo-q', image: photoQ, proposal: propQ },
    ]);
    expect(groupedOQ.overflow).toBe(false);
    expect(groupedOQ.groups).toHaveLength(2);

    // 2) Template reuse must fail in BOTH directions (O template cannot match/erase Q; Q template cannot match/erase O).
    expect(matchApprovedMarginMark(photoQ, propQ.marks[0]!, propO.marks[0]!.crop)).toBeNull();
    expect(matchApprovedMarginMark(photoO, propO.marks[0]!, propQ.marks[0]!.crop)).toBeNull();
    expect(cleanApprovedDetachedMarginMarks(photoQ, [propO.marks[0]!.crop]).cleaned).toBe(false);
    expect(cleanApprovedDetachedMarginMarks(photoO, [propQ.marks[0]!.crop]).cleaned).toBe(false);

    // 3) Baseline-adjacent separate handle or short arrow splits into its own proposal so caption and object have independent approvals.
    const handleBeside = canvas(600, 600, [255, 255, 255]);
    paintRect(handleBeside, 360, 60, 200, 480, [68, 76, 88]);
    paintThinVariedGlyphs(handleBeside, 36, 220, 7, [80, 80, 80]);
    paintRect(handleBeside, 162, 220, 2, 18, [80, 80, 80]);
    paintRect(handleBeside, 162, 220, 8, 2, [80, 80, 80]);
    paintRect(handleBeside, 162, 236, 8, 2, [80, 80, 80]);
    const handleProp = proposeDetachedMarginMarks(handleBeside);
    expect(handleProp.found).toBe(true);
    expect(handleProp.marks).toHaveLength(2);
    expect(handleProp.marks.every(m => !m.ambiguous)).toBe(true);
    // Approving ONLY the caption crop keeps handleBeside held.
    expect(cleanApprovedDetachedMarginMarks(handleBeside, [handleProp.marks[0]!.crop]).cleaned).toBe(false);

    const shortArrowBeside = canvas(600, 600, [255, 255, 255]);
    paintRect(shortArrowBeside, 360, 60, 200, 480, [68, 76, 88]);
    paintThinVariedGlyphs(shortArrowBeside, 36, 220, 7, [80, 80, 80]);
    paintRect(shortArrowBeside, 160, 228, 12, 2, [80, 80, 80]);
    paintRect(shortArrowBeside, 168, 225, 2, 8, [80, 80, 80]);
    const arrowProp = proposeDetachedMarginMarks(shortArrowBeside);
    expect(arrowProp.found).toBe(true);
    expect(arrowProp.marks).toHaveLength(2);
    expect(arrowProp.marks.every(m => !m.ambiguous)).toBe(true);
    expect(cleanApprovedDetachedMarginMarks(shortArrowBeside, [arrowProp.marks[0]!.crop]).cleaned).toBe(false);

    // 4) Connected (unsplittable) short arrow fused to the last glyph is marked ambiguous and its photo stays held.
    const fusedArrow = canvas(600, 600, [255, 255, 255]);
    paintRect(fusedArrow, 360, 60, 200, 480, [68, 76, 88]);
    paintThinVariedGlyphs(fusedArrow, 36, 220, 7, [80, 80, 80]);
    // Arrow shaft directly connected to the last glyph (x=132..142) with zero gap.
    paintRect(fusedArrow, 142, 228, 16, 2, [80, 80, 80]);
    paintRect(fusedArrow, 154, 224, 2, 10, [80, 80, 80]);
    const fusedProp = proposeDetachedMarginMarks(fusedArrow);
    expect(fusedProp.found).toBe(true);
    expect(fusedProp.marks.some(m => m.ambiguous === true)).toBe(true);
    const fusedGrouped = groupProposedMarginMarks([{ photoId: 'fused', image: fusedArrow, proposal: fusedProp }]);
    expect(fusedGrouped.overflow).toBe(false);
    expect(fusedGrouped.groups.some(g => g.ambiguous === true)).toBe(true);
    expect(fusedGrouped.photoMarkIds.get('fused')).toBeNull();
    expect(cleanApprovedDetachedMarginMarks(fusedArrow, fusedProp.marks.map(m => m.crop)).cleaned).toBe(false);
  });
});
