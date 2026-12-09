// Real-catalogue parity, part 1 of 4: the 43 mailboxes, slice 2 of 4 (mailboxes 12-22).
// The shared corpus and checks are in methodLocalMarginTextCatalogue.ts; the parts are split by fixture so the
// landing gate runs them side by side. Every slice learns the mark set from all 43 mailboxes (as the single test did)
// and runs the default and replace look comparisons for its own mailboxes only.
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { smbMailboxPhotoNames } from '@/../tests/runner/smb-development-photo-files';
import { catalogueTimeoutMs, readSetRasters, replacementMark, SMB_ROOT, verifySetParity } from './methodLocalMarginTextCatalogue';

const catalogueSuite = describe.skipIf(!SMB_ROOT).sequential;

catalogueSuite('R3 real-catalogue parity when marginText is absent or check', { timeout: catalogueTimeoutMs }, () => {
  it('keeps exact main parity on the 43 mailboxes for default and replace looks (slice 2 of 4)', async () => {
    const mailboxes = await readSetRasters(join(SMB_ROOT!, 'mailboxes'), smbMailboxPhotoNames);
    expect(mailboxes).toHaveLength(43);
    await verifySetParity('mailboxes-43', mailboxes, await replacementMark(), { start: 11, end: 22 });
  });
});
