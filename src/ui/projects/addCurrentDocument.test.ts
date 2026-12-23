import { describe, expect, it, vi } from 'vitest';

import { bumpRevision, createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { clearProjectDocumentLinks, getProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';

import { addCurrentDocument } from './addCurrentDocument';

describe('addCurrentDocument', () => {
  const createTestDocument = () => {
    const layer = createRasterLayer({ name: 'Layer', width: 2, height: 2 });
    return createDocument({ id: 'document-a', name: 'A', width: 2, height: 2, layers: [layer] });
  };

  it('binds thumbnail and durable capture to the supplied document identity', async () => {
    const document = createTestDocument();
    const snapshotComposite = vi.fn().mockResolvedValue({ dataUrl: 'data:image/png;base64,bounded' });
    const captureLibrarySnapshot = vi.fn().mockResolvedValue({
      tileDocumentId: 'tile-a', estimatedBytes: 16, fidelity: 'editable' as const,
    });
    const addDocumentToProject = vi.fn().mockResolvedValue(undefined);
    const actions = { snapshotComposite, captureLibrarySnapshot } as unknown as CanvasActions;

    const ref = await addCurrentDocument({ projectId: 'project-a', document, actions, addDocumentToProject });

    expect(snapshotComposite).toHaveBeenCalledWith({
      maxEdge: 192,
      documentId: 'document-a',
      expectedDocument: document,
      expectedRevision: document.revision,
    });
    expect(snapshotComposite).toHaveBeenCalledOnce();
    expect(captureLibrarySnapshot).toHaveBeenCalledWith('editable', {
      documentId: 'document-a',
      expectedDocument: document,
      expectedRevision: document.revision,
      pictureOptional: true,
    });
    expect(addDocumentToProject).toHaveBeenCalledWith('project-a', ref);
    expect(ref.source).toEqual({ kind: 'snapshot', tileDocumentId: 'tile-a', fidelity: 'editable' });
    expect(ref.thumbnail).toBe('data:image/png;base64,bounded');
    expect(ref).toMatchObject({
      title: 'A', width: document.width, height: document.height,
      layerCount: document.layers.length, revisionAtAdd: document.revision,
    });
  });

  it('does not attach or link when a same-ID newer document replaces the thumbnail target', async () => {
    clearProjectDocumentLinks();
    const document = createTestDocument();
    let activeDocument = document;
    const newerDocument = bumpRevision(document);
    const snapshotComposite = vi.fn(async (request: { expectedDocument?: typeof document; expectedRevision?: number }) => {
      expect(request.expectedDocument).toBe(document);
      expect(request.expectedRevision).toBe(document.revision);
      activeDocument = newerDocument;
      return activeDocument === request.expectedDocument ? { dataUrl: 'data:image/png;base64,old' } : null;
    });
    const captureLibrarySnapshot = vi.fn();
    const addDocumentToProject = vi.fn();
    const actions = { snapshotComposite, captureLibrarySnapshot } as unknown as CanvasActions;

    await expect(addCurrentDocument({ projectId: 'project-a', document, actions, addDocumentToProject })).rejects.toThrow();

    expect(captureLibrarySnapshot).not.toHaveBeenCalled();
    expect(addDocumentToProject).not.toHaveBeenCalled();
    expect(getProjectDocumentLink(document.id)).toBeUndefined();
  });

  it('does not attach or link when a same-ID newer document replaces the durable capture target', async () => {
    clearProjectDocumentLinks();
    const document = createTestDocument();
    let activeDocument = document;
    const newerDocument = bumpRevision(document);
    const snapshotComposite = vi.fn().mockResolvedValue({ dataUrl: 'data:image/png;base64,bounded' });
    const captureLibrarySnapshot = vi.fn(async (_fidelity: string, request: { expectedDocument?: typeof document; expectedRevision?: number }) => {
      expect(request.expectedDocument).toBe(document);
      expect(request.expectedRevision).toBe(document.revision);
      activeDocument = newerDocument;
      if (activeDocument !== request.expectedDocument || activeDocument.revision !== request.expectedRevision) {
        throw new Error('The document changed while the Library snapshot was being captured.');
      }
      throw new Error('Expected the same-ID replacement to reject.');
    });
    const addDocumentToProject = vi.fn();
    const actions = { snapshotComposite, captureLibrarySnapshot } as unknown as CanvasActions;

    await expect(addCurrentDocument({ projectId: 'project-a', document, actions, addDocumentToProject })).rejects.toThrow('document changed');

    expect(addDocumentToProject).not.toHaveBeenCalled();
    expect(getProjectDocumentLink(document.id)).toBeUndefined();
  });
});
