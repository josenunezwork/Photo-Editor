import { GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA, GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION } from './collectionReferenceTypes';
import { createGeneralImageCollectionReferenceBindings, parseGeneralImageCollectionExecutionBinding, issueGeneralImageCollectionReferenceRegistrationReceipt, isIssuedGeneralImageCollectionReferenceRegistrationReceipt } from './collectionProtocol';
import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import { parseGeneralImageModelRequest, parseGeneralImageWorkerStatus } from '@/lib/automation/generalImage/protocol';
import { parseGeneralImageMethodRegionPreparationRequest } from '@/lib/automation/generalImage/methodRegionPreparationProtocol';
import { GENERAL_IMAGE_COLLECTION_DECODE_REVISION, GENERAL_IMAGE_COLLECTION_SCHEMA, type GeneralImageCollectionManifest, type GeneralImageCollectionResultIdentity } from './collectionTypes';
import { digestGeneralImageCollectionManifest, digestGeneralImageCollectionResultIdentity, issueGeneralImageCollectionDeliveryObservation, issueGeneralImageCollectionItemResultReceipt, isIssuedGeneralImageCollectionDeliveryObservation, isIssuedGeneralImageCollectionItemResultReceipt, parseGeneralImageCollectionDeliveryIntent, parseGeneralImageCollectionDeliveryObservation, parseGeneralImageCollectionManifest, parseGeneralImageCollectionResume, parseGeneralImageCollectionResultIdentity, verifyGeneralImageCollectionAdmission } from './collectionProtocol';

const hash = (value: number) => value.toString(16).padStart(64, '0');
const binding = { collectionId: 'collection', manifestDigest: hash(10), admissionId: 'admission', executionEpoch: 1, memberId: 'member-0', attemptId: 'attempt-0' };
async function fixture(count = 3): Promise<GeneralImageCollectionManifest> {
  const definition = { schema: 'general-image-method-v1' as const, name: 'Tint', purpose: 'Tint the photo', appliesWhen: 'A photo is present', excludes: '', guidance: '', parameters: [], referenceSlots: [], artifact: { kind: 'python' as const, program: 'def edit(images, context): pass' } };
  const members = await Promise.all(Array.from({ length: count }, async (_, index) => {
    const invocation = { parameters: [], referenceBindings: [] };
    return { memberId: `member-${index}`, index, kind: 'image' as const, source: { originalSha256: hash(index + 1), sourcePixelDigest: hash(index + 1001), width: 1, height: 1, encodedBytes: 4, decodeRevision: GENERAL_IMAGE_COLLECTION_DECODE_REVISION }, invocation, invocationDigest: await digestGeneralImageMethodInvocation(invocation) };
  }));
  return { schema: GENERAL_IMAGE_COLLECTION_SCHEMA, collectionId: 'collection', members, method: { methodId: 'method', version: 1, contentDigest: await digestGeneralImageMethodDefinition(definition), parentDigest: null, definition, provenance: { model: 'test', route: 'repair' } }, goal: 'Tint the photo', visualRequirements: [{ id: 'req-1', text: 'Visible tint' }], sharePreviews: true, shareImageService: false, imageService: null, serviceContextDigest: null, routingPolicy: GENERAL_IMAGE_TEST_POLICY, budgets: { modelMicros: 1_000_000, imageMicros: 0, totalMicros: 1_000_000 }, canaryPolicy: { kind: 'first-eligible' } };
}
function identity(): GeneralImageCollectionResultIdentity {
  return { collectionId: binding.collectionId, memberId: binding.memberId, attemptId: binding.attemptId, executionEpoch: binding.executionEpoch, manifestDigest: binding.manifestDigest, sourceOriginalSha256: hash(1), sourcePixelDigest: hash(1001), methodContentDigest: hash(2), invocationDigest: hash(3), candidatePixelDigest: hash(4), candidatePngDigest: hash(5), visualRequirementsDigest: hash(6), reviewReceiptId: hash(7) };
}

