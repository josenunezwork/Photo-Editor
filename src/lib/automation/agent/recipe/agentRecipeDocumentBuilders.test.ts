import { beforeEach, describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

import { buildDocumentGeometryDocumentV1 } from './agentRecipeDocumentBuilders';

function fixture(revision = 8) {
  const raster = createRasterLayer({ id: 'raster-private-id', name: 'Private raster', width: 80, height: 40 });
  const document = createDocument({ id: 'document-private-id', name: 'Private document', width: 80, height: 40, layers: [raster], activeLayerId: raster.id });
  document.revision = revision;
  return document;
}

beforeEach(() => useEditorStore.getState().setDocument(null));

describe('Agent recipe document builders', () => {

  it('makes flips and quarter turns their exact inverse cycles', () => {
    const document = fixture();
    const horizontal = buildDocumentGeometryDocumentV1(buildDocumentGeometryDocumentV1(document, 'flip-horizontal'), 'flip-horizontal');
    expect(horizontal).toEqual(document);
    let rotated = document;
    for (let count = 0; count < 4; count += 1) rotated = buildDocumentGeometryDocumentV1(rotated, 'rotate-90-cw');
    expect(rotated).toEqual(document);
  });

  it('applies Agent geometry to layout-frame coordinates and asymmetric insets literally', () => {
    const document = fixture();
    document.layoutFrames = [{ id: 'f', name: 'F', x: 10, y: 5, width: 30, height: 20, columns: 1, gutter: 0, margin: { top: 1, right: 2, bottom: 3, left: 4 }, safeArea: { top: 5, right: 6, bottom: 7, left: 8 }, visible: true }];
    const flipped = buildDocumentGeometryDocumentV1(document, 'flip-horizontal');
    expect(flipped.layoutFrames[0]).toMatchObject({ x: 40, margin: { left: 2, right: 4 }, safeArea: { left: 6, right: 8 } });
    const rotated = buildDocumentGeometryDocumentV1(document, 'rotate-90-cw');
    expect(rotated.layoutFrames[0]).toMatchObject({ x: 15, y: 10, width: 20, height: 30, margin: { top: 4, right: 1, bottom: 2, left: 3 } });
  });
});
