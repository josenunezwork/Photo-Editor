import { startModuleBrowser } from '@/test/moduleBrowser';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

describe('native general image base64 decoding', () => {
  let host: Awaited<ReturnType<typeof startModuleBrowser>>;
  beforeAll(async () => { host = await startModuleBrowser(); }, 60_000);
  afterAll(async () => { await host?.close(); }, 60_000);

  it('uses the browser native API and enforces canonical padding and exact lengths', async () => {
    const page = await host.browser.newPage();
    try {
      await page.goto(host.url);
      const result = await page.evaluate(async () => {
        const { decodeGeneralImageBytes, encodeGeneralImagePixels } = await (0, eval)('import("/src/lib/automation/generalImage/pixels.ts")') as typeof import('./pixels');
        const nativeAvailable = typeof (Uint8Array as unknown as { fromBase64?: unknown }).fromBase64 === 'function';
        const bytes = Uint8Array.from({ length: 1000 }, (_, index) => (index * 37) & 255);
        const decoded = decodeGeneralImageBytes(encodeGeneralImagePixels(250, 1, bytes)!.rgbaBase64, bytes.length);
        const invalid = [['/x==', 1], ['QR==', 1], ['/w9=', 2], ['/w8B', 2], ['/w=', 1], ['/w', 1], ['/w= ', 1], [' /w=', 1], ['AAA=', 3], ['/w==', 2], ['/w8B', 3 * 2 ** 21]] as const;
        return {
          nativeAvailable,
          roundTripExact: decoded !== null && decoded.length === bytes.length && decoded.every((value, index) => value === bytes[index]),
          oneByte: Array.from(decodeGeneralImageBytes('/w==', 1) ?? []),
          twoBytes: Array.from(decodeGeneralImageBytes('/w8=', 2) ?? []),
          invalidRefused: invalid.map(([value, length]) => decodeGeneralImageBytes(value, length) === null),
        };
      });
      expect(result.nativeAvailable).toBe(true);
      expect(result.roundTripExact).toBe(true);
      expect(result.oneByte).toEqual([255]);
      expect(result.twoBytes).toEqual([255, 15]);
      expect(result.invalidRefused).toEqual(Array(11).fill(true));
    } finally { await page.close(); }
  }, 60_000);
});
