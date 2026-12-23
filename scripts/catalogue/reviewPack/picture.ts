import { parseImageMetadataDimensionsFromPrefix } from '@/lib/image/fastHeaderProbe';
import { resampleSourceOpaque } from '@/lib/marketplace/resample';
import { startBrowserColorDecoder } from '../../marketplaceBatch/decode';
import { encodeOutput } from '../../marketplaceBatch/exportImage';
import { decodeSourceSrgbOrRaw } from '../rawSource';

export interface Size { readonly width: number; readonly height: number }
export interface Raster extends Size { readonly rgba: Uint8Array }

/** The longest edge of a pack picture. A smaller picture is never enlarged: it would look softer than it is. */
const PACK_EDGE = 1200;
const within = ({ width, height }: Size, edge: number): Size => {
  const scale = Math.min(1, edge / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
};
/** Whether a picture file can be shown at exactly this size without being enlarged. Reads only its header. */
export function canShowAt(bytes: Uint8Array, size: Size): boolean {
  const own = parseImageMetadataDimensionsFromPrefix(bytes, bytes.byteLength), edge = Math.max(size.width, size.height);
  if (!own || Math.max(own.width, own.height) < edge) return false;
  const shown = within(own, edge);
  return shown.width === size.width && shown.height === size.height;
}
/** What transparent parts are shown on: white would hide a pale rim that was left around a cut-out. */
const BEHIND_TRANSPARENT = 200;

/**
 * The one way a picture gets into a pack, photo, candidate and check alike. A check that was decoded, shrunk or saved
 * another way would show the reviewer which items are checks.
 */
export function pictureReader() {
  let decoder = null as ReturnType<typeof startBrowserColorDecoder> | null;
  return {
    async read(bytes: Uint8Array, edge = PACK_EDGE): Promise<Raster | null> {
      const decoded = await decodeSourceSrgbOrRaw(bytes, () => decoder ??= startBrowserColorDecoder());
      if (!decoded.ok) return null;
      const { width, height, rgba } = decoded.source;
      const opaque = new Uint8Array(rgba);
      for (let at = 0; at < opaque.length; at += 4) {
        const alpha = opaque[at + 3]! / 255;
        if (alpha === 1) continue;
        for (let channel = 0; channel < 3; channel++) opaque[at + channel] = Math.round(BEHIND_TRANSPARENT + alpha * (opaque[at + channel]! - BEHIND_TRANSPARENT));
        opaque[at + 3] = 255;
      }
      const scale = edge / Math.max(width, height);
      if (scale >= 1) return { width, height, rgba: opaque };
      // The filter of the normal export, so an edge looks in the pack as it would in a shop.
      const canvas = within({ width, height }, edge);
      const placedBox = { left: 0, top: 0, right: canvas.width, bottom: canvas.height };
      return { ...canvas, rgba: resampleSourceOpaque({ width, height, data: opaque }, { scale, translateX: 0, translateY: 0, canvas, placedBox, mode: 'centre' }) };
    },
    close: async () => { await (await decoder)?.close(); },
  };
}

export const packJpeg = ({ rgba, width, height }: Raster): Uint8Array => encodeOutput(rgba, width, height, 'jpeg', 92).bytes;
