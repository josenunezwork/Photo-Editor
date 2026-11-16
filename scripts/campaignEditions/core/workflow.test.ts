import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync } from 'fflate';
import { encode } from '../../catalogCards/compose';
import { verify as catalogVerify } from '../../catalogCards/workflow';
import type { Plan as CatalogPlan } from '../../catalogCards/contract';
import { main } from './main';
import { prepare, publish } from './workflow';
import { reviewPlan, verifyRelease } from './verified';
import { producers, type LayoutModule, type SheetModule } from './producers';
import { SIZES, digest, json, parsePlan, sha256, type Plan, type Request, type SourceRecord } from './contract';
import { completion, proof, seal } from './proof';
import { nativeLinkName, promotionLinkName } from './copy';
import { checkPdf } from './pdf';
import * as archive from './archive';
import * as io from './io';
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
  it('publishes exact reviewed PDF, literal promotion bindings and only public assets in ZIP', async () => {
    const f = await ready(2), before = await readFile(join(f.plan, 'public', 'buyer-line-sheet.pdf'));
    const result = await publish(f.plan, f.checked.approval, f.release);
    expect(f.render).toHaveBeenCalledTimes(6); expect(f.sheet).toHaveBeenCalledTimes(1); expect(f.close).toHaveBeenCalledOnce();
    expect(result.rows.map(r => [r.id, r.price, r.sku])).toEqual([['R001', '0000.50', 'SKU'], ['R002', '0001.50', 'SKU']]);
    expect(await readFile(join(f.release, 'public', 'buyer-line-sheet.pdf'))).toEqual(before);
    expect(Object.keys(unzipSync(await readFile(join(f.release, 'client.zip'))))).toEqual(result.files.map(file => file.path));
    await rm(f.catalog, { recursive: true });
    expect(await verifyRelease(f.release)).toEqual(result);
    await expect(publish(f.plan, f.checked.approval, join(f.root, 'lost-source'))).rejects.toThrow();
  });
  it('requires explicit partial opt-in and independently preserves layout and sheet siblings', async () => {
    const f = await fixture(3), render = f.render.getMockImplementation()!;
    f.render.mockImplementation(async (channel, p, photo) => { if (p.id === 'R001' && channel === 'story') throw new LayoutHold('photo-too-small'); return render(channel, p, photo); });
    const sheet = f.sheet.getMockImplementation()!;
    f.sheet.mockImplementation(async (context, rows, getPhoto) => { if (rows.some(r => r.id === 'R002')) throw new SheetHold('text-overflow', ['R002']); return sheet(context, rows, getPhoto); });
    await expect(prepare(f.request, f.plan)).rejects.toThrow('held-cells-require-allow-held');
    await expect(reviewPlan(f.plan)).rejects.toThrow();
    const checked = await prepare({ ...f.request, allowHeld: true }, join(f.root, 'partial-plan'));
    expect(checked.plan.rows.map(r => r.status)).toEqual(['partial', 'partial', 'included']);
    expect(checked.plan.pages).toEqual([{ page: 1, rowIds: ['R001', 'R003'] }]);
    expect(checked.plan.files.map(x => x.path)).not.toContain('story/R001.png');
    expect(checked.plan.files.map(x => x.path)).toContain('square/R002.png');
    await publish(join(f.root, 'partial-plan'), checked.approval, f.release); await verifyRelease(f.release);
  });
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
  it('catches source edits during packaging before completion', async () => {
    const f = await ready(), create = archive.createZip;
    vi.spyOn(archive, 'createZip').mockImplementation(async (folder, files) => {
      const result = await create(folder, files); await writeFile(join(f.catalog, 'evidence', 'batch', 'font.ttf'), 'changed'); return result;
    });
    await expect(publish(f.plan, f.checked.approval, f.release)).rejects.toThrow('source-tree-changed');
    await expect(readFile(join(f.release, 'COMPLETE.json'))).rejects.toThrow();
  });
  it.each(['prepare', 'publish'] as const)('retracts completion after late source or output changes in %s', async operation => {
    for (const target of ['catalog', 'output', 'reviewed'] as const) {
      if (operation === 'prepare' && target === 'reviewed') continue;
      const f = await fixture(), checked = operation === 'publish' ? await prepare(f.request, f.plan) : null;
      const finish = io.complete;
      const interception = vi.spyOn(io, 'complete').mockImplementation(async (root, marker, validate) => finish(root, marker, async () => {
        const path = target === 'catalog' ? join(f.catalog, 'evidence', 'batch', 'font.ttf')
          : join(target === 'reviewed' ? f.plan : root.path, 'proof.html');
        await writeFile(path, 'changed-after-marker');
        return validate();
      }));
      await expect(operation === 'prepare' ? prepare(f.request, f.plan) : publish(f.plan, checked!.approval, f.release)).rejects.toThrow();
      interception.mockRestore();
      const out = operation === 'prepare' ? f.plan : f.release;
      await expect(readFile(join(out, 'COMPLETE.json'))).rejects.toThrow();
      await expect(operation === 'prepare' ? reviewPlan(out) : verifyRelease(out)).rejects.toThrow();
    }
  });
});

