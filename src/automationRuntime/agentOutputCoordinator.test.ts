import { describe, expect, it, vi } from 'vitest';

import {
  approveLocalCopyReview,
  approvePendingAgentExportReview,
  createLocalCopyReview,
  createPendingAgentExportReview,
  requestApprovedAgentExportDownload,
} from './agentOutputCoordinator';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import type { PreparedReviewedExport } from '@/lib/automation/agent/canvasPort';

function documentFixture(id: string) {
  const layer = createRasterLayer({ id: `${id}-layer`, name: id, width: 20, height: 10 });
  const document = createDocument({ id, name: id, width: 20, height: 10, layers: [layer], activeLayerId: layer.id });
  document.revision = 3;
  return document;
}

function runtime() {
  const source = documentFixture('source'); const target = documentFixture('target');
  let currentTarget = target; let targetGeneration = 4; const sourceGeneration = 2; let sourceOpen = true; let used = false;
  const history = () => ({ documentId: target.id, revisionBefore: 3, revisionAfter: 4, generationBefore: 4, generationAfter: 5, historyEntryId: 'history-4' });
  const subject = {
    actions: {
      snapshotComposite: vi.fn(async () => ({ blob: { arrayBuffer: async () => new TextEncoder().encode('pixels').buffer } as unknown as Blob, dataUrl: 'data:image/png;base64,cGl4ZWxz', height: 10, sourceHeight: 10, sourceRawDigest: '6ec9c2b0eb14010746c8bce8939303b382344b296206612eb8a907a37b2b2f37', sourceWidth: 20, width: 20 })),
      prepareReviewedExport: vi.fn(async (request: { readonly fileName?: string; readonly format?: PreparedReviewedExport['format']; readonly previewMaxBytes?: number; readonly previewMaxEdge?: number }): Promise<PreparedReviewedExport> => ({ byteLength: 6, digest: 'a'.repeat(64), fileName: request.fileName ?? 'file', format: request.format ?? 'png', height: 10, preview: null, previewArtifactDigest: 'a'.repeat(64), previewKind: request.format === 'tiff' ? 'tiff-source-thumbnail' : 'exact-artifact', receiptStatus: 'prepared', handle: 'prepared-handle', width: 20 })),
      downloadPreparedExport: vi.fn(async (_handle: string, before?: () => Promise<void>) => { await before?.(); if (used) return { status: 'consumed' as const }; used = true; return { status: 'download-requested' as const, fileName: 'gimpshop-1.png', digest: 'a'.repeat(64) }; }),
      discardPreparedExport: vi.fn(),
      placeDocumentCompositeCopy: vi.fn(async () => {
        currentTarget = { ...target, revision: 4 }; targetGeneration = 5;
        return { status: 'placed' as const, historyLabel: 'Place Embedded Copy', sourceDigest: '6ec9c2b0eb14010746c8bce8939303b382344b296206612eb8a907a37b2b2f37', targetRevisionAfter: 4, publicationWitness: { targetAfter: currentTarget, ...history() } };
      }),
    },
    currentTarget: () => ({ label: 'Target', witness: { document: currentTarget, documentId: currentTarget.id, revision: currentTarget.revision, generation: targetGeneration } }),
    openTabs: () => [
      ...(sourceOpen ? [{ label: 'Source', witness: { document: source, documentId: source.id, revision: source.revision, generation: sourceGeneration } }] : []),
      // This intentionally remains the old tab session object after the
      // Canvas copy. The editor-owned currentTarget above is authoritative.
      { label: 'Target', witness: { document: target, documentId: target.id, revision: target.revision, generation: 4 } },
    ],
    makeTargetStale: () => { targetGeneration += 1; },
    closeSource: () => { sourceOpen = false; },
    contradictPublication: () => {
      subject.actions.placeDocumentCompositeCopy.mockImplementationOnce(async () => {
        currentTarget = { ...target, revision: 4 }; targetGeneration = 5;
        return { status: 'placed' as const, historyLabel: 'Place Embedded Copy', sourceDigest: '6ec9c2b0eb14010746c8bce8939303b382344b296206612eb8a907a37b2b2f37', targetRevisionAfter: 4, publicationWitness: { targetAfter: target, ...history() } };
      });
    },
  };
  return subject;
}

const declaration = { filenamePrefix: 'gimpshop-', filenamePattern: 'gimpshop-{index}.{format}', format: 'png' as const, background: 'transparent' as const, scope: 'document' as const, count: 1, scale: 1, quality: 0.9, maxBytes: 1_000_000, maxPixels: 1_000_000 };

