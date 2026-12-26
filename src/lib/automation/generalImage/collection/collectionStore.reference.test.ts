import { runImageCollectionTransaction } from '@/lib/library/imageCollectionAccess';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runImageMethodTransaction } from '@/lib/library/imageMethodRows';
import { readProjectIncarnationV1, saveProject, deleteProject, clearCreativeExampleDataV1 } from '@/lib/library/libraryDb';
import { forgetProjectContextV1 } from '@/lib/library/creativeContinuityDb';
import { imageCollectionUsage, IMAGE_COLLECTION_REFERENCE_STORAGE_TAG } from '@/lib/library/imageCollectionSchema';
import { digestGeneralImageMethodReferenceWitness } from '@/lib/automation/generalImage/methodReferenceWitness';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation, parseStoredGeneralImageMethodVersion } from '@/lib/automation/generalImage/methodProtocol';
import { GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { digestGeneralImageCollectionManifest, issueGeneralImageCollectionReceipt, issueGeneralImageCollectionReferenceRegistrationReceipt } from './collectionProtocol';
import { prepareGeneralImageCollectionReference } from './collectionReferencePrepare';
import { GENERAL_IMAGE_COLLECTION_REFERENCE_REGISTRATION_SCHEMA } from './collectionReferenceTypes';
import { projectGeneralImageCollectionReferenceWitness } from './collectionReferenceProtocol';
import { collectionReferenceReservationBytes } from './collectionReferencePersistence';
import { generalImageCollectionStore as store } from './collectionStore';
import type { GeneralImageCollectionManifest } from './collectionTypes';

const listing = vi.hoisted(() => ({ value: null as unknown, capability: null as unknown }));
vi.mock('@/lib/automation/generalImage/methodLibrary', () => ({ listProjectMethods: async (_projectId: string, capability: unknown) => { listing.capability = capability; return listing.value; } }));
const rgba = new Uint8Array([200, 100, 37, 1, 111, 99, 88, 0]);
beforeEach(() => { vi.stubGlobal('indexedDB', new IDBFactory()); vi.stubGlobal('navigator', { locks: { request: async (_key: string, options: unknown, work?: (lock: object) => Promise<unknown>) => typeof options === 'function' ? options({}) : work!({}) } }); });
afterEach(() => vi.unstubAllGlobals());
async function fixture(preparedMethod = false) {
  await saveProject({ id: 'project', name: 'Project', createdAt: 1, updatedAt: 1, documents: [] });
  const incarnation = (await readProjectIncarnationV1('project'))!;
  const prepared = await prepareGeneralImageCollectionReference(new File([Uint8Array.from(encodeRgba8Png({ width: 2, height: 1, data: rgba })).buffer], 'private-logo.png', { type: 'image/png' }), { isCurrent: () => true });
  const baseDefinition = { schema: 'general-image-method-v1' as const, name: 'Reference tint', purpose: 'Use fixed reference', appliesWhen: 'A photo', excludes: '', guidance: '', parameters: [], referenceSlots: [{ name: 'logo', required: true }], artifact: { kind: 'python' as const, program: 'def edit(images, context): pass' } };
  const model = { modelId: 'sam', checkpointSha256: '9'.repeat(64), executionRevision: 'native-v1' };
  const capability = { version: 'general-image-method-prepared-reference-v1' as const, executionRevision: 'sam-source-reference-preparation-v1' as const, ready: true, models: [model] };
  const definition: GeneralImageMethodDefinition = preparedMethod ? { ...baseDefinition, schema: 'general-image-method-v4', referenceSlots: [{ name: 'logo', required: true }],
    regionPreparation: { kind: 'sam-text', model, queryParts: [{ kind: 'literal', text: 'truck' }], matches: 'exactly-one', target: 'inside' } } : baseDefinition;
  const method = parseStoredGeneralImageMethodVersion({ methodId: 'method', version: 1, contentDigest: await digestGeneralImageMethodDefinition(definition), parentDigest: null, provenance: { model: 'test', route: 'repair' }, definition })!;
  const invocation = { parameters: [], referenceBindings: [{ name: 'logo', assetId: 'collection-reference' }] };
  const policy = { ...prepared.identity, version: 'general-image-collection-reference-v1' as const, executionRevision: 'fixed-png-reference-v1' as const, bindings: [{ name: 'logo', assetId: 'collection-reference' as const }] };
  const manifest: GeneralImageCollectionManifest = { schema: 'general-image-collection-v1', collectionId: 'collection', members: [{ memberId: 'member', index: 0, kind: 'image', source: { originalSha256: 'a'.repeat(64), sourcePixelDigest: 'b'.repeat(64), width: 1, height: 1, encodedBytes: 4, decodeRevision: 'general-image-raster-decode-v1' }, invocation, invocationDigest: await digestGeneralImageMethodInvocation(invocation) }],
    method, goal: 'Use this logo', visualRequirements: [{ id: 'logo', text: 'Use the reference' }], sharePreviews: true, shareImageService: false, imageService: null, serviceContextDigest: null, routingPolicy: GENERAL_IMAGE_TEST_POLICY, budgets: { modelMicros: 1_000_000, imageMicros: 0, totalMicros: 1_000_000 }, canaryPolicy: { kind: 'first-eligible' }, sharedReference: policy };
  const witness = projectGeneralImageCollectionReferenceWitness(policy, 'logo')!;
  const witnessDigest = await digestGeneralImageMethodReferenceWitness(witness);
  const evidence = { basis: 'model', requirementCount: 1, qualification: preparedMethod ? { preparation: { proofRevision: 'sam-source-reference-v1', referenceWitness: witness, referenceWitnessDigest: witnessDigest } } : {} };
  await runImageMethodTransaction('project', 'readwrite', (_incarnation, _rows, methods) => { methods.put({ id: JSON.stringify(['image-method-fence', 'project']), epoch: 'methods' }); methods.put({ id: JSON.stringify(['image-method', 'project', 'method', method.contentDigest]), projectId: 'project', version: method, evidence }); });
  listing.value = { status: 'ready', fence: { incarnation, epoch: 'methods' }, methods: [method], evidence: [{ methodId: 'method', contentDigest: method.contentDigest, summary: evidence }] };
  const ticket = (await store.captureProjectTicket('project', { incarnation, epoch: 'methods' }))!;
  const input = { projectId: 'project', projectTicket: ticket, manifest, manifestDigest: await digestGeneralImageCollectionManifest(manifest), names: [{ memberId: 'member', name: 'photo.png' }], preparedReference: prepared, stillAuthorized: () => true };
  return { input, prepared, policy, capability };
}

describe('retained collection reference transactions', () => {
  it('reserves before attachment, stores one canonical PNG and generated thumbnail, and counts them once', async () => {
    const f = await fixture();
    await store.withLease('collection', async lease => {
      const snapshot = await store.create(f.input, lease); expect(snapshot.reference).toMatchObject({ storageTag: IMAGE_COLLECTION_REFERENCE_STORAGE_TAG, state: 'ready', reservedBytes: 0 });
      const reference = (await store.readReference({ fence: snapshot.fence, expectedRevision: snapshot.reference!.revision }))!;
      expect((await decodeRgba8Png(new Uint8Array(await reference.png.arrayBuffer()))).data).toEqual(rgba);
      expect(await store.isReferenceCurrent(reference)).toBe(true);
      await runImageCollectionTransaction('project', 'readonly', view => { const usage = imageCollectionUsage(view.rows); expect(view.rows.spool).toHaveLength(1); expect(usage.committedBytes).toBe(reference.png.size + reference.thumbnail.size); expect(usage.reservedBytes).toBe(0); });
      expect(collectionReferenceReservationBytes(f.policy)).toBeGreaterThan(reference.png.size + reference.thumbnail.size);
      expect(JSON.stringify(snapshot)).not.toContain('private-logo');
    }); f.prepared.release();
  });

  it('requires original prepared identity and refuses mutable byte tampering without retaining failed payloads', async () => {
    const f = await fixture();
    await store.withLease('collection', async lease => {
      await expect(store.create({ ...f.input, preparedReference: { ...f.prepared } }, lease)).rejects.toThrow();
      f.prepared.png[40] ^= 1;
      await expect(store.create(f.input, lease)).rejects.toThrow();
      const saved = (await store.read('project', 'collection'))!; expect(saved.reference).toMatchObject({ state: 'missing', reservedBytes: 0 });
      await runImageCollectionTransaction('project', 'readonly', view => expect(view.rows.spool).toHaveLength(0));
    }); f.prepared.release();
  });

  it('retains the reference through Stop and requires a fresh current epoch registration before children', async () => {
    const f = await fixture();
    await store.withLease('collection', async lease => {
      let snapshot = await store.create(f.input, lease);
      const parent = issueGeneralImageCollectionReceipt({ collectionId: 'collection', manifestDigest: snapshot.manifestDigest, ledgerId: 'ledger', admissionId: 'admission', executionEpoch: 1, ledgerRevision: 1, retained: { modelMicros: 0, imageMicros: 0, totalMicros: 0 }, authorizedMemberIds: ['member'], canaryMemberId: 'member', continued: false, stopped: false })!;
      snapshot = await store.recordParentReceipt({ fence: snapshot.fence, expectedRevision: snapshot.revision, receipt: parent, stillAuthorized: () => true }, lease);
      const reference = (await store.readReference({ fence: snapshot.fence, expectedRevision: snapshot.reference!.revision }))!;
      const receipt = issueGeneralImageCollectionReferenceRegistrationReceipt({ version: GENERAL_IMAGE_PROTOCOL, collectionId: 'collection', manifestDigest: snapshot.manifestDigest, ledgerId: 'ledger', admissionId: 'admission', executionEpoch: 1, schema: GENERAL_IMAGE_COLLECTION_REFERENCE_REGISTRATION_SCHEMA, referenceSetDigest: reference.referenceSetDigest, registrationId: 'registration' })!;
      await expect(store.recordReferenceRegistration({ reference, receipt: { ...receipt }, stillAuthorized: () => true }, lease)).rejects.toThrow();
      snapshot = await store.recordReferenceRegistration({ reference, receipt, stillAuthorized: () => true }, lease);
      expect(await store.isReferenceCurrent(reference)).toBe(true);
      snapshot = await store.stop(snapshot.fence, lease); expect(await store.isReferenceCurrent(reference)).toBe(false);
      expect(await store.readReference({ fence: snapshot.fence, expectedRevision: snapshot.reference!.revision })).not.toBeNull();
      const renewed = issueGeneralImageCollectionReceipt({ ...parent, admissionId: 'renewed', executionEpoch: 2, ledgerRevision: 3 })!;
      snapshot = await store.recordParentReceipt({ fence: snapshot.fence, expectedRevision: snapshot.revision, receipt: renewed, stillAuthorized: () => true }, lease);
      const member = snapshot.manifest.members[0]!; if (member.kind !== 'image') throw new Error('image');
      await expect(store.reserveStage({ fence: snapshot.fence, memberId: 'member', expectedRevision: (await store.readPage({ fence: snapshot.fence, offset: 0, limit: 1 }))[0]!.revision, sourceIdentity: member.source, stillAuthorized: () => true }, lease)).rejects.toThrow();
      expect(snapshot.reference!.lastRegistration!.admissionId).toBe('admission');
    }); f.prepared.release();
  });

  it.each(['delete', 'forget', 'erase'] as const)('includes retained reference records in atomic %s and revokes issued payload tokens', async action => {
    const f = await fixture(); let reference: Awaited<ReturnType<typeof store.readReference>> = null;
    await store.withLease('collection', async lease => { const saved = await store.create(f.input, lease); reference = await store.readReference({ fence: saved.fence, expectedRevision: saved.reference!.revision }); });
    if (action === 'delete') await deleteProject('project');
    if (action === 'forget') await forgetProjectContextV1({ projectId: 'project', expectedProjectRevision: 1 });
    if (action === 'erase') await clearCreativeExampleDataV1();
    expect(await store.isReferenceCurrent(reference!)).toBe(false);
    await runImageCollectionTransaction('project', 'readonly', view => { expect(view.rows.spool).toHaveLength(0); expect(view.rows.headers.some(value => typeof value === 'object' && value !== null && 'storageVersion' in value)).toBe(false); }); f.prepared.release();
  });
});


describe('prepared-reference collection creation', () => {
  it('requires the actual ready matching capability and passes its captured value to the saved-method reader', async () => {
    const f = await fixture(true);
    await store.withLease('collection', async lease => {
      for (const capability of [undefined, { ...f.capability, ready: false }, { ...f.capability, models: [] }]) {
        await expect(store.create({ ...f.input, preparedReferenceCapability: capability }, lease)).rejects.toThrow('capability');
      }
      const saved = await store.create({ ...f.input, preparedReferenceCapability: f.capability }, lease);
      expect(listing.capability).toEqual(f.capability); expect(listing.capability).not.toBe(f.capability);
      expect(saved.manifest.method.definition.schema).toBe('general-image-method-v4'); expect(saved.reference!.state).toBe('ready');
      expect(saved).not.toHaveProperty('preparedReferenceCapability');
    }); f.prepared.release();
  });

  it('refuses a saved qualification for different fixed reference content before creating any row', async () => {
    const f = await fixture(true);
    const list = listing.value as { evidence: { summary: { qualification: { preparation: { referenceWitnessDigest: string } } } }[] };
    list.evidence[0]!.summary.qualification.preparation.referenceWitnessDigest = '0'.repeat(64);
    await store.withLease('collection', async lease => {
      await expect(store.create({ ...f.input, preparedReferenceCapability: f.capability }, lease)).rejects.toThrow('qualification');
      expect(await store.read('project', 'collection')).toBeNull();
    }); f.prepared.release();
  });
});
