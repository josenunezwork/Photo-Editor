/**
 * Blend If persistence: PSD in both directions, and the conditional project-schema bump.
 *
 * The PSD side is where the fidelity boundary actually lives. Photoshop keeps a composite-gray
 * band AND an independent band per channel and multiplies all of them; this model exposes one
 * selector, so the adapter reconstructs exactly one non-default band and reports the rest lossy
 * rather than silently rendering a subset of what the file asked for.
 */

import { initializeCanvas, readPsd, writePsdUint8Array, type Layer as PsdLayer, type Psd } from 'ag-psd';
import { beforeAll, describe, expect, it } from 'vitest';

import type { ReadbackPixels } from '@/engine/Compositor';
import { createDocument } from '@/model/Document';
import { createRasterLayer, OPEN_BLEND_IF_RANGE, type BlendIf } from '@/model/Layer';

import { createPhotoshopDocument, parsePhotoshopBuffer } from './photoshop';

beforeAll(() => {
  initializeCanvas(
    () => {
      throw new Error('Unexpected canvas request in Blend If PSD test.');
    },
    (width, height) => ({
      colorSpace: 'srgb',
      data: new Uint8ClampedArray(width * height * 4),
      height,
      width,
    } as ImageData),
  );
});

/** The shape both `readLayerPixels` and ag-psd's `imageData` accept, as in `photoshop.test.ts`. */
function pixels(width: number, height: number, seed = 0): ReadbackPixels {
  const data = new Uint8Array(width * height * 4);

  for (let index = 0; index < data.length; index += 4) {
    data[index] = (seed + index) % 256;
    data[index + 1] = (seed + index + 30) % 256;
    data[index + 2] = (seed + index + 60) % 256;
    data[index + 3] = 255;
  }

  return { data, height, width };
}

const OPEN_STOPS = [0, 0, 255, 255];

function psdWith(blendingRanges: PsdLayer['blendingRanges']): Uint8Array {
  const psd: Psd = {
    children: [{ blendingRanges, id: 1, imageData: pixels(2, 2, 10) as unknown as ImageData, left: 0, name: 'Sky', top: 0 }],
    height: 2,
    width: 2,
  };
  return writePsdUint8Array(psd, { generateThumbnail: false });
}

describe('PSD Blend If import', () => {
  it('reconstructs the composite-gray bands', () => {
    const parsed = parsePhotoshopBuffer(psdWith({
      compositeGrayBlendSource: [32, 96, 255, 255],
      compositeGraphBlendDestinationRange: [0, 0, 128, 192],
      ranges: [],
    }), { sourceName: 'Sky.psd' });

    expect(parsed.document.layers[0]?.blendIf).toEqual({
      channel: 'gray',
      thisLayer: { blackFull: 32, blackFade: 96, whiteFade: 255, whiteFull: 255 },
      underlying: { blackFull: 0, blackFade: 0, whiteFade: 128, whiteFull: 192 },
    });
  });

  it('carries no property at all when every band is fully open', () => {
    const parsed = parsePhotoshopBuffer(psdWith({
      compositeGrayBlendSource: OPEN_STOPS,
      compositeGraphBlendDestinationRange: OPEN_STOPS,
      ranges: [
        { sourceRange: OPEN_STOPS, destRange: OPEN_STOPS },
        { sourceRange: OPEN_STOPS, destRange: OPEN_STOPS },
      ],
    }), { sourceName: 'Open.psd' });

    expect(parsed.document.layers[0]).not.toHaveProperty('blendIf');
    expect(parsed.warnings.map((warning) => warning.code))
      .not.toContain('blend-if-channel-ranges-not-imported');
  });

  it('falls back to the first non-default channel band when gray is open, and names the channel', () => {
    const parsed = parsePhotoshopBuffer(psdWith({
      compositeGrayBlendSource: OPEN_STOPS,
      compositeGraphBlendDestinationRange: OPEN_STOPS,
      ranges: [
        { sourceRange: OPEN_STOPS, destRange: OPEN_STOPS },
        { sourceRange: [16, 48, 255, 255], destRange: OPEN_STOPS },
      ],
    }), { sourceName: 'Green.psd' });

    expect(parsed.document.layers[0]?.blendIf).toMatchObject({
      channel: 'green',
      thisLayer: { blackFull: 16, blackFade: 48, whiteFade: 255, whiteFull: 255 },
    });
  });

  it('reports lossy when gray AND a channel band are both doing work', () => {
    // Photoshop would multiply these together. Rendering only one without saying so would be a
    // silent wrong answer, which is exactly what the adapter's contract forbids.
    const parsed = parsePhotoshopBuffer(psdWith({
      compositeGrayBlendSource: [32, 96, 255, 255],
      compositeGraphBlendDestinationRange: OPEN_STOPS,
      ranges: [{ sourceRange: [10, 20, 255, 255], destRange: OPEN_STOPS }],
    }), { sourceName: 'Both.psd' });

    expect(parsed.document.layers[0]?.blendIf?.channel).toBe('gray');
    expect(parsed.warnings.map((warning) => warning.code))
      .toContain('blend-if-channel-ranges-not-imported');
    expect(parsed.fidelity).toBe('lossy');
  });

  it('canonicalizes an out-of-order band rather than trusting the file', () => {
    const parsed = parsePhotoshopBuffer(psdWith({
      compositeGrayBlendSource: [200, 10, 250, 60],
      compositeGraphBlendDestinationRange: OPEN_STOPS,
      ranges: [],
    }), { sourceName: 'Hostile.psd' });

    expect(parsed.document.layers[0]?.blendIf?.thisLayer)
      .toEqual({ blackFull: 10, blackFade: 60, whiteFade: 200, whiteFull: 250 });
  });
});

