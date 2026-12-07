import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeSource } from '../graphicsPack/decode';
import { hash } from './identity';
import type { Manifest } from './report';

// CATALOGUE_TEST_LOAD_SCALE stretches every timeout when the machine is busy (default 1).
const loadScale = Number(process.env.CATALOGUE_TEST_LOAD_SCALE ?? 1);
const execute = promisify(execFile), fixtures = resolve('scripts/catalogue/fixtures');
const read = async (root: string): Promise<Manifest> => JSON.parse(await readFile(join(root, 'manifest.json'), 'utf8')) as Manifest;
async function cli(root: string, args: string[] = [], spec = join(fixtures, 'shop-presentation.json'), listings = join(fixtures, 'listings.json'), assets = fixtures, timeout = 55_000 * loadScale) {
  return execute(process.execPath, ['node_modules/vite-node/vite-node.mjs', 'scripts/catalogue/cli.ts', '--listings', listings, '--assets', assets,
    '--spec', spec, '--out', root, '--local-only', '--on-error', 'report-and-continue', ...args], { timeout, maxBuffer: 2 * 1024 ** 2 });
}

it.each(['marketplace-cpu', 'editor'])('publishes a proportional mark receipt for every %s size and holds the two minimum-size conflicts', async separation => {
  const base = await mkdtemp(join(tmpdir(), 'catalogue-relative-mark-'));
  try {
    const assets = join(base, 'assets'), specFile = join(base, 'spec.json'), listings = join(base, 'listings.json');
    const out = join(base, 'out'), unmarkedOut = join(base, 'unmarked');
    await mkdir(assets);
    const width = 251, height = 221, data = new Uint8Array(width * height * 4);
    for (let y = 37; y < 185; y++) for (let x = 99; x < 151; x++) data.set([25, 55, 90, 255], (y * width + x) * 4);
    await writeFile(join(assets, 'product.png'), encodeRgba8Png({ width, height, data }));
    for (let y = 15; y < 205; y++) for (let x = 28; x < 222; x++) data.set([25, 55, 90, 255], (y * width + x) * 4);
    await writeFile(join(assets, 'adjacent.png'), encodeRgba8Png({ width, height, data }));
    const logo = await readFile(join(fixtures, 'shop-mark.png'));
    await writeFile(join(base, 'shop-mark.png'), logo);
    await writeFile(listings, JSON.stringify({ listings: [{ id: 'product', title: 'Product', images: [
      { path: 'product.png' }, { path: 'adjacent.png' },
    ] }] }));
    const spec = {
      version: 1, background: '#ffffff', format: 'png', quality: 95, filename: '{sku}-{size}.{ext}',
      sizes: [{ name: 'hero', width, height }, { name: 'thumb', width: 125, height: 111 }, { name: 'mini', width: 31, height: 39 }],
      framing: { rule: 'centre', margin: 0.04 }, mark: { file: 'shop-mark.png', anchor: 'bottom-right', opacity: 75,
        mode: 'relative', widthFraction: 0.2, insetFraction: 0.04, minHeightPx: 10 },
      blockingQc: [], stages: { separation, tone: 'none' },
    };
    await writeFile(specFile, JSON.stringify(spec));
    await cli(out, [], specFile, listings, assets);
    await writeFile(specFile, JSON.stringify({ ...spec, mark: null }));
    await cli(unmarkedOut, [], specFile, listings, assets);
    const [row, adjacent] = (await read(out)).rows;
    const [unmarked, unmarkedAdjacent] = (await read(unmarkedOut)).rows;
    expect(row).toMatchObject({ status: 'held', approvedForRelease: false });
    expect(row!.outputs.map(output => output.size)).toEqual(['hero', 'thumb', 'mini']);
    const markReviews = row!.exceptions.filter(entry => entry.stage === 'mark');
    expect(markReviews.map(entry => entry.reason)).toEqual(['minimum-height-applied', 'placement-out-of-bounds']);
    expect(adjacent!.exceptions.filter(entry => entry.stage === 'mark').map(entry => entry.reason))
      .toEqual(['mark-clearance', 'mark-clearance', 'placement-out-of-bounds']);
    expect(adjacent!.outputs.map(output => output.sha256)).toEqual(unmarkedAdjacent!.outputs.map(output => output.sha256));
    const boxes = [{ x: 198, y: 199, width: 44, height: 13 }, { x: 86, y: 97, width: 35, height: 10 }, null] as const;
    for (const [index, output] of row!.outputs.entries()) {
      const placement = boxes[index]!;
      const source = unmarked!.outputs.find(item => item.size === output.size)!;
      expect(output.evidence).toMatchObject({
        markPolicy: { mode: 'relative', artworkSha256: hash(logo), minHeightPx: 10, widthFraction: 0.2, insetFraction: 0.04,
          placement, applied: placement !== null, reviewReason: markReviews[index - 1]?.reason ?? null },
        ...(placement ? { mark: { mark: { placement, visibleChangedPixels: expect.any(Number) } } } : {}),
      });
      if (!placement) {
        expect(output.sha256).toBe(source.sha256);
        continue;
      }
      const before = await decodeSource(await readFile(join(unmarkedOut, source.path)));
      const after = await decodeSource(await readFile(join(out, output.path)));
      let stampedPixels = 0, exteriorWrites = 0, productWrites = 0;
      for (let y = 0; y < before.height; y++) for (let x = 0; x < before.width; x++) {
        const p = (y * before.width + x) * 4;
        if (after.data.subarray(p, p + 4).every((channel, i) => channel === before.data[p + i])) continue;
        stampedPixels++;
        if (x < placement.x || x >= placement.x + placement.width || y < placement.y || y >= placement.y + placement.height) exteriorWrites++;
        if (before.data[p]! < 100 && before.data[p + 1]! < 100) productWrites++;
      }
      expect(stampedPixels).toBeGreaterThan(0);
      expect([exteriorWrites, productWrites]).toEqual([0, 0]);
    }
  } finally {
    await rm(base, { recursive: true, force: true });
  }
}, 120_000 * loadScale);

