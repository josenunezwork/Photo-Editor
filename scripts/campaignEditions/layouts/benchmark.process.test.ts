import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PNG } from 'pngjs';
import type { ChannelId, Promotion } from '../types';
import { verify } from '../../catalogCards/workflow';
import { sha256 } from '../../graphicsPack/contract';
import { openLayouts } from './index';
import type { PhotoCacheStats } from './photo';

const outputRoot = process.env.CAMPAIGN_LAYOUT_PERF;
const catalog = process.env.CAMPAIGN_LAYOUT_CATALOG;
const fontPath = process.env.CAMPAIGN_LAYOUT_FONT;
const frozenModule = process.env.CAMPAIGN_LAYOUT_FROZEN_MODULE;
const channels: ChannelId[] = ['square', 'story', 'banner'];
interface Row { row: number; id: string; sku: string; status: string; fields: { product: string; price: string };
  photos: { name: string; sha256: string }[]; outputSha256: string }
type Renderer = Awaited<ReturnType<typeof openLayouts>>;
type Factory = (context: Parameters<typeof openLayouts>[0]) => Promise<Omit<Renderer, 'photoCacheStats'> & {
  photoCacheStats?: () => PhotoCacheStats;
}>;

describe.skipIf(!outputRoot || !catalog || !fontPath || !frozenModule)('retained native layout throughput', () => {
  it('compares frozen, cache-disabled and cached sessions with 60 offers from 24 exact originals', async () => {
    expect(process.versions.node.split('.')[0]).toBe('24');
    expect(isAbsolute(outputRoot!)).toBe(true);
    expect(relative(process.cwd(), outputRoot!).startsWith('..')).toBe(true);
    await mkdir(outputRoot!, { recursive: false });
    await verify(catalog!);
    const report = JSON.parse(await readFile(join(catalog!, 'report.json'), 'utf8')) as { rows: Row[] };
    const originals = report.rows.filter(row => /^sku-\d{3}$/u.test(row.id) && row.status === 'ready').slice(0, 24);
    expect(originals.length).toBe(24);
    expect(new Set(originals.map(row => row.photos[0]!.sha256)).size).toBe(24);
    const font = await readFile(fontPath!);
    const context = { font, brand: { name: 'Harbor & Field', accent: '#54766A', priceLabel: 'Price' } };
    // First visit every source, repeat half adjacently, then revisit all in reverse order.
    const order = originals.flatMap((_, i) => i < 12 ? [i, i] : [i]);
    order.push(...originals.map((_, i) => originals.length - 1 - i));
    const visits = new Map<number, number>();
    const workload = order.map((index, i) => {
      const row = originals[index]!, visit = visits.get(index) ?? 0; visits.set(index, visit + 1);
      const promotion: Promotion = { row: i + 1, id: `perf-${i + 1}`, sku: row.sku, product: row.fields.product,
        price: visit === 0 ? row.fields.price : `$${(31 + index + visit / 10).toFixed(2)}`,
        photoSha256: row.photos[0]!.sha256, cardSha256: row.outputSha256 };
      return { promotion, original: row.id, photo: row.photos[0]!.name, visit };
    });
    const frozen = await import(/* @vite-ignore */ frozenModule!) as { openLayouts: Factory };
    const factories: [string, Factory][] = [
      ['frozen', frozen.openLayouts], ['disabled', value => openLayouts(value, { photoCache: { entries: 0 } })], ['cached', openLayouts],
    ];
    const receipts = [];
    for (const [arm, factory] of factories) {
      await mkdir(join(outputRoot!, arm));
      const start = performance.now(), engine = await factory(context), renders = [];
      let peakRss = process.memoryUsage().rss;
      try {
        for (const [i, item] of workload.entries()) {
          const photo = await readFile(join(catalog!, 'evidence/photos', item.photo));
          for (const channel of channels) {
            const before = performance.now(), result = await engine.render(channel, item.promotion, photo);
            const elapsedMs = performance.now() - before, name = `${String(i + 1).padStart(2, '0')}-${channel}.png`;
            await writeFile(join(outputRoot!, arm, name), result.bytes);
            renders.push({ name, channel, original: item.original, visit: item.visit, elapsedMs,
              bytes: result.bytes.length, sha256: sha256(result.bytes), photoBox: result.photoBox, textBoxes: result.textBoxes });
            peakRss = Math.max(peakRss, process.memoryUsage().rss);
          }
        }
      } finally { await engine.close(); }
      const elapsedMs = performance.now() - start;
      const receipt = { arm, elapsedMs, graphicsPerSecond: renders.length / (elapsedMs / 1000), peakRss,
        cacheAfterClose: engine.photoCacheStats?.(), renders };
      receipts.push(receipt);
      await writeFile(join(outputRoot!, `${arm}.json`), JSON.stringify(receipt, null, 2) + '\n');
      console.log(JSON.stringify({ arm, elapsedMs, graphicsPerSecond: receipt.graphicsPerSecond, cache: receipt.cacheAfterClose }));
    }
    let comparisons = 0;
    for (const result of receipts[0]!.renders) {
      const baseline = await readFile(join(outputRoot!, 'frozen', result.name)), expected = PNG.sync.read(baseline);
      for (const arm of receipts.slice(1)) {
        const bytes = await readFile(join(outputRoot!, arm.arm, result.name));
        expect(bytes.equals(baseline), `${arm.arm}/${result.name}`).toBe(true);
        const decoded = PNG.sync.read(bytes);
        expect(decoded.data.equals(expected.data)).toBe(true);
        const proof = arm.renders.find(render => render.name === result.name)!;
        expect(proof.photoBox).toEqual(result.photoBox); expect(proof.textBoxes).toEqual(result.textBoxes);
        comparisons++;
      }
    }
    expect(receipts[2]!.cacheAfterClose).toMatchObject({ hits: 108, misses: 72, entries: 0, bytes: 0, evictions: 0 });
    const summary = { node: process.version, catalog, fontSha256: sha256(font), workload,
      sourceInstances: workload.length, uniqueOriginals: originals.length, pngsPerArm: 180, exactComparisons: comparisons,
      priorPilot: '180 graphics plus PDF in 145.9s; different scope, not a matched timing comparator',
      arms: receipts.map(({ renders, ...receipt }) => ({ ...receipt,
        firstVisitRenderMs: renders.filter(r => r.visit === 0).reduce((sum, r) => sum + r.elapsedMs, 0),
        repeatedRenderMs: renders.filter(r => r.visit > 0).reduce((sum, r) => sum + r.elapsedMs, 0) })) };
    await writeFile(join(outputRoot!, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
  }, 600_000);
});
