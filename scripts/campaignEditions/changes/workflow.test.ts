import { join } from 'node:path';
import { appendFile, link, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { unzipSync } from 'fflate';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fixtureRoot, pdf, release, row } from './fixtures.test-support';
import { admitRelease, hash, type EditionRelease } from './contract';
import { createChanges, verifyChanges } from './workflow';
import { COPY } from './copy';
import { main } from './main';
import * as io from './io';

const mocks = vi.hoisted(() => ({ verify: vi.fn() }));
vi.mock('./source', () => ({ verifySource: mocks.verify }));
let root: string;
let sources: Map<string, EditionRelease>;
beforeEach(async () => {
  vi.restoreAllMocks();
  root = await fixtureRoot(); sources = new Map();
  mocks.verify.mockReset().mockImplementation(async (path: string) => {
    const source = sources.get(path); if (!source) throw new Error('unverified-release'); return structuredClone(source);
  });
});
async function campaign(name: string, rows = [row('R001', 1)], options: Parameters<typeof release>[2] = {}): Promise<string> {
  const path = join(root, name); sources.set(path, await release(path, rows, options)); return path;
}
async function create(previous: string, current: string, name = 'delta') {
  const out = join(root, name); const report = await createChanges({ previous, current, out }); return { out, report };
}

describe('verified campaign deltas', () => {
  it('ships adds, same-name content changes, field changes and explicit removals', async () => {
    const previous = await campaign('a', [row('R001', 1), row('R002', 2)]);
    const current = await campaign('b', [row('R001', 1, { product: 'Revised product', price: '20.00' }), row('R003', 3)], { overrides: { 'square/R001.png': Buffer.from('revised image') } });
    const { out, report } = await create(previous, current);
    expect(report.included).toEqual(['banner/R003.png', 'buyer-line-sheet.pdf', 'square/R001.png', 'square/R003.png', 'story/R003.png']);
    expect(report.removals).toEqual(['banner/R002.png', 'square/R002.png', 'story/R002.png']);
    expect(report.rows.find(item => item.id === 'R001')?.fields.map(field => field.field)).toEqual(['product', 'price']);
    expect(report.artifacts.find(item => item.path === 'square/R001.png')?.previousSha256).not.toBe(report.artifacts.find(item => item.path === 'square/R001.png')?.currentSha256);
    expect(await verifyChanges(out)).toEqual(report);
    const zip = unzipSync(await readFile(join(out, 'client-changes.zip')));
    expect(Object.keys(zip).sort()).toEqual([...report.included, 'revision.json', 'removals.json', 'revision-report.html'].sort());
    expect(Buffer.from(zip['square/R001.png']).toString()).toBe('revised image');
    for (const bytes of Object.values(zip)) {
      expect(Buffer.from(bytes).includes(Buffer.from(root))).toBe(false);
      expect(Buffer.from(bytes).includes(Buffer.from('DO NOT DELIVER PRIVATE SOURCE DATA'))).toBe(false);
    }
    expect(await readFile(join(previous, 'public/square/R002.png'))).toBeDefined();
  });
  it('keeps qualified siblings and reports ready to held removal', async () => {
    const previous = await campaign('a');
    const held = row('R001', 1, { status: 'partial', cells: row('R001', 1).cells.map(cell => cell.target === 'story' ? { ...cell, status: 'held', reason: 'Image does not fit.' } : cell) });
    const current = await campaign('b', [held], { date: '20261107120000' });
    const { report } = await create(previous, current);
    expect(report.removals).toEqual(['story/R001.png']); expect(report.included).toEqual([]);
    expect(report.rows[0].targets.find(cell => cell.target === 'story')).toEqual({ target: 'story', previous: 'ready', current: 'held' });
  });
  it('keeps repeated SKU offers distinct by promotion id', async () => {
    const previous = await campaign('a', [row('R001', 1), row('R002', 2)]);
    const current = await campaign('b', [row('R001', 1), row('R002', 2, { sku: 'RENAMED', price: '0007.50' })]);
    const { report } = await create(previous, current);
    expect(report.rows.map(item => [item.id, item.kind])).toEqual([['R001', 'unchanged'], ['R002', 'changed']]);
    expect(report.included).toEqual(['buyer-line-sheet.pdf']);
    expect(report.rows[1].fields.find(field => field.field === 'price')?.current).toBe('0007.50');
  });
  it('ships an order-only buyer sheet without resending stable PNGs', async () => {
    const previous = await campaign('a', [row('R001', 1), row('R002', 2)]);
    const current = await campaign('b', [row('R002', 1), row('R001', 2)]);
    const { report } = await create(previous, current);
    expect(report.order.changed).toBe(true); expect(report.included).toEqual(['buyer-line-sheet.pdf']); expect(report.noOp).toBe(false);
  });
  it('produces a report-only no-op and records date-only byte differences honestly', async () => {
    const previous = await campaign('a'); const current = await campaign('b', undefined, { date: '20261107120000' });
    const { out, report } = await create(previous, current);
    expect(report.noOp).toBe(true); expect(report.included).toEqual([]);
    expect(report.artifacts.find(file => file.kind === 'line-sheet')?.status).toBe('metadata-only');
    expect(Object.keys(unzipSync(await readFile(join(out, 'client-changes.zip')))).sort()).toEqual(['removals.json', 'revision-report.html', 'revision.json']);
    expect((await readFile(join(out, 'public/revision-report.html'), 'utf8')).includes(COPY.noOp)).toBe(true);
    expect((await verifyChanges(out)).noOp).toBe(true);
  });
  it('never omits visible PDF, brand or pagination changes', async () => {
    const previous = await campaign('a');
    for (const [name, bytes] of [['content', pdf('changed image/content')], ['pagination', Buffer.from(pdf('same').toString().replace('/Count 1', '/Count 2'))]] as const) {
      const current = await campaign(name, undefined, { overrides: { 'buyer-line-sheet.pdf': bytes } });
      expect((await create(previous, current, name + '-delta')).report.included).toContain('buyer-line-sheet.pdf');
    }
    const branded = await campaign('brand', undefined, { date: '20261107120000', brand: { name: 'New Brand', accent: '#000000', priceLabel: 'Approved label' } });
    expect((await create(previous, branded, 'brand-delta')).report.included).toContain('buyer-line-sheet.pdf');
  });
  it('handles all-held releases and rejects partial-invalid target accounting', async () => {
    const previous = await campaign('a');
    const current = await campaign('b', [row('R001', 1, { status: 'held', sku: '', product: '', price: '', cells: row('R001', 1).cells.map(cell => ({ ...cell, status: 'held' })) })]);
    const { report } = await create(previous, current); expect(report.removals).toHaveLength(4);
    const invalid = structuredClone(sources.get(previous)!); invalid.rows[0].cells.pop(); sources.set(previous, invalid);
    await expect(create(previous, current, 'invalid')).rejects.toThrow('incomplete-row-targets');
  });
  it('covers the 35-row qualification within finite admission limits', async () => {
    const rows = Array.from({ length: 35 }, (_, index) => row(`R${String(index + 1).padStart(3, '0')}`, index + 1));
    const previous = await campaign('a', rows), current = await campaign('b', rows);
    const { out, report } = await create(previous, current);
    expect(report.rows).toHaveLength(35); expect(report.artifacts).toHaveLength(106); expect((await verifyChanges(out)).noOp).toBe(true);
  });
});

