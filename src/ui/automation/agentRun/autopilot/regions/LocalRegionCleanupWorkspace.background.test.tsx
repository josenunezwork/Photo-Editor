// @vitest-environment jsdom
import { useEffect, type ReactNode } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';

import { createAspectFitPreprocess, createLocalSegmentationCandidate, consumeLocalSegmentationAcceptanceToken, mintLocalSegmentationAcceptanceToken, type AcceptedLocalSegmentationMask, type LocalSegmentationSourceBinding } from '@/lib/automation/spatial/localSegmentation';
import { consumeApprovedMaskCapabilityV2, type ApprovedMaskCapabilityContextV2 } from '@/lib/automation/spatial/approvedMaskAuthority';
import { hashReviewedSpatialCleanupPng } from '@/lib/automation/spatial/localSpatialReview';
import { CanvasActionsProvider, type CanvasActions, useCanvasActionsRegistry } from '@/ui/canvas/CanvasActionsContext';
import { useEditorStore } from '@/state/editorStore';
import { createBlankDocument } from '@/model/Document';
import type { LocalSpatialReviewMaterialization } from '@/lib/automation/spatial/localSpatialReview';
import type { LibraryProject } from '@/lib/library/types';

import { LocalRegionCleanupWorkspace } from './LocalRegionCleanupWorkspace';

const seams = vi.hoisted(() => ({
  materialization: null as LocalSpatialReviewMaterialization | null,
  accepted: null as AcceptedLocalSegmentationMask | null,
  binding: null as LocalSegmentationSourceBinding | null,
  downloads: [] as Blob[],
  failStage: false,
}));

vi.mock('@/lib/automation/spatial/localSpatialReview', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/automation/spatial/localSpatialReview')>();
  return { ...actual, materializeLocalSpatialReviewSource: vi.fn(async () => seams.materialization), assertLocalSpatialReviewSourceCurrent: vi.fn(async () => undefined) };
});
vi.mock('@/lib/export/encode', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/export/encode')>();
  return {
    ...actual,
    decodeBlobToImageData: vi.fn(async () => ({ width: 3, height: 1, data: new Uint8ClampedArray(12).fill(80), colorSpace: 'srgb' as const })),
    downloadBlob: vi.fn((blob: Blob) => { seams.downloads.push(blob); }),
  };
});
vi.mock('@/lib/automation/spatial/spatialMaskStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/automation/spatial/spatialMaskStore')>();
  class InMemorySpatialMaskStore {
    private readonly records = new Map<string, { sha256: string; width: number; height: number; bytes: Uint8Array }>();

    async stage(input: { width: number; height: number; bytes: Uint8Array }) {
      if (seams.failStage) throw new Error('deterministic local mask-store failure');
      const sha256 = await actual.sha256SpatialMask(input.width, input.height, input.bytes);
      const record = { sha256, width: input.width, height: input.height, bytes: new Uint8Array(input.bytes) };
      this.records.set(sha256, record);
      return { mask: { ...record, kind: actual.SPATIAL_MASK_ENCODING, byteLength: record.bytes.byteLength, bounds: { left: 0, top: 0, right: input.width, bottom: input.height }, selectedPixelCount: [...record.bytes].filter((value) => value === 255).length, createdAt: 0 }, deduplicated: false };
    }

    async get(sha256: string) {
      const record = this.records.get(sha256);
      return record ? { ...record, bytes: new Uint8Array(record.bytes), kind: actual.SPATIAL_MASK_ENCODING, byteLength: record.bytes.byteLength, bounds: { left: 0, top: 0, right: record.width, bottom: record.height }, selectedPixelCount: [...record.bytes].filter((value) => value === 255).length, createdAt: 0 } : null;
    }

    async delete(sha256: string) {
      const record = this.records.get(sha256);
      this.records.delete(sha256);
      return { status: record ? 'deleted' as const : 'missing' as const, deletedBytes: record?.bytes.byteLength ?? 0 };
    }
  }
  return { ...actual, SpatialMaskStore: InMemorySpatialMaskStore };
});
vi.mock('./LocalSegmentationMaskPanel', () => ({
  LocalSegmentationMaskPanel: ({ binding, onAccepted }: { binding: LocalSegmentationSourceBinding; onAccepted: (accepted: AcceptedLocalSegmentationMask) => void }) => {
    seams.binding = binding;
    return <button onClick={() => { if (seams.accepted) onAccepted(seams.accepted); }} type="button">Accept Reviewed Background Candidate</button>;
  },
}));

