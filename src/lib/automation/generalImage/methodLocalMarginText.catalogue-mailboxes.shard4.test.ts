// Real-catalogue parity, part 1 of 4: the 43 mailboxes.
// The shared corpus and checks are in methodLocalMarginTextCatalogue.ts; the parts are split by fixture so the
// landing gate runs them side by side.
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { smbMailboxPhotoNames } from '@/../tests/runner/smb-development-photo-files';
import { catalogueTimeoutMs, readSetRasters, replacementMark, SMB_ROOT, verifySetParity } from './methodLocalMarginTextCatalogue';

const catalogueSuite = describe.skipIf(!SMB_ROOT).sequential;

catalogueSuite('R3 real-catalogue parity when marginText is absent or check', { timeout: catalogueTimeoutMs }, () => {
  it('keeps exact main parity on the 43 mailboxes for default and replace looks (shard 4 of 4)', async () => {
    const mailboxes = await readSetRasters(join(SMB_ROOT!, 'mailboxes'), smbMailboxPhotoNames);
    expect(mailboxes).toHaveLength(43);
    await verifySetParity('mailboxes-43', mailboxes, await replacementMark(), { index: 3, count: 4 });
  });
});
