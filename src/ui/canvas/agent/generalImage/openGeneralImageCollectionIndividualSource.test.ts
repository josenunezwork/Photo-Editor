import { describe, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { digestGeneralImagePixelBytes } from '@/lib/automation/generalImage/pixelDigest';
import { consumeCollectionIndividualSourceRequest } from '@/lib/automation/generalImage/collection/collectionIndividualEditSource';
import type { CollectionIndividualSourceRequest } from '@/lib/automation/generalImage/collection/collectionIndividualEditTypes';
import type { Document } from '@/model/Document';
import { openGeneralImageCollectionIndividualSource } from './openGeneralImageCollectionIndividualSource';
import type { CheckedCollectionOpenPorts } from './openCheckedGeneralImageCollectionSource';

vi.mock('@/lib/automation/generalImage/collection/collectionIndividualEditSource', () => ({ consumeCollectionIndividualSourceRequest: vi.fn() }));
async function fixture() {
  const pixels = new Uint8Array([50, 30, 20, 1]);
  const context = { projectId: 'project', collectionId: 'collection', memberId: 'member', goal: 'Tint the object', visualRequirements: [{ id: 'req-1', text: 'Tint the object' }], recordedFailure: { kind: 'recorded-collection-outcome' as const, outcome: 'needs-repair' as const } };
  const lease = { pngBlob: new Blob([Uint8Array.from(encodeRgba8Png({ width: 1, height: 1, data: pixels })).buffer], { type: 'image/png' }), name: 'Original', width: 1, height: 1, sourcePixelDigest: await digestGeneralImagePixelBytes(pixels), context, isCurrent: vi.fn(() => true), validateCurrent: vi.fn(async () => true), release: vi.fn() };
  vi.mocked(consumeCollectionIndividualSourceRequest).mockReset().mockResolvedValue(lease);
  const document = { id: 'new-document', revision: 2 } as Document;
  const owner = { tabId: 'new-tab', document: new WeakRef(document), epoch: 5 };
  const capture = { binding: { documentId: document.id, revision: document.revision, generation: 9 }, asset: { ...encodeGeneralImagePixels(1, 1, pixels)!, role: 'source' as const, id: 'source', name: 'Source' }, sourceKey: 'source-key' };
  // The editor holds its published document for as long as its tab remains current.
  const ports: CheckedCollectionOpenPorts = { open: vi.fn(async (_file, before, allowed, published) => { await before(); if (!allowed()) return false; published(owner); return true; }), capture: vi.fn().mockResolvedValue(capture), ownerIsCurrent: vi.fn(published => published.document?.deref() === document), generationIsCurrent: vi.fn(() => true) };
  const request = Object.freeze({}) as CollectionIndividualSourceRequest;
  return { lease, owner, capture, ports, request };
}
describe('checked individual collection source opening', () => {
  it('returns the exact newly published capture and retains advisory outcome separately from request criteria', async () => {
    const f = await fixture(); const signal = new AbortController().signal;
    const result = await openGeneralImageCollectionIndividualSource(f.request, signal, f.ports);
    expect(consumeCollectionIndividualSourceRequest).toHaveBeenCalledWith(f.request, signal);
    expect(result).toMatchObject({ status: 'ready', owner: f.owner, capture: f.capture, context: f.lease.context });
    expect(f.lease.release).toHaveBeenCalledOnce();
    if (result.status !== 'ready') throw new Error('Expected checked original capture.');
    expect(result.isCurrent()).toBe(true); expect(await result.validateCurrent()).toBe(true);
    expect(result).not.toHaveProperty('manifest'); expect(result).not.toHaveProperty('receipt'); expect(result).not.toHaveProperty('candidate');
    expect(vi.mocked(f.ports.open).mock.calls[0]?.[0].type).toBe('image/png');
  });
  it('refuses an unavailable source before opening any document', async () => {
    const f = await fixture(); vi.mocked(consumeCollectionIndividualSourceRequest).mockResolvedValue(null);
    expect(await openGeneralImageCollectionIndividualSource(f.request, new AbortController().signal, f.ports)).toMatchObject({ status: 'not-opened' });
    expect(f.ports.open).not.toHaveBeenCalled(); expect(f.ports.capture).not.toHaveBeenCalled();
  });
  it.each(['signal', 'source', 'row-lifecycle'] as const)('rechecks %s at publication and releases the one source lease', async boundary => {
    const f = await fixture(); const abort = new AbortController();
    vi.mocked(f.ports.open).mockImplementation(async (_file, before, allowed, published) => {
      if (boundary === 'signal') abort.abort();
      if (boundary === 'source') f.lease.isCurrent.mockReturnValue(false);
      if (boundary === 'row-lifecycle') f.lease.validateCurrent.mockResolvedValue(false);
      await before(); if (!allowed()) return false; published(f.owner); return true;
    });
    expect(await openGeneralImageCollectionIndividualSource(f.request, abort.signal, f.ports)).toMatchObject({ status: 'not-opened' });
    expect(f.ports.capture).not.toHaveBeenCalled(); expect(f.lease.release).toHaveBeenCalledOnce();
  });
  it.each(['capture-error', 'wrong-document', 'wrong-revision', 'wrong-generation', 'wrong-pixels', 'owner-change'] as const)('preserves the newly opened document after %s', async boundary => {
    const f = await fixture();
    if (boundary === 'capture-error') vi.mocked(f.ports.capture).mockRejectedValue(new Error('unavailable'));
    if (boundary === 'wrong-document') vi.mocked(f.ports.capture).mockResolvedValue({ ...f.capture, binding: { ...f.capture.binding, documentId: 'other-document' } });
    if (boundary === 'wrong-revision') vi.mocked(f.ports.capture).mockResolvedValue({ ...f.capture, binding: { ...f.capture.binding, revision: 99 } });
    if (boundary === 'wrong-generation') vi.mocked(f.ports.generationIsCurrent).mockReturnValue(false);
    if (boundary === 'wrong-pixels') vi.mocked(f.ports.capture).mockResolvedValue({ ...f.capture, asset: { ...f.capture.asset, ...encodeGeneralImagePixels(1, 1, new Uint8Array([20, 30, 50, 1]))! } });
    if (boundary === 'owner-change') vi.mocked(f.ports.ownerIsCurrent).mockReturnValue(false);
    expect(await openGeneralImageCollectionIndividualSource(f.request, new AbortController().signal, f.ports)).toMatchObject({ status: 'opened-without-capture', owner: f.owner });
    expect(f.lease.release).toHaveBeenCalledOnce();
  });
  it('rechecks source currentness immediately after reading the staged PNG bytes', async () => {
    const f = await fixture(); const bytes = await f.lease.pngBlob.arrayBuffer();
    vi.spyOn(f.lease.pngBlob, 'arrayBuffer').mockImplementation(async () => { f.lease.isCurrent.mockReturnValue(false); return bytes; });
    expect(await openGeneralImageCollectionIndividualSource(f.request, new AbortController().signal, f.ports)).toMatchObject({ status: 'not-opened' });
    expect(f.ports.open).not.toHaveBeenCalled(); expect(f.lease.release).toHaveBeenCalledOnce();
  });
  it('verifies staged source pixels independently before the native open', async () => {
    const f = await fixture(); f.lease.sourcePixelDigest = '0'.repeat(64);
    expect(await openGeneralImageCollectionIndividualSource(f.request, new AbortController().signal, f.ports)).toMatchObject({ status: 'not-opened' });
    expect(f.ports.open).not.toHaveBeenCalled(); expect(f.lease.release).toHaveBeenCalledOnce();
  });
  it('retains opened-without-capture after multiple publication witnesses rather than choosing a tab', async () => {
    const f = await fixture();
    vi.mocked(f.ports.open).mockImplementation(async (_file, before, allowed, published) => { await before(); if (!allowed()) return false; published(f.owner); published(f.owner); return true; });
    expect(await openGeneralImageCollectionIndividualSource(f.request, new AbortController().signal, f.ports)).toMatchObject({ status: 'opened-without-capture', owner: f.owner });
    expect(f.ports.capture).not.toHaveBeenCalled(); expect(f.lease.release).toHaveBeenCalledOnce();
  });
  it('never infers publication ownership from a successful open or matching capture', async () => {
    const f = await fixture(); vi.mocked(f.ports.open).mockResolvedValue(true);
    expect(await openGeneralImageCollectionIndividualSource(f.request, new AbortController().signal, f.ports)).toMatchObject({ status: 'not-opened' });
    expect(f.ports.capture).not.toHaveBeenCalled(); expect(f.lease.release).toHaveBeenCalledOnce();
  });
  it('invalidates the retained seed when row currentness changes after source staging is released', async () => {
    const f = await fixture();
    const result = await openGeneralImageCollectionIndividualSource(f.request, new AbortController().signal, f.ports);
    expect(result).toMatchObject({ status: 'ready' });
    if (result.status !== 'ready') throw new Error('Expected checked original capture.');
    f.lease.validateCurrent.mockResolvedValue(false);
    expect(await result.validateCurrent()).toBe(false);
    f.lease.isCurrent.mockReturnValue(false); expect(result.isCurrent()).toBe(false);
    expect(f.lease.release).toHaveBeenCalledOnce();
  });
});
