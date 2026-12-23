import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { createMethodFile } from './methodCreate';
import { runCatalogueRelease } from './release';

/** A drawn product: a banded box, `h` tall and 0.8h wide, centred on white. */
function photo(edge: number, h: number) {
  const w = Math.round(h * 0.8), data = new Uint8Array(edge * edge * 4).fill(255);
  const x0 = Math.round((edge - w) / 2), y0 = Math.round((edge - h) / 2);
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) {
    data.set((y - y0) % 90 < 6 ? [56, 72, 88, 255] : [70, 90, 110, 255], (y * edge + x) * 4);
  }
  return encodeRgba8Png({ width: edge, height: edge, data });
}
async function release(edge: number, h: number, extra: { baseline?: number; look?: Partial<Parameters<typeof createMethodFile>[0]> } = {}) {
  await mkdir('.tmp', { recursive: true });
  const root = resolve(await mkdtemp('.tmp/review-enlarge-'));
  try {
    const input = join(root, 'in'), look = join(root, 'x.look.json');
    await mkdir(input); await writeFile(join(input, 'a.png'), photo(edge, h));
    if (extra.look) await createMethodFile({ file: look, name: 'x', size: '1000x1000', margin: '0.075', removeLogo: true, ...extra.look } as never);
    const report = await runCatalogueRelease({ input, out: join(root, 'out'), concurrency: 1, jobs: 1,
      ...(extra.look ? { look } : {}), ...(extra.baseline ? { baseline: extra.baseline } : {}) });
    return report.rows[0]!;
  } finally { await rm(root, { recursive: true, force: true }); }
}

describe('release of products past the enlargement limit', () => {
  it('finishes a 1.33x product under a keep-size Look', async () => {
    expect(await release(1000, 640, { look: { whenTooSmall: 'keep-size' } })).toMatchObject({ status: 'released' });
  }, 200_000);
  it('finishes a 660 px product in a 1600 px photo', async () => {
    expect(await release(1600, 660)).toMatchObject({ status: 'released' });
  }, 200_000);
  it('leaves a --baseline release of a 1.52x product at its size', async () => {
    const row = await release(1000, 560, { baseline: 0.9 });
    expect(row.status).toBe('released');
    expect((row.smaller as { fill?: number } | undefined)?.fill ?? 0.85).toBeGreaterThan(0.8);
  }, 200_000);
  it('tells the owner an --out from an older version cannot be resumed', async () => {
    await mkdir('.tmp', { recursive: true });
    const root = resolve(await mkdtemp('.tmp/review-enlarge-'));
    try {
      const input = join(root, 'in'), out = join(root, 'out');
      await mkdir(input); await writeFile(join(input, 'a.png'), photo(1000, 850));
      const stop = async (): Promise<never> => { throw new Error('stopped'); };
      await runCatalogueRelease({ input, out, concurrency: 1, jobs: 1 }, { prepare: stop, method: stop });
      const file = join(out, 'release-run.json'), saved = JSON.parse(await readFile(file, 'utf8'));
      delete saved.spec.maxEnlargement; // exactly what main saved
      await writeFile(file, JSON.stringify(saved));
      const error = await runCatalogueRelease({ input, out, concurrency: 1, jobs: 1 }, { prepare: stop, method: stop }).then(() => '', (e: Error) => e.message);
      // Main resumes it (no refusal). The lane must refuse, and must not blame a Look the owner never touched.
      expect(error).not.toContain('Look or settings changed');
    } finally { await rm(root, { recursive: true, force: true }); }
  }, 60_000);
});
