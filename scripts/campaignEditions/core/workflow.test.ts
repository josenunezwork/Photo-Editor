import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encode } from '../../catalogCards/compose';
import { verify as catalogVerify } from '../../catalogCards/workflow';
import type { Plan as CatalogPlan } from '../../catalogCards/contract';
import { main } from './main';
import { prepare, publish } from './workflow';
import { verifyRelease } from './verified';
import { producers, type LayoutModule, type SheetModule } from './producers';
import { SIZES, digest, json, parsePlan, sha256, type Plan, type Request, type SourceRecord } from './contract';
import { proof, seal } from './proof';
import { checkPdf } from './pdf';
import * as archive from './archive';
import type { ChannelId } from '../types';

// Isolate catalog reconstruction and drawing; source reads, seals, PNG/PDF checks and ZIP I/O are real.
vi.mock('../../catalogCards/workflow', () => ({ verify: vi.fn() }));
vi.mock('./producers', () => ({ producers: vi.fn() }));
class LayoutHold extends Error {}
class SheetHold extends Error { constructor(message: string, readonly rowIds: readonly string[]) { super(message); } }
const temporary: string[] = [];
afterEach(async () => { vi.restoreAllMocks(); for (const root of temporary.splice(0)) await rm(root, { recursive: true, force: true }); });
const pngs = new Map<ChannelId, Buffer>();
function png(channel: ChannelId): Buffer {
  if (!pngs.has(channel)) { const size = SIZES[channel]; pngs.set(channel, encode(size.width, size.height, Buffer.alloc(size.width * size.height * 4, 255))); }
  return pngs.get(channel)!;
}
function pdf(pages: number, mutate: (values: string[]) => string[] = values => values): Buffer {
  const objects = mutate(['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Count ${pages} /Kids [${Array.from({ length: pages }, (_, i) => `${3 + i} 0 R`).join(' ')}] >>`,
    ...Array.from({ length: pages }, () => `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << >> /Contents ${3 + pages} 0 R >>`), '<< /Length 0 >>\nstream\n\nendstream']);
  let content = '%PDF-1.7\n'; const offsets = [0];
  for (const [i, body] of objects.entries()) { offsets.push(Buffer.byteLength(content)); content += `${i + 1} 0 obj\n${body}\nendobj\n`; }
  const start = Buffer.byteLength(content);
  content += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.slice(1).map(n => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  return Buffer.from(content);
}
async function fixture(count = 1) {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'campaign-core-')); temporary.push(root);
  const catalog = join(root, 'catalog');
  await mkdir(join(catalog, 'evidence', 'photos'), { recursive: true }); await mkdir(join(catalog, 'evidence', 'batch'));
  // Drawing is mocked; only source identity and exact output-channel dimensions belong to this fixture.
  const photo = encode(16, 16, Buffer.alloc(16 * 16 * 4, 255)), font = Buffer.from('verified-font-test-boundary');
  await writeFile(join(catalog, 'evidence', 'photos', 'SKU.png'), photo); await writeFile(join(catalog, 'evidence', 'batch', 'font.ttf'), font);
  const source: CatalogPlan = { version: 1, engine: 'a'.repeat(64), width: 1, height: 1,
    config: { batch: '/unavailable-originals', photos: '/unavailable-originals', box: { x: 0, y: 0, width: 1, height: 1 }, skuField: 'sku', approvedSrgbWhite: true, allowHeld: true },
    originals: { batch: { root: '1:1', files: [] }, photos: { root: '1:2', files: [] } },
    batch: [{ name: 'font.ttf', bytes: font.length, sha256: sha256(font) }], photos: [{ name: 'SKU.png', bytes: photo.length, sha256: sha256(photo) }],
    rows: Array.from({ length: count }, (_, i) => ({ row: i + 1, id: `R${String(i + 1).padStart(3, '0')}`, sku: 'SKU', fields: { product: 'Literal product', price: `000${i}.50`, sku: 'SKU' },
      master: 'master.png', masterSha256: 'b'.repeat(64), photos: [{ name: 'SKU.png', bytes: photo.length, sha256: sha256(photo) }],
      status: 'ready', reasons: [], fit: null, output: `old-${i}.png`, outputSha256: 'c'.repeat(64), pixelSha256: 'd'.repeat(64), preview: null })) };
  vi.mocked(catalogVerify).mockResolvedValue(source);
  const render = vi.fn<Awaited<ReturnType<LayoutModule['openLayouts']>>['render']>(async channel => ({ bytes: png(channel), ...SIZES[channel],
    photoBox: { x: 100, y: 100, width: 100, height: 100 }, textBoxes: Object.fromEntries(['brand', 'product', 'price', 'sku'].map(key => [key, { x: 1, y: 1, width: 10, height: 10 }])) }));
  const close = vi.fn(async () => {});
  const sheet = vi.fn<SheetModule['buildLineSheet']>(async (_context, rows, getPhoto) => {
    for (const p of rows) expect(await getPhoto({ id: p.id, row: p.row, sku: p.sku, product: p.product, price: p.price, cardSha256: p.cardSha256, photoSha256: p.photoSha256 })).toEqual(photo);
    const pages = Array.from({ length: Math.ceil(rows.length / 6) }, (_, i) => ({ page: i + 1, rowIds: rows.slice(i * 6, i * 6 + 6).map(r => r.id) }));
    return { bytes: pdf(pages.length), pages: pages.map(p => ({ rowIds: p.rowIds, page: p.page })) };
  });
  vi.mocked(producers).mockResolvedValue({ layouts: { LayoutHold, openLayouts: async () => ({ render, close }) }, sheets: { SheetHold, buildLineSheet: sheet } });
  const request: Request = { catalog, brand: { name: 'Studio Goods', accent: '#28544c', priceLabel: 'Price' }, productField: 'product', priceField: 'price', allowHeld: false };
  const plan = join(root, 'plan'), release = join(root, 'release');
  return { root, catalog, source, render, close, sheet, request, plan, release };
}
async function ready(count = 1) {
  const f = await fixture(count), checked = await prepare(f.request, f.plan); return { ...f, checked };
}

