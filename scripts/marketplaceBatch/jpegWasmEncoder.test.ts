import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { productImage, ssimLuma } from '../bench/jpegEncode/measure';
import { inspectSource } from '../graphicsPack/decode';
import { encodeOutput, jpegEncoderFor, jpegSamplingFactors, redecode } from './exportImage';
import { instantiateJpegWasm, JPEG_WASM_ENCODER_NAME, JPEG_WASM_URL, jpegEncoderSetting, jpegWasmMode, loadJpegWasmEncoder } from './jpegWasmEncoder';

/** Component ids from the frame header and from every scan header. */
function componentIds(bytes: Uint8Array): { frame: number[]; scans: number[][] } {
  const frame: number[] = [], scans: number[][] = [];
  for (let offset = 2; offset + 4 < bytes.length;) {
    if (bytes[offset] !== 0xff) { offset++; continue; }
    const marker = bytes[offset + 1]!;
    if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd7)) { offset += 2; continue; }
    if (marker === 0xd9) break;
    const length = (bytes[offset + 2]! << 8) | bytes[offset + 3]!;
    if (marker === 0xc0 || marker === 0xc2) for (let i = 0; i < bytes[offset + 9]!; i++) frame.push(bytes[offset + 10 + i * 3]!);
    if (marker === 0xda) scans.push(Array.from({ length: bytes[offset + 4]! }, (_, i) => bytes[offset + 5 + i * 2]!));
    offset += 2 + length;
  }
  return { frame, scans };
}

/** Marker bytes of every frame header (SOFn) in order; 0xc0 is baseline, 0xc2 progressive. */
function frameMarkers(bytes: Uint8Array): number[] {
  const markers: number[] = [];
  for (let offset = 2; offset + 4 < bytes.length;) {
    if (bytes[offset] !== 0xff) break;
    const marker = bytes[offset + 1]!;
    if (marker === 0xda) break;
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) markers.push(marker);
    offset += 2 + ((bytes[offset + 2]! << 8) | bytes[offset + 3]!);
  }
  return markers;
}

