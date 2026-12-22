import { describe, expect, it } from 'vitest';
import { parseArgs } from './workflow';
import { parseManifest } from './archive';
const base = ['prepare', '--work', '/work', '--approval', '/approval.json', '--digest', 'a'.repeat(64), '--select', 'item:square', '--font-face', 'Arial', '--editor-sha', 'e5c23fea3afbaca3077632a70ce76536dc58b2fe', '--backend', 'metal', '--editor-url', 'http://127.0.0.1:5193', '--out', '/new'];
const replace = (flag: string, value: string) => base.map((part, i) => base[i - 1] === flag ? value : part);
describe('feature project closed pilot grammar', () => {
  it('admits an explicit one-target local pilot', () => expect(parseArgs(base)).toMatchObject({ command: 'prepare', select: 'item:square', face: 'Arial' }));
  it.each(['../item:square', 'x/y:square', 'a\\b:square', '__proto__:square', 'x:square,y:square', 'x:portrait', 'a'.repeat(49) + ':square'])('refuses unsafe or expanded selection %s', value => expect(() => parseArgs(replace('--select', value))).toThrow());
  it.each(['https://127.0.0.1:5193', 'http://example.com:5193', 'http://127.0.0.1:5193/a', 'http://user@127.0.0.1:5193', 'http://127.0.0.1:5193/?token=a'])('refuses an unbounded editor origin %s', value => expect(() => parseArgs(replace('--editor-url', value))).toThrow());
  it.each(['Arial Bold', 'Mergeabcdef', 'sans-serif'])('refuses unqualified face %s', face => expect(() => parseArgs(replace('--font-face', face))).toThrow());
  it('admits the explicit landscape template', () => expect(parseArgs(replace('--select', 'item:landscape')).select).toBe('item:landscape'));
  it('refuses a different editor revision or arbitrary renderer', () => {
    expect(() => parseArgs(replace('--editor-sha', '0'.repeat(40)))).toThrow();
    expect(() => parseArgs(replace('--backend', 'auto'))).toThrow();
  });
  it('requires a retained digest', () => expect(() => parseArgs(replace('--digest', ''))).toThrow());
  it('refuses unknown, duplicate and incomplete arguments', () => {
    expect(() => parseArgs([...base, '--out', '/other'])).toThrow();
    expect(() => parseArgs([...base, '--publish', 'true'])).toThrow();
    expect(() => parseArgs(base.slice(0, -1))).toThrow();
  });
});

describe('archive', () => {
  const bytes = (text: string) => new TextEncoder().encode(text);
  describe('closed generated manifest parsing', () => {
    it('accepts canonical native JSON before comparison with a reconstructed document', () => {
      expect(parseManifest(bytes(JSON.stringify({ version: 2, layers: [] }, null, 2)))).toEqual({ version: 2, layers: [] });
    });
    it.each(['{"version":1,"version":2}', '{"version":1,"\\u0076ersion":2}', 'null', '[]'])('refuses ambiguous or non-object JSON', value => {
      expect(() => parseManifest(bytes(value))).toThrow();
    });
    it('rejects malformed UTF-8 and oversized JSON', () => {
      expect(() => parseManifest(new Uint8Array([0xff]))).toThrow();
      expect(() => parseManifest(new Uint8Array(1024 ** 2 + 1))).toThrow('cap');
    });
  });
});
