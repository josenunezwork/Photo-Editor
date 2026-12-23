import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { openArtifactCapsule } from './artifacts';
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encode } from '../../catalogCards/compose';
import { verify as catalogVerify } from '../../catalogCards/workflow';
import type { Plan as CatalogPlan } from '../../catalogCards/contract';
import { producers, type SheetModule } from './producers';
import { producerIdentity } from './producerRuntime';
import { prepare, publish } from './workflow';
import { reviewPlan } from './verified';
import { main } from './main';
import { SIZES, json, parsePlan, sha256, type Request, type Plan } from './contract';
import { cellKey, reuseSummary, type CellInput, type InstallationIdentity, type ProducerIdentity } from './renderIdentity';
import * as io from './io';
import type { ChannelId, RenderedChannel } from '../types';

vi.mock('../../catalogCards/workflow', () => ({ verify: vi.fn() }));
vi.mock('./producers', () => ({ producers: vi.fn() }));
vi.mock('./producerRuntime', () => ({ producerIdentity: vi.fn(), stopped: () => {} }));
const roots: string[] = [];
let seedRoot = '';
let seedCatalog = '';
let seed: { plan: string; release: string } | null = null;
async function resetCatalog() {
  await rm(seedCatalog, { recursive: true, force: true });
  await mkdir(join(seedCatalog, 'evidence/photos'), { recursive: true });
  await mkdir(join(seedCatalog, 'evidence/batch'));
  await writeFile(join(seedCatalog, 'evidence/photos/SKU.png'), encode(16, 16, Buffer.alloc(16 * 16 * 4, 255)));
  await writeFile(join(seedCatalog, 'evidence/batch/font.ttf'), Buffer.from('test-font'));
}
beforeAll(async () => {
  seedRoot = await mkdtemp(join(await realpath(tmpdir()), 'campaign-reuse-seed-'));
  seedCatalog = join(seedRoot, 'catalog');
});
afterEach(async () => {
  vi.restoreAllMocks();
  for (const p of roots.splice(0)) await rm(p, { recursive: true, force: true });
  if (seedCatalog) await resetCatalog();
});
afterAll(async () => { if (seedRoot) await rm(seedRoot, { recursive: true, force: true }); });
const installation = (() => {
  const value = { version: 1 as const, source: '1'.repeat(64), dependencies: '2'.repeat(64), native: '3'.repeat(64), node: '4'.repeat(64),
    versions: { node: '24', v8: '13', icu: '78', unicode: '17', zlib: '1' }, platform: 'test', arch: 'test', os: { release: 'test', version: 'test', system: '5'.repeat(64), cpu: 'test' }, loader: 'test' };
  return { ...value, fingerprint: sha256(JSON.stringify(value)) } satisfies InstallationIdentity;
})();
const recipe = json({ design: {}, photo: {}, fit: {}, photoRules: {}, layoutCaps: {}, rasterLimits: {}, encoding: {}, text: {} });
const pngs = new Map<ChannelId, Buffer>();
function png(channel: ChannelId): Buffer {
  if (!pngs.has(channel)) { const size = SIZES[channel]; pngs.set(channel, encode(size.width, size.height, Buffer.alloc(size.width * size.height * 4, 255))); }
  return pngs.get(channel)!;
}
function pdf(): Buffer {
  const bodies = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << >> /Contents 4 0 R >>', '<< /Length 0 >>\nstream\n\nendstream'];
  let body = '%PDF-1.7\n'; const offsets: number[] = [];
  for (const [i, value] of bodies.entries()) { offsets.push(Buffer.byteLength(body)); body += `${i + 1} 0 obj\n${value}\nendobj\n`; }
  const xref = Buffer.byteLength(body);
  return Buffer.from(body + `xref\n0 5\n0000000000 65535 f \n${offsets.map(n => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
}
class LayoutHold extends Error {}
async function fixture(publishable = false) {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'campaign-reuse-')); roots.push(root);
  const catalog = seedCatalog; await resetCatalog();
  const photo = encode(16, 16, Buffer.alloc(16 * 16 * 4, 255)), font = Buffer.from('test-font');
  const source: CatalogPlan = { version: 1, engine: 'a'.repeat(64), width: 1, height: 1,
    config: { batch: '/offline', photos: '/offline', box: { x: 0, y: 0, width: 1, height: 1 }, skuField: 'sku', approvedSrgbWhite: true, allowHeld: true },
    originals: { batch: { root: '1:1', files: [] }, photos: { root: '1:2', files: [] } },
    batch: [{ name: 'font.ttf', bytes: font.length, sha256: sha256(font) }], photos: [{ name: 'SKU.png', bytes: photo.length, sha256: sha256(photo) }],
    rows: [1, 2].map(i => ({ row: i, id: `R${i}`, sku: 'SKU', fields: { product: 'Literal product', price: `0${i}.50`, sku: 'SKU' }, master: 'master.png', masterSha256: 'b'.repeat(64),
      photos: [{ name: 'SKU.png', bytes: photo.length, sha256: sha256(photo) }], status: 'ready', reasons: [], fit: null, output: `old-${i}.png`, outputSha256: 'c'.repeat(64), pixelSha256: 'd'.repeat(64), preview: null })) };
  vi.mocked(catalogVerify).mockResolvedValue(source);
  const producer: ProducerIdentity = { version: 1, installation, native: { renderer: 'test', browser: 'test', platform: 'test', arch: 'test', osRelease: 'test', flags: [], behaviorSha256: 'e'.repeat(64) }, fontSha256: sha256(font) };
  const fence = vi.fn(async () => {});
  vi.mocked(producerIdentity).mockReturnValue({ producer, unavailable: null, identityMs: 0, unchanged: fence });
  const rendered = vi.fn(), reused = vi.fn(), preflight = vi.fn();
  const box = { x: 10, y: 10, width: 20, height: 20 }, textBoxes = Object.fromEntries(['brand', 'product', 'price', 'sku'].map(k => [k, box]));
  const sheet = vi.fn<SheetModule['buildLineSheet']>(async (_context, rows, photoFor) => {
    for (const row of rows) await photoFor(row);
    return { bytes: pdf(), pages: [{ page: 1, rowIds: rows.map(r => r.id) }] };
  });
  vi.mocked(producers).mockResolvedValue({ layouts: { LayoutHold, openLayouts: async context => ({ identity: producer.native,
    render: async () => { throw new Error('must use preflight'); }, close: async () => {},
    planCell: async (channel, p, bytes) => {
      preflight(channel, p); expect(sha256(bytes)).toBe(p.photoSha256);
      const input: CellInput = { version: 1, id: p.id, channel, values: { brand: context.brand.name, product: p.product, price: p.price, priceLabel: context.brand.priceLabel, sku: p.sku },
        fontSha256: sha256(context.font), photoSha256: p.photoSha256, recipe: json({ ...JSON.parse(recipe), design: { accent: context.brand.accent } }) };
      const result = (data: Buffer): RenderedChannel => ({ bytes: data, ...SIZES[channel], photoBox: box, textBoxes });
      return { input, capsule: openArtifactCapsule(), discard: () => {}, render: async () => { rendered(channel, p); return result(png(channel)); },
        reuse: async bytes => { reused(channel, p); return result(bytes); } };
    },
  }) }, sheets: { SheetHold: class extends Error { rowIds: string[] = []; }, buildLineSheet: sheet } });
  const request: Request = { catalog, brand: { name: 'Studio Goods', accent: '#28544c', priceLabel: 'Price' }, productField: 'product', priceField: 'price', allowHeld: true };
  const plan = join(root, 'baseline-plan'), release = join(root, 'release');
  let checked: Awaited<ReturnType<typeof prepare>>;
  // A prior release is immutable and copied per case; republishing also needs the current catalog's tree identity.
  if (seed && !publishable) {
    await cp(seed.plan, plan, { recursive: true });
    await cp(seed.release, release, { recursive: true });
    checked = await reviewPlan(plan);
  } else {
    checked = await prepare(request, plan);
    await publish(plan, checked.approval, release);
    if (!seed) {
      const templatePlan = join(seedRoot, 'plan'), templateRelease = join(seedRoot, 'release');
      await cp(plan, templatePlan, { recursive: true });
      await cp(release, templateRelease, { recursive: true });
      seed = { plan: templatePlan, release: templateRelease };
    }
  }
  rendered.mockClear(); reused.mockClear(); preflight.mockClear(); sheet.mockClear(); vi.mocked(catalogVerify).mockClear();
  return { root, catalog, source, plan, checked, release, request, producer, rendered, reused, preflight, sheet, fence,
    options: { release, approval: checked.approval } };
}
function render(plan: Plan) { if (plan.version !== 2) throw new Error('schema 2 required'); return plan.render; }

describe('one pinned previous campaign edition', () => {
  it('binds installed bytes, all runtime versions, native behavior/flags and platform in each key', () => {
    const producer: ProducerIdentity = { version: 1, installation, native: { renderer: 'test', browser: 'test', platform: 'test', arch: 'test', osRelease: 'test', flags: ['offline'], behaviorSha256: 'e'.repeat(64) }, fontSha256: 'f'.repeat(64) };
    const input: CellInput = { version: 1, id: 'R1', channel: 'square', values: { brand: 'Brand', product: 'Product', price: '01.00', priceLabel: 'Price', sku: 'SKU' }, fontSha256: producer.fontSha256, photoSha256: 'a'.repeat(64), recipe };
    const key = cellKey(producer, input);
    for (const mutate of [
      ...(['source', 'dependencies', 'node', 'native', 'platform', 'arch', 'loader'] as const).map(field => (p: ProducerIdentity) => { p.installation[field] = 'changed'; }),
      ...['node', 'v8', 'icu', 'unicode', 'zlib'].map(field => (p: ProducerIdentity) => { p.installation.versions[field] = 'changed'; }),
      ...(['release', 'version', 'system', 'cpu'] as const).map(field => (p: ProducerIdentity) => { p.installation.os[field] = 'changed'; }),
      ...(['renderer', 'browser', 'platform', 'arch', 'osRelease', 'behaviorSha256'] as const).map(field => (p: ProducerIdentity) => { p.native[field] = 'changed'; }),
      (p: ProducerIdentity) => { p.native.flags = ['different']; },
      (p: ProducerIdentity) => { p.fontSha256 = 'different'; },
    ]) { const changed = structuredClone(producer); mutate(changed); expect(cellKey(changed, input)).not.toBe(key); }
  });
  it('does not allow prior success to bypass current holds', async () => {
    const f = await fixture(); Object.assign(f.source.rows[0]!, { status: 'held', reasons: ['missing-photo'], photos: [], output: null, outputSha256: null });
    const next = await prepare(f.request, join(f.root, 'next'), f.options);
    expect(reuseSummary(render(next.plan))).toMatchObject({ hits: 3, held: 3 }); expect(f.preflight).toHaveBeenCalledTimes(3);
    expect(next.plan.files.some(file => file.rowId === 'R1')).toBe(false);
  });
  it('rejects late previous replacement and source changes, retracting completion', async () => {
    const f = await fixture(), complete = io.complete;
    vi.spyOn(io, 'complete').mockImplementation(async (root, marker, validate) => complete(root, marker, async () => {
      await writeFile(join(f.release, 'public/square/R1.png'), png('square'));
      return validate();
    }));
    await expect(prepare(f.request, join(f.root, 'next'), f.options)).rejects.toThrow();
    await expect(readFile(join(f.root, 'next/COMPLETE.json'))).rejects.toThrow();
    await expect(prepare(f.request, join(f.root, 'next'), f.options)).rejects.toThrow();
  });
  it('refuses overlapping previous/source/output roots and half-specified CLI authority', async () => {
    const f = await fixture();
    await expect(prepare(f.request, join(f.release, 'nested'), f.options)).rejects.toThrow('disjoint');
    await expect(prepare(f.request, join(f.root, 'next'), { ...f.options, release: f.catalog })).rejects.toThrow('disjoint');
    const log = vi.fn(); expect(await main(['prepare', '--reuse-release', f.release], log)).toBe(1);
    expect(log.mock.calls.join()).toContain('required-together');
    expect(await main(['prepare', '--reuse-approval', f.options.approval], log)).toBe(1);
  });
  it('parses and binds input keys, output hashes and every ordered cell independently of an external predecessor', async () => {
    const f = await fixture(), next = await prepare(f.request, join(f.root, 'next'), f.options);
    for (const mutate of [
      (p: Plan) => { render(p).cells[0]!.key = 'a'.repeat(64); },
      (p: Plan) => { render(p).cells[0]!.previousSha256 = 'a'.repeat(64); },
      (p: Plan) => { render(p).cells[0]!.input!.values.price = 'forged'; },
      (p: Plan) => { render(p).cells.pop(); },
      (p: Plan) => { render(p).producer = null; },
      (p: Plan) => { render(p).producer!.installation.versions.zlib = 'changed'; },
    ]) { const p = structuredClone(next.plan); mutate(p); expect(() => parsePlan(p, next.source)).toThrow(); }
    await reviewPlan(join(f.root, 'next'));
  });
});
