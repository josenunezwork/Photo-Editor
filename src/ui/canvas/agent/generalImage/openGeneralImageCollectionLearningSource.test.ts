import { describe, expect, it, vi, beforeEach } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { collectionForgetKey, IMAGE_COLLECTION_ERASE_ID } from '@/lib/library/imageCollectionSchema';
import { CollectionSourceRegistry } from '@/lib/automation/generalImage/collection/collectionSourceRegistry';
import { captureCollectionLearningDraftLifecycle, issueCollectionLearningSourceRequest } from '@/lib/automation/generalImage/collection/collectionLearningHandoff';
import type { ImageCollectionTransaction } from '@/lib/library/imageCollectionTransactions';
import type { Document } from '@/model/Document';
import { openGeneralImageCollectionLearningSource, type CollectionLearningOpenPorts } from './openGeneralImageCollectionLearningSource';

const db = vi.hoisted(() => ({ incarnation: 'incarnation-1' as string | null, headers: [] as unknown[] }));
vi.mock('@/lib/library/imageCollectionAccess', () => ({ runImageCollectionTransaction: async (_project: string, _mode: IDBTransactionMode, work: (view: ImageCollectionTransaction) => unknown) => work({ incarnation: db.incarnation, rows: { headers: db.headers } } as unknown as ImageCollectionTransaction) }));
beforeEach(() => { db.incarnation = 'incarnation-1'; db.headers = []; });

async function fixture() {
  const bytes = new Uint8Array([1, 2, 3, 1]);
  const registry = new CollectionSourceRegistry();
  const lifecycle = (await captureCollectionLearningDraftLifecycle('project-1'))!;
  const [entry] = await registry.census([{ memberId: 'member-1', ordinal: 0, file: new File([Uint8Array.from(encodeRgba8Png({ width: 1, height: 1, data: bytes })).buffer], 'photo.png', { type: 'image/png' }) }], { isCurrent: () => true });
  if (!entry || entry.status !== 'ready') throw new Error('Expected an eligible source.');
  let draftCurrent = true;
  const input = { lifecycle, registry, entry, draftGeneration: 1, goal: 'Develop a tint method', criteria: ['Tint the subject'], isCurrent: () => draftCurrent };
  const request = (await issueCollectionLearningSourceRequest(input))!;
  const document = { id: 'published-document', revision: 7 } as Document;
  const owner = { tabId: 'published-tab', document: new WeakRef(document), epoch: 3 };
  const capture = { binding: { documentId: document.id, revision: document.revision, generation: 4 }, asset: { ...encodeGeneralImagePixels(1, 1, bytes)!, id: 'source', name: 'Source', role: 'source' as const }, sourceKey: 'checked-source' };
  // The editor holds its published document for as long as its tab remains current; the owner itself holds it weakly.
  const ports: CollectionLearningOpenPorts = { open: vi.fn(async (_file, before, allowed, published) => { await before(); if (!allowed()) return false; published(owner); return true; }), capture: vi.fn().mockResolvedValue(capture), ownerIsCurrent: vi.fn(published => published.document?.deref() === document), generationIsCurrent: vi.fn(() => true) };
  return { input, registry, request, owner, capture, ports, invalidateDraft: () => { draftCurrent = false; } };
}

