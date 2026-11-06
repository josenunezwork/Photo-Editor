import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sha256 } from '../graphicsPack/contract';
import { json, type Plan } from './contract';
import { encode } from './compose';
import { build } from './engine';
import * as io from './io';
import { proof, report, seal } from './proof';
import { thumbnail } from './compose';
import { run, verify } from './workflow';

// Isolate the post-reconstruction read boundary; filesystem reads and fences remain real.
vi.mock('./engine', async importOriginal => ({ ...await importOriginal<typeof import('./engine')>(), build: vi.fn() }));
const roots: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks(); vi.mocked(build).mockReset();
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function fixture(): Promise<{ root: string; plan: Plan }> {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'catalog-verify-fence-')); roots.push(root);
  for (const dir of ['deliverables', 'evidence', 'evidence/batch', 'evidence/photos', 'evidence/previews']) await mkdir(join(root, dir));
  const pixels = Buffer.alloc(64, 120);
  for (let i = 3; i < pixels.length; i += 4) pixels[i] = 255;
  const card = encode(4, 4, pixels), photo = Buffer.from('frozen-photo');
  const csv = Buffer.from('id,sku\na,product\n');
  const batch = [{ name: 'rows.csv', bytes: csv.length, sha256: sha256(csv) }];
  const photos = [{ name: 'product.png', bytes: photo.length, sha256: sha256(photo) }];
  const plan: Plan = { version: 1, engine: 'f'.repeat(64), width: 4, height: 4,
    config: { batch: join(root, 'unavailable-batch'), photos: join(root, 'unavailable-photos'),
      box: { x: 0, y: 0, width: 4, height: 4 }, skuField: 'sku', approvedSrgbWhite: true, allowHeld: false },
    originals: { batch: { root: '1:2', files: [{ name: 'rows.csv', identity: '1:3' }] },
      photos: { root: '1:4', files: [{ name: 'product.png', identity: '1:5' }] } }, batch, photos,
    rows: [{ row: 1, id: 'a', fields: { id: 'a', sku: 'product' }, sku: 'product', master: 'master.png',
      masterSha256: 'a'.repeat(64), photos, status: 'ready', reasons: [], fit: null,
      output: 'card-0001-a.png', preview: 'card-0001-a.png', outputSha256: sha256(card), pixelSha256: sha256(pixels) }] };
  const files: [string, string | Buffer][] = [
    ['evidence/batch/rows.csv', csv], ['evidence/photos/product.png', photo],
    ['evidence/previews/card-0001-a.png', card], ['evidence/previews/thumb-card-0001-a.png', thumbnail(card)], ['deliverables/card-0001-a.png', card],
    ['evidence/plan.json', json(plan)], ['evidence/proof.html', proof(plan, false)],
    ['evidence/READY.json', json(seal(plan))], ['report.json', json(report(plan))],
    ['proof.html', proof(plan, true)], ['COMPLETE.json', json({ version: 1, approval: seal(plan).digest })],
  ];
  for (const [name, bytes] of files) await writeFile(join(root, name), bytes);
  vi.mocked(build).mockImplementation(async (_config, batchRoot, photoRoot, _originals, sink) => {
    await io.assertBytes(join(batchRoot, 'rows.csv'), csv);
    await io.assertBytes(join(photoRoot, 'product.png'), photo);
    if (sink) for (const row of plan.rows) if (row.output) await sink(row, card);
    return plan;
  });
  return { root, plan };
}

async function publicationFixture(held = false) {
  const { root, plan } = await fixture();
  const source = join(root, 'evidence'), out = join(root, 'run');
  const base = plan.rows[0]!, card = await readFile(join(root, 'deliverables', base.output!));
  plan.rows = Array.from({ length: 3 }, (_, i) => ({ ...base, row: i + 1, id: `offer-${i}`,
    output: `card-${i}.png`, preview: null }));
  if (held) plan.rows.push({ ...base, row: 4, id: 'held', status: 'held', reasons: ['missing-photo'],
    output: null, preview: null, outputSha256: null, pixelSha256: null });
  plan.config = { ...plan.config, batch: join(source, 'batch'), photos: join(source, 'photos'), allowHeld: held };
  plan.originals = { batch: await io.originalIdentity(plan.config.batch), photos: await io.originalIdentity(plan.config.photos) };
  for (const name of await readdir(join(source, 'previews'))) await rm(join(source, 'previews', name));
  for (const row of plan.rows) if (row.output) await writeFile(join(source, 'previews', `thumb-${row.output}`), thumbnail(card));
  await writeFile(join(source, 'plan.json'), json(plan));
  await writeFile(join(source, 'proof.html'), proof(plan, false));
  await writeFile(join(source, 'READY.json'), json(seal(plan)));
  return { source, out, plan, card, approval: seal(plan).digest };
}

