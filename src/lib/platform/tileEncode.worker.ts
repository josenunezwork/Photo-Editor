import { encodeTilesInline, tileAddressKey, type RasterTile, type TileEncodeOutput } from './tileStore';

interface TileEncodeRequest {
  requestId: number;
  tiles: Array<{
    column: number;
    row: number;
    width: number;
    height: number;
    data: Uint8Array;
    previousFingerprint: string | null;
  }>;
}

interface WorkerGlobalScopeLike {
  onmessage: ((event: MessageEvent<TileEncodeRequest>) => void) | null;
  postMessage: (message: unknown, transfer?: Transferable[]) => void;
}

const workerScope = self as unknown as WorkerGlobalScopeLike;

workerScope.onmessage = (event: MessageEvent<TileEncodeRequest>): void => {
  const { requestId, tiles } = event.data;
  try {
    const rasterTiles: RasterTile[] = tiles.map(({ column, row, width, height, data }) => ({ column, row, width, height, data }));
    // The per-tile previous fingerprints travel as a plain lookup keyed like the manifest.
    const previous: Record<string, string> = {};
    tiles.forEach((tile) => {
      if (tile.previousFingerprint !== null) previous[tileAddressKey(tile)] = tile.previousFingerprint;
    });
    const results: TileEncodeOutput[] = encodeTilesInline(rasterTiles, previous);
    const transfer: Transferable[] = [];
    for (const result of results) {
      if (result.stored) transfer.push(result.stored.data.buffer as ArrayBuffer);
    }
    workerScope.postMessage({ type: 'encoded', requestId, results }, [...new Set(transfer)]);
  } catch (error) {
    workerScope.postMessage({ type: 'error', requestId, message: error instanceof Error ? error.message : String(error) });
  }
};