describe('reviewed campaign publication', () => {
  it('preserves upstream holds across all four cells and does not render them', async () => {
    const f = await fixture(2); Object.assign(f.source.rows[0]!, { status: 'held', reasons: ['missing-photo'], output: null, outputSha256: null, photos: [] });
    const checked = await prepare({ ...f.request, allowHeld: true }, f.plan);
    expect(f.render).toHaveBeenCalledTimes(3); expect(checked.plan.rows[0]!.cells).toEqual(['square', 'story', 'banner', 'line-sheet'].map(target => ({ target, status: 'held', reason: 'catalog: missing-photo' })));
  });
  it('accounts for unsafe and duplicate upstream-held IDs without public paths or HTML injection', async () => {
    const f = await fixture(3);
    for (const row of f.source.rows.slice(0, 2)) Object.assign(row, { id: '<bad-id>', status: 'held', reasons: ['unsafe-id', 'duplicate-id'], output: null, outputSha256: null });
    const checked = await prepare({ ...f.request, allowHeld: true }, f.plan);
    expect(checked.plan.rows.slice(0, 2).every(r => r.cells.length === 4 && r.cells.every(c => c.status === 'held'))).toBe(true);
    expect(checked.plan.files.every(f => !f.path.includes('bad'))).toBe(true);
    const html = await readFile(join(f.plan, 'proof.html'), 'utf8'); expect(html).toContain('&lt;bad-id&gt;'); expect(html).not.toContain('<bad-id>');
  });
  it.each(['layout', 'sheet'])('systemic %s errors never become partial-complete', async lane => {
    const f = await fixture();
    if (lane === 'layout') f.render.mockRejectedValue(new Error('browser-failed')); else f.sheet.mockRejectedValue(new Error('browser-failed'));
    await expect(prepare({ ...f.request, allowHeld: true }, f.plan)).rejects.toThrow('browser-failed');
    await expect(readFile(join(f.plan, 'COMPLETE.json'))).rejects.toThrow(); expect(f.close).toHaveBeenCalledOnce();
  });
  it('refuses mismatched approvals and synthesized plans under the previous digest', async () => {
    const f = await ready();
    await expect(publish(f.plan, 'a'.repeat(64), f.release)).rejects.toThrow('approval-digest-mismatch');
    const changed = structuredClone(f.checked.plan); changed.request.brand.name = 'Rewritten Brand';
    const changedSeal = seal(changed, f.checked.source);
    await writeFile(join(f.plan, 'private', 'plan.json'), json(changed)); await writeFile(join(f.plan, 'proof.html'), proof(changed, f.checked.source));
    await writeFile(join(f.plan, 'private', 'approval.json'), json(changedSeal));
    await expect(publish(f.plan, f.checked.approval, f.release)).rejects.toThrow('approval-digest-mismatch');
    await expect(readdir(f.release)).rejects.toThrow();
  });
  it('rejects source replacement after approval, even when the replacement verifies', async () => {
    const f = await ready(); f.source.rows[0]!.fields.price = '99.00';
    await expect(publish(f.plan, f.checked.approval, f.release)).rejects.toThrow('catalog-changed-since-approval');
    await expect(readdir(f.release)).rejects.toThrow();
  });
  it('keeps interrupted destinations incomplete and refuses reuse/collisions', async () => {
    const f = await ready();
    vi.spyOn(archive, 'createZip').mockRejectedValue(new Error('interrupted'));
    await expect(publish(f.plan, f.checked.approval, f.release)).rejects.toThrow('interrupted');
    await expect(readFile(join(f.release, 'COMPLETE.json'))).rejects.toThrow(); await expect(verifyRelease(f.release)).rejects.toThrow();
    const sentinel = await readFile(join(f.release, 'public', 'square', 'R001.png'));
    await expect(publish(f.plan, f.checked.approval, f.release)).rejects.toThrow('output-exists');
    expect(await readFile(join(f.release, 'public', 'square', 'R001.png'))).toEqual(sentinel);
  });
});

