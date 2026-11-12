import { describe, expect, it, vi } from 'vitest';
import type { CollectionCensusEntry } from '@/lib/automation/generalImage/collection/collectionSourceRegistry';
import type { GeneralImageCollectionMember } from '@/lib/automation/generalImage/collection/collectionTypes';
import type { CollectionSourceRegistry } from '@/lib/automation/generalImage/collection/collectionSourceRegistry';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import { digestGeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodProtocol';
import { digestGeneralImageCollectionSampleSheet } from '@/lib/automation/generalImage/collection/collectionSampleSelectionProtocol';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { prepareCollectionManifest } from './collectionPrepare';

const mocked = vi.hoisted(() => ({ prepare: vi.fn() }));
vi.mock('@/lib/automation/generalImage/collection/collectionSelectionPrepare', () => ({ prepareGeneralImageCollectionSelectionSheet: mocked.prepare }));
const definition: GeneralImageMethodVersion['definition'] = { schema: 'general-image-method-v1', name: 'Warm', purpose: 'Warm a photo', appliesWhen: 'A source is present', excludes: '', guidance: 'Preserve alpha.', parameters: [], referenceSlots: [], artifact: { kind: 'python', program: 'def edit(images, context): pass' } };
const census = ['a', 'b'].map((hash, ordinal) => ({ memberId: `member-${ordinal}`, ordinal, name: `private-${ordinal}.png`, status: 'ready', descriptor: { memberId: `member-${ordinal}`, ordinal, sourceIdentity: { originalSha256: hash.repeat(64), sourcePixelDigest: hash.repeat(64), width: 1, height: 1, encodedBytes: 80, decodeRevision: 'general-image-raster-decode-v1' } } })) as unknown as readonly CollectionCensusEntry[];
const status: GeneralImageWorkerStatus = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', providerReady: true, provider: 'openai', model: 'routine', modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null, collection: { version: 'general-image-collection-v1', ready: true }, collectionSelection: { version: 'general-image-collection-sample-trial-v1', ready: true } };
async function input() {
  const method: GeneralImageMethodVersion = { methodId: 'method', version: 1, contentDigest: await digestGeneralImageMethodDefinition(definition), parentDigest: null, definition, provenance: { model: 'test', route: 'routine' } };
  return { census, method, status, values: {}, goal: 'Warm these photos', criteria: ['Preserve shadows'], sharePreviews: true, shareImageService: false, budgets: { modelMicros: 20_000_000, imageMicros: 0, totalMicros: 20_000_000 }, sampleRegistry: {} as Pick<CollectionSourceRegistry, 'readSamplePixels'> };
}
async function preparedFactory() {
  const identity = { version: 'general-image-cohort-contact-sheet-v1' as const, width: 1152, height: 320, pngSha256: 'f'.repeat(64), cells: ['a', 'b'].map((hash, index) => ({ index, sourcePixelDigest: hash.repeat(64), sourceWidth: 1, sourceHeight: 1, x: index * 384, y: 0, width: 384, height: 320 })) };
  const sheetDigest = await digestGeneralImageCollectionSampleSheet(identity);
  const png = new Uint8Array([1, 2, 3]); const release = vi.fn(() => png.fill(0));
  mocked.prepare.mockImplementation(async (_registry, members: readonly GeneralImageCollectionMember[]) => ({ sampleMembers: members.filter(member => member.kind === 'image'), identity, sheetDigest, png, release }));
  return { png, release };
}

describe('sample-trial immutable intake', () => {
  it('binds the private prepared sheet and leaves choice to the worker', async () => {
    const asset = await preparedFactory(); const base = await input();
    const prepared = await prepareCollectionManifest({ ...base, sampleTrial: true, current: { isCurrent: () => true }, onSamplePrepared: vi.fn() });
    expect(prepared?.manifest.canaryPolicy).toMatchObject({ kind: 'sample-trial', memberIds: ['member-0', 'member-1'], model: status.modelRouting.routine.model });
    expect(prepared?.selectionSheetPng).toBe(asset.png);
    expect(JSON.stringify(prepared?.manifest)).not.toContain('private-');
    expect(Object.prototype.hasOwnProperty.call(prepared?.manifest, 'chosenIndex')).toBe(false);
    expect(prepared?.manifest.budgets).toEqual(base.budgets);
  });
  it('releases private preview bytes when currentness is revoked before the final frozen result', async () => {
    const asset = await preparedFactory(); const base = await input(); let current = true;
    expect(await prepareCollectionManifest({ ...base, sampleTrial: true, current: { isCurrent: () => current }, onSamplePrepared: () => { current = false; } })).toBeNull();
    expect(asset.release).toHaveBeenCalled(); expect([...asset.png]).toEqual([0, 0, 0]);
  });
  it('does not create a sheet for default first-eligible submission', async () => {
    mocked.prepare.mockClear(); const base = await input();
    const prepared = await prepareCollectionManifest(base);
    expect(prepared?.manifest.canaryPolicy).toEqual({ kind: 'first-eligible' });
    expect(mocked.prepare).not.toHaveBeenCalled(); expect(prepared?.selectionSheetPng).toBeUndefined();
  });
});
