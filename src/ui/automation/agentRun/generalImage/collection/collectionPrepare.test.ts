import { describe, expect, it } from 'vitest';
import type { CollectionCensusEntry } from '@/lib/automation/generalImage/collection/collectionSourceRegistry';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import { digestGeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodProtocol';
import { verifyGeneralImageCollectionManifest } from '@/lib/automation/generalImage/collection/collectionProtocol';
import { prepareGeneralImageCollectionReference } from '@/lib/automation/generalImage/collection/collectionReferencePrepare';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { prepareCollectionManifest } from './collectionPrepare';

const definition: GeneralImageMethodVersion['definition'] = { schema: 'general-image-method-v1', name: 'Warm', purpose: 'Warm a photo', appliesWhen: 'A photo is present', excludes: '', guidance: 'Preserve alpha.', parameters: [{ name: 'strength', type: 'number', min: 0, max: 1, default: 0.5 }], referenceSlots: [], artifact: { kind: 'python', program: 'def edit(images, context): pass' } };
const sourceIdentity = { originalSha256: 'a'.repeat(64), sourcePixelDigest: 'b'.repeat(64), width: 1, height: 1, encodedBytes: 80, decodeRevision: 'general-image-raster-decode-v1' as const };
const census: readonly CollectionCensusEntry[] = [
  { memberId: 'first', ordinal: 0, name: 'private-original-name.png', status: 'ready', descriptor: { memberId: 'first', ordinal: 0, sourceIdentity } },
  { memberId: 'duplicate', ordinal: 1, name: 'private-duplicate-name.png', status: 'duplicate', duplicateOf: 'first', descriptor: { memberId: 'duplicate', ordinal: 1, sourceIdentity } },
  { memberId: 'unsupported', ordinal: 2, name: 'private-document.pdf', status: 'failed', reason: 'type', originalSha256: 'c'.repeat(64), encodedBytes: 4 },
];
const status: GeneralImageWorkerStatus = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'routine', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null, collection: { version: 'general-image-collection-v1', ready: true } };

