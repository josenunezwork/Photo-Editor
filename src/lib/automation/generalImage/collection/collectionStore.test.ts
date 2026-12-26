import { runImageCollectionTransaction } from '@/lib/library/imageCollectionAccess';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runImageMethodTransaction } from '@/lib/library/imageMethodRows';
import { readProjectIncarnationV1, saveProject, deleteProject } from '@/lib/library/libraryDb';
import { IMAGE_COLLECTION_METADATA_LIMIT_BYTES, imageCollectionUsage } from '@/lib/library/imageCollectionSchema';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation, parseStoredGeneralImageMethodVersion } from '@/lib/automation/generalImage/methodProtocol';
import type { GeneralImageMethodList } from '@/lib/automation/generalImage/methodLibrary';
import { digestGeneralImageCollectionManifest, issueGeneralImageCollectionReceipt } from './collectionProtocol';
import type { GeneralImageCollectionManifest } from './collectionTypes';
import { generalImageCollectionStore as store } from './collectionStore';
import { deleteUnreadableCollection, readUnreadableCollections } from './collectionUnreadable';

const listing = vi.hoisted(() => ({ value: null as unknown, onRead: null as (() => void) | null }));
vi.mock('@/lib/automation/generalImage/methodLibrary', () => ({ listProjectMethods: async () => { listing.onRead?.(); return listing.value; } }));
beforeEach(() => {
  listing.onRead = null;
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('navigator', { locks: { request: async (_name: string, options: unknown, callback?: (lock: object) => Promise<unknown>) => typeof options === 'function' ? options({}) : callback!({}) } });
});
afterEach(() => vi.unstubAllGlobals());
async function fixture() {
  await saveProject({ id: 'project', name: 'Project', createdAt: 1, updatedAt: 1, documents: [] });
  const incarnation = (await readProjectIncarnationV1('project'))!;
  const definition = { schema: 'general-image-method-v1' as const, name: 'Tint', purpose: 'Tint photo', appliesWhen: 'A photo', excludes: '', guidance: '', parameters: [], referenceSlots: [], artifact: { kind: 'python' as const, program: 'def edit(images, context): pass' } };
  const method = parseStoredGeneralImageMethodVersion({ methodId: 'method', version: 1, contentDigest: await digestGeneralImageMethodDefinition(definition), parentDigest: null, provenance: { model: 'test', route: 'repair' }, definition })!;
  const invocation = { parameters: [], referenceBindings: [] }; const invocationDigest = await digestGeneralImageMethodInvocation(invocation);
  const evidence = { basis: 'model' as const, requirementCount: 1, qualification: {} };
  await runImageMethodTransaction('project', 'readwrite', (_identity, _rows, methods) => {
    methods.put({ id: JSON.stringify(['image-method-fence', 'project']), epoch: 'methods' });
    methods.put({ id: JSON.stringify(['image-method', 'project', 'method', method.contentDigest]), projectId: 'project', version: method, evidence });
  });
  listing.value = { status: 'ready', fence: { incarnation, epoch: 'methods' }, methods: [method], evidence: [{ methodId: 'method', contentDigest: method.contentDigest, summary: evidence }], learning: [], selectedLearning: [], selectedEvidence: [] } as unknown as GeneralImageMethodList;
  const ticket = (await store.captureProjectTicket('project', { incarnation, epoch: 'methods' }))!;
  const input = async (collectionId: string, count = 1) => {
    const manifest: GeneralImageCollectionManifest = { schema: 'general-image-collection-v1', collectionId, members: Array.from({ length: count }, (_, index) => ({ memberId: `member-${index}`, index, kind: 'image' as const, source: { originalSha256: 'a'.repeat(64), sourcePixelDigest: 'b'.repeat(64), width: 500, height: 500, encodedBytes: 100, decodeRevision: 'general-image-raster-decode-v1' as const }, invocation: structuredClone(invocation), invocationDigest })),
      method, goal: 'Tint all photos', visualRequirements: [{ id: 'look', text: 'Color changes' }], sharePreviews: true, shareImageService: false, imageService: null, serviceContextDigest: null,
      routingPolicy: GENERAL_IMAGE_TEST_POLICY, budgets: { modelMicros: 100_000_000, imageMicros: 0, totalMicros: 100_000_000 }, canaryPolicy: { kind: 'first-eligible' } };
    return { projectId: 'project', projectTicket: ticket, manifest, manifestDigest: await digestGeneralImageCollectionManifest(manifest), names: manifest.members.map(member => ({ memberId: member.memberId, name: `${member.memberId}.png` })) };
  };
  return { input, incarnation, ticket };
}

