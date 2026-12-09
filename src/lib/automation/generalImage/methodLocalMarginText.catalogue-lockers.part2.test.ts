// Real-catalogue parity, part 2 of 4: the 99 original lockers, slice 2 of 4 (lockers 26-50).
// The shared corpus and checks are in methodLocalMarginTextCatalogue.ts; the parts are split by fixture so the
// landing gate runs them side by side. Every slice learns the mark set from all 99 lockers (as the single test did)
// and runs the default and replace look comparisons for its own lockers only.
import { join } from 'node:path';
import { readSmbLockerPhotoNames } from '@/../tests/runner/smb-development-photo-files';
import { describe, expect, it } from 'vitest';
import { catalogueTimeoutMs, readSetRasters, replacementMark, SMB_ROOT, verifySetParity } from './methodLocalMarginTextCatalogue';

const catalogueSuite = describe.skipIf(!SMB_ROOT).sequential;

catalogueSuite('R3 real-catalogue parity when marginText is absent or check', { timeout: catalogueTimeoutMs }, () => {
  it('keeps exact main parity on the 99 original lockers for default and replace looks (slice 2 of 4)', async () => {
    const lockers = await readSetRasters(join(SMB_ROOT!, 'lockers'), await readSmbLockerPhotoNames(SMB_ROOT!));
    expect(lockers).toHaveLength(99);
    await verifySetParity('lockers-99', lockers, await replacementMark(), { start: 25, end: 50 });
  });
});
