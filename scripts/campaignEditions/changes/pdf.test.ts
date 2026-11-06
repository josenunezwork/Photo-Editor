import { describe, expect, it } from 'vitest';
import { deceptivePdf, pdf } from './fixtures.test-support';
import { pdfContentDigest } from './pdf';
import { hash } from './contract';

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
