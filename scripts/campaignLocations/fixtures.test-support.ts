import { mkdir, mkdtemp, realpath, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encode } from '../catalogCards/compose';
import { outputIdentity } from '../graphicsPack/files';
import { createZip } from '../campaignEditions/core/archive';
import { json, digest, sha256, SIZES, release, parsePlan, source as parseSource, type SourceRecord, type Plan } from '../campaignEditions/core/contract';
import { proof, seal } from '../campaignEditions/core/proof';
import { verifyRelease } from '../campaignEditions/core/verified';
import type { ChannelId } from '../campaignEditions/types';

const pngs = new Map<string, Buffer>();
function png(channel: ChannelId, tone: number): Buffer {
  const key = channel + tone;
  if (!pngs.has(key)) {
    const size = SIZES[channel], bytes = Buffer.alloc(size.width * size.height * 4, 255);
    for (let offset = 0; offset < bytes.length; offset += 4) bytes[offset] = tone;
    pngs.set(key, encode(size.width, size.height, bytes));
  }
  return pngs.get(key)!;
}
/** Synthetic released evidence exercises the real fixed verifier without importing a renderer. */
export async function fixture() {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'locations-'));
  const dir = join(root, 'release');
  await mkdir(join(dir, 'private'), { recursive: true });
  for (const channel of ['square', 'story', 'banner']) await mkdir(join(dir, 'public', channel), { recursive: true });
  const names = ['offer-a', 'offer-b', 'partial', 'held', '<unsafe-held>'];
  const source: SourceRecord = parseSource({ version: 1, catalog: '/unavailable-catalog', catalogApproval: 'a'.repeat(64), catalogPlanSha256: 'b'.repeat(64),
    treeSha256: 'c'.repeat(64), fontSha256: 'd'.repeat(64), productField: 'product', priceField: 'price',
    rows: names.map((id, index) => ({ row: index + 1, id, sku: 'SAME', product: 'Literal <Product> & "label"', price: index === 0 ? '0009.50' : '$19.75',
      photoSha256: 'e'.repeat(64), cardSha256: 'f'.repeat(64), upstreamReasons: index >= 3 ? ['raw-private-diagnostic'] : [], photo: 'test.png' })) });
  const plan: Plan = { version: 1, request: { catalog: source.catalog, brand: { name: 'Fixture', accent: '#28544c', priceLabel: 'Price' },
    productField: 'product', priceField: 'price', allowHeld: true }, sourceSha256: digest(source), rows: [], files: [], pages: [] };
  for (const row of source.rows) {
    const cells = (['square', 'story', 'banner', 'line-sheet'] as const).map(target => {
      const held = row.row >= 4 || target === 'line-sheet' || row.id === 'partial' && target === 'story';
      return held ? { target, status: 'held' as const, reason: row.row >= 4 ? 'raw-private-diagnostic' : 'fixture-hold' } : { target, status: 'ready' as const };
    });
    plan.rows.push({ row: row.row, id: row.id, sku: row.sku, product: row.product, price: row.price,
      cells, status: row.row >= 4 ? 'held' : 'partial', reasons: cells.filter(cell => cell.status === 'held').map(cell => `${cell.target}: ${cell.reason}`) });
    for (const cell of cells) if (cell.status === 'ready') {
      const bytes = png(cell.target, 80 + row.row * 30), path = `${cell.target}/${row.id}.png`;
      plan.files.push({ path, kind: 'channel', channel: cell.target, rowId: row.id, bytes: bytes.length, sha256: sha256(bytes),
        photoBox: { x: 0, y: 0, width: 1, height: 1 }, textBoxes: Object.fromEntries(['brand', 'product', 'price', 'sku'].map(key => [key, { x: 0, y: 0, width: 1, height: 1 }])) });
      await writeFile(join(dir, 'public', path), bytes);
    }
  }
  const validated = parsePlan(plan, source);
  const approval = seal(validated, source);
  for (const [name, value] of [['source', source], ['plan', validated], ['approval', approval]] as const) await writeFile(join(dir, 'private', `${name}.json`), json(value));
  await writeFile(join(dir, 'proof.html'), proof(validated, source));
  await writeFile(join(dir, 'manifest.json'), json(release(validated, source, approval.approval)));
  const zip = await createZip(await outputIdentity(dir), validated.files);
  await writeFile(join(dir, 'COMPLETE.json'), json({ version: 1, kind: 'campaign-release', approval: approval.approval, zip }));
  await verifyRelease(dir);
  const map = join(root, 'map.csv');
  await writeFile(map, 'location,promotion_id\nnorth,offer-a\nsouth,offer-b\nshared,offer-a\nnorth,partial\nnorth,held\nheld-only,held\n');
  return { root, release: dir, releaseApproval: approval.approval, map, plan: join(root, 'plan'), delivery: join(root, 'delivery') };
}
