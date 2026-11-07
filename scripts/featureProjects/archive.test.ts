import { describe, expect, it } from 'vitest';
import { parseManifest } from './archive';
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
