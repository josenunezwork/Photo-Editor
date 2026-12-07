// Real-catalogue parity, part 4 of 4: D1 Ready counts on the upgraded lockers (the R2 invariant is in
// methodLocalMarginText.catalogue-designer.r2.test.ts).
// The shared corpus and checks are in methodLocalMarginTextCatalogue.ts; the parts are split by fixture so the
// landing gate runs them side by side.
import { describe, expect, it } from 'vitest';
import { readSmbLockerPhotoNames } from '@/../tests/runner/smb-development-photo-files';
import { downsamplePixelBuffer } from '@/lib/library/projectDocuments';
import { BRAND_MARK_LEARN_MAX_EDGE, buildLocalMethodMarkEvidence, createBrandMarkLearner } from './methodBrandMarks';
import { approveProposedMarksFromImages, buildLook } from './methodLocalMarginTextTestFixtures';
import { runLocalMethod, type LocalMethodSource } from './methodLocalRunner';
import { catalogueTimeoutMs, SMB_ROOT, replacementMark, upgradedLockers } from './methodLocalMarginTextCatalogue';

const catalogueSuite = describe.skipIf(!SMB_ROOT).sequential;

catalogueSuite('R3 real-catalogue parity when marginText is absent or check', { timeout: catalogueTimeoutMs }, () => {
  it('D1 approves designer-locker captions to yield 45 Ready on upgraded lockers while keeping diagrams held', async () => {
    const upgraded = await upgradedLockers(readSmbLockerPhotoNames);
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