describe('collection draft source learning handoff', () => {
  it('opens only the selected original, retains its registry and supplies neutral checked context', async () => {
    const f = await fixture(); const stage = vi.spyOn(f.registry, 'stage');
    const result = await openGeneralImageCollectionLearningSource(f.request, new AbortController().signal, f.ports);
    expect(result).toMatchObject({ status: 'ready', owner: f.owner, capture: f.capture, context: { projectId: 'project-1', goal: f.input.goal, visualRequirements: [{ id: 'req-1', text: f.input.criteria[0] }] } });
    expect(result).not.toHaveProperty('methodHint'); expect(result).not.toHaveProperty('failureReason');
    expect(f.registry.has('member-1')).toBe(true);
    const staged = await stage.mock.results[0]!.value;
    expect(() => staged.pngBlob).toThrow('source-stage-released');
    if (result.status !== 'ready') throw new Error('Expected checked source.');
    expect(result.isCurrent()).toBe(true); expect(await result.validateCurrent()).toBe(true);
    expect(await openGeneralImageCollectionLearningSource(f.request, new AbortController().signal, f.ports)).toMatchObject({ status: 'not-opened' });
    expect(f.ports.open).toHaveBeenCalledOnce();
  });

  it.each(['draft', 'registry', 'project', 'forget', 'erase', 'abort'] as const)('refuses %s invalidation before publication', async boundary => {
    const f = await fixture(); const abort = new AbortController();
    if (boundary === 'draft') f.invalidateDraft();
    if (boundary === 'registry') f.registry.clear();
    if (boundary === 'project') db.incarnation = 'replacement-incarnation';
    if (boundary === 'forget') db.headers = [{ id: collectionForgetKey('project-1'), epoch: 'forgotten' }];
    if (boundary === 'erase') db.headers = [{ id: IMAGE_COLLECTION_ERASE_ID, epoch: 'erased' }];
    if (boundary === 'abort') abort.abort();
    expect(await openGeneralImageCollectionLearningSource(f.request, abort.signal, f.ports)).toMatchObject({ status: 'not-opened' });
    expect(f.ports.open).not.toHaveBeenCalled(); expect(f.ports.capture).not.toHaveBeenCalled();
  });

  it('rejects copied request objects and a source removed then reattached with identical pixels', async () => {
    const f = await fixture();
    expect(await openGeneralImageCollectionLearningSource({ ...f.request }, new AbortController().signal, f.ports)).toMatchObject({ status: 'not-opened' });
    f.registry.remove('member-1');
    const file = new File([Uint8Array.from(encodeRgba8Png({ width: 1, height: 1, data: new Uint8Array([1, 2, 3, 1]) })).buffer], 'same.png', { type: 'image/png' });
    await f.registry.reattach({ memberId: 'member-1', ordinal: 0, file }, f.input.entry.descriptor, { isCurrent: () => true });
    expect(await openGeneralImageCollectionLearningSource(f.request, new AbortController().signal, f.ports)).toMatchObject({ status: 'not-opened' });
    expect(f.ports.open).not.toHaveBeenCalled();
  });

  it.each(['throw', 'null', 'wrong-document', 'wrong-generation', 'wrong-pixels', 'wrong-owner'] as const)('keeps an opened document after %s capture failure', async boundary => {
    const f = await fixture();
    if (boundary === 'throw') vi.mocked(f.ports.capture).mockRejectedValue(new Error('unavailable'));
    if (boundary === 'null') vi.mocked(f.ports.capture).mockResolvedValue(null);
    if (boundary === 'wrong-document') vi.mocked(f.ports.capture).mockResolvedValue({ ...f.capture, binding: { ...f.capture.binding, documentId: 'unrelated-document' } });
    if (boundary === 'wrong-generation') vi.mocked(f.ports.generationIsCurrent).mockReturnValue(false);
    if (boundary === 'wrong-pixels') vi.mocked(f.ports.capture).mockResolvedValue({ ...f.capture, asset: { ...f.capture.asset, ...encodeGeneralImagePixels(1, 1, new Uint8Array([3, 2, 1, 1]))! } });
    if (boundary === 'wrong-owner') vi.mocked(f.ports.ownerIsCurrent).mockReturnValue(false);
    expect(await openGeneralImageCollectionLearningSource(f.request, new AbortController().signal, f.ports)).toMatchObject({ status: 'opened-without-capture', owner: f.owner });
    expect(f.registry.has('member-1')).toBe(true);
  });

  it('refuses substituted staging pixels and releases the lease before any document opens', async () => {
    const f = await fixture(); const release = vi.fn();
    const pngBlob = new Blob([Uint8Array.from(encodeRgba8Png({ width: 1, height: 1, data: new Uint8Array([9, 8, 7, 1]) })).buffer], { type: 'image/png' });
    vi.spyOn(f.registry, 'stage').mockResolvedValue({ descriptor: f.input.entry.descriptor, pngBlob, release });
    expect(await openGeneralImageCollectionLearningSource(f.request, new AbortController().signal, f.ports)).toMatchObject({ status: 'not-opened' });
    expect(release).toHaveBeenCalledOnce(); expect(f.ports.open).not.toHaveBeenCalled();
  });

  it('rechecks the retained draft at the native publication fence', async () => {
    const f = await fixture();
    vi.mocked(f.ports.open).mockImplementation(async (_file, before, allowed, published) => { f.invalidateDraft(); await before(); if (!allowed()) return false; published(f.owner); return true; });
    expect(await openGeneralImageCollectionLearningSource(f.request, new AbortController().signal, f.ports)).toMatchObject({ status: 'not-opened' });
    expect(f.ports.capture).not.toHaveBeenCalled();
  });

  it('requires a publication witness even when capture pixels and active document happen to match', async () => {
    const f = await fixture(); vi.mocked(f.ports.open).mockResolvedValue(true);
    expect(await openGeneralImageCollectionLearningSource(f.request, new AbortController().signal, f.ports)).toMatchObject({ status: 'not-opened' });
    expect(f.ports.capture).not.toHaveBeenCalled();
  });

  it('invalidates a ready seed after document, draft, source or project lifecycle changes', async () => {
    const f = await fixture();
    const result = await openGeneralImageCollectionLearningSource(f.request, new AbortController().signal, f.ports);
    if (result.status !== 'ready') throw new Error('Expected checked source.');
    db.incarnation = null;
    expect(await result.validateCurrent()).toBe(false);
    db.incarnation = 'incarnation-1';
    vi.mocked(f.ports.generationIsCurrent).mockReturnValue(false);
    expect(result.isCurrent()).toBe(false);
    vi.mocked(f.ports.generationIsCurrent).mockReturnValue(true);
    f.invalidateDraft(); expect(result.isCurrent()).toBe(false);
  });
});
