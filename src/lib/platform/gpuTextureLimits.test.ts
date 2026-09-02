import { describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import {
  assertDocumentFitsTextureLimit,
  assertLayerAssetFitsTextureLimit,
  documentTextureLimitError,
  textureLimitError,
} from './gpuTextureLimits';

describe('GPU texture preflight', () => {
  it('accepts dimensions at the exact device limit', () => {
    expect(textureLimitError({ width: 8192, height: 4096 }, 8192)).toBeNull();
  });

  it('reports the document before any layer allocation can start', () => {
    const document = createDocument({
      height: 9000,
      layers: [],
      name: 'Large poster',
      width: 4000,
    });

    expect(documentTextureLimitError(document, 8192)).toBe(
      'Document “Large poster” is 4000 × 9000 px, above this GPU\'s 8192 px texture limit.',
    );
    expect(() => assertDocumentFitsTextureLimit(document, 8192)).toThrow(/Large poster/);
  });

  it('checks canonical raster source size rather than transformed display size', () => {
    const layer = createRasterLayer({
      height: 100,
      name: 'Original scan',
      sourceSize: { w: 12000, h: 2000 },
      width: 600,
    });
    const document = createDocument({ height: 1000, layers: [layer], name: 'Scan', width: 1000 });

    expect(documentTextureLimitError(document, 8192)).toMatch(/Layer “Original scan”.*12000 × 2000/);
  });

  it('checks decoded mask assets with a layer-specific error', () => {
    expect(() => assertLayerAssetFitsTextureLimit(
      { name: 'Portrait' },
      { width: 4096, height: 9000 },
      8192,
      'mask',
    )).toThrow('Mask for “Portrait” is 4096 × 9000 px');
  });
});
