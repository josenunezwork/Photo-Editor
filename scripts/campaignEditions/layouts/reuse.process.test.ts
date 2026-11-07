import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openLayouts } from './index';
import { CAPS } from './policy';
import { sha256 } from '../../graphicsPack/contract';
import { cellKey, type ProducerIdentity } from '../core/renderIdentity';
import type { EditionContext, Promotion, RenderedChannel } from '../types';
import type { ChannelEvidence } from '../core/contract';

const catalog = process.env.CAMPAIGN_REUSE_CATALOG;
describe.skipIf(!catalog)('real native planned cells', () => {
  let font: Buffer, photo: Buffer, row: Promotion, original: RenderedChannel;
  const context: EditionContext = { brand: { name: 'Studio Goods', accent: '#28544c', priceLabel: 'Price' }, font: Buffer.alloc(0) };
  beforeAll(async () => {
    const report = JSON.parse(await readFile(join(catalog!, 'report.json'), 'utf8')) as { rows: { row: number; id: string; sku: string; fields: { product: string; price: string }; status: string; photos: { name: string; sha256: string }[]; outputSha256: string }[] };
    const selected = report.rows.find(r => r.status === 'ready')!;
    font = await readFile(join(catalog!, 'evidence/batch/font.ttf')); photo = await readFile(join(catalog!, 'evidence/photos', selected.photos[0]!.name));
    context.font = font; row = { row: selected.row, id: selected.id, sku: selected.sku, product: selected.fields.product, price: selected.fields.price, photoSha256: sha256(photo), cardSha256: selected.outputSha256 };
    const session = await openLayouts(context); try { original = await session.render('square', row, photo); } finally { await session.close(); }
  }, 30000);
  afterAll(() => { context.font = Buffer.alloc(0); });
  it('returns exact native bytes and current boxes without painting or encoding a channel, then enforces one-use consumption', async () => {
    const session = await openLayouts(context);
    try {
      const cell = await session.planCell('square', row, photo), result = await cell.reuse(original.bytes, original);
      expect(result).toEqual(original); expect(session.counters()).toMatchObject({ attempts: 1, paints: 0, encodes: 0, reused: 1, outputBytes: original.bytes.length });
      expect(session.counters().work).toBeGreaterThan(0); await expect(cell.reuse(original.bytes, original)).rejects.toThrow('consumed');
    } finally { await session.close(); }
  });
  it('excludes row/card audit metadata while binding real display, photo, design and font inputs', async () => {
    const session = await openLayouts(context);
    try {
      const cell = await session.planCell('square', row, photo), first = cell.input; cell.discard();
      const moved = await session.planCell('square', { ...row, row: 99, cardSha256: 'a'.repeat(64) } as Promotion, photo);
      expect(moved.input).toEqual(first); moved.discard();
      for (const field of ['id', 'price', 'product', 'sku'] as const) {
        const changed = await session.planCell('square', { ...row, [field]: row[field] + 'A' }, photo);
        expect(changed.input).not.toEqual(first); changed.discard();
      }
      expect(first.fontSha256).toBe(sha256(font)); expect(first.photoSha256).toBe(sha256(photo));
      const recipe = JSON.parse(first.recipe) as { design: unknown; photo: unknown; fit: unknown; layoutCaps: unknown };
      expect(recipe.design).toBeTruthy(); expect(recipe.photo).toBeTruthy(); expect(recipe.fit).toBeTruthy(); expect(recipe.layoutCaps).toEqual(CAPS);
      // The serialized key must independently bind every top-level pixel component.
      const producer = { version: 1, installation: { fingerprint: 'a' }, native: session.identity, fontSha256: first.fontSha256 } as ProducerIdentity;
      const key = cellKey(producer, first);
      for (const field of ['id', 'channel', 'fontSha256', 'photoSha256', 'recipe'] as const) expect(cellKey(producer, { ...first, [field]: 'different' } as typeof first)).not.toBe(key);
      for (const field of ['brand', 'product', 'price', 'priceLabel', 'sku'] as const) expect(cellKey(producer, { ...first, values: { ...first.values, [field]: 'different' } })).not.toBe(key);
    } finally { await session.close(); }
  }, 30000);
  it.each(['attempts', 'work', 'outputBytes'] as const)('charges the same %s cap for a fresh render followed by a hit', async cap => {
    const session = await openLayouts(context), saved = CAPS[cap];
    try {
      await session.render('square', row, photo);
      Object.assign(CAPS, { [cap]: session.counters()[cap] });
      if (cap === 'outputBytes') {
        const planned = await session.planCell('square', row, photo);
        await expect(planned.reuse(original.bytes, original)).rejects.toThrow('output byte cap');
      } else await expect(session.planCell('square', row, photo)).rejects.toThrow(cap === 'attempts' ? 'attempt cap' : 'work cap');
      expect(session.counters().reused).toBe(0);
    } finally { Object.assign(CAPS, { [cap]: saved }); await session.close(); }
  });
  it('refuses stale geometry, corrupt PNGs, mutated photos and unsupported literals', async () => {
    const session = await openLayouts(context);
    try {
      const cell = await session.planCell('square', row, photo);
      await expect(cell.reuse(original.bytes, { ...original, photoBox: { ...original.photoBox, x: 0 } })).rejects.toThrow('geometry');
      const second = await session.planCell('square', row, photo), corrupt = Buffer.from(original.bytes); corrupt[50] = corrupt[50]! ^ 1;
      await expect(second.reuse(corrupt, original)).rejects.toThrow();
      const changed = Buffer.from(photo); changed[50] = changed[50]! ^ 1;
      await expect(session.planCell('square', row, changed)).rejects.toThrow('SHA-256');
      await expect(session.planCell('square', { ...row, price: 'P'.repeat(100) }, photo)).rejects.toThrow('literal');
    } finally { await session.close(); }
  });
  it('retains only the latest validated source within each session and clears it on error and close', async () => {
    const report = JSON.parse(await readFile(join(catalog!, 'report.json'), 'utf8')) as { rows: { status: string; photos: { name: string }[] }[] };
    const another = report.rows.find(r => r.status === 'ready' && r.photos[0]!.name !== report.rows.find(x => x.status === 'ready')!.photos[0]!.name)!;
    const secondPhoto = await readFile(join(catalog!, 'evidence/photos', another.photos[0]!.name));
    const secondRow = { ...row, photoSha256: sha256(secondPhoto) };
    const source = await openLayouts(context), session = await openLayouts(context), other = await openLayouts(context, { sourceMemoBytes: 1 });
    try {
      const secondOutput = await source.render('square', secondRow, secondPhoto);
      for (const [bytes, current, result] of [[photo, row, original], [photo, row, original], [secondPhoto, secondRow, secondOutput], [photo, row, original]] as const) {
        await (await session.planCell('square', current, bytes)).reuse(result.bytes, result);
      }
      expect(session.counters()).toMatchObject({ oracleSourceDecodes: 3, validatedSourceMemoReuses: 1, sourceMemoEntries: 1 });
      expect(session.counters().peakSourceMemoBytes).toBeLessThanOrEqual(32 * 1024 ** 2);
      await (await other.planCell('square', row, photo)).reuse(original.bytes, original);
      await (await other.planCell('square', row, photo)).reuse(original.bytes, original);
      expect(other.counters()).toMatchObject({ oracleSourceDecodes: 2, validatedSourceMemoReuses: 0, sourceMemoEntries: 0 });
      const changed = Buffer.from(photo); changed[50] ^= 1;
      await expect(session.planCell('square', row, changed)).rejects.toThrow('SHA-256');
      expect(session.counters()).toMatchObject({ sourceMemoEntries: 0, sourceMemoBytes: 0 });
    } finally { await source.close(); await session.close(); await other.close(); }
    expect(session.counters()).toMatchObject({ sourceMemoEntries: 0, sourceMemoBytes: 0 });
  }, 30000);
  it('uses only its own validated capsule for an exact current cell', async () => {
    const a = await openLayouts(context), b = await openLayouts(context);
    const file: ChannelEvidence = { kind: 'channel', channel: 'square', path: `square/${row.id}.png`, rowId: row.id,
      sha256: sha256(original.bytes), bytes: original.bytes.length, photoBox: original.photoBox, textBoxes: original.textBoxes };
    try {
      const first = await a.planCell('square', row, photo), second = await b.planCell('square', row, photo);
      first.capsule.admit(original.bytes, file);
      await expect(second.reuse(original.bytes, original, file)).rejects.toThrow('capsule');
      await expect(first.reuse(original.bytes, original, { ...file, rowId: 'foreign' })).rejects.toThrow('cell mismatch');
      first.capsule.close();
    } finally { await a.close(); await b.close(); }
  }, 30000);
});
