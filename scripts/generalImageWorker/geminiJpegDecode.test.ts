import { describe, expect, it } from 'vitest';
import * as jpeg from 'jpeg-js';
import { decodeGeminiJpeg, hasExpectedGeminiJpegGeometry, readGeminiJpegGeometry, GeminiJpegDecodeFailure } from './geminiJpegDecode';

const width = 32, height = 24;
const source = new Uint8Array(width * height * 4).fill(200);
const encoded = Uint8Array.from(jpeg.encode({ width, height, data: source }, 100).data);

describe('bounded Gemini JPEG decoding', () => {
  it('admits the exact JPEG carrier geometry before returning RGBA bytes', async () => {
    expect(readGeminiJpegGeometry(encoded)).toEqual({ width, height });
    expect(hasExpectedGeminiJpegGeometry(encoded, width, height)).toBe(true);
    const decoded = await decodeGeminiJpeg(encoded, width, height, new AbortController().signal);
    expect(decoded.length).toBe(width * height * 4);
    expect(Array.from(decoded.slice(0, 4))).toEqual([200, 200, 200, 255]);
  });
  it('rejects mismatched, truncated and second-frame JPEGs before decoding', () => {
    expect(hasExpectedGeminiJpegGeometry(encoded, width + 1, height)).toBe(false);
    expect(hasExpectedGeminiJpegGeometry(encoded.subarray(0, -2), width, height)).toBe(false);
    expect(readGeminiJpegGeometry(encoded.subarray(0, -2))).toBeNull();
    const end = encoded.length - 2;
    const extraFrame = Uint8Array.from([0xff, 0xc0, 0, 11, 8, 0, 1, 0, 1, 1, 1, 0x11, 0]);
    const poisoned = new Uint8Array(encoded.length + extraFrame.length);
    poisoned.set(encoded.subarray(0, end)); poisoned.set(extraFrame, end); poisoned.set(encoded.subarray(end), end + extraFrame.length);
    expect(hasExpectedGeminiJpegGeometry(poisoned, width, height)).toBe(false);
    expect(readGeminiJpegGeometry(poisoned)).toBeNull();
  });
  it('rejects corrupt scan data inside the isolated decoder', async () => {
    let scan = -1;
    for (let i = 0; i + 3 < encoded.length; i++) if (encoded[i] === 0xff && encoded[i + 1] === 0xda) { scan = i; break; }
    expect(scan).toBeGreaterThan(0);
    const length = (encoded[scan + 2]! << 8) | encoded[scan + 3]!;
    const broken = new Uint8Array(scan + 2 + length + 2);
    broken.set(encoded.subarray(0, scan + 2 + length));
    broken.set([0xff, 0xd9], broken.length - 2);
    expect(hasExpectedGeminiJpegGeometry(broken, width, height)).toBe(true);
    await expect(decodeGeminiJpeg(broken, width, height, new AbortController().signal)).rejects.toBeInstanceOf(GeminiJpegDecodeFailure);
  });
  it('terminates an active decode on Stop and never returns pixels', async () => {
    const controller = new AbortController();
    const result = decodeGeminiJpeg(encoded, width, height, controller.signal);
    controller.abort();
    await expect(result).rejects.toMatchObject({ name: 'AbortError' });
  });
});

it('decodes only the exact opt-in 2K carrier without relaxing the default profile', async () => {
  const width = 2528, height = 1696;
  const pixels = new Uint8Array(width * height * 4).fill(180);
  const bytes = Uint8Array.from(jpeg.encode({ width, height, data: pixels }, 80).data);
  await expect(decodeGeminiJpeg(bytes, width, height, new AbortController().signal)).rejects.toThrow('decode');
  const decoded = await decodeGeminiJpeg(bytes, width, height, new AbortController().signal, '2K');
  expect(decoded.length).toBe(width * height * 4);
  expect(Array.from(decoded.slice(0, 4))).toEqual([180, 180, 180, 255]);
  await expect(decodeGeminiJpeg(encoded, 32, 24, new AbortController().signal, '2K')).rejects.toThrow('geometry');
}, 15000);

it('decodes the largest Nano Banana 3 2K carrier (4:5, 1817x2272) in the isolated decoder', async () => {
  const width = 1817, height = 2272;
  const bytes = Uint8Array.from(jpeg.encode({ width, height, data: new Uint8Array(width * height * 4).fill(90) }, 80).data);
  const decoded = await decodeGeminiJpeg(bytes, width, height, new AbortController().signal, '2K');
  expect(decoded.length).toBe(width * height * 4);
}, 15000);