describe('final publication reporting', () => {
  it.each(['interrupted', 'complete', 'partial'])('withholds final files until every ready card is published: %s', async mode => {
    const { source, out, plan, card, approval } = await publicationFixture(mode === 'partial');
    const read = io.read;
    let observed = false;
    const spy = vi.spyOn(io, 'read').mockImplementation(async (path, cap) => {
      if (path === join(out, 'cards.pending', 'card-1.png')) {
        observed = true;
        expect(await readdir(join(out, 'deliverables'))).toEqual(['card-0.png']);
        expect((await readdir(join(out, 'cards.pending'))).sort()).toEqual(['card-1.png', 'card-2.png']);
        for (const name of ['report.json', 'proof.html', 'COMPLETE.json']) {
          await expect(readFile(join(out, name))).rejects.toMatchObject({ code: 'ENOENT' });
        }
        if (mode === 'interrupted') throw new Error('publication-interrupted');
      }
      return read(path, cap);
    });
    if (mode === 'interrupted') {
      await expect(run(source, approval, out)).rejects.toThrow('publication-interrupted');
      await expect(verify(out)).rejects.toThrow();
      spy.mockRestore();
      await expect(run(source, approval, out)).rejects.toThrow();
      expect(await readFile(join(out, 'deliverables', 'card-0.png'))).toEqual(card);
      for (const name of ['report.json', 'proof.html', 'COMPLETE.json']) {
        await expect(readFile(join(out, name))).rejects.toMatchObject({ code: 'ENOENT' });
      }
    } else {
      await expect(run(source, approval, out)).resolves.toEqual(plan);
      await expect(readdir(join(out, 'cards.pending'))).rejects.toMatchObject({ code: 'ENOENT' });
      expect((await readdir(join(out, 'deliverables'))).sort()).toEqual(['card-0.png', 'card-1.png', 'card-2.png']);
      expect(await readFile(join(out, 'report.json'), 'utf8')).toBe(json(report(plan)));
      expect(JSON.parse(await readFile(join(out, 'report.json'), 'utf8'))).toMatchObject({
        planned: mode === 'partial' ? 4 : 3, completed: 3, held: mode === 'partial' ? 1 : 0, unfinished: 0,
      });
      expect(await readFile(join(out, 'proof.html'), 'utf8')).toBe(proof(plan, true));
      await expect(verify(out)).resolves.toEqual(plan);
    }
    expect(observed).toBe(true);
  });

  it.each([
    ['staged', 'approved-card-bytes-mismatch'],
    ['delivered', 'reconstructed-bytes-mismatch'],
    ['collision', 'EEXIST'],
  ])('retains the %s publication fence', async (mutation, error) => {
    const { source, out, approval } = await publicationFixture(true);
    const read = io.read, sentinel = Buffer.from('Keep this original.');
    let target = '';
    vi.spyOn(io, 'read').mockImplementation(async (path, cap) => {
      if (path === join(out, 'cards.pending', 'card-1.png')) {
        target = mutation === 'staged' ? path : join(out, 'deliverables', mutation === 'delivered' ? 'card-0.png' : 'card-1.png');
        await writeFile(target, sentinel);
      }
      return read(path, cap);
    });
    await expect(run(source, approval, out)).rejects.toThrow(error);
    expect(await readFile(target)).toEqual(sentinel);
    await expect(readFile(join(out, 'COMPLETE.json'))).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(verify(out)).rejects.toThrow();
  });
});

describe('standalone verification evidence fences', () => {
  it('shows every ready row and held exception in a 35-row proof', async () => {
    const { plan } = await fixture();
    const base = plan.rows[0]!;
    plan.rows = Array.from({ length: 35 }, (_, i) => i < 28
      ? { ...base, row: i + 1, id: `offer-${i}`, fields: { sku: 'product', price: `$${i}` }, output: `card-${i}.png`, preview: i < 3 ? `card-${i}.png` : null }
      : { ...base, row: i + 1, id: `offer-${i}`, status: 'held' as const, reasons: ['missing-photo'], output: null, preview: null });
    plan.width = 640; plan.height = 320;
    for (const final of [false, true]) {
      const html = proof(plan, final);
      expect(html.match(/<img /g)).toHaveLength(28);
      expect(html.match(/width="320" height="160"/g)).toHaveLength(28);
      expect(html.match(/id="row-/g)).toHaveLength(35);
      expect(html).toContain('href="#exceptions"'); expect(html).toContain('href="#cards"');
      expect(html).not.toMatch(/<details\s+open/u);
      if (final) for (const row of plan.rows.filter(r => r.output)) expect(html).toContain(`href="deliverables/${row.output}"`);
    }
  });
  it.each(['batch/rows.csv', 'photos/product.png', 'previews/card-0001-a.png', 'previews/thumb-card-0001-a.png', 'plan.json'])(
    'rejects late in-place evidence mutation in %s and accepts restoration without originals', async name => {
      const { root, plan } = await fixture();
      await expect(verify(root)).resolves.toEqual(plan);
      const target = join(root, 'evidence', name), original = await readFile(target);
      const altered = Buffer.from(original); altered[0] = altered[0]! ^ 1;
      const assertBytes = io.assertBytes;
      let mutated = false;
      const spy = vi.spyOn(io, 'assertBytes').mockImplementation(async (path, expected) => {
        if (!mutated && path === join(root, 'report.json')) {
          await writeFile(target, altered); mutated = true;
        }
        await assertBytes(path, expected);
      });
      await expect(verify(root)).rejects.toThrow('source-tree-changed-during-preparation');
      expect(mutated).toBe(true);
      expect(await readFile(target)).toEqual(altered);
      spy.mockRestore();
      await writeFile(target, original);
      await expect(verify(root)).resolves.toEqual(plan);
    },
  );
});