describe('closed release verification', () => {
  it('validates PDF xrefs, page tree counts, parent bindings and Letter geometry', () => {
    const bytes = pdf(2); expect(() => checkPdf(bytes, 2)).not.toThrow();
    for (const [from, to] of [['/Count 2', '/Count 3'], ['/Parent 2', '/Parent 1'], ['612 792', '613 792'], ['/Kids [3 0 R 4 0 R]', '/Kids [3 0 R 3 0 R]']]) {
      expect(() => checkPdf(Buffer.from(bytes.toString().replace(from!, to!)), 2)).toThrow();
    }
    expect(() => checkPdf(bytes, 1)).toThrow('pdf-page-count');
  });
  it.each([
    ['escaped action', 0, '/Pages', '/Open#41ction << /S /Java#53cript /J#53 (app.alert) >> /Pages'],
    ['false string stream', 0, '/Pages', '/Dummy (\nstream\n) /OpenAction << /S /JavaScript /JS (app.alert) >> /Pages'],
    ['missing content', 2, '/Contents 4 0 R', '/Contents 9999 0 R'],
    ['scalar content', 3, '<< /Length 0 >>\nstream\n\nendstream', '42'],
    ['wrong stream length', 3, '/Length 0', '/Length 9999999'],
    ['missing stream end', 3, 'endstream', 'missing'],
    ['inherited rotation', 1, '/Count 1', '/Rotate 90 /Count 1'],
    ['inherited crop', 1, '/Count 1', '/CropBox [0 0 10 10] /Count 1'],
  ] as const)('rejects valid-xref PDF counterexample: %s', (_label, object, from, to) => {
    expect(() => checkPdf(pdf(1, values => values.map((value, i) => i === object ? value.replace(from, to) : value)), 1)).toThrow();
  });
  it('preserves 65 ordered promotions and a navigable 35-promotion gallery', async () => {
    const f = await ready();
    const source: SourceRecord = { ...f.checked.source, rows: Array.from({ length: 65 }, (_, i) => ({ ...f.checked.source.rows[0]!, row: i + 1, id: `R${String(i + 1).padStart(3, '0')}` })) };
    const plan: Plan = { ...f.checked.plan, sourceSha256: digest(source), rows: source.rows.map(p => ({ ...f.checked.plan.rows[0]!, row: p.row, id: p.id })),
      files: source.rows.flatMap(p => f.checked.plan.files.filter(x => x.kind === 'channel').map(x => ({ ...x, rowId: p.id, path: `${x.channel}/${p.id}.png` }))),
      pages: Array.from({ length: 11 }, (_, i) => ({ page: i + 1, rowIds: source.rows.slice(i * 6, i * 6 + 6).map(p => p.id) })) };
    plan.files.push(f.checked.plan.files.at(-1)!); expect(parsePlan(plan, source).rows).toHaveLength(65);
    const gallery = proof({ ...plan, rows: plan.rows.slice(0, 35) }, source);
    expect(gallery.match(/<img /gu)).toHaveLength(105); expect(gallery.match(/loading="lazy"/gu)).toHaveLength(105);
    expect(gallery).toContain('href="#promotion-35"'); expect(gallery).toContain('public/buyer-line-sheet.pdf');
    expect(gallery).not.toContain(source.catalog);
  });
  it('rejects unknown/repeated CLI flags and does not treat verification as approval', async () => {
    expect(await main(['publish', '--plan', '/x', '--out', '/y'], () => {})).toBe(1);
    expect(await main(['prepare', '--wat'], () => {})).toBe(1);
    expect(await main(['verify', '--out', '/x', '--out', '/y'], () => {})).toBe(1);
  });
});
