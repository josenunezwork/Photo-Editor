import { describe, expect, it } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { flattenOverWhite } from '@/lib/marketplace/render';
import { validateMarketplaceReport } from '@/lib/marketplace/report';
import { classifyMarketplaceImageError, classifyMarketplaceInput, downloadableMarketplaceReport, prepareMarketplaceInput, runMarketplaceBatchInBrowser, type MarketplaceInputItem } from './marketplaceRun';

function pixels(width: number, height: number, disk: boolean) { const rgba = new Uint8Array(width * height * 4); for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) { const i = (y * width + x) * 4, r = Math.hypot(x + .5 - width / 2, y + .5 - height / 2); const alpha = disk ? Math.max(0, Math.min(1, 450.5 - r)) : Number(x >= width / 2 - 6 && x < width / 2 + 6 && y >= height / 2 - 6 && y < height / 2 + 6); const shade = disk ? 1 - .35 * (r / 450) ** 2 : 1; rgba[i] = disk ? Math.round(200 * shade) : 50; rgba[i+1] = disk ? Math.round(40 * shade) : 50; rgba[i+2] = rgba[i+1]!; rgba[i+3] = Math.round(alpha * 255); } return { kind: 'pixels' as const, width, height, rgba }; }
function item(name: string, value: ReturnType<typeof pixels>): MarketplaceInputItem { return { id: name, name, path: name, origin: 'file', load: async () => ({ ...value }) }; }
const options = { profileIds: ['amazon-main'], walmartMin: null, shadow: 'none' as const };
const control = () => ({ signal: new AbortController().signal, progress: () => {} });
describe('marketplace browser run', () => {
  it('classifies PNGs, JPEG, and malformed inputs before routing', async () => {
    const p = pixels(20, 20, false), alpha = encodeRgba8Png({ width: 20, height: 20, data: p.rgba });
    const opaque = p.rgba.slice(); for (let i = 3; i < opaque.length; i += 4) opaque[i] = 255;
    const op = encodeRgba8Png({ width: 20, height: 20, data: opaque });
    const bytes = (v: Uint8Array) => ({ kind: 'bytes' as const, bytes: v });
    expect(await classifyMarketplaceInput(bytes(alpha), false)).toEqual({ route: 'local' });
    expect(await classifyMarketplaceInput(bytes(op), false)).toEqual({ route: 'skip', reason: 'opaque' });
    expect(await classifyMarketplaceInput(bytes(op), true)).toEqual({ route: 'worker' });
    expect(await classifyMarketplaceInput(bytes(new Uint8Array([255,216,255])), false)).toEqual({ route: 'skip', reason: 'jpeg' });
    expect(await classifyMarketplaceInput(bytes(new Uint8Array([255,216,255])), true)).toEqual({ route: 'worker' });
    const oversize = alpha.slice(); new DataView(oversize.buffer).setUint32(16, 40_000_001);
    expect(await classifyMarketplaceInput(bytes(oversize), false)).toEqual({ route: 'skip', reason: 'too-large' });
    expect(await classifyMarketplaceInput({ kind: 'pixels', width: 40_000_001, height: 1, rgba: new Uint8Array(4) }, false)).toEqual({ route: 'skip', reason: 'too-large' });
    const corrupt = alpha.slice(); corrupt[50] = (corrupt[50]! + 1) % 256;
    expect(await classifyMarketplaceInput(bytes(corrupt), false)).toEqual({ route: 'skip', reason: 'undecodable' });
    const high = alpha.slice(); high[24] = 16; expect(await classifyMarketplaceInput(bytes(high), false)).toEqual({ route: 'skip', reason: 'high-bit-depth' });
    expect(await classifyMarketplaceInput(bytes(new Uint8Array([1])), false)).toEqual({ route: 'skip', reason: 'undecodable' });
    const tagged = new Uint8Array(alpha.length + 12); tagged.set(alpha.subarray(0,33)); tagged.set([0,0,0,0,105,67,67,80,0,0,0,0],33); tagged.set(alpha.subarray(33),45);
    expect(await classifyMarketplaceInput(bytes(tagged), false)).toEqual({ route: 'skip', reason: 'colour-managed' });
    expect(await classifyMarketplaceInput({ kind: 'pixels', width: 2, height: 2, rgba: new Uint8Array(3) }, false)).toEqual({ route: 'skip', reason: 'undecodable' });
  });
  it('flags a damaged JPEG as undecodable and a >16 MP JPEG as too-large on intake', async () => {
    const corruptJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x43, 0x4f, 0x52, 0x52, 0x55, 0x50, 0x54]);
    const broken: MarketplaceInputItem = { id: 'broken', name: 'broken.jpg', path: 'broken.jpg', origin: 'file', load: async () => ({ kind: 'bytes', bytes: corruptJpeg }) };
    expect((await prepareMarketplaceInput(broken, new AbortController().signal)).route).toEqual({ route: 'skip', reason: 'undecodable' });
    const bigJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08, 4000 >>> 8, 4000 & 0xff, 6000 >>> 8, 6000 & 0xff, 1, 1, 17, 0]);
    const big: MarketplaceInputItem = { id: 'big', name: 'big.jpg', path: 'big.jpg', origin: 'file', load: async () => ({ kind: 'bytes', bytes: bigJpeg }) };
    const preparedBig = await prepareMarketplaceInput(big, new AbortController().signal);
    expect(preparedBig.route).toEqual({ route: 'skip', reason: 'too-large' });
    expect(preparedBig.size).toEqual({ width: 6000, height: 4000 });
    const runResult = await runMarketplaceBatchInBrowser([broken, big], options, {}, control());
    expect(runResult.skipped.map(s => [s.item.id, s.reason])).toEqual([['broken', 'undecodable'], ['big', 'too-large']]);
  });
  it('renders fixtures and validates the downloadable report', async () => {
    const start = performance.now(); const result = await runMarketplaceBatchInBrowser([item('cutout-disk.png', pixels(1200,1200,true)), item('tiny-dot.png', pixels(400,400,false))], options, {}, control());
    console.log('marketplace fixture elapsed ms', Math.round(performance.now() - start), 'disk profile ms', Math.round(Object.values(result.report.images[0]!.timingsMs).reduce((a,b) => a+b, 0)), result.report.images.map(i => [i.stem, i.outputs[0]?.verdict.overall, i.outputs[0]?.verdict.rules.filter(r => r.verdict === 'fail').map(r => r.rule)]));
    expect(validateMarketplaceReport(downloadableMarketplaceReport(result)).ok).toBe(true); expect(result.report.summary.checked).toBe(2);
    expect(result.report.images[0]!.outputs[0]!.verdict.overall).toBe('pass'); expect(result.report.images[0]!.outputs[0]!.verdict.rules.filter(r => r.verdict === 'fail')).toEqual([]);
    expect(result.report.images[1]!.outputs[0]!.verdict.overall).toBe('fail'); expect(result.report.images[1]!.outputs[0]!.verdict.rules.filter(r => r.verdict === 'fail').map(r => r.rule)).toEqual(['enlargement']);
  }, 120000);
  it('routes an opaque image through the worker port', async () => {
    const p = pixels(400, 400, false); const rgba = p.rgba.slice(); for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255; const bytes = encodeRgba8Png({ width: 400, height: 400, data: rgba });
    const input: MarketplaceInputItem = { id: 'worker', name: 'worker.png', path: 'worker.png', origin: 'file', load: async () => ({ kind: 'bytes', bytes }) };
    const alpha = new Float32Array(400 * 400); const foreground = p.rgba.slice(); for (let i = 0; i < alpha.length; i++) { alpha[i] = p.rgba[i * 4 + 3]! / 255; foreground[i * 4 + 3] = 255; }
    const worker = { status: async () => ({ ready: true, sam: 'sam31' as const, revision: 'test' }), cutout: async () => ({ width: 400, height: 400, sourceRgba: flattenOverWhite(p.rgba), alpha, foreground, segmentation: { route: 'sam31-box' as const, status: 'uncertain' as const, reason: 'test' }, revisions: { model: 'fake-v1' } }), shadow: async () => { throw new Error('unused'); } };
    const result = await runMarketplaceBatchInBrowser([input], options, { worker }, control()); expect(result.report.images[0]?.segmentation?.route).toBe('sam31-box'); expect(result.report.toolRevisions['worker.model']).toBe('fake-v1'); expect(result.report.images[0]?.outputs[0]?.verdict.rules.find(r => r.rule === 'segmentation')?.verdict).toBe('fail');
  }, 120000);
  it('produces deterministic bytes and report content', async () => {
    const input = [item('tiny.png', pixels(400,400,false))]; const a = await runMarketplaceBatchInBrowser(input, options, {}, control()), b = await runMarketplaceBatchInBrowser(input, options, {}, control());
    expect(new Uint8Array(await a.files.values().next().value!.arrayBuffer())).toEqual(new Uint8Array(await b.files.values().next().value!.arrayBuffer()));
    const clean = (value: typeof a.report) => ({ ...value, createdAt: '', images: value.images.map(image => ({ ...image, timingsMs: {} })) }); expect(clean(a.report)).toEqual(clean(b.report));
  }, 120000);
  it('stops atomically and refuses unsupported shadows', async () => {
    const controller = new AbortController(); const p = pixels(400,400,false);
    let secondLoaded = false; const second = { ...item('b.png', p), load: async () => { secondLoaded = true; return { ...p }; } };
    const result = await runMarketplaceBatchInBrowser([item('a.png', p), second], options, {}, { signal: controller.signal, progress: done => { if (done === 1) controller.abort(); } });
    expect(result.stopped).toBe(true); expect(result.report.images).toHaveLength(1); expect(secondLoaded).toBe(false);
    await expect(runMarketplaceBatchInBrowser([], { ...options, shadow: 'contact-soft' }, {}, control())).rejects.toThrow('image engine');
  }, 120000);
});


