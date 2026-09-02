import { describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer, createTextContent } from '@/model/Layer';

import { documentForInlineTextEdit } from './CanvasView';

function textDocument(documentId: string, visible = true) {
  const textLayer = {
    ...createRasterLayer({
      height: 80,
      id: 'headline',
      name: 'Headline',
      visible,
      width: 320,
    }),
    text: createTextContent(320, 80),
  };
  const background = createRasterLayer({
    height: 80,
    id: 'background',
    name: 'Background',
    width: 320,
  });

  return createDocument({
    activeLayerId: textLayer.id,
    height: 80,
    id: documentId,
    layers: [background, textLayer],
    name: 'Inline text fixture',
    width: 320,
  });
}

describe('documentForInlineTextEdit', () => {
  it('hides only the committed text layer in a compositor-only projection', () => {
    const document = textDocument('document-a');
    const originalTextLayer = document.layers.find((layer) => layer.id === 'headline');
    const originalBackground = document.layers.find((layer) => layer.id === 'background');
    const projected = documentForInlineTextEdit(document, {
      documentId: document.id,
      layerId: 'headline',
    });

    expect(projected).not.toBe(document);
    expect(projected.revision).toBe(document.revision);
    expect(projected.layers.find((layer) => layer.id === 'headline')).toMatchObject({
      text: expect.any(Object),
      visible: false,
    });
    expect(projected.layers.find((layer) => layer.id === 'background')).toBe(originalBackground);
    expect(originalTextLayer?.visible).toBe(true);
    expect(document.layers).not.toBe(projected.layers);
  });

  it('leaves the canonical document visible when the transient edit is abandoned', () => {
    const document = textDocument('document-a');
    const projected = documentForInlineTextEdit(document, {
      documentId: document.id,
      layerId: 'headline',
    });

    expect(projected.layers.find((layer) => layer.id === 'headline')?.visible).toBe(false);
    expect(documentForInlineTextEdit(document, null)).toBe(document);
    expect(document.layers.find((layer) => layer.id === 'headline')?.visible).toBe(true);
  });

  it('reuses the projected layer graph for viewport-only redraws', () => {
    const document = textDocument('document-a');
    const target = {
      documentId: document.id,
      layerId: 'headline',
    };
    const first = documentForInlineTextEdit(document, target);
    const second = documentForInlineTextEdit(document, { ...target });

    expect(second).toBe(first);
    expect(second.layers).toBe(first.layers);
  });

  it('cannot hide a same-id layer after a document switch', () => {
    const replacement = textDocument('document-b');

    expect(documentForInlineTextEdit(replacement, {
      documentId: 'document-a',
      layerId: 'headline',
    })).toBe(replacement);
    expect(replacement.layers.find((layer) => layer.id === 'headline')?.visible).toBe(true);
  });

  it('is a referential no-op for missing, hidden, or non-text targets', () => {
    const document = textDocument('document-a');
    const hidden = textDocument('document-hidden', false);

    expect(documentForInlineTextEdit(document, {
      documentId: document.id,
      layerId: 'missing',
    })).toBe(document);
    expect(documentForInlineTextEdit(document, {
      documentId: document.id,
      layerId: 'background',
    })).toBe(document);
    expect(documentForInlineTextEdit(hidden, {
      documentId: hidden.id,
      layerId: 'headline',
    })).toBe(hidden);
  });
});
