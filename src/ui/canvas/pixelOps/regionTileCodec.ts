/**
 * Deflate for retained undo tiles, fetched at the first use rather than with the editor.
 *
 * Replay is synchronous, so a tile is only ever stored deflated once the codec is in memory:
 * until then a mask tile is kept as plain bytes, and spilling to disk waits for the codec.
 */

export interface RegionTileCodec {
  readonly deflateSync: (data: Uint8Array, options: { level: 1 }) => Uint8Array;
  readonly inflateSync: (data: Uint8Array) => Uint8Array;
}

let loadedCodec: RegionTileCodec | null = null;
let pendingCodec: Promise<RegionTileCodec> | null = null;

/** Resolves the codec, starting its download on the first call. A failed download is retried by the next call. */
export function loadRegionTileCodec(): Promise<RegionTileCodec> {
  if (loadedCodec) {
    return Promise.resolve(loadedCodec);
  }

  pendingCodec ??= import('fflate').then(
    ({ deflateSync, inflateSync }) => {
      loadedCodec = { deflateSync, inflateSync };
      return loadedCodec;
    },
    (error: unknown) => {
      pendingCodec = null;
      throw error;
    },
  );
  return pendingCodec;
}

/** Starts the download without waiting for it, for a gesture whose undo record will want it. */
export function warmRegionTileCodec(): void {
  void loadRegionTileCodec().catch(() => undefined);
}

/** The codec if it has arrived; otherwise `null`, with the download started. */
export function regionTileCodecIfLoaded(): RegionTileCodec | null {
  if (!loadedCodec) {
    warmRegionTileCodec();
  }
  return loadedCodec;
}

export function resetRegionTileCodecForTests(): void {
  loadedCodec = null;
  pendingCodec = null;
}
