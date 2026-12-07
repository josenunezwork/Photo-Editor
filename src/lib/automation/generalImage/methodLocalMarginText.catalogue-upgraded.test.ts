// Real-catalogue parity, part 3 of 4: learner parity and designer captions on the upgraded lockers (the per-photo
// absent-vs-check runs of the 99 are in methodLocalMarginText.catalogue-upgraded.runs-*.test.ts).
// The shared corpus and checks are in methodLocalMarginTextCatalogue.ts; the parts are split by fixture so the
// landing gate runs them side by side.
import { describe, expect, it } from 'vitest';
import { readSmbLockerPhotoNames } from '@/../tests/runner/smb-development-photo-files';
import { buildLocalMethodMarkEvidence, cleanApprovedDetachedMarginMarks } from './methodBrandMarks';
import { approveProposedMarksFromImages, buildLook } from './methodLocalMarginTextTestFixtures';
import { verifyLearnerParity } from './methodLocalMarginTextUpgradedShard';
import { runLocalMethod, type LocalMethodSource } from './methodLocalRunner';
import { catalogueTimeoutMs, SMB_ROOT, replacementMark, upgradedLockers } from './methodLocalMarginTextCatalogue';

const catalogueSuite = describe.skipIf(!SMB_ROOT).sequential;

catalogueSuite('R3 real-catalogue parity when marginText is absent or check', { timeout: catalogueTimeoutMs }, () => {
  it('keeps exact fitted-raster and learned-mark parity on the 99 lockers with larger files substituted, groups designer-locker captions compactly, and matches caption-free check 13/13', async () => {
    const upgraded = await upgradedLockers(readSmbLockerPhotoNames);
    const mark = await replacementMark();
    expect(upgraded).toHaveLength(99);
    const fitSet = verifyLearnerParity('lockers-99-upgraded', upgraded);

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

});