function ActionsRegistrar({ actions, children }: { actions: CanvasActions; children: ReactNode }) {
  const { setActions } = useCanvasActionsRegistry();
  useEffect(() => { setActions(actions); return () => setActions(null); }, [actions, setActions]);
  return <>{children}</>;
}

/** jsdom's Blob is sufficient for URLs but omits the browser arrayBuffer API used by the exact-PNG digest. */
function digestiblePng(text: string): Blob {
  const blob = new Blob([text], { type: 'image/png' });
  if (typeof (blob as Blob & { arrayBuffer?: unknown }).arrayBuffer !== 'function') {
    const bytes = new TextEncoder().encode(text);
    Object.defineProperty(blob, 'arrayBuffer', {
      value: async () => bytes.buffer.slice(0),
    });
  }
  return blob;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: new IDBFactory() });
  seams.materialization = null;
  seams.accepted = null;
  seams.binding = null;
  seams.downloads = [];
  seams.failStage = false;
  vi.unstubAllGlobals();
});

describe('LocalRegionCleanupWorkspace Background orchestration', () => {
  it('reviews and commits an accepted Background candidate through V2 complement authority and V4 receipt export', async () => {
    Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: new IDBFactory() });
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:review'), revokeObjectURL: vi.fn() });
    const target = { id: 'photo-1', title: 'Photo', width: 3, height: 1, layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot' as const, tileDocumentId: 'tile-1' } };
    const file = new File(['source'], 'photo.png', { type: 'image/png' });
    seams.materialization = { documentRefId: target.id, file, source: { kind: 'snapshot-content-v1', tileDocumentId: 'tile-1', sha256: 'a'.repeat(64) } };
    const document = createBlankDocument(3, 1, 'white');
    document.id = 'transient-document';
    document.revision = 5;
    useEditorStore.setState({ document });
    const before = digestiblePng('before');
    const reviewed = digestiblePng('reviewed-background-output');
    const beforePixels = new Uint8ClampedArray([10, 20, 30, 255, 40, 50, 60, 255, 70, 80, 90, 255]);
    const afterPixels = new Uint8ClampedArray([10, 20, 30, 255, 41, 51, 61, 255, 71, 81, 91, 255]);
    const decode = await import('@/lib/export/encode');
    vi.mocked(decode.decodeBlobToImageData).mockImplementation(async (blob) => ({
      width: 3,
      height: 1,
      data: new Uint8ClampedArray(blob === before ? beforePixels : afterPixels),
      colorSpace: 'srgb' as const,
    }));
    const requests: Array<{ alpha8: Uint8Array; polarity: string | null; provenance: string; previewDigest: string; project: object; target: object }> = [];
    let snapshotCount = 0;
    const actions = {
      renderPrecision: 'float16' as const,
      withTransientImageDocument: async (_file: File, callback: (lease: { documentId: string; assertActive: () => void }) => Promise<unknown>) => {
        document.revision = 5;
        useEditorStore.setState({ document });
        return callback({ documentId: document.id, assertActive: () => undefined });
      },
      snapshotComposite: vi.fn(async () => {
        snapshotCount += 1;
        const blob = snapshotCount === 1 ? before : reviewed;
        return { blob, width: 3, height: 1, sourceWidth: 3, sourceHeight: 1 };
      }),
      regionalGaussianBlurApprovedMask: vi.fn(async (request: { alpha8: Uint8Array; width: number; height: number; approvedMaskAuthority: { capability: object; context: Omit<ApprovedMaskCapabilityContextV2, 'alpha8' | 'width' | 'height' | 'family' | 'stdDev' | 'hashMask'>; hashMask: (alpha8: Uint8Array, width: number, height: number) => Promise<string> } }) => {
        const polarity = await consumeApprovedMaskCapabilityV2(request.approvedMaskAuthority.capability, {
          ...request.approvedMaskAuthority.context,
          alpha8: request.alpha8,
          width: request.width,
          height: request.height,
          family: 'regional-gaussian-blur',
          stdDev: 8,
          hashMask: request.approvedMaskAuthority.hashMask,
        });
        requests.push({
          alpha8: new Uint8Array(request.alpha8),
          polarity,
          provenance: request.approvedMaskAuthority.context.acceptedProvenanceDigest,
          previewDigest: request.approvedMaskAuthority.context.previewDigest,
          project: request.approvedMaskAuthority.context.project,
          target: request.approvedMaskAuthority.context.document,
        });
        return { status: 'applied' as const, documentRevisionBefore: 5, documentRevisionAfter: 6 };
      }),
    } as unknown as CanvasActions;
    const project: LibraryProject = { id: 'project-1', name: 'Project', createdAt: 1, updatedAt: 10, documents: [target] };
    render(<CanvasActionsProvider><ActionsRegistrar actions={actions}><LocalRegionCleanupWorkspace project={project} selectedDocumentRefIds={[target.id]} onPauseCancelled={() => undefined} onPauseSettled={() => undefined} /></ActionsRegistrar></CanvasActionsProvider>);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Load Source Locally' }));
    const image = await screen.findByAltText('Exact local source preview');
    Object.defineProperty(image, 'naturalWidth', { configurable: true, value: 3 });
    Object.defineProperty(image, 'naturalHeight', { configurable: true, value: 1 });
    fireEvent.load(image);
    await waitFor(() => expect(seams.binding).not.toBeNull());
    const binding = seams.binding!;
    const logits = new Float32Array(256 * 256 * 6);
    for (let index = 0; index < logits.length; index += 6) logits[index] = 12;
    // The aspect-fit 3×1 source occupies model row 127. Only its first source
    // pixel is subject, producing stored [255, 0, 0] and applied [0, 255, 255].
    logits[(127 * 256 + 42) * 6] = 0;
    logits[(127 * 256 + 42) * 6 + 1] = 12;
    const candidate = await createLocalSegmentationCandidate({ binding, kind: 'background', threshold: .55, backend: 'wasm', preprocess: createAspectFitPreprocess(3, 1), logits, rgba: new Uint8Array(12).fill(255) });
    seams.accepted = await consumeLocalSegmentationAcceptanceToken(mintLocalSegmentationAcceptanceToken(candidate, binding)!, candidate, binding);
    expect(seams.accepted).not.toBeNull();
    await user.click(screen.getByLabelText('Regional Blur — cosmetic only, not redaction'));
    await user.click(screen.getByRole('button', { name: 'Accept Reviewed Background Candidate' }));
    await user.click(screen.getByRole('button', { name: 'Preview Local Result' }));
    await screen.findByAltText('Reviewed local treatment result');
    expect(requests).toHaveLength(1);
    expect([...requests[0]!.alpha8]).toEqual([255, 0, 0]);
    expect([...requests[0]!.alpha8].map((value) => value === 255 ? 0 : 255)).toEqual([0, 255, 255]);
    expect(requests[0]!.polarity).toBe('background-complement');
    expect(requests[0]!.provenance).toBe(candidate.descriptor.alpha8Digest);
    expect(requests[0]!.project).toBe(project);
    expect(requests[0]!.target).toBe(target);

    await user.click(screen.getByRole('button', { name: 'Approve Result' }));
    await screen.findByText('Result approved. Download the reviewed copy when ready.');
    expect(requests).toHaveLength(2);
    expect(requests[1]!.polarity).toBe('background-complement');
    expect(requests[1]!.provenance).toBe(candidate.descriptor.alpha8Digest);
    expect(requests[1]!.previewDigest).toBe(await hashReviewedSpatialCleanupPng(reviewed));
    expect(requests[1]!.project).toBe(project);
    expect(requests[1]!.target).toBe(target);

    await user.click(screen.getByRole('button', { name: 'Download Review Receipt' }));
    await waitFor(() => expect(seams.downloads).toHaveLength(1));
    const receiptText = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(reader.error);
      reader.onload = () => resolve(String(reader.result));
      reader.readAsText(seams.downloads[0]!);
    });
    const receipt = JSON.parse(receiptText) as Record<string, unknown>;
    expect(receipt).toMatchObject({ kind: 'spatial-treatment-local-receipt-export', version: 4 });
    expect(receipt).toMatchObject({ disclosures: { sourcePixelsIncluded: false, maskBytesIncluded: false } });
    const exportedMask = (receipt.operation as { mask: Record<string, unknown> }).mask;
    expect(exportedMask).not.toHaveProperty('bytes');
    expect(exportedMask).not.toHaveProperty('data');
    expect(JSON.stringify(receipt)).toContain(candidate.descriptor.alpha8Digest);
  });

  it('clears a stale accepted Background authority after a mounted preview cannot complete', async () => {
    Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: new IDBFactory() });
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:review'), revokeObjectURL: vi.fn() });
    seams.failStage = true;
    const target = { id: 'photo-1', title: 'Photo', width: 3, height: 1, layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot' as const, tileDocumentId: 'tile-1' } };
    const file = new File(['source'], 'photo.png', { type: 'image/png' });
    seams.materialization = { documentRefId: target.id, file, source: { kind: 'snapshot-content-v1', tileDocumentId: 'tile-1', sha256: 'a'.repeat(64) } };
    // The workspace reset increments once and loading the exact Source increments
    // the segmentation generation again before it captures the image binding.
    const binding = { source: seams.materialization, document: target, documentId: target.id, revision: 10, generation: 2, sourceDigest: 'a'.repeat(64), width: 3, height: 1 };
    const logits = new Float32Array(256 * 256 * 6); for (let index = 0; index < logits.length; index += 6) logits[index] = 12;
    logits[(127 * 256 + 42) * 6] = 0; logits[(127 * 256 + 42) * 6 + 1] = 12;
    const candidate = await createLocalSegmentationCandidate({ binding, kind: 'background', threshold: .55, backend: 'wasm', preprocess: createAspectFitPreprocess(3, 1), logits, rgba: new Uint8Array(12).fill(255) });
    seams.accepted = await consumeLocalSegmentationAcceptanceToken(mintLocalSegmentationAcceptanceToken(candidate, binding)!, candidate, binding);
    expect(seams.accepted).not.toBeNull();

    const document = createBlankDocument(3, 1, 'white');
    document.id = 'transient-document'; document.revision = 5;
    useEditorStore.setState({ document });
    const output = new Blob(['same-reviewed-output'], { type: 'image/png' });
    const previewRequests: unknown[] = [];
    const actions = {
      renderPrecision: 'float16',
      withTransientImageDocument: async (_file: File, callback: (lease: { documentId: string; assertActive: () => void }) => Promise<unknown>) => callback({ documentId: document.id, assertActive: () => undefined }),
      snapshotComposite: vi.fn(async () => ({ blob: output, width: 3, height: 1, sourceWidth: 3, sourceHeight: 1 })),
      regionalGaussianBlurApprovedMask: vi.fn(async (request: { alpha8: Uint8Array; width: number; height: number; approvedMaskAuthority: { capability: object; context: Omit<ApprovedMaskCapabilityContextV2, 'alpha8' | 'width' | 'height' | 'family' | 'stdDev' | 'hashMask'>; hashMask: (alpha8: Uint8Array, width: number, height: number) => Promise<string> } }) => {
        previewRequests.push(request);
        // The Canvas seam validates the exact V2 envelope it received; its
        // production counterpart consumes this same opaque capability.
        expect(request.approvedMaskAuthority.context.acceptedProvenanceDigest).toBe(candidate.descriptor.alpha8Digest);
        expect([...request.alpha8]).toEqual([255, 0, 0]);
        return { status: 'applied' as const, documentRevisionBefore: 5, documentRevisionAfter: 6 };
      }),
    } as unknown as CanvasActions;
    const project: LibraryProject = { id: 'project-1', name: 'Project', createdAt: 1, updatedAt: 10, documents: [target] };
    render(<CanvasActionsProvider><ActionsRegistrar actions={actions}><LocalRegionCleanupWorkspace project={project} selectedDocumentRefIds={[target.id]} onPauseCancelled={() => undefined} onPauseSettled={() => undefined} /></ActionsRegistrar></CanvasActionsProvider>);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Load Source Locally' }));
    const image = await screen.findByAltText('Exact local source preview');
    Object.defineProperty(image, 'naturalWidth', { configurable: true, value: 3 });
    Object.defineProperty(image, 'naturalHeight', { configurable: true, value: 1 });
    fireEvent.load(image);
    await user.click(screen.getByLabelText('Regional Blur — cosmetic only, not redaction'));
    await user.click(screen.getByRole('button', { name: 'Accept Reviewed Background Candidate' }));
    await user.click(screen.getByRole('button', { name: 'Preview Local Result' }));
    await screen.findByText('The accepted Background mask could not complete its reviewed preview. Generate and accept a fresh local mask before retrying.');
    expect(previewRequests).toHaveLength(0);
    expect((screen.getByRole('button', { name: 'Preview Local Result' }) as HTMLButtonElement).disabled).toBe(true);
    // The mounted workspace no longer has an accepted-mask summary: only a
    // fresh candidate acceptance can re-enable the bounded preview path.
    expect(screen.queryByLabelText('Accepted Local Segmentation Mask')).toBeNull();
  });
});
