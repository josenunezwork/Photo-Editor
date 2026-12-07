// Real-catalogue parity, part 3 of 4 (run shard 3 of 4): absent-vs-check receipts on every 3th-of-4 upgraded locker.
// The learner parity and designer captions are in methodLocalMarginText.catalogue-upgraded.test.ts.
import { describe, expect, it } from 'vitest';
import { readSmbLockerPhotoNames } from '@/../tests/runner/smb-development-photo-files';
import { catalogueTimeoutMs, SMB_ROOT, replacementMark, upgradedLockers } from './methodLocalMarginTextCatalogue';
import { learnCurrentMarkSet, shardOf, verifyRunParity } from './methodLocalMarginTextUpgradedShard';

const catalogueSuite = describe.skipIf(!SMB_ROOT).sequential;

catalogueSuite('R3 real-catalogue parity when marginText is absent or check (run shard 3 of 4)', { timeout: catalogueTimeoutMs }, () => {
  it('matches caption-free check against absent on this shard of the 99 lockers with larger files substituted', async () => {
    const upgraded = await upgradedLockers(readSmbLockerPhotoNames);
    expect(upgraded).toHaveLength(99);
    const mark = await replacementMark();
    const curMarkSet = learnCurrentMarkSet(upgraded);
    const mine = shardOf(upgraded, 2, 4);
    expect(mine.length).toBeGreaterThanOrEqual(24);
    const compared = await verifyRunParity('lockers-99-upgraded', mine, curMarkSet, mark);
    expect(compared).toBe(mine.length * 2);
  });
});