describe('bounded collection contracts', () => {
  it('admits 500 frozen members without raising cohort limits and binds every invocation', async () => {
    const manifest = await fixture(500);
    expect(parseGeneralImageCollectionManifest(manifest)?.members).toHaveLength(500);
    const admission = { version: GENERAL_IMAGE_PROTOCOL, manifest, manifestDigest: await digestGeneralImageCollectionManifest(manifest) };
    expect(await verifyGeneralImageCollectionAdmission(admission)).toBe(true);
    expect(parseGeneralImageCollectionManifest({ ...manifest, members: [...manifest.members, { ...manifest.members[0], memberId: 'member-500', index: 500 }] })).toBeNull();
    const changed = { ...manifest, members: manifest.members.map((member, index) => index === 499 && member.kind === 'image' ? { ...member, invocationDigest: hash(9999) } : member) };
    expect(await verifyGeneralImageCollectionAdmission({ ...admission, manifest: changed, manifestDigest: await digestGeneralImageCollectionManifest(changed) })).toBe(false);
  });

  it('keeps duplicate and unsupported census entries without invented pixel assets or private names', async () => {
    const original = await fixture();
    const first = original.members[0]!;
    if (first.kind !== 'image') throw new Error('Fixture requires an image.');
    const duplicate = { ...original.members[1]!, kind: 'image' as const, source: { ...first.source, originalSha256: hash(88) }, invocation: { parameters: [], referenceBindings: [] }, invocationDigest: first.invocationDigest, duplicateOfMemberId: first.memberId };
    const unsupported = { memberId: 'member-2', index: 2, kind: 'unsupported' as const, originalSha256: hash(3), encodedBytes: 10, reason: 'unsupported-format' as const };
    const manifest = { ...original, members: [first, duplicate, unsupported] };
    expect(parseGeneralImageCollectionManifest(manifest)?.members).toHaveLength(3);
    expect(parseGeneralImageCollectionManifest({ ...manifest, members: [first, { ...duplicate, duplicateOfMemberId: 'future-member' }, unsupported] })).toBeNull();
    expect(parseGeneralImageCollectionManifest({ ...manifest, members: [first, duplicate, { ...unsupported, source: first.source }] })).toBeNull();
    expect(parseGeneralImageCollectionManifest({ ...manifest, localDisplayName: 'private-folder' })).toBeNull();
    expect(parseGeneralImageCollectionManifest({ ...manifest, members: [first, { ...duplicate, filename: 'private.png' }, unsupported] })).toBeNull();
  });

  it('resumes through an explicit new epoch request without a new allowance field', async () => {
    const manifest = await fixture();
    const request = { version: GENERAL_IMAGE_PROTOCOL, manifest, manifestDigest: await digestGeneralImageCollectionManifest(manifest), ledgerId: 'ledger', expectedExecutionEpoch: 1, expectedLedgerRevision: 10, memberIds: ['member-2'] };
    expect(parseGeneralImageCollectionResume(request)?.memberIds).toEqual(['member-2']);
    expect(parseGeneralImageCollectionResume({ ...request, budgets: manifest.budgets })).toBeNull();
    expect(parseGeneralImageCollectionResume({ ...request, expectedExecutionEpoch: 0 })).toBeNull();
    expect(parseGeneralImageCollectionResume({ ...request, memberIds: ['invented'] })).toBeNull();
  });

  it('separates issued settled execution evidence from JSON and preserves aggregate overages', () => {
    const result = identity();
    const receipt = { collectionBinding: binding, ledgerId: 'ledger', ledgerRevision: 12, taskId: 'task', outcome: 'ready', dispatch: 'dispatched', retained: { modelMicros: 1_100_000_000, imageMicros: 0, totalMicros: 1_100_000_000 }, conclusive: true, result };
    const issued = issueGeneralImageCollectionItemResultReceipt(receipt)!;
    expect(isIssuedGeneralImageCollectionItemResultReceipt(issued)).toBe(true);
    expect(issued.retained.totalMicros).toBe(1_100_000_000);
    expect(isIssuedGeneralImageCollectionItemResultReceipt(JSON.parse(JSON.stringify(issued)))).toBe(false);
    expect(issueGeneralImageCollectionItemResultReceipt({ ...receipt, dispatch: 'unknown' })).toBeNull();
    expect(issueGeneralImageCollectionItemResultReceipt({ ...receipt, result: { ...result, executionEpoch: 2 } })).toBeNull();
    expect(parseGeneralImageCollectionResultIdentity({ ...result, directoryName: 'private-output' })).toBeNull();
  });

  it('keeps destination planning and verified delivery separate from execution', async () => {
    const result = identity();
    const intent = { collectionId: result.collectionId, memberId: result.memberId, attemptId: result.attemptId, resultDigest: await digestGeneralImageCollectionResultIdentity(result), destinationId: 'destination', directoryName: 'job-unique', entryName: 'member-0.png', candidatePngDigest: result.candidatePngDigest, pngBytes: 64, intentId: 'intent' };
    expect(parseGeneralImageCollectionDeliveryIntent(intent)).toEqual(intent);
    expect(parseGeneralImageCollectionDeliveryIntent({ ...intent, entryName: '../original.png' })).toBeNull();
    expect(parseGeneralImageCollectionDeliveryIntent({ ...intent, handle: {} })).toBeNull();
    const observed = { intent, observedPngDigest: intent.candidatePngDigest, observedBytes: intent.pngBytes };
    expect(parseGeneralImageCollectionDeliveryObservation({ ...observed, observedBytes: 63 })).toBeNull();
    expect(isIssuedGeneralImageCollectionDeliveryObservation(observed)).toBe(false);
    const issued = issueGeneralImageCollectionDeliveryObservation(observed)!;
    expect(isIssuedGeneralImageCollectionDeliveryObservation(issued)).toBe(true);
    expect(isIssuedGeneralImageCollectionDeliveryObservation(JSON.parse(JSON.stringify(issued)))).toBe(false);
  });

  it('uses dedicated readiness and distinct critic/preparation collection bindings', async () => {
    const policy = GENERAL_IMAGE_TEST_POLICY;
    const status = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: policy.routine.model, providerReady: true, modelRouting: policy, imageService: null };
    expect(parseGeneralImageWorkerStatus(status)?.collection).toBeUndefined();
    expect(parseGeneralImageWorkerStatus({ ...status, collection: { version: GENERAL_IMAGE_COLLECTION_SCHEMA, ready: true } })?.collection?.ready).toBe(true);
    const critic = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, role: 'critic', routingPolicyId: policy.policyId, routing: { route: 'expert-critic', reason: 'collection-canary' }, maxModelCostMicros: 210000, planAllowed: false, goal: 'Tint', assets: [{ id: 'source', name: 'Source', role: 'source', width: 1, height: 1 }], journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: true, remainingExperiments: 0, remainingInspections: 4, observations: [], userDirections: [], imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Tint' }], step: 1, collectionBinding: { ...binding, candidatePixelDigest: hash(4) } };
    expect(parseGeneralImageModelRequest(critic)?.collectionBinding?.memberId).toBe(binding.memberId);
    expect(parseGeneralImageModelRequest({ ...critic, cohortBinding: { cohortId: 'fake', itemId: 'fake', candidatePixelDigest: hash(4) } })).toBeNull();
    expect(parseGeneralImageModelRequest({ ...critic, role: 'planner', routing: { route: 'routine', reason: 'routine' }, requirements: [{ id: 'req-1', text: 'Tint', status: 'open' }] })).toBeNull();
    const manifest = await fixture();
    const definition = { ...manifest.method.definition, schema: 'general-image-method-v3' as const, referenceSlots: [] as const, artifact: { kind: 'python' as const, program: 'x' }, regionPreparation: { kind: 'sam-text' as const, model: { modelId: 'sam', checkpointSha256: hash(9), executionRevision: 'native-v1' }, queryParts: [{ kind: 'literal' as const, text: 'truck' }], matches: 'exactly-one' as const, target: 'inside' as const } };
    const invocation = { parameters: [], referenceBindings: [] };
    const preparation = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, source: { id: 'source', name: 'Source', role: 'source', width: 1, height: 1, rgbaBase64: 'ChQe/w==' }, protectionMask: null, method: { ...manifest.method, definition, contentDigest: await digestGeneralImageMethodDefinition(definition) }, invocation, invocationDigest: await digestGeneralImageMethodInvocation(invocation), collectionBinding: binding };
    expect(parseGeneralImageMethodRegionPreparationRequest(preparation)?.collectionBinding).toEqual(binding);
    expect(parseGeneralImageMethodRegionPreparationRequest({ ...preparation, cohortBinding: { cohortId: 'fake', itemId: 'fake', manifestDigest: hash(1), admissionId: 'fake' } })).toBeNull();
  });
});