it('isolates an empty matte and lists unavailable inputs without invalid report images', async () => {
  const empty = { kind: 'pixels' as const, width: 20, height: 20, rgba: new Uint8Array(1600) };
  const unavailable = { ...item('missing.png', empty), load: async () => { throw new Error('missing'); } };
  const result = await runMarketplaceBatchInBrowser([item('empty.png', empty), unavailable, item('tiny.png', pixels(400,400,false))], options, {}, control());
  expect(result.report.images[0]?.error).toContain('empty-matte');
  expect(classifyMarketplaceImageError(result.report.images[0]?.error)).toBe('empty-matte');
  expect(classifyMarketplaceImageError('encode-failed: png buffer truncated')).toBe('encode-failed');
  expect(classifyMarketplaceImageError('unexpected stack trace')).toBe('unknown');
  expect(classifyMarketplaceImageError(null)).toBe('unknown');
  expect(result.report.images[1]?.outputs).toHaveLength(1);
  expect(result.skipped.map(entry => entry.reason)).toEqual(['unavailable']);
  expect(validateMarketplaceReport(result.report).ok).toBe(true);
});

it.each([false, true])('retains an opaque background only after the explicit choice (%s)', async keepBackground => {
  const source = pixels(40, 40, false);
  for (let i = 3; i < source.rgba.length; i += 4) source.rgba[i] = 255;
  const input = { ...item('opaque.png', source), keepBackground };
  const result = await runMarketplaceBatchInBrowser([input], { ...options, profileIds: ['shopify'] }, {}, control());
  expect(result.skipped).toHaveLength(keepBackground ? 0 : 1);
  expect(result.report.images).toHaveLength(keepBackground ? 1 : 0);
  if (keepBackground) {
    expect(result.files.size).toBe(1);
    expect(result.report.images[0]!.segmentation).toBeNull();
    expect(result.report.images[0]!.error).toBeNull();
  }
});
