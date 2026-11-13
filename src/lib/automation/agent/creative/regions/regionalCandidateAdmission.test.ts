import { describe, expect, it } from 'vitest';
import type { RawTextureSnapshot } from '@/engine/gl/rawTextureSnapshot';
import { creativeSourcePixelsAreOpaqueV1, creativeSourcePixelsAreTranslucentV1 } from './regionalCandidateAdmission';

function rgba8(alpha: number): RawTextureSnapshot {
  return { version: 1, role: 'resource-color', width: 2, height: 1, origin: 'webgl-lower-left', storage: 'rgba8', data: Uint8Array.from([90, 80, 70, 255, 90, 80, 70, alpha]) };
}

describe('creative source alpha admission reads the whole native carrier', () => {
  it('accepts exact opaque alpha and refuses every partially transparent source', () => {
    expect(creativeSourcePixelsAreOpaqueV1(rgba8(255))).toBe(true);
    for (const alpha of [254, 128, 1, 0]) expect(creativeSourcePixelsAreOpaqueV1(rgba8(alpha))).toBe(false);
  });
  it('requires native float alpha equal to one and finite color channels', () => {
    const source: RawTextureSnapshot = { ...rgba8(255), storage: 'rgba16f-float32', data: Float32Array.from([0.5, 0.2, 0.1, 1, 0.3, 0.4, 0.2, 1]) };
    expect(creativeSourcePixelsAreOpaqueV1(source)).toBe(true);
    source.data[7] = 0.999;
    expect(creativeSourcePixelsAreOpaqueV1(source)).toBe(false);
    source.data[7] = 1;
    source.data[0] = NaN;
    expect(creativeSourcePixelsAreOpaqueV1(source)).toBe(false);
  });
  it('refuses absent, malformed or wrong-role carriers', () => {
    expect(creativeSourcePixelsAreOpaqueV1(null)).toBe(false);
    expect(creativeSourcePixelsAreOpaqueV1({ ...rgba8(255), width: 3 })).toBe(false);
    expect(creativeSourcePixelsAreOpaqueV1({ ...rgba8(255), role: 'resource-mask' })).toBe(false);
  });
});

describe('creative source transparency names the refusal without admitting anything (UX14 A)', () => {
  it('reports transparency only for a valid carrier with a non-opaque sample', () => {
    expect(creativeSourcePixelsAreTranslucentV1(rgba8(255))).toBe(false);
    for (const alpha of [254, 128, 0]) expect(creativeSourcePixelsAreTranslucentV1(rgba8(alpha))).toBe(true);
    const float: RawTextureSnapshot = { ...rgba8(255), storage: 'rgba16f-float32', data: Float32Array.from([0.5, 0.2, 0.1, 1, 0.3, 0.4, 0.2, 0]) };
    expect(creativeSourcePixelsAreTranslucentV1(float)).toBe(true);
  });
  it('never calls an absent or malformed carrier transparent', () => {
    expect(creativeSourcePixelsAreTranslucentV1(null)).toBe(false);
    expect(creativeSourcePixelsAreTranslucentV1({ ...rgba8(0), width: 3 })).toBe(false);
    expect(creativeSourcePixelsAreTranslucentV1({ ...rgba8(0), role: 'resource-mask' })).toBe(false);
  });
});
