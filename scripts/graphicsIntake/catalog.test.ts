import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { json, type Plan, type Row } from '../catalogCards/contract';
import * as catalogIo from '../catalogCards/io';
import { proof, report, seal } from '../catalogCards/proof';
import * as catalogWorkflow from '../catalogCards/workflow';
import { parseManifest, sha256 } from '../graphicsPack/contract';
import * as packFiles from '../graphicsPack/files';
import { runPack } from '../graphicsPack/pipeline';
import { verifyPack } from '../graphicsPack/verify';
import { catalogSummary, plannedSummary } from './copy';
import { main, parseArgs } from './main';
import { prepare, type Options } from './prepare';

let root: string, run: string, plan: Plan;
const card = (color: number): Buffer => Buffer.from(encodeRgba8Png({ width: 24, height: 16,
  data: Uint8Array.from({ length: 24 * 16 * 4 }, (_, i) => i % 4 === 3 ? 255 : color) }));
const cards = [card(80), card(160)];
const output = (i: number): string => join(run, 'deliverables', plan.rows[i]!.output!);
const options = (name = 'intake', allowHeld = false): Options => ({ mode: 'catalog', root: run,
  out: join(root, name), sizes: ['square=8x8', 'wide=12x6'], approvedSrgbWhite: true, allowHeld });
async function noManifest(name = 'intake'): Promise<void> {
  await expect(lstat(join(root, name, 'manifest.json'))).rejects.toMatchObject({ code: 'ENOENT' });
}
async function records(): Promise<void> {
  await writeFile(join(run, 'evidence/plan.json'), json(plan));
  await writeFile(join(run, 'evidence/READY.json'), json(seal(plan)));
  await writeFile(join(run, 'report.json'), json(report(plan)));
  await writeFile(join(run, 'COMPLETE.json'), json({ version: 1, approval: seal(plan).digest }));
}

// These fixtures isolate the adapter boundary. The qualification CLI exercises the
// real catalog reconstruction; no mocked result is used as end-to-end evidence.
beforeEach(async () => {
  root = await mkdtemp(join(await realpath(tmpdir()), 'catalog-intake-')); run = join(root, 'run');
  for (const directory of ['deliverables', 'evidence/batch', 'evidence/photos', 'evidence/previews']) {
    await mkdir(join(run, directory), { recursive: true });
  }
  const photo = { name: 'AAA.png', bytes: cards[0]!.length, sha256: sha256(cards[0]!) };
  const batch = cards.map((bytes, i) => ({ name: `master-${i}.png`, bytes: bytes.length, sha256: sha256(bytes) }));
  const rows: Row[] = cards.map((bytes, i) => ({ row: i + 1, id: `offer-${i + 1}`, sku: 'AAA', fields: { sku: 'AAA', price: `$${i + 2}` },
    master: batch[i]!.name, masterSha256: batch[i]!.sha256, photos: [photo], status: 'ready', reasons: [], fit: null,
    output: `card-000${i + 1}-offer-${i + 1}.png`, outputSha256: sha256(bytes), pixelSha256: sha256(bytes), preview: null }));
  plan = { ...{ originals: { batch: { root: '1:2', files: batch.map(f => ({ name: f.name, identity: '1:3' })) },
    photos: { root: '1:4', files: [{ name: photo.name, identity: '1:5' }] } } },
    version: 1, engine: 'a'.repeat(64), config: { batch: join(root, 'original-batch'), photos: join(root, 'original-photos'),
    box: { x: 0, y: 0, width: 12, height: 8 }, skuField: 'sku', approvedSrgbWhite: true, allowHeld: false },
    batch, photos: [photo], width: 24, height: 16, rows };
  for (let i = 0; i < cards.length; i++) {
    await writeFile(output(i), cards[i]!); await writeFile(join(run, 'evidence/batch', batch[i]!.name), cards[i]!);
  }
  await writeFile(join(run, 'evidence/photos/AAA.png'), cards[0]!);
  await writeFile(join(run, 'proof.html'), proof(plan, true));
  await records();
  vi.spyOn(catalogWorkflow, 'verify').mockImplementation(async () => structuredClone(plan));
});
afterEach(async () => { vi.restoreAllMocks(); await rm(root, { recursive: true, force: true }); });