describe('jpeg-wasm encoder', () => {
  const width = 256, height = 192;
  const pixels = productImage(width, height, 7);

  it('loads the committed, sha-pinned wasm and writes baseline 4:4:4 JPEG through encodeOutput', () => {
    const wasm = loadJpegWasmEncoder();
    expect(wasm).not.toBeNull();
    const image = encodeOutput(pixels, width, height, 'jpeg', 95, wasm);
    expect(image.encoder).toEqual({ name: JPEG_WASM_ENCODER_NAME, quality: 95, subsampling: '4:4:4' });
    expect(Array.from(image.bytes.subarray(0, 2))).toEqual([0xff, 0xd8]);
    expect(jpegSamplingFactors(image.bytes)).toEqual([0x11, 0x11, 0x11]);
    expect(frameMarkers(image.bytes)).toEqual([0xc0]);
    // JFIF component ids 1, 2, 3 (jpeg-encoder writes 0, 1, 2; the wasm renumbers), accepted by the repo's inspector.
    // One interleaved baseline scan: the only layout the repo's JPEG inspector accepts (optimised Huffman tables would
    // make jpeg-encoder write one scan per component, which inspectSource refuses as jpeg-invalid-scan).
    expect(componentIds(image.bytes)).toEqual({ frame: [1, 2, 3], scans: [[1, 2, 3]] });
    expect(inspectSource(Buffer.from(image.bytes))).toMatchObject({ format: 'jpeg', width, height });
    const progressive = wasm!.encodeRgba8(pixels, width, height, jpegWasmMode(95, { progressive: true }))!;
    const scans = componentIds(progressive);
    expect(scans.frame).toEqual([1, 2, 3]);
    expect(scans.scans.length).toBeGreaterThan(1);
    expect(scans.scans.flat().every(id => id >= 1 && id <= 3)).toBe(true);
    // Low qualities too: jpeg-encoder defaults to 4:2:0 below q90 unless told otherwise.
    for (const quality of [40, 74, 89]) {
      expect(jpegSamplingFactors(encodeOutput(pixels, width, height, 'jpeg', quality, wasm).bytes)).toEqual([0x11, 0x11, 0x11]);
    }
    const back = redecode(image);
    expect([back.width, back.height]).toEqual([width, height]);
  });

  it('refuses a binary whose sha256 does not match the pin', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(loadJpegWasmEncoder(JPEG_WASM_URL, '0'.repeat(64))).toBeNull();
    expect(error).toHaveBeenCalledWith(expect.stringContaining('does not match the pinned'));
    error.mockRestore();
  });

  it('is deterministic: the same input gives the same bytes twice (fresh instance too)', () => {
    const wasm = loadJpegWasmEncoder()!;
    const first = encodeOutput(pixels, width, height, 'jpeg', 92, wasm).bytes;
    expect(encodeOutput(pixels, width, height, 'jpeg', 92, wasm).bytes).toEqual(first);
    const fresh = instantiateJpegWasm(new Uint8Array(readFileSync(JPEG_WASM_URL)));
    expect(fresh.encodeRgba8(pixels, width, height, jpegWasmMode(92))).toEqual(first);
  });

  it('follows GIMPSHOP_JPEG_ENCODER and falls back to jpeg-js when the wasm does not load', () => {
    expect(jpegEncoderSetting({})).toBe('wasm');
    expect(jpegEncoderSetting({ GIMPSHOP_JPEG_ENCODER: 'wasm' })).toBe('wasm');
    expect(jpegEncoderSetting({ GIMPSHOP_JPEG_ENCODER: 'JS' })).toBe('js');
    expect(jpegEncoderFor({ GIMPSHOP_JPEG_ENCODER: 'js' })).toBeNull();
    expect(jpegEncoderFor({}, () => null)).toBeNull();
    expect(jpegEncoderFor({})).not.toBeNull();
    // Default route (no argument) is the wasm; a null encoder writes jpeg-js, still 4:4:4.
    expect(encodeOutput(pixels, width, height, 'jpeg', 95).encoder.name).toBe(JPEG_WASM_ENCODER_NAME);
    const js = encodeOutput(pixels, width, height, 'jpeg', 95, null);
    expect(js.encoder).toEqual({ name: 'jpeg-js', quality: 95, subsampling: '4:4:4' });
    expect(jpegSamplingFactors(js.bytes)).toEqual([0x11, 0x11, 0x11]);
    // A wasm that fails one encode also falls back for that call.
    const failing = { encodeRgba8: () => null };
    expect(encodeOutput(pixels, width, height, 'jpeg', 95, failing).encoder.name).toBe('jpeg-js');
  });

  it('round-trips at least as faithfully as jpeg-js at the same quality, in about the same bytes', () => {
    const wasm = loadJpegWasmEncoder()!;
    for (const quality of [95, 74]) {
      const viaWasm = encodeOutput(pixels, width, height, 'jpeg', quality, wasm);
      const viaJs = encodeOutput(pixels, width, height, 'jpeg', quality, null);
      const ssimWasm = ssimLuma(pixels, redecode(viaWasm).rgba, width, height);
      const ssimJs = ssimLuma(pixels, redecode(viaJs).rgba, width, height);
      expect(ssimWasm).toBeGreaterThanOrEqual(ssimJs - 1e-4);
      expect(ssimWasm).toBeGreaterThan(quality === 95 ? 0.99 : 0.93);
      expect(viaWasm.bytes.length).toBeLessThan(viaJs.bytes.length * 1.02);
    }
  });

  it('keeps an exact-255 flat background exact after the round trip', () => {
    const white = new Uint8Array(64 * 64 * 4).fill(255);
    const back = redecode(encodeOutput(white, 64, 64, 'jpeg', 95, loadJpegWasmEncoder()));
    expect(back.rgba.every(v => v === 255)).toBe(true);
  });
});
