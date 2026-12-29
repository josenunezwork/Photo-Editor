import { beforeEach, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { renderMarketplaceProfile, type RenderedProfile } from '@/lib/marketplace/render';
import { validateMarketplaceReport } from '@/lib/marketplace/report';
import { classifyMarketplaceInput, downloadableMarketplaceReport, MARKETPLACE_PREVIEW_MAX_EDGE, MAX_RESULT_BYTES, prepareMarketplaceInput, runMarketplaceBatchInBrowser, type LoadedInput, type MarketplaceInputItem } from './marketplaceRun';

vi.mock('@/lib/marketplace/render', async original => ({
  ...await original<typeof import('@/lib/marketplace/render')>(), renderMarketplaceProfile: vi.fn(),
}));
const options = { profileIds: ['amazon-main'], walmartMin: null, shadow: 'none' as const };
const control = () => ({ signal: new AbortController().signal, progress: () => {} });
function rendered(profileId: string, side = 16, byteLength = 3): RenderedProfile {
  return { bytes: new Uint8Array(byteLength), format: 'png',
    canvasChoice: { width: side, height: side, reason: 'full', fullScale: 1, scale: 1 },
    metrics: { width: side, height: side, bgExact255Fraction: 1, fillLongest: .8, fillArea: .5, components: 1, drift: { p99: 0, max: 0 }, centreOffset: { x: 0, y: 0 }, groundline: null },
    verdict: { profileId, overall: 'pass', driftOverride: false, rules: [], notChecked: ['text', 'props', 'packaging-claims'] },
    layoutPolicy: {}, timingsMs: {} } as unknown as RenderedProfile;
}
beforeEach(() => { vi.mocked(renderMarketplaceProfile).mockReset().mockImplementation(async ({ profile }) => rendered(profile.id)); });
const rgba = () => new Uint8Array([10, 20, 30, 255, 0, 0, 0, 0, 10, 20, 30, 255, 0, 0, 0, 0]);
function trackedInputs(count: number, kind: 'bytes' | 'pixels' = 'pixels') {
  const containers: LoadedInput[] = [];
  const bytes = (input: LoadedInput) => input.kind === 'bytes' ? input.bytes : input.rgba;
  const items: MarketplaceInputItem[] = Array.from({ length: count }, (_, i) => ({ id: String(i), name: `${i}.png`, path: `${i}.png`, origin: 'file', async load() {
    // Retained containers instrument release without GC timing or large allocations.
    expect(containers.every(input => bytes(input).byteLength === 0)).toBe(true);
    const input: LoadedInput = kind === 'bytes' ? { kind, bytes: encodeRgba8Png({ width: 2, height: 2, data: rgba() }) } : { kind, width: 2, height: 2, rgba: rgba() };
    containers.push(input); return input;
  } }));
  return { items, containers, assertReleased: () => expect(containers.every(input => bytes(input).byteLength === 0)).toBe(true) };
}
it.each(['bytes', 'pixels'] as const)('intakes 200 %s sources with loaders/metadata only and releases each run input before the next', async kind => {
  const tracked = trackedInputs(200, kind);
  const prepared = [];
  for (const item of tracked.items) {
    const entry = await prepareMarketplaceInput(item, control().signal);
    expect(entry.item.load).toBe(item.load);
    expect(Object.keys(entry.item).sort()).toEqual(['id', 'identity', 'load', 'name', 'origin', 'path']);
    expect(entry.size).toEqual({ width: 2, height: 2 });
    expect(entry.route).toEqual({ route: 'local' });
    prepared.push(entry.item);
  }
  tracked.assertReleased();
  const result = await runMarketplaceBatchInBrowser(prepared, options, {}, control());
  tracked.assertReleased();
  expect(tracked.containers).toHaveLength(400);
  expect(result.completion).toEqual({ state: 'complete', planned: 200, completed: 200, skipped: 0, unfinished: 0 });
});
it('reclassifies mutable sources and refuses changed content, dimensions, or access', async () => {
  const tracked = trackedInputs(4);
  const prepared = []; for (const item of tracked.items) prepared.push(await prepareMarketplaceInput(item, control().signal));
  const changed = prepared.map(entry => entry.item);
  changed[0] = { ...changed[0]!, async load() { const data = rgba(); data[0] = 99; return { kind: 'pixels', width: 2, height: 2, rgba: data }; } };
  changed[1] = { ...changed[1]!, async load() { return { kind: 'pixels', width: 1, height: 4, rgba: rgba() }; } };
  changed[2] = { ...changed[2]!, async load() { throw new Error('permission lost'); } };
  changed[3] = { ...changed[3]!, async load() { const data = rgba(); for (let i = 3; i < data.length; i += 4) data[i] = 255; return { kind: 'pixels', width: 2, height: 2, rgba: data }; } };
  const result = await runMarketplaceBatchInBrowser(changed, options, {}, control());
  expect(result.skipped.map(entry => entry.reason)).toEqual(['changed', 'changed', 'unavailable', 'changed']);
  expect(renderMarketplaceProfile).not.toHaveBeenCalled();
  expect(result.completion).toEqual({ state: 'complete', planned: 4, completed: 0, skipped: 4, unfinished: 0 });
  const bytes: LoadedInput = { kind: 'bytes', bytes: encodeRgba8Png({ width: 2, height: 2, data: rgba() }) };
  expect(await classifyMarketplaceInput(bytes, false)).toEqual({ route: 'local' });
  const opaque = rgba(); for (let i = 3; i < opaque.length; i += 4) opaque[i] = 255;
  bytes.bytes = encodeRgba8Png({ width: 2, height: 2, data: opaque });
  expect(await classifyMarketplaceInput(bytes, false)).toEqual({ route: 'skip', reason: 'opaque' });
});
it.each([1, 2])('bounds encoded files plus small decoded previews and discards partial images (%s profiles)', async profileCount => {
  const encodedBytes = 12 * 1024 * 1024;
  vi.mocked(renderMarketplaceProfile).mockImplementation(async ({ profile }) => rendered(profile.id, 2048, encodedBytes));
  const tracked = trackedInputs(10);
  const result = await runMarketplaceBatchInBrowser(tracked.items, { ...options, profileIds: ['amazon-main', 'shopify'].slice(0, profileCount) }, {}, control());
  const previewDecoded = MARKETPLACE_PREVIEW_MAX_EDGE * MARKETPLACE_PREVIEW_MAX_EDGE * 4;
  const admitted = Math.floor(MAX_RESULT_BYTES / (encodedBytes + previewDecoded) / profileCount);
  expect(result.completion).toEqual({ state: 'result-limit', planned: 10, completed: admitted, skipped: 0, unfinished: 10 - admitted });
  expect(result.files.size).toBe(admitted * profileCount);
  expect(result.previews.size).toBe(admitted * profileCount);
  expect(result.report.images.every(image => image.outputs.length === profileCount)).toBe(true);
  expect(tracked.containers).toHaveLength(admitted + 1);
  tracked.assertReleased();
  expect(validateMarketplaceReport(JSON.parse(JSON.stringify(downloadableMarketplaceReport(result)))).ok).toBe(true);
});

it('fits 30 full-size 2000x2000 outputs within MAX_RESULT_BYTES by keeping small previews instead of full decoded bitmaps', async () => {
  const checked = { width: 320, height: 320, rgba: new Uint8Array(320 * 320 * 4).fill(255) };
  vi.mocked(renderMarketplaceProfile).mockImplementation(async ({ profile }) => ({
    ...rendered(profile.id, 2000, 1024 * 1024), checked,
  }));
  const tracked = trackedInputs(30);
  const result = await runMarketplaceBatchInBrowser(tracked.items, options, {}, control());
  expect(result.completion).toEqual({ state: 'complete', planned: 30, completed: 30, skipped: 0, unfinished: 0 });
  expect(result.files.size).toBe(30);
  expect(result.previews.size).toBe(30);
  const firstPreview = [...result.previews.values()][0]!;
  const view = new DataView(await firstPreview.arrayBuffer());
  expect([view.getUint32(16), view.getUint32(20)]).toEqual([MARKETPLACE_PREVIEW_MAX_EDGE, MARKETPLACE_PREVIEW_MAX_EDGE]);
  tracked.assertReleased();
});
it('downloads truthful v1 counts after stopping ten inputs with three completed', async () => {
  const tracked = trackedInputs(10), abort = new AbortController();
  const result = await runMarketplaceBatchInBrowser(tracked.items, options, {}, { signal: abort.signal, progress: done => { if (done === 3) abort.abort(); } });
  const report = JSON.parse(JSON.stringify(downloadableMarketplaceReport(result)));
  expect(report.schema).toBe('marketplace-batch-report-v1');
  expect(report.completion).toEqual({ state: 'stopped', planned: 10, completed: 3, skipped: 0, unfinished: 7 });
  expect(report.images).toHaveLength(3);
  expect(validateMarketplaceReport(report).ok).toBe(true);
  expect(tracked.containers).toHaveLength(3);
  tracked.assertReleased();
});
it('releases the active input on abort and render failure', async () => {
  const tracked = trackedInputs(2), abort = new AbortController();
  vi.mocked(renderMarketplaceProfile).mockImplementationOnce(async () => { throw new Error('render failed'); }).mockImplementationOnce(async ({ profile }) => { abort.abort(); return rendered(profile.id); });
  const result = await runMarketplaceBatchInBrowser(tracked.items, options, {}, { signal: abort.signal, progress: () => {} });
  tracked.assertReleased();
  expect(result.report.images[0]?.error).toBe('render failed');
  expect(result.completion).toEqual({ state: 'stopped', planned: 2, completed: 1, skipped: 0, unfinished: 1 });
});
it('refuses an oversized output before rendering or allocating its pixels', async () => {
  const tracked = trackedInputs(1);
  const result = await runMarketplaceBatchInBrowser(tracked.items, { ...options, profileIds: ['walmart'], walmartMin: 5000 }, {}, control());
  expect(renderMarketplaceProfile).not.toHaveBeenCalled();
  expect(result.completion).toEqual({ state: 'result-limit', planned: 1, completed: 0, skipped: 0, unfinished: 1 });
  tracked.assertReleased();
});
it('keeps completed downloads when a later source digest fails', async () => {
  const tracked = trackedInputs(3);
  const digest = crypto.subtle.digest.bind(crypto.subtle);
  let calls = 0;
  const spy = vi.spyOn(crypto.subtle, 'digest').mockImplementation((algorithm, data) => {
    // Preset, first source, first layout, then the second source.
    if (++calls === 4) return Promise.reject(new Error('digest failed'));
    return digest(algorithm, data);
  });
  try {
    const result = await runMarketplaceBatchInBrowser(tracked.items, options, {}, control());
    expect(result.files.size).toBe(2);
    expect(result.skipped.map(entry => entry.item.name)).toEqual(['1.png']);
    tracked.assertReleased();
  } finally { spy.mockRestore(); }
});
