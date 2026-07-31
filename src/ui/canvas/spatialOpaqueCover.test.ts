import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { createRasterLayer } from '@/model/Layer';
import { sourceToDocumentPoint } from '@/lib/layerTransform';
import {
  commitSpatialOpaqueCoverResourceTransaction,
  opaqueCoverReadbackMatches,
  opaqueCoverReviewedMask,
  SpatialOpaqueCoverIntegrityError,
} from './spatialOpaqueCover';
import type { SpatialOpaqueCoverRequestSnapshot } from './spatialOpaqueCover';

const lease = Object.freeze({ documentId: 'document-1', assertActive: () => undefined });

function reviewed(alpha8: Uint8Array, width: number, height: number): SpatialOpaqueCoverRequestSnapshot {
  return {
    alpha8,
    width,
    height,
    expectedDocumentId: 'document-1',
    expectedDocumentRevision: 7,
    activeRasterLayerId: 'layer-1',
    lease,
  };
}

function pixels(width: number, height: number, data = Uint8Array.from({ length: width * height * 4 }, (_value, index) => index + 1)) {
  return { width, height, data };
}

describe('reviewed spatial opaque cover', () => {
  it('covers only >127 reviewed source-pixel centres and preserves every unselected byte', () => {
    const layer = createRasterLayer({ id: 'layer-1', name: 'Layer', width: 3, height: 2 });
    const input = pixels(3, 2);
    const alpha8 = new Uint8Array(6);
    alpha8[1] = 127;
    alpha8[2] = 128;
    alpha8[4] = 255;

    const result = opaqueCoverReviewedMask(layer, input, reviewed(alpha8, 3, 2));
    expect(result).toMatchObject({ ok: true, selectedPixels: 2 });
    if (!result.ok) return;
    expect(Array.from(result.output.slice(0, 4))).toEqual(Array.from(input.data.slice(0, 4)));
    expect(Array.from(result.output.slice(4, 8))).toEqual(Array.from(input.data.slice(4, 8)));
    expect(Array.from(result.output.slice(8, 12))).toEqual([0, 0, 0, 255]);
    expect(Array.from(result.output.slice(16, 20))).toEqual([0, 0, 0, 255]);
    expect(Array.from(result.output.slice(20, 24))).toEqual(Array.from(input.data.slice(20, 24)));
  });

  it('uses the asymmetric vertical document mask and source-to-document transform', () => {
    const layer = createRasterLayer({
      id: 'layer-1', name: 'Transformed', width: 4, height: 2,
      sourceSize: { w: 2, h: 4 }, offset: { x: 3, y: 1 }, rotation: Math.PI / 2,
    });
    const input = pixels(2, 4);
    const alpha8 = new Uint8Array(8 * 8);
    const selectedSource = { x: 1, y: 3 };
    const selectedDocument = sourceToDocumentPoint(layer, { x: selectedSource.x + 0.5, y: selectedSource.y + 0.5 });
    alpha8[Math.floor(selectedDocument.y) * 8 + Math.floor(selectedDocument.x)] = 255;
    const result = opaqueCoverReviewedMask(layer, input, reviewed(alpha8, 8, 8));
    expect(result).toMatchObject({ ok: true, selectedPixels: 2 });
    if (!result.ok) return;
    let selected = 0;
    for (let y = 0; y < input.height; y += 1) {
      for (let x = 0; x < input.width; x += 1) {
        const documentPoint = sourceToDocumentPoint(layer, { x: x + 0.5, y: y + 0.5 });
        const maskAlpha = alpha8[Math.floor(documentPoint.y) * 8 + Math.floor(documentPoint.x)] ?? 0;
        const index = (y * input.width + x) * 4;
        if (maskAlpha > 127) {
          selected += 1;
          expect(Array.from(result.output.slice(index, index + 4))).toEqual([0, 0, 0, 255]);
        } else {
          expect(Array.from(result.output.slice(index, index + 4))).toEqual(Array.from(input.data.slice(index, index + 4)));
        }
      }
    }
    expect(selected).toBe(2);
  });

  it('rejects malformed source pixels and masks with no source overlap', () => {
    const layer = createRasterLayer({ id: 'layer-1', name: 'Outside', width: 2, height: 2, offset: { x: 20, y: 20 } });
    expect(opaqueCoverReviewedMask(layer, pixels(2, 2), reviewed(Uint8Array.from([255, 0, 0, 0]), 2, 2))).toMatchObject({ ok: false });
    expect(opaqueCoverReviewedMask(layer, { width: 2, height: 2, data: new Uint8Array(3) }, reviewed(new Uint8Array(4), 2, 2))).toMatchObject({ ok: false });
    expect(opaqueCoverReviewedMask(layer, pixels(2, 2), reviewed(new Uint8Array(3), 2, 2))).toMatchObject({ ok: false });
  });

  it('requires dimensions and every byte to match during post-upload readback', () => {
    const expected = pixels(1, 1, Uint8Array.from([0, 0, 0, 255]));
    expect(opaqueCoverReadbackMatches(expected, pixels(1, 1, Uint8Array.from([0, 0, 0, 255])))).toBe(true);
    expect(opaqueCoverReadbackMatches(expected, pixels(1, 1, Uint8Array.from([0, 0, 0, 254])))).toBe(false);
    expect(opaqueCoverReadbackMatches(expected, pixels(2, 1, new Uint8Array(8)))).toBe(false);
    expect(opaqueCoverReadbackMatches(expected, null)).toBe(false);
  });

  it('rethrows the upload/readback failure only after a restore round-trips to the exact original', () => {
    const calls: string[] = [];
    const original = pixels(1, 1, Uint8Array.from([19, 23, 29, 31]));
    const expected = pixels(1, 1, Uint8Array.from([0, 0, 0, 255]));
    let reads = 0;
    expect(() => commitSpatialOpaqueCoverResourceTransaction({
      backupId: 'backup', finalId: 'final', layerId: 'layer', original, expected,
      copyLayer: () => true, upload: () => calls.push('upload'), readback: () => (reads++ === 0 ? null : original),
      restoreLayer: () => { calls.push('restore'); return true; }, disposeBackup: (id) => calls.push(`dispose:${id}`), commit: () => calls.push('commit'),
    })).toThrow('readback did not match');
    expect(calls).toEqual(['upload', 'restore', 'dispose:backup']);
    expect(reads).toBe(2);
  });

  it('escalates a restore that returns true but cannot prove the original bytes', () => {
    const original = pixels(1, 1, Uint8Array.from([19, 23, 29, 31]));
    const expected = pixels(1, 1, Uint8Array.from([0, 0, 0, 255]));
    expect(() => commitSpatialOpaqueCoverResourceTransaction({
      backupId: 'backup', finalId: 'final', layerId: 'layer', original, expected,
      copyLayer: () => true, upload: () => undefined, readback: () => null,
      restoreLayer: () => true, disposeBackup: () => undefined, commit: () => undefined,
    })).toThrow(SpatialOpaqueCoverIntegrityError);

    expect(() => commitSpatialOpaqueCoverResourceTransaction({
      backupId: 'backup', finalId: 'final', layerId: 'layer', original, expected,
      copyLayer: () => true, upload: () => undefined, readback: () => pixels(1, 1, Uint8Array.from([19, 23, 29, 30])),
      restoreLayer: () => true, disposeBackup: () => undefined, commit: () => undefined,
    })).toThrow(SpatialOpaqueCoverIntegrityError);

    expect(() => commitSpatialOpaqueCoverResourceTransaction({
      backupId: 'backup', finalId: 'final', layerId: 'layer', original, expected,
      copyLayer: () => true, upload: () => undefined, readback: () => null,
      restoreLayer: () => false, disposeBackup: () => undefined, commit: () => undefined,
    })).toThrow(SpatialOpaqueCoverIntegrityError);
  });

  it('keeps the UI adapter behind repeated fences and exact readback before history/dirty state', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/ui/canvas/CanvasView.tsx'), 'utf8');
    const action = source.slice(source.indexOf('const opaqueCoverReviewedMask'), source.indexOf('const smoothFill'));
    expect(action.match(/snapshot\.lease\.assertActive\(\)/g)?.length).toBeGreaterThanOrEqual(3);
    expect(action.match(/spatialContentAwareFillMutationIsAllowed\(/g)?.length).toBeGreaterThanOrEqual(2);
    expect(action).toContain('original: sourcePixels');
    expect(action).toContain('readback: () => compositor.readLayerPixelsSrgb(currentLayer)');
    expect(action.indexOf('commitSpatialOpaqueCoverResourceTransaction')).toBeLessThan(action.indexOf('dirtyRef.current = true'));
  });

  it('blocks transient reviewed-mask work during an inline text draft before any tab switch or upload', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/ui/canvas/CanvasView.tsx'), 'utf8');
    const transient = source.slice(source.indexOf('const withTransientImageDocument'), source.indexOf('const withRevertedDocumentState'));
    const guard = transient.indexOf('if (inlineTextEditRef.current)');
    expect(guard).toBeGreaterThanOrEqual(0);
    expect(transient).toContain('Finish or cancel the active text edit before opening a transient automation document.');
    expect(guard).toBeLessThan(transient.indexOf('await openImageInDocumentTab'));
    expect(transient.slice(0, transient.indexOf('await openImageInDocumentTab'))).not.toContain('setInlineTextEdit(');
    expect(transient).toContain('sourceDocumentDraftBlocksTransientDocument');
  });
});
