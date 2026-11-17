import { describe, expect, it, vi } from 'vitest';
import { isolatePointedObjectMask } from './pointObjectCutout';

describe('isolatePointedObjectMask on busy shelves', () => {
  it('isolates the whole clicked multi-coloured product on a shelf when unseeded cutout refuses ambiguity', async () => {
    const width = 260;
    const height = 180;
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const rail = y >= 152 && y < 164;
        const rgb = rail ? [158, 142, 118] : y < 22 ? [84, 68, 48] : [38, 34, 30];
        data.set([rgb[0]!, rgb[1]!, rgb[2]!, 255], (y * width + x) * 4);
      }
    }
    // Left product: red bottle with white enclosed label
    for (let y = 36; y < 150; y += 1) {
      for (let x = 36; x < 84; x += 1) data.set([210, 42, 38, 255], (y * width + x) * 4);
    }
    for (let y = 68; y < 116; y += 1) {
      for (let x = 44; x < 76; x += 1) data.set([242, 240, 234, 255], (y * width + x) * 4);
    }
    // Right product: blue box with yellow enclosed badge
    for (let y = 36; y < 150; y += 1) {
      for (let x = 168; x < 224; x += 1) data.set([28, 118, 212, 255], (y * width + x) * 4);
    }
    for (let y = 70; y < 112; y += 1) {
      for (let x = 178; x < 214; x += 1) data.set([238, 196, 36, 255], (y * width + x) * 4);
    }

    const mask = await isolatePointedObjectMask({
      sample: { width, height, data },
      docWidth: width,
      docHeight: height,
      docX: 174,
      docY: 50,
      documentId: 'shelf-click',
      signal: new AbortController().signal,
      defaultFeatherRadiusPx: 1,
      computeCutout: vi.fn(async () => null),
      featherMask: raw => raw,
      fallbackSpot: () => new Float32Array(width * height),
    });

    expect(mask).not.toBeNull();
    // Clicked blue body AND its enclosed yellow badge are both inside the isolated product mask
    expect(mask![50 * width + 174]).toBeGreaterThan(0.8);
    expect(mask![90 * width + 196]).toBeGreaterThan(0.8);
    // Neighbouring red bottle and shelf background remain unselected
    expect(mask![90 * width + 60]).toBeLessThan(0.1);
    expect(mask![158 * width + 120]).toBeLessThan(0.1);
  });
});
