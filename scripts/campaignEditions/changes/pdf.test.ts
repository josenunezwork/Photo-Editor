import { describe, expect, it } from 'vitest';
import { deceptivePdf, pdf, fixtureRoot } from './fixtures.test-support';
import { pdfContentDigest } from './pdf';
import { hash } from './contract';
import { isAbsolute, join } from 'node:path';
import { appendFile, cp, readFile, readdir, writeFile } from 'node:fs/promises';
import { createChanges, verifyChanges } from './workflow';
import { verifySource } from './source';

describe('narrow PDF date comparison', () => {
  it('ignores only Info dates and preserves original PDF bytes', () => {
    const a = pdf('visible content'), b = pdf('visible content', '20261107120101');
    const before = hash(a);
    expect(hash(a)).not.toBe(hash(b)); expect(pdfContentDigest(a)).toBe(pdfContentDigest(b)); expect(hash(a)).toBe(before);
  });
  it('detects literal visible dates, page content and non-date metadata', () => {
    const a = pdf('D:20261106120000');
    expect(pdfContentDigest(a)).not.toBe(pdfContentDigest(pdf('D:20261107120101')));
    expect(pdfContentDigest(a)).not.toBe(pdfContentDigest(pdf('D:20261106120000', '20261106120000', 'Different brand')));
    expect(pdfContentDigest(a)).not.toBe(pdfContentDigest(Buffer.from(a.toString().replace('612 792', '612 793'))));
  });
  it('never masks a date-like token inside a stream', () => {
    expect(pdfContentDigest(pdf('/CreationDate (D:20261106120000)'))).not.toBe(pdfContentDigest(pdf('/CreationDate (D:20261107120000)')));
  });
  it('does not trust a decoy Length or xref entry embedded inside a visible text stream', () => {
    const a = deceptivePdf('20261106120000'), b = deceptivePdf('20261107120000');
    expect(pdfContentDigest(a)).toBe(hash(a)); expect(pdfContentDigest(b)).toBe(hash(b));
    expect(pdfContentDigest(a)).not.toBe(pdfContentDigest(b));
  });
  it('falls back to byte comparison for malformed xref, stream bounds and indirect Info reuse', () => {
    for (const bytes of [Buffer.from('%PDF-1.4\ninvalid'), Buffer.from(pdf('text').toString().replace('/Length 4', '/Length 9')),
      Buffer.from(pdf('5 0 R').toString()), Buffer.from(pdf('text').toString().replace('/Info 5 0 R', '/Info 6 0 R'))]) {
      expect(pdfContentDigest(bytes)).toBe(hash(bytes));
    }
  });
});

describe('integration', () => {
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
});
