import { describe, expect, it, vi } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { prepareGeneralImageCollectionSelectionSheet } from './collectionSelectionPrepare';
import { CollectionSourceRegistry } from './collectionSourceRegistry';
import type { GeneralImageCollectionImageMember } from './collectionTypes';

const current = { isCurrent: () => true };
async function fixture() {
  const registry = new CollectionSourceRegistry();
  const inputs = Array.from({ length: 3 }, (_, index) => ({ memberId: `member-${index}`, ordinal: index,
    file: new File([Uint8Array.from(encodeRgba8Png({ width: 1, height: 1, data: new Uint8Array([index, 90, 31, 1]) })).buffer], `private-${index}.png`, { type: 'image/png' }) }));
  const census = await registry.census(inputs, current);
  const members: GeneralImageCollectionImageMember[] = census.flatMap(entry => entry.status === 'failed' ? [] : [{ kind: 'image' as const, memberId: entry.memberId, index: entry.ordinal, source: entry.descriptor.sourceIdentity, invocation: { parameters: [], referenceBindings: [] }, invocationDigest: 'a'.repeat(64) }]);
  return { registry, members, inputs };
}

describe('collection sample sheet preparation', () => {
  it('verifies and clears one original buffer at a time and retains only a releasable bounded sheet', async () => {
    const { registry, members } = await fixture();
    const read = registry.readSamplePixels.bind(registry);
    let previous: Uint8Array | null = null;
    vi.spyOn(registry, 'readSamplePixels').mockImplementation(async (...args) => {
      if (previous) expect(previous.every(value => value === 0)).toBe(true);
      previous = await read(...args); return previous;
    });
    const sheet = await prepareGeneralImageCollectionSelectionSheet(registry, members, current);
    expect(sheet).not.toBeNull();
    expect(previous!.every(value => value === 0)).toBe(true);
    expect(sheet!.sampleMembers.map(member => member.memberId)).toEqual(members.map(member => member.memberId));
    expect(sheet!.identity.pngSha256).toBe(await sha256Bytes(sheet!.png));
    expect(sheet!.png.byteLength).toBeLessThanOrEqual(6_000_000);
    expect(JSON.stringify(sheet!.identity)).not.toContain('private-');
    const png = sheet!.png; sheet!.release(); sheet!.release();
    expect(png.every(value => value === 0)).toBe(true);
    expect(() => sheet!.png).toThrow('collection-selection-sheet-released');
  });
  it('fails a missing frozen member without replacing it with another eligible original', async () => {
    const { registry, members } = await fixture();
    registry.remove(members[1]!.memberId);
    const reads = vi.spyOn(registry, 'readSamplePixels');
    await expect(prepareGeneralImageCollectionSelectionSheet(registry, members, current)).rejects.toMatchObject({ name: 'CollectionSourceRequiredError' });
    expect(reads).toHaveBeenCalledTimes(2);
  });
  it('offers no sample for one distinct identity and stops after an awaited stale read', async () => {
    const { registry, members } = await fixture();
    expect(await prepareGeneralImageCollectionSelectionSheet(registry, members.slice(0, 1), current)).toBeNull();
    let alive = true; const read = registry.readSamplePixels.bind(registry); let transferred: Uint8Array | null = null;
    vi.spyOn(registry, 'readSamplePixels').mockImplementation(async (...args) => { transferred = await read(...args); alive = false; return transferred; });
    await expect(prepareGeneralImageCollectionSelectionSheet(registry, members, { isCurrent: () => alive })).rejects.toMatchObject({ name: 'AbortError' });
    expect(transferred!.every(value => value === 0)).toBe(true);
  });
});
