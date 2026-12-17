import { describe, expect, it } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { CollectionSourceRegistry, type CollectionSourceDescriptor, type CollectionSelectedSource } from './collectionSourceRegistry';

const current = { isCurrent: () => true };
const rgba = new Uint8Array([201, 99, 31, 1, 111, 88, 55, 0]);
function source(index = 0, data = rgba): CollectionSelectedSource {
  return { memberId: `member-${index}`, ordinal: index, file: new File([Uint8Array.from(encodeRgba8Png({ width: 2, height: 1, data })).buffer], 'same.png', { type: 'image/png' }) };
}
async function admitted(registry: CollectionSourceRegistry, input: CollectionSelectedSource): Promise<CollectionSourceDescriptor> {
  const [entry] = await registry.census([input], current);
  if (!entry || entry.status === 'failed') throw new Error('fixture-intake');
  return entry.descriptor;
}

describe('collection source registry', () => {
  it('observes exact attachment identity and registry generation without exposing a source capability', async () => {
    const registry = new CollectionSourceRegistry();
    const missing = registry.captureCurrentness('member-0');
    const input = source(); const descriptor = await admitted(registry, input);
    const attached = registry.captureCurrentness('member-0');
    expect(missing()).toBe(false); expect(attached()).toBe(true);
    registry.remove('member-0'); expect(attached()).toBe(false);
    await registry.reattach(input, descriptor, current);
    expect(attached()).toBe(false);
    const restored = registry.captureCurrentness('member-0'); expect(restored()).toBe(true);
    registry.clear(); expect(restored()).toBe(false);
    await admitted(registry, input); expect(restored()).toBe(false);
  });

  it('retains all 500 census ordinals including duplicate identities without retaining PNGs', async () => {
    const registry = new CollectionSourceRegistry();
    let completed = 0;
    const entries = await registry.census(Array.from({ length: 500 }, (_, index) => source(index)), { ...current, onProgress: (_, count) => { completed = count; } });
    expect(entries).toHaveLength(500);
    expect(completed).toBe(500);
    expect(entries[0]?.status).toBe('ready');
    expect(entries[499]).toMatchObject({ memberId: 'member-499', ordinal: 499, status: 'duplicate', duplicateOf: 'member-0' });
    expect(JSON.stringify(entries)).not.toMatch(/pngBlob|arrayBuffer|readPixels/);
    expect(registry.has('member-499')).toBe(true);
  });

  it('records unsupported and failed selected files rather than dropping census members', async () => {
    const entries = await new CollectionSourceRegistry().census([
      source(), { memberId: 'unsupported', ordinal: 1, file: new File(['text'], 'photo.png', { type: 'text/plain' }) },
      { memberId: 'broken', ordinal: 2, file: new File(['broken'], 'photo.png', { type: 'image/png' }) },
    ], current);
    expect(entries.map(entry => entry.status)).toEqual(['ready', 'failed', 'failed']);
    expect(entries[1]).toMatchObject({ reason: 'type' });
  });

  it('rechecks original bytes at staging and requires reattachment after a source change', async () => {
    const registry = new CollectionSourceRegistry();
    const initial = source(); let selected = initial.file;
    const input = { ...initial, read: async () => selected };
    const descriptor = await admitted(registry, input);
    selected = source(0, new Uint8Array([1, 2, 3, 255, 4, 5, 6, 255])).file;
    await expect(registry.stage(input.memberId, descriptor, current)).rejects.toMatchObject({ name: 'CollectionSourceRequiredError' });
    expect(registry.has(input.memberId)).toBe(false);
    await expect(registry.reattach({ ...initial, file: selected }, descriptor, current)).rejects.toMatchObject({ name: 'CollectionSourceRequiredError' });
    await registry.reattach(initial, descriptor, current);
    const staged = await registry.stage(input.memberId, descriptor, current);
    expect((await decodeRgba8Png(new Uint8Array(await staged.pngBlob.arrayBuffer()))).data).toEqual(rgba);
    staged.release();
    expect(() => staged.pngBlob).toThrow('source-stage-released');
  });

  it('allows distinct sources to stage concurrently while guarding duplicate staging', async () => {
    const registry = new CollectionSourceRegistry();
    let active = 0; let peak = 0;
    const inputs = Array.from({ length: 4 }, (_, index) => {
      const input = source(index);
      return { ...input, read: async () => { active += 1; peak = Math.max(peak, active); await Promise.resolve(); active -= 1; return input.file; } };
    });
    const entries = await registry.census(inputs, current);
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(4);
    expect(entries.map(entry => entry.ordinal)).toEqual([0, 1, 2, 3]);
    peak = 0;
    const first = entries[0]!;
    if (first.status === 'failed') throw new Error('fixture-intake');
    const second = entries[1]!;
    if (second.status === 'failed') throw new Error('fixture-intake');
    const stagedPromise = registry.stage(first.memberId, first.descriptor, current);
    const secondPromise = registry.stage(second.memberId, second.descriptor, current);
    await expect(registry.stage(first.memberId, first.descriptor, current)).rejects.toThrow('source-registry-busy');
    (await stagedPromise).release();
    (await secondPromise).release();
    expect(peak).toBe(2);
  });

  it('bounds outstanding PNG leases and permits more staging after release', async () => {
    const registry = new CollectionSourceRegistry(); const descriptor = await admitted(registry, source());
    const leases = [];
    for (let index = 0; index < 12; index += 1) leases.push(await registry.stage(descriptor.memberId, descriptor, current));
    await expect(registry.stage(descriptor.memberId, descriptor, current)).rejects.toThrow('collection-staging-limit');
    leases[0]!.release(); leases[0]!.release();
    (await registry.stage(descriptor.memberId, descriptor, current)).release();
    for (const lease of leases) lease.release();
  });

  it('reattaches out-of-order explicit selections by identity with one selection per duplicate member', async () => {
    const registry = new CollectionSourceRegistry();
    const first = source(0); const second = source(1, new Uint8Array([1, 2, 3, 255, 4, 5, 6, 255]));
    const entries = await registry.census([first, second, source(2)], current);
    const descriptors = entries.flatMap(entry => entry.status === 'failed' ? [] : [entry.descriptor]);
    registry.clear();
    expect(await registry.reattachCensus([second.file, first.file], descriptors, current)).toEqual([
      { memberId: first.memberId, status: 'restored' }, { memberId: second.memberId, status: 'restored' }, { memberId: 'member-2', status: 'source-required' },
    ]);
    expect(registry.has('member-2')).toBe(false);
  });

  it('accumulates duplicate reattachment across gestures and preserves good attached readers', async () => {
    const registry = new CollectionSourceRegistry();
    const first = source(0); const second = source(1); const third = source(2);
    const entries = await registry.census([first, second, third], current);
    const expected = entries.flatMap(entry => entry.status === 'failed' ? [] : [entry.descriptor]);
    registry.clear();
    expect(await registry.reattachCensus([first.file], expected, current)).toEqual([
      { memberId: first.memberId, status: 'restored' }, { memberId: second.memberId, status: 'source-required' }, { memberId: third.memberId, status: 'source-required' },
    ]);
    expect(await registry.reattachCensus([second.file], expected, current)).toEqual([
      { memberId: first.memberId, status: 'restored' }, { memberId: second.memberId, status: 'restored' }, { memberId: third.memberId, status: 'source-required' },
    ]);
    const unrelated = source(3, new Uint8Array([1, 2, 3, 255, 4, 5, 6, 255]));
    expect(await registry.reattachCensus([unrelated.file], expected, current)).toEqual([
      { memberId: first.memberId, status: 'restored' }, { memberId: second.memberId, status: 'restored' }, { memberId: third.memberId, status: 'source-required' },
    ]);
    expect(registry.has(third.memberId)).toBe(false);
    await expect(registry.reattach(first, expected[0]!, current)).rejects.toThrow('collection-source-already-attached');
    registry.remove(first.memberId);
    await registry.reattach(first, expected[0]!, current);
    expect(registry.has(first.memberId)).toBe(true);
  });

  it('uses only eligible missing bindings supplied by the caller when earlier duplicates were attempted', async () => {
    const registry = new CollectionSourceRegistry(); const first = source(0); const second = source(1);
    const entries = await registry.census([first, second], current);
    const remaining = entries[1]!;
    if (remaining.status === 'failed') throw new Error('fixture-intake');
    registry.clear();
    expect(await registry.reattachCensus([first.file], [remaining.descriptor], current)).toEqual([{ memberId: second.memberId, status: 'restored' }]);
    expect(registry.has(first.memberId)).toBe(false);
    expect(registry.has(second.memberId)).toBe(true);
  });

  it('revokes census and stage after awaited reads without publishing partial capabilities', async () => {
    const registry = new CollectionSourceRegistry(); const input = source();
    let alive = true;
    await expect(registry.census([{ ...input, read: async () => { alive = false; return input.file; } }], { isCurrent: () => alive })).rejects.toMatchObject({ name: 'AbortError' });
    expect(registry.has(input.memberId)).toBe(false);
    const descriptor = await admitted(registry, input);
    registry.clear();
    await expect(registry.stage(input.memberId, descriptor, current)).rejects.toMatchObject({ name: 'CollectionSourceRequiredError' });
  });
});

