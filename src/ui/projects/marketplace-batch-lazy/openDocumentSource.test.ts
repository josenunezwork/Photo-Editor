import { describe, expect, it, vi } from 'vitest';
import { createDocument } from '@/model/Document';
import type { CompositeSnapshot } from '@/ui/canvas/CanvasActionsContext';
import { COPY } from './marketplaceBatchCopy';
import { openDocumentItem } from './openDocumentSource';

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
