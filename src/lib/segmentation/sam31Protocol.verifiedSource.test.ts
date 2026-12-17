import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { SAM31_VERSION, parseSam31Request, type Sam31Source } from './sam31Protocol';

function makeSource(width: number, height: number, seed: number): Sam31Source {
  const bytes = Buffer.alloc(width * height * 4); for (let i = 0; i < bytes.length; i += 1) bytes[i] = (i * 31 + seed) & 255;
  return { width, height, rgbaBase64: bytes.toString('base64'), sha256: createHash('sha256').update(bytes).digest('hex') };
}
function rng(seed: number): () => number { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 2 ** 32; }; }
function req(source: unknown, id = 'r1') { return { version: SAM31_VERSION, requestId: id, source, mode: 'text', text: 'cat' }; }

describe('parseSam31Request verifiedSource', () => {
  it('matches main on 2,000 generated requests, with and without a verified source', () => {
    const rand = rng(7); const verified = makeSource(3, 2, 1); const other = makeSource(3, 2, 2);
    let accepted = 0, sameCount = 0;
    for (let i = 0; i < 2000; i += 1) {
      const base = rand() < 0.5 ? verified : other; const src: Record<string, unknown> = { ...base };
      const kind = Math.floor(rand() * 7);
      if (kind === 1) src.rgbaBase64 = (src.rgbaBase64 as string).replace(/.$/, '='); // bad padding position
      if (kind === 2) src.rgbaBase64 = '!' + (src.rgbaBase64 as string).slice(1); // bad alphabet
      if (kind === 3) src.rgbaBase64 = (src.rgbaBase64 as string).slice(4); // bad length
      if (kind === 4) src.sha256 = 'g'.repeat(64);
      if (kind === 5) src.width = 2; // bad dims
      if (kind === 6) src.sha256 = createHash('sha256').update(String(i)).digest('hex');
      const without = parseSam31Request(req(src));
      const withVerified = parseSam31Request(req(src), { verifiedSource: verified });
      expect(withVerified).toEqual(without);
      if (without) accepted += 1;
      if (src.rgbaBase64 === verified.rgbaBase64 && src.sha256 === verified.sha256) sameCount += 1;
    }
    expect(accepted).toBeGreaterThan(400); expect(sameCount).toBeGreaterThan(100);
  });
  it('a same-length different string, other sha, or changed dims take the full path and reject as before', () => {
    const verified = makeSource(2, 2, 1);
    const bad = { ...verified, rgbaBase64: '!' + verified.rgbaBase64.slice(1) };
    expect(parseSam31Request(req(bad), { verifiedSource: verified })).toBeNull();
    expect(parseSam31Request(req({ ...verified, width: 4, height: 1 }), { verifiedSource: verified })).not.toBeNull(); // valid on its own
    expect(parseSam31Request(req({ ...verified, width: 1, height: 1 }), { verifiedSource: verified })).toBeNull();
    expect(parseSam31Request(req({ ...verified, sha256: 'a'.repeat(64) }), { verifiedSource: verified })).not.toBeNull(); // sha format only, as on main
  });
});