describe('complete collection manifest preparation', () => {
  it('refuses a reference method without an issued fixed PNG even when reference capability is ready', async () => {
    const referenceDefinition = { ...definition, referenceSlots: [{ name: 'guide', required: true }] };
    const method: GeneralImageMethodVersion = { methodId: 'method', version: 1, contentDigest: await digestGeneralImageMethodDefinition(referenceDefinition), parentDigest: null, definition: referenceDefinition, provenance: { model: 'test', route: 'repair' } };
    const ready = { ...status, collectionReference: { version: 'general-image-collection-reference-v1' as const, executionRevision: 'fixed-png-reference-v1' as const, ready: true } };
    expect(await prepareCollectionManifest({ census, method, status: ready, values: {}, goal: 'Match these photos', criteria: ['Match the fixed guide'], sharePreviews: true, shareImageService: false, budgets: { modelMicros: 20_000_000, imageMicros: 0, totalMicros: 20_000_000 } })).toBeNull();
  });

  it('admits one or multiple photos with the same explicitly prepared reference and parameter values', async () => {
    const referenceDefinition = { ...definition, referenceSlots: [{ name: 'guide', required: true }] };
    const method: GeneralImageMethodVersion = { methodId: 'method', version: 1, contentDigest: await digestGeneralImageMethodDefinition(referenceDefinition), parentDigest: null, definition: referenceDefinition, provenance: { model: 'test', route: 'repair' } };
    const ready: GeneralImageWorkerStatus = { ...status, collectionReference: { version: 'general-image-collection-reference-v1', executionRevision: 'fixed-png-reference-v1', ready: true } };
    const png = Uint8Array.from(encodeRgba8Png({ width: 1, height: 1, data: new Uint8Array([10, 20, 30, 255]) }));
    const preparedReference = await prepareGeneralImageCollectionReference(new File([png.buffer], 'private-reference.png', { type: 'image/png' }), { isCurrent: () => true });
    try {
      for (const count of [1, 2]) {
        const prepared = await prepareCollectionManifest({ census: census.slice(0, count), method, status: ready, values: { strength: 0.8 }, goal: 'Match these photos', criteria: ['Match the fixed guide'], sharePreviews: true, shareImageService: false, budgets: { modelMicros: 20_000_000, imageMicros: 0, totalMicros: 20_000_000 }, preparedReference });
        expect(prepared).not.toBeNull();
        expect(await verifyGeneralImageCollectionManifest(prepared!.manifest)).toBe(true);
        expect(prepared!.manifest.members).toHaveLength(count);
        for (const member of prepared!.manifest.members) expect(member).toMatchObject({ kind: 'image', invocation: { parameters: [{ name: 'strength', value: 0.8 }], referenceBindings: [{ name: 'guide', assetId: 'collection-reference' }] } });
        expect(prepared!.manifest.sharedReference?.canonicalPngDigest).toBe(preparedReference.identity.canonicalPngDigest);
        expect(prepared!.preparedReference).toBe(preparedReference);
      }
    } finally { preparedReference.release(); }
  });

  it('freezes explicit numeric adjustment policy inside the same original allowance and refuses unavailable support', async () => {
    const method: GeneralImageMethodVersion = { methodId: 'method', version: 1, contentDigest: await digestGeneralImageMethodDefinition(definition), parentDigest: null, definition, provenance: { model: 'test', route: 'repair' } };
    const budgets = { modelMicros: 20_000_000, imageMicros: 0, totalMicros: 20_000_000 };
    const base = { census, method, status, values: { strength: 0.8 }, goal: 'Warm these photos', criteria: ['Preserve the shadows'], sharePreviews: true, shareImageService: false, budgets, numericRepair: true };
    expect(await prepareCollectionManifest(base)).toBeNull();
    const prepared = await prepareCollectionManifest({ ...base, status: { ...status, collectionRepair: { version: 'general-image-collection-numeric-repair-v1', ready: true } } });
    expect(prepared?.manifest.numericRepair).toEqual({ version: 'general-image-collection-numeric-repair-v1', numericParameters: ['strength'] });
    expect(prepared?.manifest.budgets).toEqual(budgets);
    expect(prepared?.manifest.method.contentDigest).toBe(method.contentDigest);
    expect(prepared?.manifest.members[0]).toMatchObject({ invocation: { parameters: [{ name: 'strength', value: 0.8 }] } });
  });

  it('preserves duplicate and unsupported members while keeping filenames out of the worker manifest', async () => {
    const method: GeneralImageMethodVersion = { methodId: 'method', version: 1, contentDigest: await digestGeneralImageMethodDefinition(definition), parentDigest: null, definition, provenance: { model: 'test', route: 'repair' } };
    const prepared = await prepareCollectionManifest({ census, method, status, values: { strength: 0.8 }, goal: 'Warm these photos', criteria: ['Preserve the shadows'], sharePreviews: true, shareImageService: false, budgets: { modelMicros: 20_000_000, imageMicros: 0, totalMicros: 20_000_000 } });
    expect(Object.prototype.hasOwnProperty.call(prepared!.manifest, 'numericRepair')).toBe(false);
    expect(prepared?.manifest.members.map(member => member.memberId)).toEqual(['first', 'duplicate', 'unsupported']);
    expect(prepared?.manifest.members[1]).toMatchObject({ kind: 'image', duplicateOfMemberId: 'first', invocation: { parameters: [{ name: 'strength', value: 0.8 }] } });
    expect(prepared?.manifest.members[2]).toMatchObject({ kind: 'unsupported', reason: 'unsupported-format' });
    expect(JSON.stringify(prepared?.manifest)).not.toContain('private-');
    expect(prepared?.names.map(item => item.name)).toEqual(census.map(item => item.name));
  });
});
