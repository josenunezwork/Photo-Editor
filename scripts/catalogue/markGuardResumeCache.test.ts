import { describe, expect, it } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { createPrepareMarkGuard, type PrepareMarkGuardCache } from './prepareMarkGuard';

// Three products sharing one corner badge (so the set learns it), plus a clean photo with no badge.
function photo(variant: number, badge = true) {
  const width = 1000, height = 1000;
  const data = new Uint8Array(width * height * 4).fill(252);
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  const paint = (x0: number, y0: number, w: number, h: number, rgb: readonly number[]) => {
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) data.set(rgb, (y * width + x) * 4);
  };
  paint(240 - variant * 40, 120 + variant * 35, 480 + variant * 50, 550 - variant * 40, [36, 70, 115, 255]);
  if (badge) {
    paint(840, 920, 120, 40, [28, 40, 62, 255]);
    for (let glyph = 0; glyph < 5; glyph++) paint(852 + glyph * 20, 926, 12, 28, [250, 250, 250, 255]);
  }
  return encodeRgba8Png({ width, height, data });
}

function memoryCache() {
  const files = new Map<string, string>();
  const calls = { reads: 0, writes: 0 };
  const cache: PrepareMarkGuardCache = {
    read: async name => { calls.reads++; return files.get(name) ?? null; },
    write: async (name, text) => { calls.writes++; files.set(name, text); },
  };
  return { files, calls, cache };
}

async function learned(cache: PrepareMarkGuardCache | undefined, decoded: { count: number }) {
  const guard = createPrepareMarkGuard(3, cache);
  const sources = [photo(0), photo(1), photo(2)];
  await guard.learn((async function* () { for (const bytes of sources) { decoded.count++; yield bytes; } })(), ['a', 'b', 'c']);
  return guard;
}

describe('mark guard resume cache', () => {
  it('a resume restores the learned set without decoding and answers exactly as a fresh guard', async () => {
    const { files, cache } = memoryCache();
    const firstDecoded = { count: 0 }, secondDecoded = { count: 0 }, plainDecoded = { count: 0 };
    const first = await learned(cache, firstDecoded);
    const clean = photo(1, false), marked = photo(0);
    const firstClean = await first.cleanSource(clean), firstMarked = await first.cleanSource(marked);
    await first.close();
    expect(firstDecoded.count).toBe(3);
    expect([...files.keys()].filter(name => name.startsWith('set-'))).toHaveLength(1);
    // Only the "nothing to clean" answer is stored; the marked photo is checked again on resume.
    expect([...files.keys()].filter(name => name.startsWith('source-'))).toHaveLength(1);

    const second = await learned(cache, secondDecoded);
    expect(secondDecoded.count).toBe(0);
    const resumedClean = await second.cleanSource(clean), resumedMarked = await second.cleanSource(marked);
    await second.close();
    const plain = await learned(undefined, plainDecoded);
    const plainMarked = await plain.cleanSource(marked);
    await plain.close();

    expect(firstClean).toEqual({ bytes: null, cleanedSha256: null, finding: null, findings: [] });
    expect(resumedClean).toEqual(firstClean);
    expect(firstMarked.finding).not.toBeNull();
    expect(resumedMarked.finding).toEqual(firstMarked.finding);
    expect(resumedMarked.cleanedSha256).toBe(firstMarked.cleanedSha256);
    expect(plainMarked.cleanedSha256).toBe(firstMarked.cleanedSha256);
  }, 120_000);

  it('a different set of sources misses the stored set', async () => {
    const { cache } = memoryCache();
    await (await learned(cache, { count: 0 })).close();
    const guard = createPrepareMarkGuard(3, cache);
    const decoded = { count: 0 };
    await guard.learn((async function* () { for (const v of [0, 1, 2]) { decoded.count++; yield photo(v); } })(), ['a', 'b', 'd']);
    await guard.close();
    expect(decoded.count).toBe(3);
  }, 120_000);
});