describe('integrity and immutable packaging', () => {
  it('refuses unverified releases and upstream verifier failures without completion', async () => {
    const previous = await campaign('a'), current = await campaign('b');
    mocks.verify.mockRejectedValue(new Error('corrupt-upstream-zip'));
    await expect(create(previous, current)).rejects.toThrow('corrupt-upstream-zip');
    expect(await readdir(root)).not.toContain('delta');
  });
  it('refuses preexisting output and preserves its contents', async () => {
    const previous = await campaign('a'), current = await campaign('b');
    await mkdir(join(root, 'delta')); await writeFile(join(root, 'delta/keep'), 'owned');
    await expect(create(previous, current)).rejects.toThrow('output-exists');
    expect(await readFile(join(root, 'delta/keep'), 'utf8')).toBe('owned');
  });
  it('refuses output artifacts inside a Git checkout', async () => {
    const previous = await campaign('a'), current = await campaign('b');
    const repo = join(root, 'repository'); await mkdir(repo); await writeFile(join(repo, '.git'), 'gitdir: elsewhere');
    await expect(createChanges({ previous, current, out: join(repo, 'delta') })).rejects.toThrow('campaign-artifacts-must-stay-outside-git');
    expect(await readdir(repo)).toEqual(['.git']);
  });
  it.each(['', '../escape.png', '/absolute.png', 'square//R001.png', 'square/../R001.png', 'square\\R001.png'])('rejects unsafe public path %j', async path => {
    const previous = await campaign('a'), current = await campaign('b');
    sources.get(current)!.files[0].path = path;
    await expect(create(previous, current)).rejects.toThrow('unsafe-public-path');
  });
  it('rejects unknown versions, duplicate IDs and lying partial status', async () => {
    const path = await campaign('a'), release = sources.get(path)!;
    expect(() => admitRelease({ ...release, version: 2 })).toThrow('unsupported-release-version');
    expect(() => admitRelease({ ...release, rows: [release.rows[0], { ...release.rows[0], row: 2 }] })).toThrow('duplicate-row-id');
    expect(() => admitRelease({ ...release, rows: [{ ...release.rows[0], status: 'partial' }] })).toThrow('inconsistent-row-status');
  });
  it('rehashes admitted source files even if a stale verifier result succeeds', async () => {
    const previous = await campaign('a'), current = await campaign('b');
    await writeFile(join(current, 'public/square/R001.png'), 'tampered');
    await expect(create(previous, current)).rejects.toThrow('admitted-file-digest-changed');
  });
  it('refuses late source mutation and leaves no completion marker', async () => {
    const previous = await campaign('a'), current = await campaign('b'); let calls = 0;
    mocks.verify.mockImplementation(async (path: string) => {
      if (++calls === 3) await writeFile(join(current, 'public/square/R001.png'), 'late replacement');
      return structuredClone(sources.get(path)!);
    });
    await expect(create(previous, current)).rejects.toThrow('admitted-file-digest-changed');
    await expect(readFile(join(root, 'delta/COMPLETE.json'))).rejects.toThrow();
  });
  it('fences private source record identities without copying their contents', async () => {
    const previous = await campaign('a'), current = await campaign('b'); let calls = 0;
    mocks.verify.mockImplementation(async (path: string) => {
      if (++calls === 3) await appendFile(join(previous, 'private/original-photo.txt'), 'mutated');
      return structuredClone(sources.get(path)!);
    });
    await expect(create(previous, current)).rejects.toThrow('source-tree-changed');
    await expect(readFile(join(root, 'delta/COMPLETE.json'))).rejects.toThrow();
  });
  it.each(['extra-file', 'zip', 'lineage'])('fences late output mutation after manifest publication: %s', async mode => {
    const previous = await campaign('a'), current = await campaign('b');
    const write = io.writePath;
    vi.spyOn(io, 'writePath').mockImplementation(async (folder, path, bytes) => {
      await write(folder, path, bytes);
      if (path === 'manifest.json') {
        if (mode === 'extra-file') await writeFile(join(folder.path, 'public/extra.txt'), 'extra');
        else if (mode === 'zip') await appendFile(join(folder.path, 'client-changes.zip'), 'extra');
        else await appendFile(join(folder.path, 'private/lineage.json'), 'extra');
      }
    });
    await expect(create(previous, current)).rejects.toThrow();
    await expect(readFile(join(root, 'delta/COMPLETE.json'))).rejects.toThrow();
  });
  it.each(['symlink', 'hardlink'])('rejects source %s files', async mode => {
    const previous = await campaign('a'), current = await campaign('b');
    const path = join(current, 'public/square/R001.png'), saved = join(root, 'outside.png');
    await writeFile(saved, await readFile(path)); await rm(path);
    if (mode === 'symlink') await symlink(saved, path); else await link(saved, path);
    await expect(create(previous, current)).rejects.toThrow();
  });
  it.each(['public/revision.json', 'public/revision-report.html', 'public/removals.json', 'manifest.json', 'COMPLETE.json', 'client-changes.zip'])('rejects tampered %s', async path => {
    const previous = await campaign('a'), current = await campaign('b'); const { out } = await create(previous, current);
    await appendFile(join(out, path), 'tamper'); await expect(verifyChanges(out)).rejects.toThrow();
  });
  it('rejects changed image payloads and additional package content', async () => {
    const previous = await campaign('a'), current = await campaign('b', undefined, { overrides: { 'square/R001.png': Buffer.from('new image') } });
    const { out } = await create(previous, current);
    await writeFile(join(out, 'public/square/R001.png'), 'other image'); await expect(verifyChanges(out)).rejects.toThrow('public-package-digest');
    await writeFile(join(out, 'public/square/R001.png'), 'new image'); await writeFile(join(out, 'private/extra.json'), '{}');
    await expect(verifyChanges(out)).rejects.toThrow('unexpected-or-missing-package-files');
  });
  it('detects ZIP-only header changes even when extracted payload bytes are identical', async () => {
    const previous = await campaign('a'), current = await campaign('b'); const { out } = await create(previous, current);
    const zip = await readFile(join(out, 'client-changes.zip')); zip[14] ^= 1;
    expect(Object.keys(unzipSync(zip))).toHaveLength(3);
    await writeFile(join(out, 'client-changes.zip'), zip); await expect(verifyChanges(out)).rejects.toThrow('zip-replay-mismatch');
  });
  it('does not accept a self-consistent report substitution as lineage proof', async () => {
    const previous = await campaign('a'), current = await campaign('b'); const { out } = await create(previous, current);
    const changed = Buffer.from('{}\n'); await writeFile(join(out, 'public/revision.json'), changed);
    const manifest = JSON.parse(await readFile(join(out, 'manifest.json'), 'utf8')) as { public: { path: string; sha256: string; bytes: number }[] };
    const record = manifest.public.find(file => file.path === 'revision.json')!; record.sha256 = hash(changed); record.bytes = changed.length;
    await writeFile(join(out, 'manifest.json'), JSON.stringify(manifest)); await expect(verifyChanges(out)).rejects.toThrow();
  });
  it('supports strict create and verify CLI arguments', async () => {
    const previous = await campaign('a'), current = await campaign('b'), out = join(root, 'delta');
    expect(await main(['--previous', previous, '--current', current, '--out', out])).toBe(0);
    expect(await main(['--verify', '--out', out])).toBe(0);
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await main(['--verify', '--previous', previous, '--out', out])).toBe(1);
    expect(await main(['--out', out, '--out', out])).toBe(1); log.mockRestore();
  });
});
