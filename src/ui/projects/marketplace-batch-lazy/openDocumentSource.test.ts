import { describe, expect, it, vi } from 'vitest';
import { createDocument } from '@/model/Document';
import type { CompositeSnapshot } from '@/ui/canvas/CanvasActionsContext';
import { COPY } from './marketplaceBatchCopy';
import { openDocumentItem, openDocumentResult, type MarketplaceCanvasActions } from './openDocumentSource';

const document = () => createDocument({ name: 'Photo.png', width: 1200, height: 800 });
const snapshot = (): CompositeSnapshot => ({ blob: new Blob([new Uint8Array([1, 2, 3])]), dataUrl: '', width: 1200, height: 800, sourceWidth: 1200, sourceHeight: 800 });
const signal = () => new AbortController().signal;

describe('open document marketplace source', () => {
  it('captures only at load with the latest revision, full resolution and transparency', async () => {
    const source = document(), current = { ...source, revision: 3 };
    const capture = vi.fn().mockResolvedValue(snapshot());
    const item = openDocumentItem(source, () => current, capture);
    expect(capture).not.toHaveBeenCalled();
    expect(item.identity).toBeUndefined();
    const before = structuredClone(current);
    expect(await item.load(signal())).toEqual({ kind: 'bytes', bytes: new Uint8Array([1, 2, 3]) });
    expect(capture).toHaveBeenCalledWith({ background: 'transparent', scope: 'document', documentId: current.id, expectedDocument: current, expectedRevision: 3, maxEdge: 1200, includeDataUrl: false });
    expect(current).toEqual(before);
  });
  it.each(['missing', 'replaced', 'aborted', 'oversize'] as const)('refuses %s sources before readback', async kind => {
    const source = document();
    const current = kind === 'missing' ? null : kind === 'replaced' ? { ...source, id: 'other' } : kind === 'oversize' ? { ...source, width: 40_000_001 } : source;
    const controller = new AbortController();
    if (kind === 'aborted') controller.abort();
    const capture = vi.fn().mockResolvedValue(snapshot());
    await expect(openDocumentItem(source, () => current, capture).load(controller.signal)).rejects.toThrow(kind === 'oversize' ? COPY.sourceTooLarge : COPY.sourceUnavailable);
    expect(capture).not.toHaveBeenCalled();
  });
  it.each(['missing', 'scaled', 'aborted'] as const)('refuses %s snapshots', async kind => {
    const source = document(), controller = new AbortController();
    const capture = vi.fn(async () => { if (kind === 'aborted') controller.abort(); return kind === 'missing' ? null : { ...snapshot(), width: kind === 'scaled' ? 768 : 1200 }; });
    await expect(openDocumentItem(source, () => source, capture).load(controller.signal)).rejects.toThrow(COPY.sourceUnavailable);
  });
  it('captures again on another run instead of reusing old pixels', async () => {
    const source = document(), capture = vi.fn().mockResolvedValueOnce(snapshot()).mockResolvedValueOnce({ ...snapshot(), blob: new Blob([new Uint8Array([4])]) });
    const item = openDocumentItem(source, () => source, capture);
    await item.load(signal());
    expect(await item.load(signal())).toEqual({ kind: 'bytes', bytes: new Uint8Array([4]) });
    expect(capture).toHaveBeenCalledTimes(2);
  });
});

describe('opening a marketplace result', () => {
  const actions = (canAddDocumentTab = true, opened = true): MarketplaceCanvasActions => ({
    snapshotComposite: vi.fn(), canAddDocumentTab, openFileByMode: vi.fn().mockResolvedValue({ opened }),
  });
  it('opens the produced bytes as a PNG through the normal new-tab path', async () => {
    const port = actions(), blob = new Blob([new Uint8Array([4, 5, 6])]);
    await openDocumentResult(blob, 'photo-amazon-main.png', port);
    expect(port.openFileByMode).toHaveBeenCalledWith(expect.any(File), 'open');
    const file = vi.mocked(port.openFileByMode).mock.calls[0]![0];
    expect(file.name).toBe('photo-amazon-main.png');
    expect(file.type).toBe('image/png');
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(new Uint8Array([4, 5, 6]));
    expect(port.snapshotComposite).not.toHaveBeenCalled();
  });
  it('refuses capacity exhaustion without opening a file', async () => {
    const port = actions(false);
    await expect(openDocumentResult(new Blob(), 'photo.png', port)).rejects.toThrow(COPY.tabLimit);
    expect(port.openFileByMode).not.toHaveBeenCalled();
  });
  it('reports an unsuccessful open instead of claiming success', async () => {
    await expect(openDocumentResult(new Blob(), 'photo.png', actions(true, false))).rejects.toThrow(COPY.openFailed);
  });
});