describe('verified catalog selection', () => {
  it('binds every promotion separately, carries provenance into the pack and excludes masters/previews', async () => {
    const result = await prepare(options());
    expect(catalogWorkflow.verify).toHaveBeenCalledWith(run);
    expect(result).toMatchObject({ planned: 4, eligible: 4, predictedWithheld: 0, held: 0,
      catalog: { completed: 2, held: 0, approval: seal(plan).digest }, csv: null });
    const manifest = parseManifest(JSON.parse(await readFile(join(result.out, 'manifest.json'), 'utf8')));
    expect(manifest.assets.map(a => a.id)).toEqual(['offer-1', 'offer-2']);
    for (let i = 0; i < manifest.assets.length; i++) {
      const asset = manifest.assets[i]!, row = plan.rows[i]!;
      expect(asset.path).toBe(output(i)); expect(asset.sha256).toBe(row.outputSha256);
      expect(JSON.parse(asset.attribution!)).toMatchObject({ catalogApproval: seal(plan).digest, row: row.row,
        promotionId: row.id, sku: row.sku, photos: row.photos, masterSha256: row.masterSha256, cardSha256: row.outputSha256 });
    }
    const review = await readFile(join(result.out, 'review.txt'), 'utf8');
    expect(review).toContain(json(plan.rows)); expect(review).toContain(result.manifestSha256);
    expect(review).toContain(catalogSummary(2, 0));
    const pack = await runPack(join(result.out, 'manifest.json'), join(root, 'pack'));
    expect(pack.completed).toBe(4); await verifyPack(join(root, 'pack'));
  });

  it('requires explicit approval and forwards catalog mode through the normal CLI', async () => {
    const args = ['catalog', run, '--size', 's=8x8', '--out', options().out];
    expect(parseArgs(args).mode).toBe('catalog');
    expect(await main(args, () => {})).toBe(1); await noManifest();
    expect(catalogWorkflow.verify).not.toHaveBeenCalled();
    expect(await main([...args, '--approved-srgb-white'], () => {})).toBe(0);
  });

  it('requires partial opt-in and separates upstream rows from new size holds', async () => {
    plan.config.allowHeld = true;
    plan.rows.push({ ...plan.rows[0]!, row: 3, id: '', sku: 'MISSING', photos: [], master: null, masterSha256: null,
      status: 'held', reasons: ['upstream-held: id: unsafe-id', 'missing-photo'], output: null, outputSha256: null, pixelSha256: null });
    await records();
    await expect(prepare(options())).rejects.toThrow('catalog-held-rows-require-allow-held'); await noManifest();
    const args = ['catalog', run, '--size', 'small=8x8', '--size', 'large=48x48', '--out', options().out,
      '--approved-srgb-white', '--allow-held'];
    const messages: string[] = [];
    expect(await main(args, text => messages.push(text))).toBe(2);
    expect(messages.join('\n')).toContain(catalogSummary(2, 1));
    expect(messages.join('\n')).toContain(plannedSummary(4, 2, 2));
    const manifest = parseManifest(JSON.parse(await readFile(join(options().out, 'manifest.json'), 'utf8')));
    expect(manifest.assets).toHaveLength(2); expect(manifest.targets).toHaveLength(2);
    const review = await readFile(join(options().out, 'review.txt'), 'utf8');
    expect(review).toContain('missing-photo'); expect(review).toContain('upscale-required');
  });

  it('keeps size-only partials explicit, with every eligible peer and every target retained', async () => {
    const sizes = ['small=8x8', 'large=48x48'];
    await expect(prepare({ ...options(), sizes })).rejects.toThrow('upscale-required'); await noManifest();
    const result = await prepare({ ...options('partial', true), sizes });
    expect(result).toMatchObject({ sources: 2, held: 0, planned: 4, eligible: 2, predictedWithheld: 2 });
  });

  it.each(['incomplete', 'tampered', 'stale', 'extra-deliverables'])('never publishes when the fixed verifier refuses %s', async reason => {
    vi.mocked(catalogWorkflow.verify).mockRejectedValue(new Error(reason));
    await expect(prepare(options('intake', true))).rejects.toThrow(reason); await noManifest();
  });

  it.each(['counts-only', 'wrong-approval', 'wrong-row', 'bad-hash', 'missing-peer'])('rejects a %s verifier contract or evidence mismatch', async mode => {
    if (mode === 'counts-only') vi.mocked(catalogWorkflow.verify).mockResolvedValue({ completed: 2 } as unknown as Plan);
    if (mode === 'wrong-approval') await writeFile(join(run, 'COMPLETE.json'), json({ version: 1, approval: '0'.repeat(64) }));
    if (mode === 'wrong-row') plan.rows[0]!.output = '../other.png';
    if (mode === 'bad-hash') plan.rows[0]!.outputSha256 = 'wrong';
    if (mode === 'missing-peer') vi.mocked(catalogWorkflow.verify).mockResolvedValue({ ...plan, rows: [plan.rows[0]!] });
    await expect(prepare(options())).rejects.toThrow(); await noManifest();
  });

  it('refuses a different valid card even when returned rows remain valid; generic folder approval accepts those bytes', async () => {
    await writeFile(output(0), cards[1]!);
    await expect(prepare(options())).rejects.toThrow('catalog-card-sha256-mismatch'); await noManifest();
    const generic = await prepare({ ...options('generic'), mode: 'folder', root: join(run, 'deliverables') });
    const manifest = parseManifest(JSON.parse(await readFile(join(generic.out, 'manifest.json'), 'utf8')));
    expect(manifest.assets[0]!.sha256).toBe(sha256(cards[1]!));
  });

  it.each(['card', 'photo', 'master', 'plan', 'report', 'extra-peer', 'symlink-parent'])('fences %s changes after verification', async mode => {
    vi.mocked(catalogWorkflow.verify).mockImplementation(async () => {
      const result = structuredClone(plan);
      if (mode === 'card') await writeFile(output(0), cards[1]!);
      if (mode === 'photo') await writeFile(join(run, 'evidence/photos/AAA.png'), cards[1]!);
      if (mode === 'master') await writeFile(join(run, 'evidence/batch/master-0.png'), cards[1]!);
      if (mode === 'plan') await writeFile(join(run, 'evidence/plan.json'), json({ ...plan, engine: 'b'.repeat(64) }));
      if (mode === 'report') await writeFile(join(run, 'report.json'), '{}');
      if (mode === 'extra-peer') await writeFile(join(run, 'deliverables/extra.png'), cards[0]!);
      if (mode === 'symlink-parent') {
        await rename(join(run, 'evidence/photos'), join(root, 'photos-away'));
        await symlink(join(root, 'photos-away'), join(run, 'evidence/photos'));
      }
      return result;
    });
    await expect(prepare(options())).rejects.toThrow(); await noManifest();
  });

  it('fences changes after a card read even when the buffer itself is the verified original', async () => {
    const original = catalogIo.read;
    vi.spyOn(catalogIo, 'read').mockImplementation(async (path, cap) => {
      const bytes = await original(path, cap);
      if (path === output(0)) await writeFile(path, cards[1]!);
      return bytes;
    });
    await expect(prepare(options())).rejects.toThrow('source-tree-changed-during-preparation'); await noManifest();
  });

  it('checks the entire nested state again after writing the review and before publishing the manifest', async () => {
    const write = packFiles.writeExclusive;
    vi.spyOn(packFiles, 'writeExclusive').mockImplementation(async (folder, name, bytes) => {
      await write(folder, name, bytes);
      if (name === 'review.txt') await writeFile(join(run, 'evidence/photos/AAA.png'), cards[1]!);
    });
    await expect(prepare(options())).rejects.toThrow('source-tree-changed-during-preparation'); await noManifest();
  });

  it('lets unchanged pack checks withhold a valid card substituted after manifest publication', async () => {
    const intake = await prepare(options());
    await writeFile(output(0), cards[1]!);
    const packed = await runPack(join(intake.out, 'manifest.json'), join(root, 'after-swap'));
    expect(packed.completed).toBe(2); expect(packed.withheld).toBe(2);
    expect(packed.rows.slice(0, 2).map(r => [r.reason, r.output])).toEqual([
      ['source-sha256-mismatch', null], ['source-sha256-mismatch', null],
    ]);
    await verifyPack(join(root, 'after-swap'));
  });
});
