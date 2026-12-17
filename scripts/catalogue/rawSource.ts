/**
 * Camera RAW (DNG) originals on the catalogue CLI: `decodeSourceSrgb` reads PNG, JPEG, WebP and HEIC, and a DNG is first
 * developed by the editor's RAW decoder (`src/lib/image/rawImageDecode.ts`, reading the committed binary). Every CLI
 * reader of an original that Method may have released goes through `decodeSourceSrgbOrRaw`, so a DNG is read the same
 * way by Method, the release checks and the set measures.
 */
import { readFile } from 'node:fs/promises';
import { RAW_SNIFF_BYTES, sniffRawContainer } from '@/lib/image/foreignImageFormat';
import { decodeSourceSrgb, type BrowserColorDecoder, type DecodeResult } from '../marketplaceBatch/decode';

/** The CLI's pixel limit, the same as `decodeSourceSrgb`'s for every other format. */
const RAW_MAX_PIXELS = 64_000_000;
const RAW_WASM_URL = new URL('../../native/raw-wasm/raw_decoder.wasm', import.meta.url);

/**
 * A DNG developed by the editor's RAW decoder (camera white balance as shot, sRGB, upright), or null when `bytes` is
 * not a DNG. The pixels enter as an untagged sRGB PNG's would (`format: 'png'`: the `DecodedSource` format list lives in
 * decode.ts). A file over the pixel limit is refused from its header.
 */
export async function decodeRawSource(bytes: Uint8Array): Promise<DecodeResult | null> {
  if (sniffRawContainer(bytes.subarray(0, RAW_SNIFF_BYTES)) !== 'dng') return null;
  const { decodeRawImage } = await import('@/lib/image/rawImageDecode');
  try {
    const image = await decodeRawImage(bytes, { maxPixels: RAW_MAX_PIXELS, wasm: async () => new Uint8Array(await readFile(RAW_WASM_URL)) });
    return { ok: true, source: { format: 'png', width: image.width, height: image.height, rgba: image.data, orientation: 1, alphaInput: false } };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, reason: /larger than/u.test(message) ? 'too-large' : 'decode-failed: ' + message };
  }
}

/** `decodeSourceSrgb`, with a DNG developed by the RAW decoder first. Anything else is decoded exactly as before. */
export async function decodeSourceSrgbOrRaw(bytes: Uint8Array, getBrowserDecoder?: () => Promise<BrowserColorDecoder>): Promise<DecodeResult> {
  return await decodeRawSource(bytes) ?? decodeSourceSrgb(bytes, getBrowserDecoder);
}
