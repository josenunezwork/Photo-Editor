import {
  createDecodeExchange, ESTIMATED_BYTES_PER_PIXEL, hasSurface, unpackDecodedImageSurface,
  type CollageDecodedResult, type CollageDecodeMeta, type CollageDecodeRequest,
} from './decodeWorkerClient';
import { probeImageDimensionsFast } from './fastHeaderProbe';

/** Reuses one decode worker for sequential collage decodes (thumbs, previews, and frame-sized photos). */
export function createCollageDecodeSession(): {
  decode: (request: CollageDecodeRequest) => Promise<CollageDecodedResult | null>;
  thumb: (file: File, maxEdge?: number) => Promise<(CollageDecodeMeta & { readonly thumb: Blob | null }) | null>;
  dispose: () => void;
} {
  const exchange = createDecodeExchange();
  const megapixelsOf = async (file: File) => {
    const probed = await probeImageDimensionsFast(file);
    return probed ? (probed.width * probed.height) / 1e6 : file.size / ESTIMATED_BYTES_PER_PIXEL / 1e6;
  };
  return {
    async decode(request) {
      if (typeof Worker !== 'function' || typeof OffscreenCanvas !== 'function') return null;
      return exchange.post(request, await megapixelsOf(request.file), (data) => {
        if (!hasSurface(data) || !('originalWidth' in data) || !('originalHeight' in data) || !('width' in data) || !('height' in data)) return undefined;
        const meta = data as unknown as CollageDecodeMeta;
        return {
          width: meta.width, height: meta.height,
          originalWidth: meta.originalWidth, originalHeight: meta.originalHeight,
          surface: unpackDecodedImageSurface(data),
        };
      });
    },
    async thumb(file, maxEdge) {
      if (typeof Worker !== 'function' || typeof OffscreenCanvas !== 'function') return null;
      return exchange.post({ collage: 'thumb', file, ...(maxEdge ? { maxEdge } : {}) }, await megapixelsOf(file), (data) => {
        return 'thumb' in data && 'originalWidth' in data ? data as CollageDecodeMeta & { readonly thumb: Blob | null } : undefined;
      });
    },
    dispose: exchange.dispose,
  };
}