describe('fixed proof templates', () => {
  it('prepares the improved proof and publishes a sealed legacy proof without changing any art', async () => {
    const f = await ready(), { plan, source } = f.checked;
    const html = await readFile(join(f.plan, 'proof.html'), 'utf8');
    expect(html).toBe(proof(plan, source, 2));
    expect(html.match(/class="preview"/gu)).toHaveLength(3);
    expect(html).toContain('.preview{display:block}');
    const current = await publish(f.plan, f.checked.approval, f.release);
    const legacy = seal(plan, source, 1), legacyHtml = proof(plan, source, 1);
    expect(legacyHtml).toBe(html.replaceAll(' class="preview"', '').replace('.preview{display:block}', ''));
    expect(legacy.approval).not.toBe(f.checked.approval);
    await writeFile(join(f.plan, 'proof.html'), legacyHtml);
    await writeFile(join(f.plan, 'private', 'approval.json'), json(legacy));
    await writeFile(join(f.plan, 'COMPLETE.json'), json(completion(legacy.approval)));
    expect((await reviewPlan(f.plan)).approval).toBe(legacy.approval);
    const out = join(f.root, 'legacy-release'), released = await publish(f.plan, legacy.approval, out);
    expect(await verifyRelease(out)).toEqual(released);
    expect(released.files).toEqual(current.files);
    expect(await readFile(join(out, 'client.zip'))).toEqual(await readFile(join(f.release, 'client.zip')));
    for (const name of ['proof.html', 'private/source.json', 'private/plan.json', 'private/approval.json']) {
      expect(await readFile(join(out, name))).toEqual(await readFile(join(f.plan, name)));
    }
    expect(f.render).toHaveBeenCalledTimes(3); expect(f.sheet).toHaveBeenCalledOnce();
  });
  it.each([1, 2] as const)('binds approval to exact template %s and rejects even resealed arbitrary HTML', async version => {
    const f = await ready(), { plan, source } = f.checked, approved = seal(plan, source, version);
    await writeFile(join(f.plan, 'proof.html'), proof(plan, source, version));
    await writeFile(join(f.plan, 'private', 'approval.json'), json(approved));
    await writeFile(join(f.plan, 'COMPLETE.json'), json(completion(approved.approval)));
    await reviewPlan(f.plan);
    const other = version === 1 ? 2 : 1;
    await writeFile(join(f.plan, 'proof.html'), proof(plan, source, other));
    await expect(publish(f.plan, approved.approval, f.release)).rejects.toThrow('approval-digest-mismatch');
    await writeFile(join(f.plan, 'private', 'approval.json'), json(seal(plan, source, other)));
    await expect(publish(f.plan, approved.approval, f.release)).rejects.toThrow('approval-digest-mismatch');
    for (const html of [proof(plan, source, version) + ' ', proof(plan, source, version).replace('outline:3px', 'outline:0px')]) {
      const binding = { planSha256: digest(plan), sourceSha256: digest(source), proofSha256: digest(html) };
      const forged = { version: 1, approval: digest(binding), ...binding };
      await writeFile(join(f.plan, 'proof.html'), html);
      await writeFile(join(f.plan, 'private', 'approval.json'), json(forged));
      await writeFile(join(f.plan, 'COMPLETE.json'), json(completion(forged.approval)));
      await expect(reviewPlan(f.plan)).rejects.toThrow('reviewed-proof-mismatch');
      await expect(publish(f.plan, forged.approval, f.release)).rejects.toThrow('reviewed-proof-mismatch');
    }
    await expect(readdir(f.release)).rejects.toThrow();
  });
  it.each([1, 2] as const)('keeps every record canonical for template %s', async version => {
    const f = await ready(), approved = seal(f.checked.plan, f.checked.source, version);
    await writeFile(join(f.plan, 'proof.html'), proof(f.checked.plan, f.checked.source, version));
    await writeFile(join(f.plan, 'private', 'approval.json'), json(approved));
    await writeFile(join(f.plan, 'COMPLETE.json'), json(completion(approved.approval)));
    await publish(f.plan, approved.approval, f.release);
    for (const name of ['private/source.json', 'private/plan.json', 'private/approval.json', 'manifest.json', 'COMPLETE.json']) {
      const path = join(f.release, name), bytes = await readFile(path);
      await writeFile(path, Buffer.concat([bytes, Buffer.from(' ')]));
      await expect(verifyRelease(f.release)).rejects.toThrow();
      await writeFile(path, bytes);
    }
    await verifyRelease(f.release);
  });
});