describe('agent output coordinator', () => {
  it('rejects a stale generation even when the document revision is unchanged (ABA fence)', async () => {
    const subject = runtime();
    const pending = await createPendingAgentExportReview(subject, { declaration, runId: 'output-run' });
    expect(pending).not.toBeNull();
    subject.makeTargetStale();
    await expect(approvePendingAgentExportReview(subject, pending!)).resolves.toEqual({ code: 'stale' });
    expect(subject.actions.prepareReviewedExport).not.toHaveBeenCalled();
  });

  it('does not create a review for an invalid count or filename template', async () => {
    const subject = runtime();
    await expect(createPendingAgentExportReview(subject, { declaration: { ...declaration, count: 9 }, runId: 'output-run' })).resolves.toBeNull();
    await expect(createPendingAgentExportReview(subject, { declaration: { ...declaration, filenamePattern: 'gimpshop.png' }, runId: 'output-run' })).resolves.toBeNull();
    expect(subject.actions.snapshotComposite).not.toHaveBeenCalled();
  });

  it("uses Canvas's canonical extension spellings for JPEG and TIFF filename patterns", async () => {
    const subject = runtime();
    for (const [format, expected] of [['jpeg', 'gimpshop-1.jpg'], ['tiff', 'gimpshop-1.tif']] as const) {
      const pending = await createPendingAgentExportReview(subject, { declaration: { ...declaration, format }, runId: `output-${format}` });
      const approved = await approvePendingAgentExportReview(subject, pending!);
      expect(approved.code).toBe('prepared');
      if (approved.code === 'prepared') expect(approved.review.prepared[0]?.fileName).toBe(expected);
    }
  });

  it('binds active-layer and selection grant dimensions to the exact prepared crop', async () => {
    for (const [scope, width, height] of [['active-layer', 7, 4], ['selection', 6, 3]] as const) {
      const subject = runtime();
      subject.actions.prepareReviewedExport.mockResolvedValue({ byteLength: 6, digest: 'a'.repeat(64), fileName: 'gimpshop-1.png', format: 'png', height, preview: null, previewArtifactDigest: 'a'.repeat(64), previewKind: 'exact-artifact', receiptStatus: 'prepared', handle: `${scope}-handle`, width });
      const pending = await createPendingAgentExportReview(subject, { declaration: { ...declaration, scope, maxPixels: 100 }, runId: `output-${scope}` });
      const approved = await approvePendingAgentExportReview(subject, pending!);
      expect(approved.code).toBe('prepared');
      if (approved.code === 'prepared') expect(approved.review.requests[0]).toMatchObject({ scope, width, height });
    }
  });

  it('reserves before encoding, consumes the prepared handle once, and treats a repeated browser boundary as uncertainty', async () => {
    const subject = runtime();
    const pending = await createPendingAgentExportReview(subject, { declaration, runId: 'output-run' });
    const approved = await approvePendingAgentExportReview(subject, pending!);
    expect(approved.code).toBe('prepared');
    if (approved.code !== 'prepared') throw new Error('expected prepared export');
    const first = await requestApprovedAgentExportDownload(subject, approved.review);
    expect(first.code).toBe('download-requested');
    const second = await requestApprovedAgentExportDownload(subject, approved.review);
    expect(second.code).toBe('export-uncertain');
    expect(subject.actions.downloadPreparedExport).toHaveBeenCalledTimes(2);
  });

  it('encodes every declared artifact before one bounded batch handoff and releases each handle', async () => {
    const subject = runtime();
    let handle = 0;
    subject.actions.prepareReviewedExport.mockImplementation(async (request: { readonly fileName?: string }) => { const digest = `${String(++handle).padStart(2, '0')}${'a'.repeat(62)}`; return { byteLength: 6, digest, fileName: request.fileName ?? 'file', format: 'png', height: 10, preview: null, previewArtifactDigest: digest, previewKind: 'exact-artifact' as const, receiptStatus: 'prepared' as const, handle: `prepared-${handle}`, width: 20 }; });
    subject.actions.downloadPreparedExport.mockImplementation(async (_handle: string, before?: () => Promise<void>) => { await before?.(); return { status: 'download-requested', fileName: 'ignored', digest: 'a'.repeat(64) }; });
    const pending = await createPendingAgentExportReview(subject, { declaration: { ...declaration, count: 3 }, runId: 'output-run' });
    const approved = await approvePendingAgentExportReview(subject, pending!);
    expect(approved.code).toBe('prepared');
    if (approved.code !== 'prepared') throw new Error('expected prepared export');
    expect(approved.review.prepared.map((item) => item.fileName)).toEqual(['gimpshop-1.png', 'gimpshop-2.png', 'gimpshop-3.png']);
    const result = await requestApprovedAgentExportDownload(subject, approved.review);
    expect(result.code).toBe('download-requested');
    if (result.code === 'download-requested') expect(result.receipt.exports).toHaveLength(3);
    expect(subject.actions.downloadPreparedExport).toHaveBeenCalledTimes(3);
    expect(subject.actions.discardPreparedExport).toHaveBeenCalledWith('prepared-1');
    expect(subject.actions.discardPreparedExport).toHaveBeenCalledWith('prepared-2');
    expect(subject.actions.discardPreparedExport).toHaveBeenCalledWith('prepared-3');
  });

  it('caps eight visual previews to a small aggregate budget before any browser handoff', async () => {
    const subject = runtime();
    let handle = 0;
    subject.actions.prepareReviewedExport.mockImplementation(async (request: { readonly fileName?: string }) => { const digest = `${String(++handle).padStart(2, '0')}${'a'.repeat(62)}`; return { byteLength: 6, digest, fileName: request.fileName ?? 'file', format: 'png' as const, height: 10, preview: null, previewArtifactDigest: digest, previewKind: 'exact-artifact' as const, receiptStatus: 'prepared' as const, handle: `preview-${handle}`, width: 20 }; });
    const pending = await createPendingAgentExportReview(subject, { declaration: { ...declaration, count: 8 }, runId: 'output-run' });
    const result = await approvePendingAgentExportReview(subject, pending!);
    expect(result.code).toBe('prepared');
    expect(subject.actions.prepareReviewedExport).toHaveBeenCalledTimes(8);
    expect(subject.actions.prepareReviewedExport.mock.calls.every(([request]) => request.previewMaxBytes === 187_500 && request.previewMaxEdge === 1280)).toBe(true);
  });

  it('fails closed and releases already-encoded blobs after partial preparation', async () => {
    const subject = runtime();
    subject.actions.prepareReviewedExport.mockResolvedValueOnce({ byteLength: 6, digest: 'a'.repeat(64), fileName: 'gimpshop-1.png', format: 'png', height: 10, preview: null, previewArtifactDigest: 'a'.repeat(64), previewKind: 'exact-artifact', receiptStatus: 'prepared', handle: 'first', width: 20 }).mockImplementationOnce(async () => null as unknown as PreparedReviewedExport);
    const pending = await createPendingAgentExportReview(subject, { declaration: { ...declaration, count: 2 }, runId: 'output-run' });
    const result = await approvePendingAgentExportReview(subject, pending!);
    expect(result.code).toBe('export-uncertain');
    expect(subject.actions.discardPreparedExport).toHaveBeenCalledWith('first');
    expect(subject.actions.downloadPreparedExport).not.toHaveBeenCalled();
  });

  it('places an embedded copy only with fresh source/target witnesses and a verified adjacent history witness', async () => {
    const subject = runtime();
    const review = await createLocalCopyReview(subject, 'source');
    expect(review?.sourceDigest).toMatch(/^[a-f0-9]{64}$/);
    const result = await approveLocalCopyReview(subject, review!);
    expect(result.code).toBe('published');
    if (result.code === 'published') expect(result.receipt.embeddedCopy).toBe(true);
    expect(subject.actions.placeDocumentCompositeCopy).toHaveBeenCalledWith(expect.objectContaining({ layerName: 'Embedded Copy' }));
  });

  it('threads a one-shot caller liveness fence to Canvas and fails closed before any copy mutation', async () => {
    const subject = runtime();
    const review = await createLocalCopyReview(subject, 'source');
    const result = await approveLocalCopyReview(subject, review!, { assertCurrent: () => false });
    expect(result).toEqual({ code: 'source-stale' });
    expect(subject.actions.placeDocumentCompositeCopy).not.toHaveBeenCalled();
  });

  it("accepts Canvas's synchronous publication witness while the tab mirror is still staged", async () => {
    const subject = runtime();
    const review = await createLocalCopyReview(subject, 'source');
    const result = await approveLocalCopyReview(subject, review!);
    expect(result).toMatchObject({ code: 'published', receipt: { target: { revision: 4, generation: 5 } } });
  });

  it('fails closed when the source closes after review or Canvas returns contradictory publication evidence', async () => {
    const closed = runtime();
    const closedReview = await createLocalCopyReview(closed, 'source');
    closed.closeSource();
    await expect(approveLocalCopyReview(closed, closedReview!)).resolves.toEqual({ code: 'source-stale' });
    expect(closed.actions.placeDocumentCompositeCopy).not.toHaveBeenCalled();

    const contradictory = runtime();
    const contradictoryReview = await createLocalCopyReview(contradictory, 'source');
    contradictory.contradictPublication();
    await expect(approveLocalCopyReview(contradictory, contradictoryReview!)).resolves.toEqual({ code: 'publication-uncertain' });
  });
});
