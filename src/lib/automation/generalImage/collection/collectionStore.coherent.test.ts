import { runImageCollectionTransaction } from '@/lib/library/imageCollectionAccess';
import { isRecord } from '@/lib/guards';
import { collectionHeaderKey, collectionItemKey, collectionSpoolKey, imageCollectionUsage } from '@/lib/library/imageCollectionSchema';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runImageMethodTransaction } from '@/lib/library/imageMethodRows';
import { readProjectIncarnationV1, saveProject, deleteProject } from '@/lib/library/libraryDb';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation, parseStoredGeneralImageMethodVersion } from '@/lib/automation/generalImage/methodProtocol';
import type { GeneralImageMethodList } from '@/lib/automation/generalImage/methodLibrary';
import { digestGeneralImageCollectionManifest, issueGeneralImageCollectionReceipt } from './collectionProtocol';
import type { GeneralImageCollectionManifest } from './collectionTypes';
import { generalImageCollectionStore as store } from './collectionStore';

const race = vi.hoisted(() => ({ work: null as (() => Promise<void>) | null }));
vi.mock('./collectionProtocol', async importOriginal => {
  const actual = await importOriginal<typeof import('./collectionProtocol')>();
  return { ...actual, digestGeneralImageCollectionManifest: async (...args: Parameters<typeof actual.digestGeneralImageCollectionManifest>) => { const work = race.work; race.work = null; await work?.(); return actual.digestGeneralImageCollectionManifest(...args); } };
});
const listing = vi.hoisted(() => ({ value: null as unknown, onRead: null as (() => void) | null }));
vi.mock('@/lib/automation/generalImage/methodLibrary', () => ({ listProjectMethods: async () => { listing.onRead?.(); return listing.value; } }));
beforeEach(() => {
  listing.onRead = null; race.work = null;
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

describe('coherent collection progress reads', () => {
  it('returns fresh sibling progress from the second transaction across asynchronous manifest hashing', async () => {
    const f = await fixture(); const input = await f.input('collection', 2);
    await store.withLease('collection', async lease => {
      const initial = await store.create(input, lease);
      race.work = async () => { await runImageCollectionTransaction('project', 'readwrite', view => {
        const header = view.rows.headers.find(row => isRecord(row) && row.id === collectionHeaderKey('project', 'collection'));
        const item = view.rows.items.find(row => isRecord(row) && row.id === collectionItemKey('project', 'collection', 'member-1'));
        if (!isRecord(header) || !isRecord(header.data) || !isRecord(item) || !isRecord(item.data)) throw new Error('fixture');
        view.stores.headers.put({ ...header, data: { ...header.data, revision: initial.revision + 1 } });
        view.stores.items.put({ ...item, data: { ...item.data, revision: 2, reason: 'sibling-progress' } });
      }); };
      const fresh = (await store.read('project', 'collection'))!; expect(fresh.revision).toBe(initial.revision + 1);
      expect((await store.readPage({ fence: fresh.fence, offset: 1, limit: 1 }))[0]!.reason).toBe('sibling-progress');
    });
  });

  it.each(['stop', 'delete', 'manifest'] as const)('still refuses %s during the validation window', async action => {
    const f = await fixture(); const input = await f.input('collection');
    await store.withLease('collection', async lease => {
      const initial = await store.create(input, lease);
      race.work = async () => {
        if (action === 'stop') { await store.stop(initial.fence, lease); return; }
        if (action === 'delete') { await deleteProject('project'); return; }
        await runImageCollectionTransaction('project', 'readwrite', view => {
          const header = view.rows.headers.find(row => isRecord(row) && row.id === collectionHeaderKey('project', 'collection'));
          if (!isRecord(header) || !isRecord(header.data)) throw new Error('fixture');
          view.stores.headers.put({ ...header, data: { ...header.data, manifestDigest: 'f'.repeat(64), revision: initial.revision + 1 } });
        });
      };
      await expect(store.read('project', 'collection')).rejects.toThrow();
    });
  });
});


describe('review tiles and the collection execution window', () => {
  it('keeps thirteen retained display tiles charged while admitting the next source reservation', async () => {
    const f = await fixture(); const input = await f.input('collection', 14);
    await store.withLease('collection', async lease => {
      const initial = await store.create(input, lease); const digest = 'd'.repeat(64);
      await runImageCollectionTransaction('project', 'readwrite', view => {
        const header = view.rows.headers.find(row => isRecord(row) && row.id === collectionHeaderKey('project', 'collection'));
        if (!isRecord(header) || !isRecord(header.data)) throw new Error('fixture');
        const parent = issueGeneralImageCollectionReceipt({ collectionId: 'collection', manifestDigest: input.manifestDigest, ledgerId: 'ledger', admissionId: 'parent', executionEpoch: 1,
          ledgerRevision: 2, retained: { modelMicros: 0, imageMicros: 0, totalMicros: 0 }, authorizedMemberIds: input.manifest.members.map(member => member.memberId), canaryMemberId: 'member-0', continued: true, stopped: false })!;
        view.stores.headers.put({ ...header, data: { ...header.data, parentReceipt: parent, ledgerRevision: 2, balanceRevision: 2 } });
        for (const row of view.rows.items) {
          if (!isRecord(row) || !isRecord(row.data) || typeof row.data.index !== 'number' || row.data.index >= 13) continue;
          const member = input.manifest.members[row.data.index]!; if (member.kind !== 'image') throw new Error('fixture');
          const identity = { collectionId: 'collection', manifestDigest: input.manifestDigest, memberId: member.memberId, attemptId: `attempt-${member.index}`, executionEpoch: 1,
            sourceOriginalSha256: member.source.originalSha256, sourcePixelDigest: member.source.sourcePixelDigest, methodContentDigest: input.manifest.method.contentDigest,
            invocationDigest: member.invocationDigest, candidatePixelDigest: digest, candidatePngDigest: digest, visualRequirementsDigest: digest, reviewReceiptId: digest };
          const terminal = { collectionBinding: { collectionId: 'collection', manifestDigest: input.manifestDigest, admissionId: 'parent', executionEpoch: 1, memberId: member.memberId, attemptId: identity.attemptId },
            ledgerId: 'ledger', ledgerRevision: 2, taskId: `task-${member.index}`, outcome: 'ready', dispatch: 'dispatched', retained: parent.retained, conclusive: true, result: identity };
          view.stores.items.put({ ...row, data: { ...row.data, executionState: 'ready', deliveryState: 'awaiting-destination', attemptId: identity.attemptId, taskId: terminal.taskId, deadlineAt: 100,
            admission: { ...terminal.collectionBinding, ledgerId: 'ledger', ledgerRevision: 1, taskId: terminal.taskId, sourceIdentity: member.source,
              methodContentDigest: input.manifest.method.contentDigest, invocationDigest: member.invocationDigest, visualRequirementsDigest: digest,
              budgets: parent.retained, deadlineAt: 100, isCanary: member.index === 0 }, terminal, previewPngDigest: digest, reviewPreview: { schema: 'general-image-collection-review-preview-v1', width: 192, height: 96,
              beforeRect: { x: 0, y: 0, width: 96, height: 96 }, afterRect: { x: 96, y: 0, width: 96, height: 96 }, sourcePixelDigest: member.source.sourcePixelDigest, candidatePixelDigest: digest, previewPngDigest: digest } } });
          view.stores.spool.put({ id: collectionSpoolKey('project', 'collection', member.memberId), storageVersion: 1, sourcePng: null, resultPng: null, overlayPng: null,
            previewPng: new Blob([new Uint8Array(64)], { type: 'image/png' }) });
        }
      });
      const snapshot = (await store.read('project', 'collection'))!;
      const member = input.manifest.members[13]!; if (member.kind !== 'image') throw new Error('fixture');
      await store.reserveStage({ fence: snapshot.fence, memberId: member.memberId, expectedRevision: 1, sourceIdentity: member.source, stillAuthorized: () => true }, lease);
      await runImageCollectionTransaction('project', 'readonly', view => { expect(imageCollectionUsage(view.rows).committedBytes).toBe(13 * 64); });
      expect((await store.readReviewPage({ fence: initial.fence, offset: 0, limit: 25 })).every(entry => entry.preview === null)).toBe(true);
      await store.delete(snapshot.fence, lease);
      await runImageCollectionTransaction('project', 'readonly', view => { expect(imageCollectionUsage(view.rows).committedBytes).toBe(0); });
    });
  });
});