describe('PSD Blend If export', () => {
  function exported(blendIf: BlendIf | undefined) {
    const layer = {
      ...createRasterLayer({ height: 2, id: 'sky', name: 'Sky', width: 2 }),
      ...(blendIf ? { blendIf } : {}),
    };
    const document = createDocument({ height: 2, layers: [layer], name: 'Blend If', width: 2 });
    const result = createPhotoshopDocument({
      document,
      readLayerPixels: () => pixels(2, 2),
      readMergedPixels: () => pixels(2, 2),
    });
    return readPsd(result.data, { skipThumbnail: true, useImageData: true });
  }

  it('writes nothing for a layer with no Blend If', () => {
    expect(exported(undefined).children?.[0]?.blendingRanges).toBeUndefined();
  });

  it('round-trips a gray band through Photoshop\'s own field names', () => {
    const written = exported({
      channel: 'gray',
      thisLayer: { blackFull: 32, blackFade: 96, whiteFade: 255, whiteFull: 255 },
      underlying: { blackFull: 0, blackFade: 0, whiteFade: 128, whiteFull: 192 },
    }).children?.[0]?.blendingRanges;

    expect(written?.compositeGrayBlendSource).toEqual([32, 96, 255, 255]);
    // ag-psd's own field name carries an upstream typo ("Graph"); spelled verbatim on purpose.
    expect(written?.compositeGraphBlendDestinationRange).toEqual([0, 0, 128, 192]);
  });

  it('writes a channel band into its own slot and leaves the others open', () => {
    const written = exported({
      channel: 'blue',
      thisLayer: { blackFull: 16, blackFade: 48, whiteFade: 255, whiteFull: 255 },
      underlying: OPEN_BLEND_IF_RANGE,
    }).children?.[0]?.blendingRanges;

    expect(written?.compositeGrayBlendSource).toEqual(OPEN_STOPS);
    expect(written?.ranges?.[2]?.sourceRange).toEqual([16, 48, 255, 255]);
    // Every other band must be explicitly open. ag-psd's writer coerces a missing stop to 0, so a
    // short or absent array would become a fully-closed band that hides the layer in Photoshop.
    expect(written?.ranges?.[0]?.sourceRange).toEqual(OPEN_STOPS);
    expect(written?.ranges?.[1]?.sourceRange).toEqual(OPEN_STOPS);
    for (const band of written?.ranges ?? []) {
      expect(band.sourceRange).toHaveLength(4);
      expect(band.destRange).toHaveLength(4);
    }
  });

  it('survives a full export → import cycle', () => {
    const blendIf: BlendIf = {
      channel: 'gray',
      thisLayer: { blackFull: 24, blackFade: 72, whiteFade: 200, whiteFull: 240 },
      underlying: { blackFull: 8, blackFade: 8, whiteFade: 255, whiteFull: 255 },
    };
    const layer = { ...createRasterLayer({ height: 2, id: 'sky', name: 'Sky', width: 2 }), blendIf };
    const document = createDocument({ height: 2, layers: [layer], name: 'Cycle', width: 2 });
    const result = createPhotoshopDocument({
      document,
      readLayerPixels: () => pixels(2, 2),
      readMergedPixels: () => pixels(2, 2),
    });

    expect(parsePhotoshopBuffer(result.data, { sourceName: 'Cycle.psd' }).document.layers[0]?.blendIf)
      .toEqual(blendIf);
  });
});
