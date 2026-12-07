// Real-catalogue parity, part 4 of 4 (second half): the R2 invariant on the upgraded lockers. Split from
// methodLocalMarginText.catalogue-designer.test.ts so the landing gate runs the two cases side by side.
import { describe, expect, it } from 'vitest';
import { readSmbLockerPhotoNames } from '@/../tests/runner/smb-development-photo-files';
import { buildLocalMethodMarkEvidence, createBrandMarkLearner } from './methodBrandMarks';
import { approveProposedMarksFromImages, buildLook, paintRect } from './methodLocalMarginTextTestFixtures';
import { runLocalMethod, type LocalMethodSource } from './methodLocalRunner';
import { catalogueTimeoutMs, SMB_ROOT, replacementMark, upgradedLockers } from './methodLocalMarginTextCatalogue';

const catalogueSuite = describe.skipIf(!SMB_ROOT).sequential;

catalogueSuite('D1 human-approved margin marks: protocol, security, R2 invariant, and CLI parity', { timeout: catalogueTimeoutMs }, () => {
  it('never widens Ready beyond main (check) on real photos when detached captions are painted out by hand', async () => {
    const upgraded = await upgradedLockers(readSmbLockerPhotoNames);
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