// Sample reads transfer only one current buffer, without issuing a PNG staging lease.
describe('collection source sample reads', () => {
  it('verifies original source identity and leaves clearing the transferred pixels to its consumer', async () => {
    const registry = new CollectionSourceRegistry(); const descriptor = await admitted(registry, source());
    const pixels = await registry.readSamplePixels(descriptor, current);
    expect(pixels).toEqual(rgba);
    pixels.fill(0);
    const next = await registry.readSamplePixels(descriptor, current);
    expect(next).toEqual(rgba);
    next.fill(0);
    const staged = await registry.stage(descriptor.memberId, descriptor, current);
    await expect(registry.readSamplePixels(descriptor, current)).rejects.toThrow('collection-staging-limit');
    staged.release();
  });

  it('refuses changed sample sources without silently substituting another member', async () => {
    const registry = new CollectionSourceRegistry(); const first = source(); let file = first.file;
    const descriptor = await admitted(registry, { ...first, read: async () => file });
    file = source(1, new Uint8Array([1, 2, 3, 255, 4, 5, 6, 255])).file;
    await expect(registry.readSamplePixels(descriptor, current)).rejects.toMatchObject({ name: 'CollectionSourceRequiredError' });
    expect(registry.has(descriptor.memberId)).toBe(false);
  });
});