describe('collection atomic storage facade', () => {
  it('creates metadata without source arrays, shares two persistent job slots, and never auto-deletes history', async () => {
    const f = await fixture();
    for (const id of ['one', 'two']) { const input = await f.input(id, 500); await store.withLease(id, async lease => { const snapshot = await store.create(input, lease); expect(snapshot.counts.total).toBe(500); expect(snapshot.committedBytes).toBe(0); }); }
    const third = await f.input('three'); await store.withLease('three', lease => expect(store.create(third, lease)).rejects.toMatchObject({ reason: 'quota' }));
    expect((await store.list('project')).map(snapshot => snapshot.fence.collectionId)).toEqual(['one', 'two']);
    await runImageCollectionTransaction('project', 'readonly', view => { expect(view.rows.sources).toHaveLength(0); expect(view.rows.spool).toHaveLength(0); });
  });

  it('lists the other collections when one cannot be read, names that one, and leaves it as it was', async () => {
    const f = await fixture();
    for (const id of ['one', 'two']) { const input = await f.input(id); await store.withLease(id, lease => store.create(input, lease)); }
    const damage = (id: string) => runImageCollectionTransaction('project', 'readwrite', view => {
      const row = view.rows.headers.find(value => JSON.stringify((value as { id: string }).id).includes(id)) as Record<string, unknown>;
      view.stores.headers.put({ ...row, header: null, manifest: null, revision: Number.NaN });
    });
    await damage('one');
    const headers = () => runImageCollectionTransaction('project', 'readonly', view => structuredClone(view.rows.headers));
    const before = await headers();
    const unreadable: string[] = [];
    expect((await store.list('project', id => unreadable.push(id))).map(snapshot => snapshot.fence.collectionId)).toEqual(['two']);
    expect(unreadable).toEqual(['one']);
    expect(await headers()).toEqual(before);
    await damage('two');
    await expect(store.list('project')).rejects.toThrow();
    expect(await store.list('project', () => undefined)).toEqual([]);
  });

  it('removes one unreadable collection and nothing of the other, which frees its place', async () => {
    const f = await fixture();
    for (const id of ['one', 'two']) { const input = await f.input(id, 2); await store.withLease(id, lease => store.create(input, lease)); }
    await runImageCollectionTransaction('project', 'readwrite', view => {
      const row = view.rows.headers.find(value => JSON.stringify((value as { id: string }).id).includes('one')) as Record<string, unknown>;
      view.stores.headers.put({ ...row, addedLater: true });
    });
    const rows = () => runImageCollectionTransaction('project', 'readonly', view => [...view.rows.headers, ...view.rows.items].map(row => JSON.stringify(row)));
    const before = await rows();
    expect(await readUnreadableCollections('project')).toEqual(['one']);
    expect(await deleteUnreadableCollection('project', 'two')).toBe('gone');
    expect(await rows()).toEqual(before);
    expect(await deleteUnreadableCollection('project', 'one')).toBe('deleted');
    const left = await rows();
    expect(left.length).toBeGreaterThan(0);
    expect(left).toEqual(before.filter(row => (JSON.parse(row) as { id: string }).id.includes('two')));
    const third = await f.input('three');
    await store.withLease('three', lease => store.create(third, lease));
    expect((await store.list('project')).map(snapshot => snapshot.fence.collectionId).sort()).toEqual(['three', 'two']);
  });

  it('reserves four MiB per parent before paid child work and reserves stage capacity before pixels exist', async () => {
    const f = await fixture(); const input = await f.input('collection', 13);
    await store.withLease('collection', async lease => {
      let snapshot = await store.create(input, lease);
      const parent = issueGeneralImageCollectionReceipt({ collectionId: 'collection', manifestDigest: input.manifestDigest, ledgerId: 'ledger', admissionId: 'admission', executionEpoch: 1, ledgerRevision: 1, retained: { modelMicros: 0, imageMicros: 0, totalMicros: 0 }, authorizedMemberIds: input.manifest.members.map(member => member.memberId), canaryMemberId: 'member-0', continued: true, stopped: false })!;
      await expect(store.recordParentReceipt({ fence: snapshot.fence, expectedRevision: snapshot.revision, receipt: parent, stillAuthorized: () => true }, lease)).rejects.toThrow('collection-canary-continuation-stale');
      const initialParent = issueGeneralImageCollectionReceipt({ ...parent, continued: false })!;
      snapshot = await store.recordParentReceipt({ fence: snapshot.fence, expectedRevision: snapshot.revision, receipt: initialParent, stillAuthorized: () => true }, lease);
      const continuedParent = issueGeneralImageCollectionReceipt({ ...parent, ledgerRevision: 2 })!;
      snapshot = await store.recordParentReceipt({ fence: snapshot.fence, expectedRevision: snapshot.revision, receipt: continuedParent, stillAuthorized: () => true }, lease);
      await runImageCollectionTransaction('project', 'readonly', view => { const usage = imageCollectionUsage(view.rows); expect(usage.metadataBytes + usage.metadataReservedBytes).toBe(IMAGE_COLLECTION_METADATA_LIMIT_BYTES); });
      for (let index = 0; index < 12; index++) { const member = input.manifest.members[index]!; if (member.kind !== 'image') throw new Error('image'); await store.reserveStage({ fence: snapshot.fence, memberId: member.memberId, expectedRevision: 1, sourceIdentity: member.source, stillAuthorized: () => true }, lease); }
      const last = input.manifest.members[12]!; if (last.kind !== 'image') throw new Error('image');
      await expect(store.reserveStage({ fence: snapshot.fence, memberId: last.memberId, expectedRevision: 1, sourceIdentity: last.source, stillAuthorized: () => true }, lease)).rejects.toMatchObject({ reason: 'quota' });
      await runImageCollectionTransaction('project', 'readonly', view => { expect(view.rows.spool).toHaveLength(0); expect(imageCollectionUsage(view.rows).reservedBytes).toBeGreaterThan(0); });
    });
  });

  it('snapshots intake identity and local names before async method checks', async () => {
    const f = await fixture(); const input = await f.input('collection'); const expectedDigest = input.manifestDigest;
    listing.onRead = () => { input.manifestDigest = 'f'.repeat(64); input.projectId = 'other'; input.names[0]!.name = 'mutated.png'; };
    await store.withLease('collection', async lease => {
      const saved = await store.create(input, lease); expect(saved.manifestDigest).toBe(expectedDigest); expect(saved.fence.projectId).toBe('project');
      expect((await store.readPage({ fence: saved.fence, offset: 0, limit: 1 }))[0]!.name).toBe('member-0.png');
    });
  });

  it('refuses stale census tickets after project replacement and refuses unsaved methods', async () => {
    const f = await fixture(); const input = await f.input('collection');
    listing.value = { status: 'ready', fence: { incarnation: f.incarnation, epoch: 'methods' }, methods: [], evidence: [] };
    await store.withLease('collection', lease => expect(store.create(input, lease)).rejects.toThrow());
    await deleteProject('project'); await saveProject({ id: 'project', name: 'New Project', createdAt: 2, updatedAt: 2, documents: [] });
    expect(await store.captureProjectTicket('project', { incarnation: f.incarnation, epoch: 'methods' })).toBeNull();
    await store.withLease('collection', lease => expect(store.create(input, lease)).rejects.toThrow());
  });
});
