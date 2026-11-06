import { describe, expect, it } from 'vitest';
import { deflateSync } from 'node:zlib';
import { checkArtifact } from './artifacts';
import { sha256 } from './contract';

function pdf(objects: string[]): Buffer {
  let content = '%PDF-1.7\n'; const offsets: number[] = [];
  for (const [i, value] of objects.entries()) {
    offsets.push(content.length); content += `${i + 1} 0 obj\n${value}\nendobj\n`;
  }
  const start = content.length;
  content += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}`
    + `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  return Buffer.from(content, 'latin1');
}
function objects(payload = Buffer.from('q\nQ\n'), streamEntries = ''): string[] {
  return ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << >> /Contents 4 0 R >>',
    `<< /Length ${payload.length} ${streamEntries} >>\nstream\n${payload.toString('latin1')}\nendstream`,
    '<< /Subject (See /JS guide) >>'];
}
function check(bytes: Buffer, pages = 1): void {
  checkArtifact(bytes, { path: 'buyer-line-sheet.pdf', kind: 'line-sheet', bytes: bytes.length, sha256: sha256(bytes) }, pages);
}
const escaped = (name: string): string => '/' + [...name].map(char => '#' + char.charCodeAt(0).toString(16)).join('');

describe('bounded Chromium PDF structure', () => {
  it('ignores inert literal, hex and comment text and compressed stream bytes', () => {
    const payload = deflateSync(Buffer.from('q\n% /JS /AA /Type /Page /MediaBox [0 0 1 1]\nQ\n'), { level: 0 });
    expect(payload.includes(Buffer.from('/JS'))).toBe(true);
    const values = objects(payload, '/Filter /FlateDecode');
    values[4] = '<< % /OpenAction /JS\n/Subject (See /JS guide) /Title (Nested (text) and \\(quoted\\)) /Other <2f4a53> >>';
    expect(() => check(pdf(values))).not.toThrow();
  });
  it('uses direct or one-hop indirect declared stream lengths', () => {
    const values = objects(); values[3] = values[3]!.replace('/Length 4', '/Length 6 0 R'); values.push('4');
    expect(() => check(pdf(values))).not.toThrow();
    values[5] = '7 0 R'; values.push('4');
    expect(() => check(pdf(values))).toThrow('pdf-stream-length-or-closure');
  });
  it.each([false, true])('rejects active names when every action name is escaped: %s', encode => {
    const token = (value: string) => encode ? escaped(value) : '/' + value;
    const values = objects();
    values[0] = `<< /Type /Catalog /Pages 2 0 R ${token('OpenAction')} << ${token('S')} ${token('JavaScript')} ${token('JS')} (noop) >> >>`;
    expect(() => check(pdf(values))).toThrow('active-or-unsupported-pdf-object');
  });
  it.each([false, true])('rejects attachment graphs without optional Type markers: escaped=%s', encode => {
    const token = (value: string) => encode ? escaped(value) : '/' + value;
    const values = objects();
    values[0] = `<< /Type /Catalog /Pages 2 0 R /Names << ${token('EmbeddedFiles')} << /Names [(payload) 6 0 R] >> >> >>`;
    values.push(`<< /F (payload.txt) ${token('EF')} << /F 7 0 R >> >>`, '<< /Length 7 >>\nstream\npayload\nendstream');
    expect(() => check(pdf(values))).toThrow('active-or-unsupported-pdf-object');
    values[0] = '<< /Type /Catalog /Pages 2 0 R >>';
    expect(() => check(pdf(values))).toThrow('active-or-unsupported-pdf-object');
  });
  it.each(['/Type /Filespec', '/Type /EmbeddedFile', '/AF []'])('rejects structural attachment markers: %s', entry => {
    const values = objects(); values.push(`<< ${entry} >>`);
    expect(() => check(pdf(values))).toThrow('active-or-unsupported-pdf-object');
  });
  it.each(['/Filter /MadeUp', '/Filter /Crypt', '/Filter [/FlateDecode /DCTDecode]'])('refuses unsupported stream encoding: %s', entry => {
    expect(() => check(pdf(objects(Buffer.alloc(0), entry)))).toThrow('unsupported-pdf-stream-filter');
  });
  it.each(['/F (external.bin)', '/#46 (external.bin)', '/FFilter /FlateDecode', '/FDecodeParms << >>'])('refuses external stream configuration: %s', entry => {
    expect(() => check(pdf(objects(Buffer.alloc(0), entry)))).toThrow('external-pdf-stream-refused');
  });
  it('counts real page nodes and checks exact structural geometry keys', () => {
    const values = objects(Buffer.from('% /Type /Page /MediaBox [0 0 612 792]\n'));
    expect(() => check(pdf(values))).not.toThrow(); expect(() => check(pdf(values), 2)).toThrow('pdf-page-count');
    values[1] = values[1]!.replace('/Count 1', '/Count 2');
    expect(() => check(pdf(values))).toThrow('pdf-page-tree-count');
    values[1] = values[1]!.replace('/Count 2', '/Count 1');
    values[2] = values[2]!.replace('/MediaBox', '/MediaBoxExtra');
    expect(() => check(pdf(values))).toThrow('pdf-letter-page-required');
    values[2] = values[2]!.replace('/Type /Page ', '/Type /PageExtra ');
    expect(() => check(pdf(values))).toThrow('invalid-pdf-page-node');
  });
  it('refuses malformed cross-reference offsets and unsupported generations', () => {
    const content = pdf(objects()).toString('latin1');
    expect(() => check(Buffer.from(content.replace('0000000009 00000 n', '0000000010 00000 n'), 'latin1'))).toThrow('pdf-xref-offset');
    expect(() => check(Buffer.from(content.replace('0000000009 00000 n', '0000000009 00001 n'), 'latin1'))).toThrow('unsupported-pdf-free-or-generation');
  });
});
