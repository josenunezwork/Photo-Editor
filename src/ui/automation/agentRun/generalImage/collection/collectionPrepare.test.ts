import { describe, expect, it } from 'vitest';
import type { CollectionCensusEntry } from '@/lib/automation/generalImage/collection/collectionSourceRegistry';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import { digestGeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodProtocol';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { prepareCollectionManifest } from './collectionPrepare';

const definition: GeneralImageMethodVersion['definition'] = { schema: 'general-image-method-v1', name: 'Warm', purpose: 'Warm a photo', appliesWhen: 'A photo is present', excludes: '', guidance: 'Preserve alpha.', parameters: [{ name: 'strength', type: 'number', min: 0, max: 1, default: 0.5 }], referenceSlots: [], artifact: { kind: 'python', program: 'def edit(images, context): pass' } };
const sourceIdentity = { originalSha256: 'a'.repeat(64), sourcePixelDigest: 'b'.repeat(64), width: 1, height: 1, encodedBytes: 80, decodeRevision: 'general-image-raster-decode-v1' as const };
const census: readonly CollectionCensusEntry[] = [
  { memberId: 'first', ordinal: 0, name: 'private-original-name.png', status: 'ready', descriptor: { memberId: 'first', ordinal: 0, sourceIdentity } },
  { memberId: 'duplicate', ordinal: 1, name: 'private-duplicate-name.png', status: 'duplicate', duplicateOf: 'first', descriptor: { memberId: 'duplicate', ordinal: 1, sourceIdentity } },
  { memberId: 'unsupported', ordinal: 2, name: 'private-document.pdf', status: 'failed', reason: 'type', originalSha256: null, encodedBytes: 4 },
];
const status: GeneralImageWorkerStatus = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'routine', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null, collection: { version: 'general-image-collection-v1', ready: true } };

describe('complete collection manifest preparation', () => {
  it('preserves duplicate and unsupported members while keeping filenames out of the worker manifest', async () => {
    const method: GeneralImageMethodVersion = { methodId: 'method', version: 1, contentDigest: await digestGeneralImageMethodDefinition(definition), parentDigest: null, definition, provenance: { model: 'test', route: 'repair' } };
    const prepared = await prepareCollectionManifest({ census, method, status, values: { strength: 0.8 }, goal: 'Warm these photos', criteria: ['Preserve the shadows'], sharePreviews: true, shareImageService: false, budgets: { modelMicros: 20_000_000, imageMicros: 0, totalMicros: 20_000_000 } });
    expect(prepared?.manifest.members.map(member => member.memberId)).toEqual(['first', 'duplicate', 'unsupported']);
    expect(prepared?.manifest.members[1]).toMatchObject({ kind: 'image', duplicateOfMemberId: 'first', invocation: { parameters: [{ name: 'strength', value: 0.8 }] } });
    expect(prepared?.manifest.members[2]).toMatchObject({ kind: 'unsupported', reason: 'unsupported-format' });
    expect(JSON.stringify(prepared?.manifest)).not.toContain('private-');
    expect(prepared?.names.map(item => item.name)).toEqual(census.map(item => item.name));
  });
});
