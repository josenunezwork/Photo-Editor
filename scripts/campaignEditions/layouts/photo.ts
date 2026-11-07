import { PNG } from 'pngjs';
import { inspectSource, decodeSource } from '../../graphicsPack/decode';
import { checkDiskPixels, checkPixels, decodedOutput, planFit, render } from '../../graphicsPack/render';
import { LIMITS, sha256 } from '../../graphicsPack/contract';
import { CAPS, LayoutHold, invariant, type Box } from './policy';

export function encode(width: number, height: number, data: Uint8Array): Buffer {
  const image = new PNG({ width, height });
  image.data = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  return PNG.sync.write(image, { colorType: 6, inputColorType: 6, bitDepth: 8 });
}
export function planPhoto(bytes: Buffer, expectedSha: string, well: Box) {
  invariant(Buffer.isBuffer(bytes) && bytes.length <= CAPS.photoBytes, 'photo byte cap');
  const sourceSha256 = sha256(bytes);
  invariant(/^[a-f0-9]{64}$/u.test(expectedSha) && sourceSha256 === expectedSha, 'photo SHA-256 mismatch');
  let source;
  try { source = inspectSource(bytes); }
  catch (error) {
    if (error instanceof Error && /^(png-|jpeg-|source-(byte|format|dimensions))/u.test(error.message)) {
      throw new LayoutHold(`photo: ${error.message}`);
    }
    throw error;
  }
  try { return { ...planFit(source, { id: 'photo', width: well.width, height: well.height, background: 'white' }), sourceSha256 }; }
  catch (error) {
    if (error instanceof Error && ['upscale-required', 'projected-frame-below-one-pixel', 'resample-work-or-memory-limit'].includes(error.message)) {
      throw new LayoutHold(`photo: ${error.message}`);
    }
    throw error;
  }
}
export const PHOTO_RULES = Object.freeze({ background: 'white' as const, detailDelta: 8, detailPixels: 9, detailFraction: 0.0001,
  sampling: 'linear-light-triangle-centre-rgba8' });
export interface PhotoCacheLimits { entries?: number; bytes?: number }
export interface PhotoCacheStats {
  hits: number; misses: number; evictions: number; bypasses: number;
  sourceDecodes: number;
  entries: number; bytes: number; peakEntries: number; peakBytes: number;
}

function privateCopy(bytes: Buffer): Buffer {
  // Small Buffer.from copies share Node's slab with unrelated caller buffers and expose it through .buffer.
  const copy = Buffer.allocUnsafeSlow(bytes.length);
  bytes.copy(copy);
  return copy;
}

export function checkDetail(pixels: Uint8Array, plan: ReturnType<typeof planPhoto>): void {
  let discernible = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if (Math.max(255 - pixels[i]!, 255 - pixels[i + 1]!, 255 - pixels[i + 2]!) >= PHOTO_RULES.detailDelta) discernible++;
  }
  const placed = plan.transform.placedBox;
  const area = (placed.right - placed.left) * (placed.bottom - placed.top);
  if (discernible < Math.max(PHOTO_RULES.detailPixels, Math.ceil(area * PHOTO_RULES.detailFraction))) {
    throw new LayoutHold('photo: insufficient visible detail on white');
  }
}

function place(output: Buffer, width: number, pixels: Uint8Array, well: Box, plan: ReturnType<typeof planPhoto>): Box {
  for (let y = 0; y < well.height; y++) {
    const from = y * well.width * 4, to = ((well.y + y) * width + well.x) * 4;
    output.set(pixels.subarray(from, from + well.width * 4), to);
  }
  const placed = plan.transform.placedBox;
  return { x: well.x + placed.left, y: well.y + placed.top,
    width: placed.right - placed.left, height: placed.bottom - placed.top };
}

/** Private, session-only checked PNGs. No caller supplies or receives a cache entry or a trusted plan. */
export function openPhotos(limits: PhotoCacheLimits = {}) {
  const maxEntries = limits.entries ?? CAPS.photoCacheEntries, maxBytes = limits.bytes ?? CAPS.photoCacheBytes;
  invariant(Number.isSafeInteger(maxEntries) && maxEntries >= 0 && maxEntries <= CAPS.photoCacheEntries
    && Number.isSafeInteger(maxBytes) && maxBytes >= 0 && maxBytes <= CAPS.photoCacheBytes, 'photo cache limits');
  const cache = new Map<string, { png: Buffer; pixelSha256: string }>();
  const stats: PhotoCacheStats = { hits: 0, misses: 0, evictions: 0, bypasses: 0, sourceDecodes: 0, entries: 0, bytes: 0, peakEntries: 0, peakBytes: 0 };
  let closed = false;
  return {
    prepare(bytes: Buffer, expectedSha: string, inputWell: Box) {
      invariant(!closed, 'photo session closed');
      const well = { ...inputWell }, plan = planPhoto(bytes, expectedSha, well);
      // Recheck bytes, admission and fit before lookup; the plan and placement are never restored from cache.
      const key = JSON.stringify([plan.sourceSha256, well, plan, PHOTO_RULES, CAPS.photoBytes, LIMITS]);
      const entry = cache.get(key), sourceBytes = entry ? undefined : privateCopy(bytes);
      let painted = false;
      return {
        work: plan.work, plan,
        photoBox: { x: well.x + plan.transform.placedBox.left, y: well.y + plan.transform.placedBox.top,
          width: plan.transform.placedBox.right - plan.transform.placedBox.left, height: plan.transform.placedBox.bottom - plan.transform.placedBox.top },
        async paint(output: Buffer, width: number): Promise<Box> {
          invariant(!closed && !painted, 'photo session closed or already painted'); painted = true;
          const target = { id: 'photo', width: well.width, height: well.height, background: PHOTO_RULES.background };
          let pixels: Uint8Array;
          if (entry) {
            pixels = decodedOutput(entry.png, target);
            invariant(checkDiskPixels(pixels, target, plan).pixelSha256 === entry.pixelSha256, 'cached photo pixel mismatch');
            checkDetail(pixels, plan);
            stats.hits++; cache.delete(key); cache.set(key, entry);
          } else {
            stats.misses++;
            stats.sourceDecodes++; const source = await decodeSource(sourceBytes!);
            pixels = render(source, plan);
            const png = encode(well.width, well.height, pixels);
            const proof = checkPixels(png, pixels, source, target, plan);
            checkDetail(pixels, plan);
            if (maxEntries > 0 && png.length <= maxBytes) {
              while (cache.size >= maxEntries || stats.bytes + png.length > maxBytes) {
                const oldest = cache.keys().next().value!;
                stats.bytes -= cache.get(oldest)!.png.length; cache.delete(oldest); stats.evictions++;
              }
              cache.set(key, { png: privateCopy(png), pixelSha256: proof.pixelSha256 });
              stats.bytes += png.length; stats.entries = cache.size;
              stats.peakBytes = Math.max(stats.peakBytes, stats.bytes); stats.peakEntries = Math.max(stats.peakEntries, stats.entries);
            } else stats.bypasses++;
          }
          return place(output, width, pixels, well, plan);
        },
      };
    },
    stats(): PhotoCacheStats { return { ...stats }; },
    close(): void { closed = true; cache.clear(); stats.bytes = 0; stats.entries = 0; },
  };
}
