import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { decodeImageSurface } from './decodeImageSurface';
import { RAW_WASM_SOURCE_PATH } from './rawImageDecode';
import { writeSyntheticDng } from './rawDng.testFixture';

const rawWasm = new Uint8Array(readFileSync(resolve(process.cwd(), RAW_WASM_SOURCE_PATH)));

describe('deep RAW decode of a DNG with an ActiveArea crop (review F5)', () => {
  it('opens a 24x24 sensor cropped to 16x12 instead of refusing it as larger than the cropped size', async () => {
    const { bytes } = writeSyntheticDng({
      patches: [[200, 120, 60], [60, 180, 220], [90, 90, 90], [240, 240, 240]], columns: 2, patchSize: 12, activeArea: [2, 4, 14, 20],
    });
    const file = new File([bytes as Uint8Array<ArrayBuffer>], 'crop.dng', { type: 'image/x-adobe-dng' });
    const payload = await decodeImageSurface(
      { file, width: 16, height: 12, resized: false, preview: false, deepSource: true, rawWasm },
      bytes,
    );
    expect('deepPixels' in payload).toBe(true);
    if (!('deepPixels' in payload)) return;
    expect(payload.deepPixels.format).toBe('rgba16f-linear');
    expect(payload.deepPixels.width).toBe(16);
    expect(payload.deepPixels.height).toBe(12);
  });
});
