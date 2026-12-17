import { describe, expect, it } from 'vitest';
import { graphicPrintAllowsPermission, isGraphicPrintServiceShape } from './graphicPrintServiceShape';
import { encodeGeneralImagePixels } from './pixels';
import { parseGeneralImageServiceRequest } from './protocol';
import { GENERAL_IMAGE_PROTOCOL } from './types';

const pixels = encodeGeneralImagePixels(2, 1, new Uint8Array(8).fill(255))!;
const source = { ...pixels, id: 'source', role: 'source', name: 'Photo' };
const mask = { ...pixels, id: 'mask', role: 'mask', name: 'Mask' };
const graphic = { ...pixels, id: 'reference-1', role: 'reference', name: 'Logo' };
const softZone = encodeGeneralImagePixels(2, 1, new Uint8Array([255, 0, 0, 255, 0, 0, 0, 255]))!;
const approvedReference = { asset: graphic, purpose: 'Use this graphic', disclosed: true as const };
const base = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, prompt: 'Print it', source, mask, maxCostMicros: 150_000 };
const print = { ...base, cropOnly: true, patchKind: 'add-integrate', softZone, approvedReference };

describe('graphic print service shape', () => {
  it('admits one approved graphic on a crop-only add with a soft zone', () => {
    expect(isGraphicPrintServiceShape(print)).toBe(true);
    expect(parseGeneralImageServiceRequest(print)).toMatchObject({ cropOnly: true, patchKind: 'add-integrate', softZone, approvedReference });
  });

  it('keeps every other crop-only request with a reference refused', () => {
    for (const patchKind of ['remove', 'clean-plate', 'surgical-repair', 'composite-relight', 'paste-harmonize', 'outpaint-frame']) {
      expect(parseGeneralImageServiceRequest({ ...print, patchKind }), patchKind).toBeNull();
    }
    const { softZone: _zone, ...noZone } = print;
    void _zone;
    expect(parseGeneralImageServiceRequest(noZone)).toBeNull();
    const { approvedReference: _reference, ...noReference } = print;
    void _reference;
    // An add with a soft zone and no graphic is not a print either: the soft zone stays a removal-only field.
    expect(parseGeneralImageServiceRequest(noReference)).toBeNull();
    expect(parseGeneralImageServiceRequest({ ...noReference, approvedReferences: [approvedReference] })).toBeNull();
    expect(parseGeneralImageServiceRequest({ ...print, reference: graphic })).toBeNull();
    for (const extra of [{ approvedReferences: [approvedReference] }, { reference: graphic }, { samePhotoReference: {} }, { mask: null }, { cropOnly: false }]) {
      expect(isGraphicPrintServiceShape({ ...print, ...extra })).toBe(false);
    }
    expect(parseGeneralImageServiceRequest({ ...print, mask: null })).toBeNull();
    expect(parseGeneralImageServiceRequest({ ...print, approvedReference: { ...approvedReference, disclosed: false } })).toBeNull();
  });

  it('lets the print travel with a person area only on the photo grid', () => {
    const size = { width: 2, height: 1 };
    const identity = { source: size, output: size, centerX: 1, centerY: 0.5, scale: 1, rotation: 0 };
    expect(graphicPrintAllowsPermission({ transform: { ...identity, scale: 2 }, padding: null, expandsCanvas: false })).toBe(false);
    expect(graphicPrintAllowsPermission({ transform: identity, padding: null, expandsCanvas: false })).toBe(true);
    expect(graphicPrintAllowsPermission({ transform: identity, padding: { top: 1 }, expandsCanvas: false })).toBe(false);
    expect(graphicPrintAllowsPermission({ transform: identity, padding: null, expandsCanvas: true })).toBe(false);
  });
});
