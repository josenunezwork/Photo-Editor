import { beforeEach, describe, expect, it } from 'vitest';

import { createDocument, replaceLayers } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { commandPublishedForDocument, commandPublishedForWitness, useEditorStore } from '@/state/editorStore';
import { contentAwareScaleCommitMatches, contentAwareScaleWorkIsCurrent } from './contentAwareScalePublication';

beforeEach(() => useEditorStore.getState().setDocument(null));

describe('content-aware scale deferred publication fence', () => {
  const document = { id: 'document-a', revision: 7 };
  const compositor = {};
  const resourceBridge = {};
  const live = { compositor, document, documentReplacementEpoch: 12, resourceBridge, compositorHealthy: true, rasterEditActive: false };

  it('rejects a replacement document, resource drift, unhealthy GL, epoch ABA, or a raster gesture after the busy yield', () => {
    const snapshot = { compositor, document, documentReplacementEpoch: 12, resourceBridge };

    expect(contentAwareScaleWorkIsCurrent(snapshot, live)).toBe(true);
    expect(contentAwareScaleWorkIsCurrent(snapshot, {
      ...live,
      document: { id: 'document-a', revision: 7 },
    })).toBe(false);
    expect(contentAwareScaleWorkIsCurrent(snapshot, { ...live, documentReplacementEpoch: 13 })).toBe(false);
    expect(contentAwareScaleWorkIsCurrent(snapshot, { ...live, resourceBridge: {} })).toBe(false);
    expect(contentAwareScaleWorkIsCurrent(snapshot, { ...live, compositorHealthy: false })).toBe(false);
    expect(contentAwareScaleWorkIsCurrent(snapshot, { ...live, rasterEditActive: true })).toBe(false);
  });

  it('accepts the real completed-resource publication from a replaceLayers after-draft', () => {
    const before = createDocument({
      id: 'document-a', name: 'Before', width: 2, height: 2,
      layers: [createRasterLayer({ id: 'source', name: 'Source', width: 2, height: 2 })], activeLayerId: 'source',
    });
    useEditorStore.getState().setDocument(before);
    const current = useEditorStore.getState().document!;
    const output = createRasterLayer({ id: 'output', name: 'Background', width: 3, height: 2 });
    const after = replaceLayers({ ...current, selection: null }, [output], output.id);
    const witness = useEditorStore.getState().commitCompletedDocumentResourceCommand(
      'Content-Aware Scale', current, after, () => undefined, () => undefined,
    );
    const published = useEditorStore.getState();
    const topUndoCommand = published.history.undoStack.at(-1);
    const publishedCommand = commandPublishedForDocument(published.document);
    const witnessedCommand = commandPublishedForWitness(witness);

    expect(after.revision).toBe(current.revision + 1);
    expect(witness).not.toBeNull();
    expect(contentAwareScaleCommitMatches(witness!, after, published.document, publishedCommand, witnessedCommand, topUndoCommand)).toBe(true);
    // The old before+1 check rejects the actual replaceLayers->completed-resource successor.
    expect(witness!.revision).toBe(current.revision + 2);
  });

  it('refuses an old +1 witness, a same-revision clone without the exact publication receipt, or a same-label impostor', () => {
    const after = { id: 'document-a', revision: 8 };
    const published = { id: 'document-a', revision: 9 } as unknown as import('@/model/Document').Document;
    const top = { label: 'Content-Aware Scale' } as import('@/state/history').Command;
    expect(contentAwareScaleCommitMatches({ documentId: 'document-a', revision: 9 }, after, published, top, top, top)).toBe(true);
    expect(contentAwareScaleCommitMatches({ documentId: 'document-a', revision: 8 }, after, published, top, top, top)).toBe(false);
    expect(contentAwareScaleCommitMatches({ documentId: 'document-a', revision: 9 }, after, { ...published, revision: 10 }, top, top, top)).toBe(false);
    expect(contentAwareScaleCommitMatches({ documentId: 'document-a', revision: 9 }, after, { ...published }, null, top, top)).toBe(false);
    expect(contentAwareScaleCommitMatches({ documentId: 'document-a', revision: 9 }, after, published, { ...top }, top, top)).toBe(false);
    expect(contentAwareScaleCommitMatches({ documentId: 'document-a', revision: 9 }, after, published, top, { ...top }, top)).toBe(false);
  });
});
