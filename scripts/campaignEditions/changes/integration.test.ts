import { describe, expect, it } from 'vitest';
import { isAbsolute, join } from 'node:path';
import { appendFile, cp, readFile, readdir, writeFile } from 'node:fs/promises';
import { createChanges, verifyChanges } from './workflow';
import { fixtureRoot } from './fixtures.test-support';
import { verifySource } from './source';

const release = process.env.CAMPAIGN_CHANGES_VERIFIED_RELEASE;

// Opt-in replay consumes an already approved release; it never mints an approval or rerenders it.
describe.skipIf(!release)('real core verifier integration', () => {
  it('replays a no-op with production admission and rejects copied source ZIP tampering', async () => {
    expect(release && isAbsolute(release)).toBe(true);
    const root = await fixtureRoot(), out = join(root, 'verified-noop');
    expect((await createChanges({ previous: release!, current: release!, out })).noOp).toBe(true);
    expect((await verifyChanges(out)).included).toEqual([]);
    const corrupt = join(root, 'corrupt-release'); await cp(release!, corrupt, { recursive: true, errorOnExist: true });
    await appendFile(join(corrupt, 'client.zip'), 'trailing corruption');
    await expect(createChanges({ previous: release!, current: corrupt, out: join(root, 'refused-zip') })).rejects.toThrow();
    expect(await readdir(root)).not.toContain('refused-zip');
  });
  it('rejects a copied source image changed after approval', async () => {
    const root = await fixtureRoot(), corrupt = join(root, 'corrupt-release');
    await cp(release!, corrupt, { recursive: true, errorOnExist: true });
    const file = (await verifySource(release!)).files[0];
    const path = join(corrupt, 'public', file.path);
    const bytes = await readFile(path); bytes[bytes.length - 1] ^= 1; await writeFile(path, bytes);
    await expect(createChanges({ previous: release!, current: corrupt, out: join(root, 'refused-image') })).rejects.toThrow();
    expect(await readdir(root)).not.toContain('refused-image');
  });
});