describe('fixed reference collection integration', () => {
  it('binds all declared slots and retains absent-policy legacy shape', async () => {
    const legacy = await fixture(2);
    expect(parseGeneralImageCollectionManifest(legacy)).toEqual(legacy);
    expect(Object.hasOwn(parseGeneralImageCollectionManifest(legacy)!, 'sharedReference')).toBe(false);
    const baseDefinition = legacy.method.definition;
    if (baseDefinition.schema !== 'general-image-method-v1' || baseDefinition.artifact.kind !== 'python') throw new Error('A V1 Python reference fixture is required.');
    const referenceMember = legacy.members[0]!;
    if (referenceMember.kind !== 'image') throw new Error('An image reference fixture is required.');
    const definition = { ...baseDefinition, referenceSlots: [{ name: 'logo', required: true }, { name: 'mark', required: false }] };
    const bindings = createGeneralImageCollectionReferenceBindings(definition)!;
    expect(bindings).toEqual([{ name: 'logo', assetId: 'collection-reference' }, { name: 'mark', assetId: 'collection-reference' }]);
    const sharedReference = { version: GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA, executionRevision: GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION, assetId: 'collection-reference', source: structuredClone(referenceMember.source), canonicalPngDigest: hash(44), canonicalPngBytes: 80, bindings };
    const members = await Promise.all(legacy.members.map(async member => {
      if (member.kind !== 'image') return member;
      const invocation = { ...member.invocation, referenceBindings: bindings.map(binding => ({ ...binding })) };
      return { ...member, invocation, invocationDigest: await digestGeneralImageMethodInvocation(invocation) };
    }));
    const manifest = { ...legacy, sharedReference, members, method: { ...legacy.method, definition, contentDigest: await digestGeneralImageMethodDefinition(definition) } };
    expect(parseGeneralImageCollectionManifest(manifest)).not.toBeNull();
    expect(parseGeneralImageCollectionManifest({ ...manifest, sharedReference: { ...sharedReference, bindings: bindings.slice(0, 1) } })).toBeNull();
    expect(parseGeneralImageCollectionManifest({ ...manifest, members: legacy.members })).toBeNull();
    expect(parseGeneralImageCollectionManifest({ ...manifest, numericRepair: { version: 'unsupported' } })).toBeNull();
  });
  it('keeps registration JSON inert and distinguishes reference-bound execution/result identities', () => {
    const referenceSetDigest = hash(99);
    expect(parseGeneralImageCollectionExecutionBinding({ ...binding, referenceSetDigest })).toEqual({ ...binding, referenceSetDigest });
    expect(parseGeneralImageCollectionExecutionBinding({ ...binding, referenceSetDigest: 'wrong' })).toBeNull();
    expect(parseGeneralImageCollectionResultIdentity({ ...identity(), referenceSetDigest })?.referenceSetDigest).toBe(referenceSetDigest);
    const receipt = { version: GENERAL_IMAGE_PROTOCOL, collectionId: binding.collectionId, manifestDigest: binding.manifestDigest, ledgerId: 'ledger', admissionId: binding.admissionId, executionEpoch: 1, schema: 'general-image-collection-reference-registration-v1', referenceSetDigest, registrationId: 'registration' };
    const issued = issueGeneralImageCollectionReferenceRegistrationReceipt(receipt)!;
    expect(issued).not.toBeNull();
    expect(isIssuedGeneralImageCollectionReferenceRegistrationReceipt(issued)).toBe(true);
    expect(isIssuedGeneralImageCollectionReferenceRegistrationReceipt(JSON.parse(JSON.stringify(issued)))).toBe(false);
  });
});
