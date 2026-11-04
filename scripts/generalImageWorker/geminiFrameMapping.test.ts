import { describe, expect, it } from 'vitest';
import { createGeminiFrameMapping, geminiFrameMappingMeasurements, mapGeminiFullFrame, pasteGeminiFullFrame, restoreGeminiFullFrame } from './geminiFrameMapping';

const width = 37, height = 29, mapping = createGeminiFrameMapping(width, height, 64, 48)!;
let seed = 7;
const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) % 256;
const source = Uint8Array.from({ length: width * height * 4 }, (_, index) => index % 4 === 3 && index % 20 === 3 ? 0 : random());
const mask = Uint8Array.from({ length: source.length }, (_, index) => index % 4 === 3 ? (index >> 2) % 3 === 0 ? 0 : random() : 0);
const carrier = Uint8Array.from({ length: 64 * 48 * 4 }, (_, index) => index % 4 === 3 ? 255 : random());

describe('Gemini full-frame mapping', () => {
  it('restores exactly as the mapped frame pasted under native permission', () => {
    const mapped = mapGeminiFullFrame(carrier, mapping);
    expect(mapped.length).toBe(source.length);
    for (const permission of [mask, null]) expect(Buffer.from(restoreGeminiFullFrame(carrier, source, permission, mapping)).equals(Buffer.from(pasteGeminiFullFrame(mapped, source, permission)))).toBe(true);
  });
  it('never writes outside permission or under source alpha zero, and never replaces alpha', () => {
    const restored = pasteGeminiFullFrame(mapGeminiFullFrame(carrier, mapping), source, mask);
    for (let offset = 0; offset < source.length; offset += 4) {
      if (source[offset + 3] === 0 || mask[offset + 3] === 0) expect(Array.from(restored.subarray(offset, offset + 4))).toEqual(Array.from(source.subarray(offset, offset + 4)));
      expect(restored[offset + 3]).toBe(source[offset + 3]);
    }
  });
  it('rejects mismatched frames and unadmitted mappings', () => {
    expect(() => pasteGeminiFullFrame(new Uint8Array(4), source, mask)).toThrow('dimensions');
    expect(() => mapGeminiFullFrame(carrier, { ...mapping, offsetX: 0 })).toThrow('not admitted');
  });
  it('reports only independent mapping measurements', () => {
    expect(geminiFrameMappingMeasurements(mapping)).toEqual({ frameMappingVersion: 1, sourceToCarrierScaleX: 64 / 37, sourceToCarrierScaleY: 48 / 29, carrierSourceX: 0, carrierSourceY: 0, carrierSourceAreaFraction: 1, transportResampled: 1 });
  });
});