describe('closed release verification', () => {
  it('rejects extra files, private-record omission, byte tamper and rewritten manifest', async () => {
    const f = await ready(); await publish(f.plan, f.checked.approval, f.release);
    for (const name of ['private/source.json', 'private/plan.json', 'private/approval.json', 'proof.html', 'COMPLETE.json', 'public/square/R001.png']) {
      const path = join(f.release, name), bytes = await readFile(path); await rm(path);
      await expect(verifyRelease(f.release)).rejects.toThrow(); await writeFile(path, bytes);
    }
    for (const name of ['public/extra.png', 'private/leak.txt', 'secret.txt']) {
      await writeFile(join(f.release, name), 'extra'); await expect(verifyRelease(f.release)).rejects.toThrow(); await rm(join(f.release, name));
    }
    for (const name of ['manifest.json', 'public/buyer-line-sheet.pdf', 'public/square/R001.png']) {
      const path = join(f.release, name), original = await readFile(path), bad = Buffer.from(original); bad[20] = bad[20]! ^ 1;
      await writeFile(path, bad); await expect(verifyRelease(f.release)).rejects.toThrow(); await writeFile(path, original);
    }
    await expect(verifyRelease(f.release)).resolves.toBeDefined();
  });
  it('rejects CRC/name/size/central-directory/closure ZIP changes without inflation', async () => {
    const f = await ready(); await publish(f.plan, f.checked.approval, f.release);
    const path = join(f.release, 'client.zip'), original = await readFile(path);
    const central = original.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    for (const offset of [14, 18, 22, 30, central + 42, original.length - 6]) {
      const bad = Buffer.from(original); bad[offset] = bad[offset]! ^ 0xff; await writeFile(path, bad); await expect(verifyRelease(f.release)).rejects.toThrow('zip-');
    }
    for (const bad of [Buffer.concat([original, Buffer.from('trailing')]), original.subarray(0, original.length - 1)]) {
      await writeFile(path, bad); await expect(verifyRelease(f.release)).rejects.toThrow('zip-size');
    }
    await writeFile(path, original); await verifyRelease(f.release);
  });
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
  it('refuses release records changed after their successful read', async () => {
    const f = await ready(); await publish(f.plan, f.checked.approval, f.release);
    const verify = archive.verifyZip;
    vi.spyOn(archive, 'verifyZip').mockImplementation(async (root, files) => {
      const result = await verify(root, files); await writeFile(join(root, 'private', 'source.json'), '{}'); return result;
    });
    await expect(verifyRelease(f.release)).rejects.toThrow('source-tree-changed');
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
  it('distinguishes repeated-SKU native image, text and PDF links and names target holds', async () => {
    const f = await fixture(2), render = f.render.getMockImplementation()!;
    f.render.mockImplementation(async (channel, p, photo) => {
      if (p.id === 'R002' && channel === 'story') throw new LayoutHold('photo-too-small');
      return render(channel, p, photo);
    });
    const checked = await prepare({ ...f.request, allowHeld: true }, f.plan);
    const html = await readFile(join(f.plan, 'proof.html'), 'utf8');
    for (const row of checked.plan.rows) {
      for (const channel of ['square', 'story', 'banner'] as const) {
        const links = [...html.matchAll(/<a href="([^"]+)" aria-label="([^"]+)"(?: class="preview")?>/gu)]
          .filter(match => match[1] === `public/${channel}/${row.id}.png`);
        if (row.cells.find(cell => cell.target === channel)!.status === 'held') expect(links).toHaveLength(0);
        else {
          expect(links.map(match => match[2])).toEqual([nativeLinkName(row, `${channel} PNG`), nativeLinkName(row, `${channel} PNG`)]);
          expect(html).toContain(`alt="${nativeLinkName(row, `${channel} PNG`)}"`);
        }
      }
      expect(html).toContain(`aria-label="${nativeLinkName(row, 'line-sheet PDF page 1')}"`);
      expect(html).toContain(`href="#promotion-${row.row}" aria-label="${promotionLinkName(row)}"`);
    }
    const [first, second] = checked.plan.rows;
    expect(first!.sku).toBe(second!.sku); expect(first!.price).not.toBe(second!.price);
    expect(nativeLinkName(first!, 'square PNG')).not.toBe(nativeLinkName(second!, 'square PNG'));
    expect(promotionLinkName(second!)).toContain(second!.reasons[0]);
    expect(JSON.parse(await readFile(join(f.plan, 'private', 'approval.json'), 'utf8')).proofSha256).toBe(digest(html));
    await publish(f.plan, checked.approval, f.release); await verifyRelease(f.release);
  });
  it('rejects unknown/repeated CLI flags and does not treat verification as approval', async () => {
    expect(await main(['publish', '--plan', '/x', '--out', '/y'], () => {})).toBe(1);
    expect(await main(['prepare', '--wat'], () => {})).toBe(1);
    expect(await main(['verify', '--out', '/x', '--out', '/y'], () => {})).toBe(1);
  });
});
